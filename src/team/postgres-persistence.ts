import { MessageChannel, receiveMessageOnPort, Worker } from 'node:worker_threads'
import type { MessagePort } from 'node:worker_threads'
import { WorkspacePersistenceError } from './state-persistence.js'
import type { StatePersistence } from './state-persistence.js'

export type PostgresStateRequest = { operation: 'load' } | { operation: 'close' } | { operation: 'save'; json: string }
export type PostgresStateReply = { ok: true; value?: string } | { ok: false; message: string }

// TeamStore publishes commits synchronously. Keep that boundary while a dedicated
// connection performs the PostgreSQL I/O and holds the workspace writer lock.
export class PostgresStatePersistence implements StatePersistence {
  private readonly port: MessagePort
  private readonly worker: Worker
  private readonly available = new Int32Array(new SharedArrayBuffer(4))
  private closed = false

  constructor(connectionString?: string) {
    const { port1, port2 } = new MessageChannel()
    this.port = port1
    this.port.unref()
    this.worker = new Worker(new URL('./postgres-state-worker.js', import.meta.url), {
      workerData: { port: port2, connectionString, available: this.available }, transferList: [port2],
    })
    this.worker.on('error', () => { Atomics.store(this.available, 0, -1) })
    this.worker.on('exit', () => { Atomics.store(this.available, 0, -1) })
    this.worker.unref()
  }

  load(): string | undefined { return this.request({ operation: 'load' }) }

  save(json: string): void { this.request({ operation: 'save', json }) }

  healthy(): boolean { return !this.closed && Atomics.load(this.available, 0) === 1 }

  close(): void {
    if (this.closed) return
    try { if (this.healthy()) this.request({ operation: 'close' }) }
    finally {
      this.closed = true
      this.port.close()
      void this.worker.terminate()
    }
  }

  private request(request: PostgresStateRequest): string | undefined {
    if (this.closed || Atomics.load(this.available, 0) < 0) {
      throw new WorkspacePersistenceError('工作区 PostgreSQL 连接已中断，请重启团队服务。')
    }
    const done = new Int32Array(new SharedArrayBuffer(4))
    this.port.postMessage({ request, done })
    if (Atomics.wait(done, 0, 0, 25_000) === 'timed-out') {
      Atomics.store(this.available, 0, -1)
      void this.worker.terminate()
      throw new WorkspacePersistenceError('PostgreSQL 提交未确认，请重启团队服务后重试。')
    }
    const reply = receiveMessageOnPort(this.port)?.message as PostgresStateReply | undefined
    if (!reply || !reply.ok) {
      Atomics.store(this.available, 0, -1)
      void this.worker.terminate()
      throw new WorkspacePersistenceError(reply?.message ?? 'PostgreSQL 没有返回提交结果，请重启团队服务。')
    }
    return reply.value
  }
}
