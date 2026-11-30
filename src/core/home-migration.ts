import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, readFile, readdir, realpath, rename, rm, utimes, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { rebaseStorageHistories, serviceStorageEntries, StorageLocationManager } from '../main/storage-location.js'
import { safeStorageDirectory, sameStoragePath } from '../main/storage-files.ts'
import { daemonIsRunning } from '../shared/machine-daemon.js'
import type { MachineDaemonProcessStatus } from '../shared/machine-daemon.js'
import { MachineDirectoryBusy, withMachineDirectoryLock } from '../shared/machine-lock.js'
import { homeMigrationMarker } from './profile.ts'
import type { windowsCrewMeshHome } from './profile.ts'
import { takeProfileLock } from './profile-lock.ts'

const locator = 'service-storage-location.json'
const transientProfile = new Set([
  'workspace-v1.json', 'assistant-v1.json', 'workspace-accounts.json', 'comment-attachments-v1',
  locator, 'service-storage-migration.json', 'local-core.json', 'core-lock.sqlite', 'core-lock.sqlite-journal',
  'core-lock.sqlite-wal', 'core-lock.sqlite-shm', 'lockfile', 'SingletonLock', 'SingletonCookie', 'SingletonSocket',
  'Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GrShaderCache', 'ShaderCache', 'GPUPersistentCache',
])
const serverPartition = /^team[/\\][a-f0-9]{24}$/
const transientMachine = new Set(['stop.json', 'upgrade.json'])

async function exists(path: string): Promise<boolean> {
  try { await lstat(path); return true }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error }
}

function inside(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)
}

async function copyTree(source: string, destination: string, include: (name: string) => boolean, serverPartitions = false): Promise<void> {
  if (!await safeStorageDirectory(source)) throw new Error('原 CrewMesh 数据目录包含不安全的路径。')
  async function copyEntry(from: string, to: string): Promise<void> {
    const before = await lstat(from)
    if (before.isSymbolicLink() || !sameStoragePath(resolve(await realpath(from)), from)) {
      throw new Error('原 CrewMesh 数据包含链接，请检查旧目录后重试。')
    }
    if (before.isDirectory()) {
      await mkdir(to, { mode: 0o700, recursive: true })
      const devicePartition = serverPartitions && serverPartition.test(relative(source, from))
      for (const name of await readdir(from)) {
        if (!name.endsWith('.sqlite-shm') && (!devicePartition || serviceStorageEntries.has(name))) await copyEntry(join(from, name), join(to, name))
      }
    } else if (before.isFile()) {
      await copyFile(from, to, constants.COPYFILE_EXCL)
      if ((await lstat(to)).size !== before.size) throw new Error('CrewMesh 数据复制校验失败。')
    } else throw new Error('原 CrewMesh 数据包含特殊文件。')
    const after = await lstat(from)
    if (after.dev !== before.dev || after.ino !== before.ino || after.mtimeMs !== before.mtimeMs || after.size !== before.size || after.isSymbolicLink()) {
      throw new Error('迁移时原 CrewMesh 数据发生变化，请关闭旧应用后重试。')
    }
    await utimes(to, before.atime, before.mtime)
  }
  await mkdir(destination, { recursive: true, mode: 0o700 })
  for (const name of await readdir(source)) {
    if (include(name)) await copyEntry(join(source, name), join(destination, name))
  }
}

async function checkOldDaemon(directory: string) {
  const file = join(directory, 'status.json')
  if (!await exists(file)) return
  const meta = await lstat(file)
  if (!meta.isFile() || meta.isSymbolicLink() || meta.size > 32 * 1024) throw new Error('旧连接服务状态文件无效。')
  const state = JSON.parse(await readFile(file, 'utf8')) as MachineDaemonProcessStatus & { updatedAt?: number }
  if (state.updatedAt && Date.now() - state.updatedAt <= 15_000 && daemonIsRunning(state.status)) {
    throw new Error('旧 CrewMesh 连接服务正在运行，请停止后重试迁移。')
  }
}

