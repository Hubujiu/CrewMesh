import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { constants } from 'node:fs'
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { machineDataDirectory } from '../core/machine-proxy-storage.js'
import { MachineConnectionError } from './machine.js'

export interface MachineCredentials { server: string; machineId: string; token: string; heartbeatMs: number }

export async function withLinuxPairing<T>(operation: (pairing: { save(credentials: MachineCredentials): Promise<void>; load(server: URL): Promise<MachineCredentials> }) => Promise<T>) {
  const uid = process.getuid?.()
  if (process.platform !== 'linux' || uid === undefined) throw new MachineConnectionError('Saved foreground pairing is available on Linux.')
  const dir = resolve(machineDataDirectory(), 'foreground-pairing')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const status = await lstat(dir)
  if (!status.isDirectory() || status.uid !== uid || (status.mode & 0o077) !== 0 || await realpath(dir) !== dir) {
    throw new MachineConnectionError('The Linux pairing directory must be private and owned by the current user.')
  }

  // Linux abstract sockets release their names on process exit, including SIGKILL.
  const lock = createServer(connection => connection.destroy())
  const listening = once(lock, 'listening')
  lock.listen('\0crewmesh-pairing-' + createHash('sha256').update(dir).digest('hex'))
  try { await listening } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') throw new MachineConnectionError('This saved machine pairing is already in use.')
    throw error
  }
  const credentialFile = join(dir, 'credential.json')
  try {
    return await operation({
      async save(credentials) {
        const pending = join(dir, `${randomUUID()}.tmp`)
        try {
          const handle = await open(pending, 'wx', 0o600)
          try { await handle.writeFile(JSON.stringify(credentials)); await handle.sync() } finally { await handle.close() }
          await rename(pending, credentialFile)
          const directory = await open(dir, constants.O_RDONLY | constants.O_DIRECTORY)
          try { await directory.sync() } finally { await directory.close() }
        } finally { await rm(pending, { force: true }).catch(() => undefined) }
      },
      async load(server) {
        try {
          const handle = await open(credentialFile, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
          try {
            const info = await handle.stat()
            if (!info.isFile() || info.uid !== uid || info.nlink !== 1 || (info.mode & 0o077) !== 0 || info.size < 1 || info.size > 4096) throw new Error('Invalid file')
            const bytes = Buffer.alloc(info.size + 1)
            if ((await handle.read(bytes)).bytesRead !== info.size) throw new Error('Invalid size')
            const value = JSON.parse(bytes.toString('utf8', 0, info.size)) as MachineCredentials
            if (value.server !== server.href || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value.machineId) ||
              !/^mach_[A-Za-z0-9_-]{43}$/.test(value.token) || !Number.isSafeInteger(value.heartbeatMs)) throw new Error('Invalid pairing')
            return value
          } finally { await handle.close() }
        } catch { throw new MachineConnectionError('Could not load a private machine pairing for this team server.') }
      },
    })
  } finally { await new Promise<void>(done => lock.close(() => done())) }
}
