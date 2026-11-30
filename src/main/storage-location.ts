import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { copyFile, lstat, mkdir, open, readdir, readFile, realpath, rename, rm, statfs, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { StorageLocation, StorageMigrationPreview } from '../shared/storage-location.js'
import { safeStorageDirectory as safeDirectory, sameStoragePath as equal } from './storage-files.ts'

const targetName = 'CrewMesh-data'
const locatorName = 'service-storage-location.json'
const locatorVersion = 2
const journalName = 'service-storage-migration.json'
const files = ['execution-cache.json', 'workspace-accounts.json', 'notification-preferences.json']
const directories = ['runtime-workspaces', 'skills']
export const serviceStorageEntries = new Set([...files, ...directories, 'team', 'repository-cache'])
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const hash = /^[a-f0-9]{24}$/
const maxEntries = 250000
export function teamStorageDirectory(storagePath: string, server: string): string {
  return join(storagePath, 'team', createHash('sha256').update(server).digest('hex').slice(0, 24))
}
function inside(parent: string, child: string): boolean { const rel = relative(parent, child); return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel)) }
async function exists(path: string): Promise<boolean> { try { await lstat(path); return true } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error } }
async function metadata(path: string): Promise<unknown> {
  if (!await safeDirectory(dirname(path))) throw new Error('存储位置记录无效。')
  const info = await lstat(path)
  if (!info.isFile() || info.isSymbolicLink() || info.nlink > 1 || info.size > 16384 || !equal(resolve(await realpath(path)), path)) throw new Error('存储位置记录无效。')
  const file = await open(path, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW))
  try {
    const current = await file.stat()
    if (!current.isFile() || current.dev !== info.dev || current.ino !== info.ino || current.nlink > 1 || current.size > 16384) throw new Error('存储位置记录无效。')
    const value = await file.readFile('utf8')
    if (Buffer.byteLength(value) > 16384) throw new Error('存储位置记录无效。')
    return JSON.parse(value)
  } finally { await file.close() }
}
async function atomicJson(path: string, data: object) {
  await mkdir(dirname(path), { recursive: true })
  const tmp = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(tmp, JSON.stringify(data), { mode: 0o600, flag: 'wx' })
    const fd = await open(tmp, 'r+'); try { await fd.sync() } finally { await fd.close() }
    await rename(tmp, path)
  } finally { await rm(tmp, { force: true }).catch(() => undefined) }
}
async function digestFile(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}
type Item = { relative: string; directory: boolean; size: number; dev: number; ino: number; mtime: number }
type Listing = { items: Item[]; bytes: number; fileCount: number }
type Journal = { version: 1; source: string; destination: string }
type StorageLocator = StorageLocation & { version: 1 | typeof locatorVersion }
async function list(source: string): Promise<Listing> {
  if (!await safeDirectory(source)) throw new Error('原存储目录不可用。')
  const items: Item[] = []; let bytes = 0, fileCount = 0
  async function visit(rel: string, depth: number): Promise<void> {
    if (depth > 32 || items.length >= maxEntries) throw new Error('存储内容超过迁移限制。')
    const path = join(source, rel), stat = await lstat(path)
    if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile()) || (stat.isFile() && stat.nlink > 1)) throw new Error('存储目录包含不支持的链接或特殊文件。')
    if (stat.isDirectory() && !await safeDirectory(path)) throw new Error('存储目录包含不安全路径。')
    items.push({ relative: rel, directory: stat.isDirectory(), size: stat.size, dev: stat.dev, ino: stat.ino, mtime: stat.mtimeMs })
    if (stat.isFile()) {
      bytes += stat.size; fileCount++
      if (!Number.isSafeInteger(bytes)) throw new Error('存储内容超过迁移限制。')
    } else {
      for (const name of (await readdir(path)).sort()) await visit(join(rel, name), depth + 1)
    }
  }
  for (const name of [...files, ...directories]) if (await exists(join(source, name))) await visit(name, 0)
  const team = join(source, 'team')
  if (await exists(team)) {
    if (!await safeDirectory(team)) throw new Error('团队存储目录无效。')
    const names = await readdir(team)
    if (names.length > maxEntries) throw new Error('团队存储数量超过迁移限制。')
    for (const name of names.sort()) {
      if (!hash.test(name)) continue
      const base = join('team', name)
      if (!await safeDirectory(join(source, base))) throw new Error('团队存储目录无效。')
      for (const child of [...files, ...directories]) if (await exists(join(source, base, child))) await visit(join(base, child), 0)
    }
  }
  return { items, bytes, fileCount }
}
function rebasePath(oldRoot: string, newRoot: string, value: string): string { return join(newRoot, relative(oldRoot, value)) }
async function rebaseHistory(stage: string, source: string, destination: string, service: string): Promise<void> {
  const file = join(stage, service, 'execution-cache.json')
  if (!await exists(file)) return
  const info = await lstat(file)
  if (!info.isFile() || info.size > 64 * 1024 * 1024) throw new Error('执行缓存过大或无效。')
  const payload = await readFile(file, 'utf8')
  const data = JSON.parse(payload) as { version?: number; conversations?: unknown; agents?: unknown }
  if (data.version !== 3 || !Array.isArray(data.conversations) || (data.agents !== undefined && !Array.isArray(data.agents))) throw new Error('历史文件格式无法识别。')
  const oldService = join(source, service), newService = join(destination, service)
  const oldWorkspace = join(oldService, 'runtime-workspaces', 'codex'), newWorkspace = join(newService, 'runtime-workspaces', 'codex')
  const oldSkills = join(oldService, 'skills'), newSkills = join(newService, 'skills')
  for (const entry of data.conversations as Record<string, unknown>[]) {
    if (!entry || typeof entry !== 'object') throw new Error('会话历史格式无效。')
    if (entry.workspaceSource !== 'temporary' || typeof entry.cwd !== 'string' || !isAbsolute(entry.cwd)) continue
    const cwd = resolve(entry.cwd)
    if (!inside(oldWorkspace, cwd)) continue
    const parts = relative(oldWorkspace, cwd).split(sep)
    if (parts.length !== 2 || !(uuid.test(parts[0]) || parts[0] === 'device-owner') || !uuid.test(parts[1])) throw new Error('托管会话路径无法安全迁移。')
    entry.cwd = rebasePath(oldWorkspace, newWorkspace, cwd)
    delete entry.sessionId; delete entry.nativeUpTo; delete entry.context; delete entry.model; delete entry.variantSkillStamp; delete entry.variantMcpStamp; delete entry.sharedSkillStamp
  }
  for (const agent of (data.agents ?? []) as Record<string, unknown>[]) {
    if (!agent || typeof agent !== 'object' || !Array.isArray(agent.skills)) continue
    for (const skill of agent.skills as Record<string, unknown>[]) {
      if (!skill || (skill.source !== 'library' && skill.source !== 'market') || typeof skill.path !== 'string' || !isAbsolute(skill.path)) continue
      const path = resolve(skill.path)
      if (!inside(oldSkills, path)) continue
      const parts = relative(oldSkills, path).split(sep)
      if (parts.length !== 3 || !/^[a-f0-9]{64}$/.test(parts[0]) || typeof skill.libraryId !== 'string' || parts[1] !== skill.libraryId || !/^(?:market-[a-z0-9-]+|local-[a-f0-9-]{36})$/.test(parts[1]) || parts[2] !== 'SKILL.md') throw new Error('托管技能路径无法安全迁移。')
      skill.path = rebasePath(oldSkills, newSkills, path)
    }
  }
  await atomicJson(file, data)
}

