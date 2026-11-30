import { lstat, opendir, realpath } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { safeStorageDirectory, sameStoragePath } from './storage-files.ts'

type Categories = { history: number; skills: number; workspaces: number; repositories: number; daemonRuns: number }
type Category = keyof Categories
export interface DeviceStorageMeasurement { bytes: number; incomplete: boolean; serviceCount: number; categories: Categories }

const serviceEntries: ReadonlyArray<{ name: string; category: Category; directory: boolean }> = [
  { name: 'execution-cache.json', category: 'history', directory: false },
  { name: 'workspace-accounts.json', category: 'history', directory: false },
  { name: 'notification-preferences.json', category: 'history', directory: false },
  { name: 'skills', category: 'skills', directory: true },
  { name: 'runtime-workspaces', category: 'workspaces', directory: true },
  { name: 'repository-cache', category: 'repositories', directory: true },
]
const managedEntries = serviceEntries.filter(({ category }) => category === 'workspaces' || category === 'repositories')
const serverPartition = /^[a-f0-9]{24}$/
const fileBatchSize = 16

async function canonicalPath(path: string): Promise<boolean> {
  // Descendants already have a checked parent; realpath catches redirected paths at any depth.
  try { return sameStoragePath(resolve(await realpath(path)), path) }
  catch { return false }
}

// A single enumerator defines the service-root boundary for measurement and cleanup.
async function visitServiceRoots(root: string, visit: (path: string, local: boolean) => Promise<boolean>, consume: () => boolean): Promise<boolean> {
  if (!consume() || !await safeStorageDirectory(root)) return true
  if (!await visit(root, true)) return true
  if (!consume()) return true
  const team = join(root, 'team')
  try {
    const info = await lstat(team)
    if (!info.isDirectory() || info.isSymbolicLink() || !await canonicalPath(team)) return true
    const entries = await opendir(team)
    let incomplete = false
    try {
      for await (const entry of entries) {
        if (!consume()) { incomplete = true; break }
        if (!serverPartition.test(entry.name)) continue
        const path = join(team, entry.name)
        if (!entry.isDirectory() || !await canonicalPath(path)) { incomplete = true; continue }
        if (!await visit(path, false)) { incomplete = true; break }
      }
    } catch { incomplete = true }
    return incomplete
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT'
  }
}

/** Enumerates valid service roots only; unrelated entries are outside this inventory. */
export async function listStorageServiceRoots(storageRoot: string): Promise<{ roots: string[]; incomplete: boolean }> {
  if (typeof storageRoot !== 'string' || !isAbsolute(storageRoot)) throw new Error('存储目录无效。')
  const roots: string[] = []
  // The root and team-directory probes are additional to the 1,024 team entries.
  let budget = 1026
  const incomplete = await visitServiceRoots(resolve(storageRoot), async path => { roots.push(path); return true }, () => budget-- > 0)
  return { roots, incomplete }
}

/** Counts only fixed, application-owned service roots; never traverses filesystem links. */
export async function measureDeviceStorage(storageRoot: string, daemonWorkspaceRoot: string, limit = 20000, scope: 'device' | 'managed' = 'device'): Promise<DeviceStorageMeasurement> {
  if (typeof storageRoot !== 'string' || !isAbsolute(storageRoot) || typeof daemonWorkspaceRoot !== 'string' || !isAbsolute(daemonWorkspaceRoot) || !Number.isSafeInteger(limit) || limit < 1 || limit > 200000) throw new Error('存储统计参数无效。')
  const storage = resolve(storageRoot), daemon = resolve(daemonWorkspaceRoot)
  const categories: Categories = { history: 0, skills: 0, workspaces: 0, repositories: 0, daemonRuns: 0 }
  let incomplete = false, count = 0, serviceCount = 0, bytes = 0
  const seenDirectories = new Set<string>(), seenFiles = new Set<string>()
  function spend(): boolean {
    if (count >= limit) { incomplete = true; return false }
    count++
    return true
  }
  function pathKey(path: string) { return process.platform === 'win32' ? path.toLowerCase() : path }
  async function inspect(path: string, category: Category, directory: boolean, options: { optional?: boolean; independentRoot?: boolean } = {}): Promise<boolean> {
    if (!spend()) return false
    let info: Awaited<ReturnType<typeof lstat>>
    try { info = await lstat(path) }
    catch (error) { if (!options.optional || (error as NodeJS.ErrnoException).code !== 'ENOENT') incomplete = true; return false }
    if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile())) { incomplete = true; return true }
    if (directory) {
      const key = pathKey(path)
      if (seenDirectories.has(key)) return true
      const valid = options.independentRoot ? await safeStorageDirectory(path) : await canonicalPath(path)
      if (!valid) { incomplete = true; return true }
      seenDirectories.add(key)
      let entries: Awaited<ReturnType<typeof opendir>>
      try { entries = await opendir(path) } catch { incomplete = true; return true }
      const files: Promise<boolean>[] = []
      try {
        for await (const entry of entries) {
          if (count >= limit) { incomplete = true; break }
          const child = join(path, entry.name)
          if (entry.isFile()) {
            files.push(inspect(child, category, false))
            if (files.length === fileBatchSize) await Promise.all(files.splice(0))
          } else {
            if (files.length) await Promise.all(files.splice(0))
            if (entry.isDirectory()) await inspect(child, category, true)
            else { if (!spend()) break; incomplete = true }
          }
        }
      } catch { incomplete = true }
      await Promise.all(files)
    } else {
      if (info.nlink > 1) { incomplete = true; return true }
      const key = pathKey(path)
      if (seenFiles.has(key)) return true
      const total = categories[category] + info.size
      const overall = bytes + info.size
      if (!Number.isSafeInteger(info.size) || info.size < 0 || !Number.isSafeInteger(total) || !Number.isSafeInteger(overall)) { incomplete = true; return true }
      seenFiles.add(key)
      categories[category] = total
      bytes = overall
    }
    return true
  }
  async function service(root: string, local: boolean): Promise<void> {
    let exists = false
    for (const item of scope === 'managed' ? managedEntries : serviceEntries) {
      if (count >= limit) { incomplete = true; break }
      if (await inspect(join(root, item.name), item.category, item.directory, { optional: true })) exists = true
    }
    if (!local || exists) serviceCount++
  }
  if (await visitServiceRoots(storage, async (root, local) => {
    await service(root, local)
    return count < limit
  }, spend)) incomplete = true
  if (count >= limit) incomplete = true
  else await inspect(daemon, 'daemonRuns', true, { optional: true, independentRoot: true })
  return { bytes, incomplete, serviceCount, categories }
}
