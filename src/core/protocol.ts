import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Socket } from 'node:net'

export const coreProtocolVersion = 3
export const coreEndpointFile = 'local-core.json'
export const coreCredentialArgument = '--crewmesh-credential-helper'

export type CoreEndpoint = { version: number; port: number; secret: string }
type Handler = (method: string, args: unknown[]) => unknown
type Reply = { resolve(value: unknown): void; reject(error: Error): void }
type Message = { id: number; method: string; args: unknown[] }
  | { id: number; result: unknown } | { id: number; error: string }
  | { event: string; value: unknown }

const nonceSize = 32
const maxFrame = 128 * 1024 * 1024
const disconnected = 'CrewMesh 本机核心已断开。'
const typeKey = '$crewmeshWireType'
const missing = Symbol('undefined')

// Electron and standalone Node can ship different V8 serialization formats.
function encodeMessage(message: Message): Buffer {
  return Buffer.from(JSON.stringify(message, function (this: Record<string, unknown>, key, value) {
    const original = this[key]
    if (original === undefined) return { [typeKey]: 'undefined' }
    if (original instanceof Uint8Array) {
      return { [typeKey]: 'bytes', data: Buffer.from(original.buffer, original.byteOffset, original.byteLength).toString('base64') }
    }
    if (original instanceof ArrayBuffer) return { [typeKey]: 'arrayBuffer', data: Buffer.from(original).toString('base64') }
    if (typeof original === 'bigint') return { [typeKey]: 'integer', data: original.toString() }
    if (original && typeof original === 'object' && !Array.isArray(original) && Object.hasOwn(original, typeKey)) {
      return { [typeKey]: 'object', data: Object.entries(original) }
    }
    return value
  }), 'utf8')
}

function decodeMessage(payload: Buffer): Message {
  return JSON.parse(payload.toString('utf8'), (_key, value) => {
    if (!value || typeof value !== 'object') return value
    for (const key of Object.keys(value)) if (value[key] === missing) value[key] = undefined
    if (!Object.hasOwn(value, typeKey)) return value
    switch (value[typeKey]) {
      case 'undefined': return missing
      case 'bytes': return Buffer.from(value.data, 'base64')
      case 'arrayBuffer': {
        const bytes = Buffer.from(value.data, 'base64')
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
      }
      case 'integer': return BigInt(value.data)
      case 'object': return Object.fromEntries(value.data)
      default: throw new Error('本机核心消息类型无效。')
    }
  }) as Message
}

function readExactly(socket: Socket, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    function cleanup() {
      socket.off('readable', read)
      socket.off('close', closed)
      socket.off('end', closed)
    }
    function closed() { cleanup(); reject(new Error(disconnected)) }
    function read() {
      const chunk = socket.read(length) as Buffer | null
      if (!chunk) return
      cleanup()
      if (chunk.length === length) resolve(chunk)
      else reject(new Error(disconnected))
    }
    if (socket.destroyed || socket.readableEnded) { closed(); return }
    socket.on('readable', read)
    socket.once('close', closed)
    socket.once('end', closed)
    read()
  })
}

/** Both sides prove they read the per-profile endpoint file before sending any data. */
export async function authenticateCoreSocket(socket: Socket, secret: string, server: boolean) {
  const proof = (role: 'desktop-or-cli' | 'core', client: Buffer, host: Buffer) =>
    createHmac('sha256', Buffer.from(secret, 'hex')).update(role).update(client).update(host).digest()
  socket.on('error', () => socket.destroy())
  const timeout = setTimeout(() => socket.destroy(), 1500)
  try {
    if (server) {
      const client = await readExactly(socket, nonceSize)
      const host = randomBytes(nonceSize)
      socket.write(Buffer.concat([host, proof('core', client, host)]))
      if (timingSafeEqual(await readExactly(socket, nonceSize), proof('desktop-or-cli', client, host))) return
    } else {
      const client = randomBytes(nonceSize)
      socket.write(client)
      const challenge = await readExactly(socket, 2 * nonceSize)
      const host = challenge.subarray(0, nonceSize)
      if (timingSafeEqual(challenge.subarray(nonceSize), proof('core', client, host))) {
        socket.write(proof('desktop-or-cli', client, host))
        return
      }
    }
    throw new Error('CrewMesh 本机核心身份验证失败。')
  } finally { clearTimeout(timeout) }
}

export class CorePeer {
  private pending = new Map<number, Reply>()
  private nextId = 0
  private length = 0

  constructor(readonly socket: Socket, private readonly handle: Handler,
    private readonly event?: (event: string, value: unknown) => void) {
    socket.setNoDelay(true)
    socket.on('readable', () => this.read())
    socket.once('end', () => socket.destroy())
    socket.once('close', () => {
      for (const reply of this.pending.values()) reply.reject(new Error(disconnected))
      this.pending.clear()
    })
    queueMicrotask(() => this.read())
  }

  call<T>(method: string, ...args: unknown[]): Promise<T> {
    return new Promise((resolve, reject) => {
      const id = ++this.nextId
      this.pending.set(id, { resolve: resolve as Reply['resolve'], reject })
      try { this.send({ id, method, args }) }
      catch (error) { this.pending.delete(id); reject(error) }
    })
  }

  notify(event: string, value: unknown) { this.send({ event, value }) }
  close() { this.socket.destroy() }

  private send(message: Message) {
    if (this.socket.destroyed || !this.socket.writable) throw new Error(disconnected)
    const payload = encodeMessage(message)
    if (payload.length > maxFrame) throw new Error('本机核心消息过大。')
    if (this.socket.writableLength + payload.length > 2 * maxFrame) {
      this.close()
      throw new Error(disconnected)
    }
    const header = Buffer.alloc(4)
    header.writeUInt32BE(payload.length)
    this.socket.cork()
    this.socket.write(header)
    this.socket.write(payload)
    this.socket.uncork()
  }

  private read() {
    try {
      while (!this.socket.destroyed) {
        if (!this.length) {
          const header = this.socket.read(4) as Buffer | null
          if (!header) return
          this.length = header.readUInt32BE()
          if (!this.length || this.length > maxFrame) throw new Error('本机核心消息长度无效。')
        }
        const payload = this.socket.read(this.length) as Buffer | null
        if (!payload) return
        this.length = 0
        this.deliver(decodeMessage(payload))
      }
    } catch { this.close() }
  }

  private deliver(message: Message) {
    if ('event' in message) { this.event?.(message.event, message.value); return }
    if ('method' in message) {
      void Promise.resolve().then(() => this.handle(message.method, message.args))
        .then(result => this.send({ id: message.id, result }))
        .catch(error => {
          try { this.send({ id: message.id, error: error instanceof Error ? error.message : String(error) }) }
          catch { this.close() }
        })
      return
    }
    const reply = this.pending.get(message.id)
    if (!reply) return
    this.pending.delete(message.id)
    if ('error' in message) reply.reject(new Error(message.error))
    else reply.resolve(message.result)
  }
}