export async function migrateWindowsHome(paths: ReturnType<typeof windowsCrewMeshHome>): Promise<void> {
  const { home, profile, legacyProfile, legacyMachine } = paths
  const marker = join(profile, homeMigrationMarker)
  await mkdir(home, { recursive: true, mode: 0o700 })
  if (!sameStoragePath(profile, join(home, 'data')) || !await safeStorageDirectory(home)) throw new Error('CrewMesh 用户目录无效。')

  const lockPath = join(home, '.migration-lock.sqlite')
  const deadline = Date.now() + 120_000
  let lock = takeProfileLock(lockPath)
  while (!lock && Date.now() < deadline) {
    await delay(150)
    lock = takeProfileLock(lockPath)
  }
  if (!lock) throw new Error('另一个 CrewMesh 进程正在迁移用户目录。')
  try {
    if (await exists(marker) && await safeStorageDirectory(profile) && (await lstat(marker)).isFile()) return
    if (await exists(profile)) throw new Error('新 CrewMesh 数据目录已有内容，请检查后再迁移。')
    const hadProfile = await exists(legacyProfile)
    const hadMachine = await exists(legacyMachine)
    for (const old of [legacyProfile, legacyMachine]) {
      if (inside(old, home) || inside(profile, old)) throw new Error('CrewMesh 新旧目录重叠。')
    }
    if (hadProfile && !await safeStorageDirectory(legacyProfile)) throw new Error('旧 CrewMesh 配置目录不可用。')
    if (hadMachine && !await safeStorageDirectory(legacyMachine)) throw new Error('旧 CrewMesh 连接服务目录不可用。')
    const previousLock = hadProfile ? takeProfileLock(join(legacyProfile, 'core-lock.sqlite')) : undefined
    if (hadProfile && !previousLock) throw new Error('旧 CrewMesh 或 CLI 仍在运行，请关闭后重试迁移。')
    async function migrate() {
      const location = hadProfile ? await new StorageLocationManager(legacyProfile).open() : undefined
      if (location && (inside(location.path, home) || inside(profile, location.path))) throw new Error('CrewMesh 新旧存储位置重叠。')
      const external = location && !sameStoragePath(location.path, legacyProfile) ? location.path : undefined
      const stage = join(home, `.migration-${randomUUID()}.tmp`)
      await mkdir(stage, { mode: 0o700 })
      try {
        if (hadMachine) await checkOldDaemon(legacyMachine)
        if (hadProfile) await copyTree(legacyProfile, stage, name => !transientProfile.has(name) && !/^(workspace|assistant)-v1[.]sqlite(?:-|$)/.test(name) &&
          !(external && serviceStorageEntries.has(name)) && !name.endsWith('.sqlite-shm'), true)
        if (external) await copyTree(external, stage, name => serviceStorageEntries.has(name), true)
        if (hadMachine) await copyTree(legacyMachine, join(stage, 'machine-daemon'), name => !transientMachine.has(name))
        if (location) {
          await rebaseStorageHistories(stage, location.path, profile)
          await writeFile(join(stage, locator), JSON.stringify({ version: 2, path: profile, previousPath: location.path }), { mode: 0o600, flag: 'wx' })
        }
        await writeFile(join(stage, homeMigrationMarker), '1\n', { mode: 0o600, flag: 'wx' })
        if (await exists(profile)) throw new Error('CrewMesh 新数据目录已被使用。')
        await rename(stage, profile)
      } finally {
        if (sameStoragePath(dirname(stage), home) && await safeStorageDirectory(stage)) {
          await rm(stage, { recursive: true, force: true }).catch(() => undefined)
        }
      }
    }
    try {
      if (hadMachine && process.platform === 'win32') await withMachineDirectoryLock(legacyMachine, 3000, migrate)
      else await migrate()
    } catch (error) {
      if (error instanceof MachineDirectoryBusy) throw new Error('旧 CrewMesh 连接服务正在更新，请稍后重试迁移。')
      throw error
    } finally { previousLock?.close() }
  } finally { lock.close() }
}
