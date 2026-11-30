import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, statfs, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import type { ManagedCleanupFilter, ManagedCleanupPreview, ManagedCleanupResult, ManagedStorageMetrics, ManagedStoragePolicy, ManagedStorageState, ManagedWorkspaceCandidate, ManagedFullCleanupWorkspace, ManagedFullCleanupPreview, ManagedFullCleanupResult, ManagedWorkspaceRemove } from '../shared/managed-storage.js'
import { minimumRepositoryRetentionDays } from '../shared/managed-storage.ts'
import type { GitRepositoryCache } from './git-repository-cache.js'

export interface ManagedStorageOptions {
  workspaceRoot: string
  daemonRoot: string
  statePath: string
  workspaceCandidates: () => ManagedWorkspaceCandidate[] | Promise<ManagedWorkspaceCandidate[]>
  withWorkspaceRemoval?: (candidate: ManagedWorkspaceCandidate, remove: ManagedWorkspaceRemove) => Promise<boolean>
  now?: () => number
  freeBytes?: () => Promise<number>
  repositoryCache?: Pick<GitRepositoryCache, 'metrics' | 'prune'>
  measureManagedStorage?: () => Promise<{ bytes: number; incomplete: boolean }>
}
type Entry = { kind: 'workspace' | 'cache'; path: string; updatedAt: number; status?: ManagedWorkspaceCandidate['status']; bytes: number; fingerprint: string }
type Ticket = { at: number; entries: Entry[] }
type FullWorkspace = { candidate: ManagedFullCleanupWorkspace; identity: string; parentIdentity: string; fingerprint: string; bytes: number; mutable: boolean }
type FullTicket = { at: number; scope: string; workspaces: FullWorkspace[]; caches: Entry[] }
const receipt = '.crewmesh-disposable.json'
const cacheName = /^run-[A-Za-z0-9_-]{6,128}$/
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const day = 86400000, gib = 1024 ** 3
const defaults: ManagedStoragePolicy = { enabled: false, intervalHours: 24, retentionDays: 30, minFreeGiB: 5, cacheLimitGiB: 10, managedLimitGiB: 0, repositoryRetentionDays: minimumRepositoryRetentionDays }
const same = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
function policy(value: unknown, previousRepositoryRetention = minimumRepositoryRetentionDays, previousManagedLimit = 0): ManagedStoragePolicy {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('清理设置无效。')
  const input = value as ManagedStoragePolicy
  const repositoryRetentionDays = input.repositoryRetentionDays === undefined ? previousRepositoryRetention : input.repositoryRetentionDays
  const managedLimitGiB = input.managedLimitGiB === undefined ? previousManagedLimit : input.managedLimitGiB
  if (typeof input.enabled !== 'boolean' || !Number.isInteger(input.intervalHours) || input.intervalHours < 1 || input.intervalHours > 8760 ||
      !Number.isInteger(input.retentionDays) || input.retentionDays < 1 || input.retentionDays > 3650 ||
      !Number.isFinite(input.minFreeGiB) || input.minFreeGiB < 0 || input.minFreeGiB > 1048576 ||
      !Number.isFinite(input.cacheLimitGiB) || input.cacheLimitGiB < 0 || input.cacheLimitGiB > 1048576 ||
      !Number.isFinite(managedLimitGiB) || managedLimitGiB < 0 || managedLimitGiB > 1048576) throw new Error('清理设置无效。')
  if (!Number.isInteger(repositoryRetentionDays) || repositoryRetentionDays < minimumRepositoryRetentionDays || repositoryRetentionDays > 3650) {
    throw new Error('代码仓库缓存保留天数须为 30 至 3650 的整数。')
  }
  return { enabled: input.enabled, intervalHours: input.intervalHours, retentionDays: input.retentionDays, minFreeGiB: input.minFreeGiB, cacheLimitGiB: input.cacheLimitGiB, managedLimitGiB, repositoryRetentionDays }
}
function checkFilter(filter: ManagedCleanupFilter): ManagedCleanupFilter {
  if (!filter || !['cache', 'age', 'status', 'all'].includes(filter.mode)) throw new Error('清理范围无效。')
  if (filter.mode === 'age' && (!Number.isInteger(filter.days) || filter.days < 1 || filter.days > 3650)) throw new Error('清理天数无效。')
  if (filter.mode === 'status' && (!Array.isArray(filter.statuses) || !filter.statuses.length || filter.statuses.length > 3 || new Set(filter.statuses).size !== filter.statuses.length || filter.statuses.some(s => !['completed', 'cancelled', 'archived'].includes(s)))) throw new Error('清理状态无效。')
  return structuredClone(filter)
}
// Every ancestor is checked, including the configured root; a junction anywhere fails closed.
async function safeDirectory(path: string): Promise<boolean> {
  if (!isAbsolute(path) || !same(resolve(path), path)) return false
  const root = parse(path).root
  let current = root
  try {
    const parts = path.slice(root.length).split(sep).filter(Boolean)
    for (const part of parts) {
      current = join(current, part)
      const stat = await lstat(current)
      if (!stat.isDirectory() || stat.isSymbolicLink()) return false
      if (!same(resolve(await realpath(current)), resolve(current))) return false
    }
    return true
  } catch { return false }
}
async function scan(path: string): Promise<{ bytes: number; fingerprint: string } | undefined> {
  if (!await safeDirectory(path)) return
  let bytes = 0, count = 0
  const hash = createHash('sha256')
  async function visit(dir: string, depth: number): Promise<void> {
    if (depth > 32) throw new Error('depth')
    const entries = (await readdir(dir)).sort()
    const own = await lstat(dir)
    if (!own.isDirectory() || own.isSymbolicLink()) throw new Error('unsafe')
    hash.update(`${relative(path, dir)}:${own.dev}:${own.ino}:${own.mtimeMs}\n`)
    for (const name of entries) {
      if (++count > 10000) throw new Error('limit')
      const item = join(dir, name), stat = await lstat(item)
      if (stat.isSymbolicLink()) throw new Error('link')
      if (stat.isDirectory()) { if (!await safeDirectory(item)) throw new Error('link'); await visit(item, depth + 1) }
      else if (stat.isFile() && stat.nlink === 1) { bytes += stat.size; if (!Number.isSafeInteger(bytes)) throw new Error('size'); hash.update(`${relative(path, item)}:${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}\n`) }
      else throw new Error('special')
    }
  }
  try { await visit(path, 0); return { bytes, fingerprint: hash.digest('hex') } } catch { return }
}
async function directoryIdentity(path: string): Promise<string | undefined> {
  if (!await safeDirectory(path)) return
  try {
    const stat = await lstat(path, { bigint: true })
    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.ino === 0n) return
    return `${stat.dev}:${stat.ino}`
  } catch { return }
}
export class ManagedStorageCleanup {
  private readonly opts: ManagedStorageOptions
  private state: ManagedStorageState = { ...defaults }
  private loaded = false
  private tail: Promise<unknown> = Promise.resolve()
  private tickets = new Map<string, Ticket>()
  private fullTicket?: FullTicket & { token: string }
  private timer?: ReturnType<typeof setTimeout>
  private running = false
  constructor(options: ManagedStorageOptions) {
    if (!isAbsolute(options.workspaceRoot) || !isAbsolute(options.daemonRoot) || !isAbsolute(options.statePath)) throw new Error('清理目录无效。')
    this.opts = { ...options, workspaceRoot: resolve(options.workspaceRoot), daemonRoot: resolve(options.daemonRoot), statePath: resolve(options.statePath) }
  }
  private now() { return this.opts.now?.() ?? Date.now() }
  private enqueue<T>(fn: () => Promise<T>): Promise<T> { const result = this.tail.then(fn); this.tail = result.catch(() => undefined); return result }
  private async load() {
    if (this.loaded) return
    this.loaded = true
    try {
      const saved = JSON.parse(await readFile(this.opts.statePath, 'utf8')) as ManagedStorageState
      const validated = policy(saved), capacity = saved.capacity
      const validCapacity = validated.enabled && !!validated.managedLimitGiB && capacity &&
        Number.isSafeInteger(capacity.checkedAt) && capacity.checkedAt >= 0 && capacity.limitBytes === validated.managedLimitGiB * gib &&
        (capacity.usedBytes === undefined ? capacity.incomplete === true : Number.isSafeInteger(capacity.usedBytes) && capacity.usedBytes >= 0) &&
        typeof capacity.incomplete === 'boolean' && Number.isSafeInteger(capacity.reclaimedBytes) && capacity.reclaimedBytes >= 0
      this.state = { ...validated, ...(Number.isSafeInteger(saved.lastCleanupAt) ? { lastCleanupAt: saved.lastCleanupAt } : {}),
        ...(Number.isSafeInteger(saved.nextCleanupAt) ? { nextCleanupAt: saved.nextCleanupAt } : {}),
        ...(typeof saved.lastError === 'string' ? { lastError: saved.lastError.slice(0, 240) } : {}),
        ...(validCapacity ? { capacity: { checkedAt: capacity.checkedAt, limitBytes: capacity.limitBytes, ...(capacity.usedBytes === undefined ? {} : { usedBytes: capacity.usedBytes }), incomplete: capacity.incomplete, reclaimedBytes: capacity.reclaimedBytes } } : {}) }
    } catch { /* default disabled */ }
  }
  private async persist() {
    await mkdir(dirname(this.opts.statePath), { recursive: true })
    const temp = `${this.opts.statePath}.${randomUUID()}.tmp`
    try { await writeFile(temp, JSON.stringify(this.state), { mode: 0o600, flag: 'wx' }); await rename(temp, this.opts.statePath) }
    finally { await rm(temp, { force: true }).catch(() => undefined) }
  }
  private async workspaceEntries(): Promise<Entry[]> {
    if (!await safeDirectory(this.opts.workspaceRoot)) return []
    const candidates = await this.opts.workspaceCandidates(), result: Entry[] = [], seen = new Set<string>()
    if (!Array.isArray(candidates) || candidates.length > 10000) return []
    for (const c of candidates) {
      if (!c || typeof c.path !== 'string' || !isAbsolute(c.path) || !Number.isSafeInteger(c.updatedAt) || c.updatedAt < 0 || (c.status !== undefined && !['completed', 'cancelled', 'archived'].includes(c.status))) continue
      const path = resolve(c.path), parts = relative(this.opts.workspaceRoot, path).split(sep)
      if (parts.length !== 2 || !(uuid.test(parts[0]) || parts[0] === 'device-owner') || !uuid.test(parts[1]) || seen.has(path)) continue
      seen.add(path)
      const measurement = await scan(path)
      if (measurement) result.push({ kind: 'workspace', path, updatedAt: c.updatedAt, status: c.status, ...measurement })
    }
    return result
  }
  private async inspectCacheEntry(path: string): Promise<{ entry?: Entry; incomplete?: true }> {
    const name = relative(this.opts.daemonRoot, path)
    if (!cacheName.test(name) || !same(path, join(this.opts.daemonRoot, name)) || !await safeDirectory(path)) return { incomplete: true }
    try {
      const marker = join(path, receipt), info = await lstat(marker)
      if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > 1024) return { incomplete: true }
      const data = JSON.parse(await readFile(marker, 'utf8')) as { schema?: unknown; terminal?: unknown; finishedAt?: unknown }
      if (data.schema !== 1 || data.terminal !== true || !Number.isSafeInteger(data.finishedAt) || (data.finishedAt as number) <= 0 || (data.finishedAt as number) > this.now()) return { incomplete: true }
      const measurement = await scan(path)
      return measurement ? { entry: { kind: 'cache', path, updatedAt: data.finishedAt as number, ...measurement } } : { incomplete: true }
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT' ? {} : { incomplete: true }
    }
  }
  private async cacheEntries(): Promise<{ entries: Entry[]; incomplete: boolean }> {
    const root = this.opts.daemonRoot
    const entries: Entry[] = []
    try {
      await lstat(root)
    } catch (error) {
      return { entries, incomplete: (error as NodeJS.ErrnoException).code !== 'ENOENT' }
    }
    if (!await safeDirectory(root)) return { entries, incomplete: true }
    let names: string[]
    try { names = await readdir(root) } catch { return { entries, incomplete: true } }
    if (names.length > 10000) return { entries, incomplete: true }
    let incomplete = false
    for (const name of names) {
      if (!cacheName.test(name)) continue
      const result = await this.inspectCacheEntry(join(root, name))
      if (result.entry) entries.push(result.entry)
      if (result.incomplete) incomplete = true
    }
    return { entries, incomplete }
  }
  private async revalidateEntry(entry: Entry): Promise<Entry | undefined> {
    if (entry.kind === 'cache') return (await this.inspectCacheEntry(entry.path)).entry
    const candidates = await this.opts.workspaceCandidates()
    if (!Array.isArray(candidates) || candidates.length > 10000) return
    const candidate = candidates.find(item => item && typeof item.path === 'string' && isAbsolute(item.path) && same(resolve(item.path), entry.path))
    if (!candidate || candidate.updatedAt !== entry.updatedAt || candidate.status !== entry.status) return
    const parts = relative(this.opts.workspaceRoot, entry.path).split(sep)
    if (parts.length !== 2 || !(uuid.test(parts[0]) || parts[0] === 'device-owner') || !uuid.test(parts[1])) return
    const measurement = await scan(entry.path)
    if (measurement) return { kind: 'workspace', path: entry.path, updatedAt: candidate.updatedAt, status: candidate.status, ...measurement }
  }
  private async selected(filter: ManagedCleanupFilter): Promise<Entry[]> {
    const workspaces = filter.mode === 'cache' ? [] : await this.workspaceEntries()
    const caches = filter.mode === 'status' ? [] : (await this.cacheEntries()).entries
    return [...workspaces, ...caches].filter(entry => filter.mode === 'age' ? entry.updatedAt <= this.now() - filter.days * day : filter.mode === 'status' ? !!entry.status && filter.statuses.includes(entry.status) : true)
  }
  preview(input: ManagedCleanupFilter): Promise<ManagedCleanupPreview> { return this.enqueue(async () => {
    const filter = checkFilter(input), entries = await this.selected(filter), token = randomUUID()
    this.tickets.clear(); this.tickets.set(token, { at: this.now(), entries })
    return { token, workspaceCount: entries.filter(entry => entry.kind === 'workspace').length, cacheCount: entries.filter(entry => entry.kind === 'cache').length, bytes: entries.reduce((sum, entry) => sum + entry.bytes, 0) }
  }) }
  previewFullCleanup(scope: string, candidates: ManagedFullCleanupWorkspace[]): Promise<ManagedFullCleanupPreview> { return this.enqueue(async () => {
    if (typeof scope !== 'string' || !scope || scope.length > 512 || /[\x00-\x1f\x7f]/.test(scope) || !Array.isArray(candidates) || candidates.length > 10000) throw new Error('清理范围无效。')
    const workspaces: FullWorkspace[] = [], seen = new Set<string>()
    if (await safeDirectory(this.opts.workspaceRoot)) for (const candidate of candidates) {
      if (!candidate || typeof candidate.path !== 'string' || !isAbsolute(candidate.path) || typeof candidate.title !== 'string' || candidate.title.length > 512 ||
          typeof candidate.stamp !== 'string' || !candidate.stamp || candidate.stamp.length > 256 ||
          !Number.isSafeInteger(candidate.activeCount) || candidate.activeCount < 0 || candidate.activeCount > 10000 || !Number.isSafeInteger(candidate.queuedCount) || candidate.queuedCount < 0 || candidate.queuedCount > 10000) continue
      const path = resolve(candidate.path), parts = relative(this.opts.workspaceRoot, path).split(sep)
      const key = process.platform === 'win32' ? path.toLowerCase() : path
      if (parts.length !== 2 || !(uuid.test(parts[0]) || parts[0] === 'device-owner') || !uuid.test(parts[1]) || seen.has(key)) continue
      seen.add(key)
      const identity = await directoryIdentity(path), parentIdentity = await directoryIdentity(dirname(path))
      if (!identity || !parentIdentity) continue
      const measurement = await scan(path)
      if (!measurement || identity !== await directoryIdentity(path) || parentIdentity !== await directoryIdentity(dirname(path))) continue
      workspaces.push({ candidate: { ...candidate, path }, identity, parentIdentity, ...measurement, mutable: candidate.activeCount > 0 || candidate.queuedCount > 0 })
    }
    const caches = (await this.cacheEntries()).entries, token = randomUUID()
    const bytes = [...workspaces, ...caches].reduce((sum, item) => sum + item.bytes, 0)
    if (!Number.isSafeInteger(bytes)) throw new Error('清理内容超过统计范围。')
    this.fullTicket = { token, at: this.now(), scope, workspaces, caches }
    return { token, workspaceCount: workspaces.length, cacheCount: caches.length, bytes,
      workspaces: workspaces.map(({ candidate: { stamp: _stamp, ...item } }) => item),
      activeCount: workspaces.reduce((sum, item) => sum + item.candidate.activeCount, 0), queuedCount: workspaces.reduce((sum, item) => sum + item.candidate.queuedCount, 0) }
  }) }
  applyFullCleanup(scope: string, token: unknown, workflow: (targets: ManagedFullCleanupWorkspace[], remove: (path: string, beforeDelete?: () => void) => Promise<boolean>) => Promise<{ stoppedRuns: number; cancelledQueued: number }>): Promise<ManagedFullCleanupResult> { return this.enqueue(async () => {
    const ticket = this.fullTicket; this.fullTicket = undefined
    if (!ticket || typeof token !== 'string' || token !== ticket.token || scope !== ticket.scope || this.now() - ticket.at > 5 * 60000 || this.now() < ticket.at || typeof workflow !== 'function') throw new Error('清理预览已失效，请重新预览。')
    const result: ManagedFullCleanupResult = { removedWorkspaces: 0, removedCaches: 0, reclaimedBytes: 0, skipped: 0, stoppedRuns: 0, cancelledQueued: 0 }
    const targets: FullWorkspace[] = []
    for (const item of ticket.workspaces) {
      const path = item.candidate.path
      const measured = await scan(path)
      if (!measured || await directoryIdentity(path) !== item.identity || await directoryIdentity(dirname(path)) !== item.parentIdentity || (!item.mutable && measured.fingerprint !== item.fingerprint)) { result.skipped++; continue }
      targets.push(item)
    }
    const remaining = new Map(targets.map(item => [process.platform === 'win32' ? item.candidate.path.toLowerCase() : item.candidate.path, item]))
    const remove = async (path: string, beforeDelete?: () => void): Promise<boolean> => {
      if (typeof path !== 'string' || !isAbsolute(path) || !same(resolve(path), path)) return false
      const key = process.platform === 'win32' ? path.toLowerCase() : path, item = remaining.get(key)
      if (!item) return false
      remaining.delete(key)
      try {
        if (await directoryIdentity(path) !== item.identity || await directoryIdentity(dirname(path)) !== item.parentIdentity) { result.skipped++; return false }
        const measured = await scan(path)
        if (!measured || (!item.mutable && measured.fingerprint !== item.fingerprint) || await directoryIdentity(path) !== item.identity || await directoryIdentity(dirname(path)) !== item.parentIdentity) { result.skipped++; return false }
        const quarantine = join(dirname(path), `.crewmesh-cleanup-${randomUUID()}`)
        await rename(path, quarantine)
        try {
          const moved = await scan(quarantine)
          if (!moved || moved.fingerprint !== measured.fingerprint || await directoryIdentity(quarantine) !== item.identity || await directoryIdentity(dirname(quarantine)) !== item.parentIdentity) throw new Error('清理内容已更改。')
          beforeDelete?.()
          await rm(quarantine, { recursive: true, force: false })
          result.removedWorkspaces++; result.reclaimedBytes += measured.bytes
          return true
        } catch (error) {
          try { await lstat(path) } catch (failure) { if ((failure as NodeJS.ErrnoException).code === 'ENOENT') await rename(quarantine, path).catch(() => undefined) }
          throw error
        }
      } catch { result.skipped++; return false }
    }
    const outcome = await workflow(targets.map(item => ({ ...item.candidate })), remove)
    if (!outcome || !Number.isSafeInteger(outcome.stoppedRuns) || outcome.stoppedRuns < 0 || !Number.isSafeInteger(outcome.cancelledQueued) || outcome.cancelledQueued < 0) throw new Error('清理执行结果无效。')
    result.stoppedRuns = outcome.stoppedRuns; result.cancelledQueued = outcome.cancelledQueued
    result.skipped += remaining.size
    const caches = await this.remove(ticket.caches)
    result.removedCaches = caches.removedCaches; result.reclaimedBytes += caches.reclaimedBytes; result.skipped += caches.skipped
    return result
  }) }
  private async remove(entries: Entry[]): Promise<ManagedCleanupResult> {
    const result: ManagedCleanupResult = { removedWorkspaces: 0, removedCaches: 0, reclaimedBytes: 0, skipped: 0 }
    for (const entry of entries) {
      let didRemove = false
      try {
        const fresh = await this.revalidateEntry(entry)
        if (!fresh || fresh.fingerprint !== entry.fingerprint || fresh.updatedAt !== entry.updatedAt || fresh.status !== entry.status) { result.skipped++; continue }
        let attempted = false
        const remove: ManagedWorkspaceRemove = async beforeDelete => {
          if (attempted) return false
          attempted = true
          const current = await scan(entry.path)
          if (!current || current.fingerprint !== entry.fingerprint || !await safeDirectory(dirname(entry.path))) return false
          const quarantine = join(dirname(entry.path), `.crewmesh-cleanup-${randomUUID()}`)
          await rename(entry.path, quarantine)
          try {
            const moved = await scan(quarantine)
            if (!moved || moved.fingerprint !== entry.fingerprint) throw new Error('清理内容已更改。')
            beforeDelete?.()
            await rm(quarantine, { recursive: true, force: false })
            didRemove = true
            return true
          } catch (error) {
            // Never overwrite a newly created path when restoring an unsuccessful removal.
            try { await lstat(entry.path) } catch (failure) { if ((failure as NodeJS.ErrnoException).code === 'ENOENT') await rename(quarantine, entry.path).catch(() => undefined) }
            throw error
          }
        }
        if (entry.kind === 'workspace') {
          if (this.opts.withWorkspaceRemoval) await this.opts.withWorkspaceRemoval({ path: entry.path, updatedAt: entry.updatedAt, status: entry.status }, remove)
        } else await remove()
        if (!didRemove) { result.skipped++; continue }
        if (entry.kind === 'workspace') result.removedWorkspaces++; else result.removedCaches++
        result.reclaimedBytes += entry.bytes
      } catch {
        if (didRemove) { if (entry.kind === 'workspace') result.removedWorkspaces++; else result.removedCaches++; result.reclaimedBytes += entry.bytes }
        else result.skipped++
      }
    }
    return result
  }
  apply(token: string): Promise<ManagedCleanupResult> { return this.enqueue(async () => {
    const ticket = this.tickets.get(token); this.tickets.delete(token)
    if (!ticket || this.now() - ticket.at > 5 * 60_000 || this.now() < ticket.at) throw new Error('清理预览已失效，请重新预览。')
    return this.remove(ticket.entries)
  }) }
  metrics(includeRepositoryCache = true): Promise<ManagedStorageMetrics> { return this.enqueue(async () => {
    const [{ entries, incomplete }, repositories] = await Promise.all([
      this.cacheEntries(),
      includeRepositoryCache ? this.opts.repositoryCache?.metrics().catch(() => ({ repositoryIncomplete: true })) : undefined,
    ])
    return { disposableBytes: entries.reduce((sum, entry) => sum + entry.bytes, 0), disposableCount: entries.length,
      ...(incomplete ? { disposableIncomplete: true } : {}), ...repositories }
  }) }
  get(): Promise<ManagedStorageState> { return this.enqueue(async () => { await this.load(); return { ...this.state } }) }
  set(input: unknown): Promise<ManagedStorageState> { return this.enqueue(async () => {
    await this.load()
    const previous = this.state, next = policy(input, previous.repositoryRetentionDays, previous.managedLimitGiB ?? 0)
    this.state = { ...previous, ...next, nextCleanupAt: next.enabled ? this.now() + next.intervalHours * 3600000 : undefined, lastError: undefined,
      capacity: next.enabled && next.managedLimitGiB && next.managedLimitGiB === previous.managedLimitGiB ? previous.capacity : undefined }
    try { await this.persist() } catch (error) { this.state = previous; throw error }
    this.schedule()
    return { ...this.state }
  }) }
  start(): void { if (this.running) return; this.running = true; void this.enqueue(async () => { await this.load(); if (this.state.enabled && !this.state.nextCleanupAt) this.state.nextCleanupAt = this.now(); this.schedule() }) }
  stop(): void { this.running = false; if (this.timer) clearTimeout(this.timer); this.timer = undefined }
  async close(): Promise<void> { this.stop(); await this.tail }
  private schedule(): void {
    if (this.timer) clearTimeout(this.timer)
    if (!this.running || !this.state.enabled) return
    const delay = Math.max(0, Math.min(2147483647, (this.state.nextCleanupAt ?? this.now()) - this.now()))
    this.timer = setTimeout(() => { void this.enqueue(() => this.automatic()) }, delay)
    this.timer.unref?.()
  }
  private async automatic() {
    if (!this.running || !this.state.enabled) return
    if ((this.state.nextCleanupAt ?? 0) > this.now()) { this.schedule(); return }
    const issues: string[] = []
    let finished = false
    try {
      const { entries, incomplete } = await this.cacheEntries()
      entries.sort((a, b) => a.updatedAt - b.updatedAt)
      if (incomplete) issues.push('部分运行缓存未能确认')
      let used = entries.reduce((sum, item) => sum + item.bytes, 0)
      let free: number | undefined
      if (entries.length && this.state.minFreeGiB > 0) {
        try {
          if (this.opts.freeBytes) free = await this.opts.freeBytes()
          else { const disk = await statfs(this.opts.daemonRoot); free = Number(disk.bavail) * Number(disk.bsize) }
          if (free === undefined || !Number.isFinite(free) || free < 0) throw new Error('无法读取磁盘可用空间。')
        } catch { free = undefined; issues.push('无法读取磁盘可用空间') }
      }
      let skipped = 0
      for (const item of entries) {
        if (!this.running) break
        const old = item.updatedAt <= this.now() - this.state.retentionDays * day
        const aboveLimit = this.state.cacheLimitGiB > 0 && used > this.state.cacheLimitGiB * gib
        const lowSpace = this.state.minFreeGiB > 0 && free !== undefined && free < this.state.minFreeGiB * gib
        if (!old && !aboveLimit && !lowSpace) continue
        const result = await this.remove([item]); used -= result.reclaimedBytes; if (free !== undefined) free += result.reclaimedBytes; skipped += result.skipped
      }
      finished = true
      if (skipped) issues.push(`运行缓存跳过 ${skipped} 个目录`)
    } catch { issues.push('运行缓存自动清理失败') }
    if (this.running && this.opts.repositoryCache) {
      try {
        const result = await this.opts.repositoryCache.prune(this.state.repositoryRetentionDays ?? minimumRepositoryRetentionDays)
        finished = true
        if (result.skipped) issues.push(`代码仓库缓存跳过 ${result.skipped} 个目录`)
      } catch { issues.push('代码仓库缓存自动清理失败') }
    }
    const managedLimit = this.state.managedLimitGiB ?? 0
    if (this.running && managedLimit > 0) {
      const limitBytes = managedLimit * gib
      let checkedAt = this.now(), usedBytes: number | undefined, incomplete = true, reclaimedBytes = 0
      const measure = async () => {
        if (!this.opts.measureManagedStorage) throw new Error('missing measurement')
        const value = await this.opts.measureManagedStorage()
        if (!value || !Number.isSafeInteger(value.bytes) || value.bytes < 0 || typeof value.incomplete !== 'boolean') throw new Error('invalid measurement')
        checkedAt = this.now()
        return value
      }
      try {
        const measured = await measure()
        usedBytes = measured.bytes; incomplete = measured.incomplete
        if (usedBytes > limitBytes && this.running) {
          const cache = await this.cacheEntries()
          const entries = cache.entries.sort((a, b) => a.updatedAt - b.updatedAt)
          let skipped = 0
          for (const item of entries) {
            if (!this.running || usedBytes <= limitBytes) break
            const result = await this.remove([item])
            reclaimedBytes += result.reclaimedBytes
            // This is only an estimate for choosing how many candidates to attempt.
            usedBytes = Math.max(0, usedBytes - result.reclaimedBytes)
            skipped += result.skipped
          }
          if (reclaimedBytes > 0 || skipped > 0) {
            try {
              const refreshed = await measure()
              usedBytes = refreshed.bytes; incomplete = refreshed.incomplete
            } catch {
              usedBytes = undefined; incomplete = true
              issues.push('无法确认清理后的托管存储用量')
            }
          }
          if (cache.incomplete || skipped) issues.push('部分容量清理目标未能确认')
          if (usedBytes !== undefined && usedBytes > limitBytes) issues.push('托管存储仍超过上限')
        }
        finished = true
      } catch {
        usedBytes = undefined; incomplete = true
        issues.push('无法读取托管存储用量')
      }
      this.state.capacity = { checkedAt, limitBytes, ...(usedBytes === undefined ? {} : { usedBytes }), incomplete, reclaimedBytes }
    }
    if (finished) this.state.lastCleanupAt = this.now()
    this.state.lastError = issues.length ? `${issues.join('，')}。` : undefined
    this.state.nextCleanupAt = this.now() + this.state.intervalHours * 3600000
    await this.persist().catch(() => { this.state.lastError = '无法保存自动清理状态。' })
    this.schedule()
  }
}
