import { createHash } from 'node:crypto'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export class MachineDirectoryBusy extends Error {}

export async function withMachineDirectoryLock<T>(directory: string, waitMs: number, operation: () => Promise<T>): Promise<T> {
  const name = createHash('sha256').update(resolve(directory).toLowerCase()).digest('hex')
  const pipe = `\\\\.\\pipe\\crewmesh-machine-${name}`
  const deadline = Date.now() + waitMs
  let server: ReturnType<typeof createServer>
  while (true) {
    server = createServer(socket => socket.destroy())
    try {
      await new Promise<void>((accept, reject) => {
        server.once('error', reject)
        server.listen(pipe, () => { server.removeListener('error', reject); accept() })
      })
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
      if (Date.now() >= deadline) throw new MachineDirectoryBusy('Another machine operation is in progress.')
      await delay(100)
    }
  }
  try { return await operation() }
  finally { await new Promise<void>(done => server.close(() => done())) }
}
