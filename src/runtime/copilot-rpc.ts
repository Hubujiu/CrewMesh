import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import spawn from 'cross-spawn'

export function rpcObject(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

export class CopilotRpcError extends Error {
  constructor(readonly code: number) { super('Copilot CLI 无法完成当前请求。') }
}

interface PendingRpc { resolve(value: unknown): void; reject(reason: unknown): void }
const separator = Buffer.from('\r\n\r\n')
const maxFrameBytes = 16 * 1024 * 1024

// GitHub Copilot CLI SDK transport uses Content-Length framed JSON-RPC over stdio.
export class CopilotRpc {
  private readonly process: ChildProcessWithoutNullStreams
  private readonly exited: Promise<void>
  private ended = false
  private closing?: Promise<void>
  private buffer: Buffer = Buffer.alloc(0)
  private serial = 0
  private readonly pending = new Map<number, PendingRpc>()
  private readonly subscribers = new Set<(message: Record<string, unknown>) => void>()

  constructor(executable: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
    this.process = spawn(executable, args, { cwd, env, windowsHide: true, stdio: 'pipe' }) as ChildProcessWithoutNullStreams
    this.exited = new Promise(resolve => {
      this.process.once('close', () => { this.fail(new Error('Copilot CLI 已退出。')); resolve() })
      this.process.once('error', () => this.fail(new Error('无法启动 Copilot CLI。')))
    })
    this.process.stdin.on('error', () => this.fail(new Error('Copilot CLI 的输入通道已关闭。')))
    this.process.stdout.on('data', (chunk: Buffer) => this.receive(chunk))
    this.process.stderr.resume()
  }

  onMessage(listener: (message: Record<string, unknown>) => void) {
    this.subscribers.add(listener)
    return () => this.subscribers.delete(listener)
  }

  request(method: string, params: object, signal?: AbortSignal, timeout = 8_000): Promise<unknown> {
    if (signal?.aborted) return Promise.reject(signal.reason)
    if (this.ended || this.closing) return Promise.reject(new Error('Copilot CLI 连接已关闭。'))
    return new Promise((resolve, reject) => {
      const id = ++this.serial
      const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); this.pending.delete(id) }
      const stop = (reason: unknown) => {
        cleanup()
        this.send({ method: '$/cancelRequest', params: { id } })
        reject(reason)
      }
      const cancel = () => stop(signal?.reason)
      const timer = setTimeout(() => stop(new Error('等待 Copilot CLI 响应超时。')), timeout)
      signal?.addEventListener('abort', cancel, { once: true })
      this.pending.set(id, { resolve: value => { cleanup(); resolve(value) }, reject: reason => { cleanup(); reject(reason) } })
      this.send({ id, method, params })
    })
  }

  respond(id: unknown, result: unknown) {
    if (typeof id === 'string' || Number.isSafeInteger(id)) this.send({ id, result })
  }

  rejectRequest(id: unknown) {
    if (typeof id === 'string' || Number.isSafeInteger(id)) this.send({ id, error: { code: -32601, message: 'Unsupported host request' } })
  }

  private send(message: object) {
    if (this.ended || this.process.stdin.destroyed) return
    const bytes = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }))
    if (bytes.length > maxFrameBytes) { this.fail(new Error('Copilot CLI 请求超过大小限制。')); return }
    this.process.stdin.write(Buffer.concat([Buffer.from(`Content-Length: ${bytes.length}\r\n\r\n`), bytes]))
  }

  private receive(chunk: Buffer) {
    if (this.ended) return
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk
    try {
      while (this.buffer.length) {
        const boundary = this.buffer.indexOf(separator)
        if (boundary < 0) { if (this.buffer.length > 1024) throw new Error(); return }
        if (boundary > 1024) throw new Error()
        const headers = this.buffer.subarray(0, boundary).toString('ascii')
        const sizes = [...headers.matchAll(/^Content-Length:\s*(\d+)\s*$/gim)]
        const length = Number(sizes[0]?.[1])
        if (sizes.length !== 1 || !Number.isSafeInteger(length) || length < 2 || length > maxFrameBytes) throw new Error()
        const start = boundary + separator.length
        if (this.buffer.length < start + length) return
        const packet = rpcObject(JSON.parse(this.buffer.subarray(start, start + length).toString('utf8')))
        this.buffer = this.buffer.subarray(start + length)
        if (!packet || packet.jsonrpc !== '2.0') throw new Error()
        if (typeof packet.method === 'string') {
          if (this.subscribers.size) for (const listener of this.subscribers) listener(packet)
          else if (packet.id !== undefined) this.rejectRequest(packet.id)
        } else if (typeof packet.id === 'number') {
          const request = this.pending.get(packet.id)
          const error = rpcObject(packet.error)
          if (error) request?.reject(new CopilotRpcError(typeof error.code === 'number' ? error.code : 0))
          else request?.resolve(packet.result)
        }
      }
    } catch { this.fail(new Error('Copilot CLI 返回了无效的协议数据。')); this.process.kill() }
  }

  private fail(error: Error) {
    if (this.ended) return
    this.ended = true
    for (const request of this.pending.values()) request.reject(error)
    this.subscribers.clear()
  }

  close() {
    this.closing ??= this.shutdown()
    return this.closing
  }

  private async shutdown() {
    this.process.stdin.end()
    const stopped = () => this.exited.then(() => true)
    if (await Promise.race([stopped(), delay(350, false, { ref: false })])) return
    this.process.kill()
    if (!await Promise.race([stopped(), delay(2_000, false)])) throw new Error('无法确认 Copilot CLI 进程已经停止。')
  }
}