export async function rebaseStorageHistories(stage: string, source: string, destination: string): Promise<void> {
  await rebaseHistory(stage, source, destination, '')
  const team = join(stage, 'team')
  if (await exists(team)) for (const name of await readdir(team)) {
    if (hash.test(name)) await rebaseHistory(stage, source, destination, join('team', name))
  }
}
export class StorageLocationManager {
  private readonly profile: string
  private location?: StorageLocation
  private ticket?: StorageMigrationPreview & { at: number }
  constructor(profileDirectory: string) {
    if (!isAbsolute(profileDirectory)) throw new Error('配置目录无效。')
    this.profile = resolve(profileDirectory)
  }
  get(): StorageLocation { if (!this.location) throw new Error('存储位置尚未初始化。'); return { ...this.location } }
  private locator() { return join(this.profile, locatorName) }
  private journal() { return join(this.profile, journalName) }
  private async readLocator(): Promise<StorageLocator> {
    if (!await exists(this.locator())) return { version: 1, path: this.profile }
    const data = await metadata(this.locator()) as { version?: unknown; path?: unknown; previousPath?: unknown; lastMigrationError?: unknown }
    if ((data.version !== 1 && data.version !== locatorVersion) || typeof data.path !== 'string' || !isAbsolute(data.path) || !equal(resolve(data.path), data.path) || !await safeDirectory(data.path)) throw new Error('已配置的服务存储目录不可用，请恢复该目录后重试。')
    return { version: data.version, path: data.path, ...(typeof data.previousPath === 'string' && isAbsolute(data.previousPath) ? { previousPath: data.previousPath } : {}), ...(typeof data.lastMigrationError === 'string' ? { lastMigrationError: data.lastMigrationError.slice(0, 240) } : {}) }
  }
  async currentPath(): Promise<string> { return (await this.readLocator()).path }
  async open(): Promise<StorageLocation> {
    if (!await safeDirectory(this.profile)) throw new Error('配置目录不可用。')
    const { version, ...current } = await this.readLocator()
    if (version !== locatorVersion) await atomicJson(this.locator(), { version: locatorVersion, ...current })
    this.location = current
    if (!await exists(this.journal())) return this.get()
    let journal: Journal
    try {
      journal = await metadata(this.journal()) as Journal
      if (journal.version !== 1 || typeof journal.source !== 'string' || typeof journal.destination !== 'string' || !isAbsolute(journal.source) || !isAbsolute(journal.destination) || !equal(resolve(journal.source), journal.source) || !equal(resolve(journal.destination), journal.destination) || !equal(journal.destination, join(dirname(journal.destination), targetName))) throw new Error('存储迁移记录无效。')
      if (equal(current.path, journal.destination)) { await rm(this.journal(), { force: true }); return this.get() }
      if (!equal(current.path, journal.source)) throw new Error('存储迁移记录与当前目录不匹配。')
      await this.migrate(journal)
      this.location = { path: journal.destination, previousPath: journal.source }
      await rm(this.journal(), { force: true }).catch(() => undefined)
    } catch (error) {
      if (!await safeDirectory(current.path)) throw new Error('原服务存储目录不可用，请恢复该目录后重试。')
      const message = error instanceof Error ? error.message : '迁移失败。'
      this.location = { ...current, lastMigrationError: `存储迁移未完成：${message}`.slice(0, 240) }
      await atomicJson(this.locator(), { version: locatorVersion, ...this.location }).catch(() => undefined)
      await rm(this.journal(), { force: true }).catch(() => undefined)
    }
    return this.get()
  }
  async preview(parentFolder: string): Promise<StorageMigrationPreview> {
    if (!this.location) throw new Error('存储位置尚未初始化。')
    if (typeof parentFolder !== 'string' || !isAbsolute(parentFolder)) throw new Error('目标目录无效。')
    const parent = resolve(parentFolder), source = this.location.path, destination = join(parent, targetName)
    if (!await safeDirectory(parent) || inside(source, destination) || inside(destination, source) || await exists(destination)) throw new Error('请选择未使用且不在原存储内的目标目录。')
    const listing = await list(source)
    const disk = await statfs(parent)
    const free = Number(disk.bavail) * Number(disk.bsize)
    if (!Number.isFinite(free) || free < listing.bytes) throw new Error('目标磁盘空间不足。')
    const { bytes, fileCount } = listing, token = randomUUID()
    this.ticket = { token, source, destination, bytes, fileCount, at: Date.now() }
    return { token, source, destination, bytes, fileCount }
  }
  async schedule(token: string): Promise<void> {
    const ticket = this.ticket; this.ticket = undefined
    if (!ticket || ticket.token !== token || Date.now() - ticket.at > 300000 || Date.now() < ticket.at || !this.location || !equal(ticket.source, this.location.path)) throw new Error('迁移预览已失效。')
    if (!await safeDirectory(dirname(ticket.destination)) || await exists(ticket.destination) || inside(ticket.source, ticket.destination) || inside(ticket.destination, ticket.source)) throw new Error('目标目录已更改，请重新预览。')
    await atomicJson(this.journal(), { version: 1, source: ticket.source, destination: ticket.destination })
  }
  private async migrate(journal: Journal): Promise<void> {
    const { source, destination } = journal, parent = dirname(destination)
    if (!await safeDirectory(source) || !await safeDirectory(parent) || inside(source, destination) || inside(destination, source) || await exists(destination)) throw new Error('存储目录已更改或目标已存在。')
    const listing = await list(source), stage = join(parent, `.crewmesh-data-${randomUUID()}.tmp`)
    const disk = await statfs(parent)
    const free = Number(disk.bavail) * Number(disk.bsize)
    if (!Number.isFinite(free) || free < listing.bytes) throw new Error('目标磁盘空间不足。')
    await mkdir(stage, { mode: 0o700 })
    try {
      for (const item of listing.items) {
        const from = join(source, item.relative), to = join(stage, item.relative)
        if (!await safeDirectory(dirname(from))) throw new Error('原存储目录已更改。')
        const before = await lstat(from)
        if (before.isSymbolicLink() || before.dev !== item.dev || before.ino !== item.ino || before.mtimeMs !== item.mtime || before.size !== item.size || before.isDirectory() !== item.directory || (before.isFile() && before.nlink > 1)) throw new Error('原存储内容已更改。')
        if (item.directory) await mkdir(to, { recursive: true, mode: 0o700 })
        else {
          await mkdir(dirname(to), { recursive: true, mode: 0o700 })
          await copyFile(from, to, 1)
          const copied = await open(to, 'r+'); try { await copied.sync() } finally { await copied.close() }
          const [a, b, after] = await Promise.all([digestFile(from), digestFile(to), lstat(from)])
          if (a !== b || after.isSymbolicLink() || after.dev !== item.dev || after.ino !== item.ino || after.size !== item.size || after.mtimeMs !== item.mtime) throw new Error('复制校验失败或原存储内容已更改。')
        }
      }
      const final = await list(source)
      if (listing.items.length !== final.items.length || listing.bytes !== final.bytes || listing.fileCount !== final.fileCount || listing.items.some((item, i) => {
        const after = final.items[i]
        return item.relative !== after.relative || item.directory !== after.directory || item.size !== after.size || item.dev !== after.dev || item.ino !== after.ino || item.mtime !== after.mtime
      })) throw new Error('迁移期间原存储内容已更改。')
      await rebaseStorageHistories(stage, source, destination)
      if (!await safeDirectory(parent) || await exists(destination)) throw new Error('目标目录已更改。')
      await rename(stage, destination)
      await atomicJson(this.locator(), { version: locatorVersion, path: destination, previousPath: source })
    } finally {
      // A failed copy leaves the original authoritative; only our unique staging directory is removed.
      if (await exists(stage) && await safeDirectory(stage) && equal(dirname(stage), parent)) await rm(stage, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}
