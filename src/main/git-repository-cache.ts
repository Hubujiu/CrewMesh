import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { lstat, mkdir, open, readFile, readdir, realpath, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import type { GitRepositorySource } from '../shared/assistant'
import { minimumRepositoryRetentionDays } from '../shared/managed-storage.ts'
import { listStorageServiceRoots } from './device-storage.ts'
import { gitEnvironment, githubCloneEnvironment, githubCloneUrl, validateGitSource } from './git-source.ts'

const run = promisify(execFile)
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const name = /^[a-f0-9]{64}$/
const metaName = 'receipt.json'
const maxEntries = 100000
const same = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
const safeConfig = '[core]\n\trepositoryformatversion = 0\n\tfilemode = false\n\tbare = true\n'
type RecordFile = { version: 1; scope: string; source: string; lastUsed: number }
async function git(args: string[], signal?: AbortSignal, extra?: NodeJS.ProcessEnv): Promise<string> {
  const { stdout } = await run('git', ['-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', '-c', 'credential.helper=', ...args], {
    env: { ...gitEnvironment(), ...extra }, signal, timeout: 120000, maxBuffer: 1024 * 1024, windowsHide: true,
  })
  return stdout
}
async function safeDirectory(path: string): Promise<boolean> {
  if (!isAbsolute(path) || !same(resolve(path), path)) return false
  let current = parse(path).root
  try {
    for (const part of path.slice(current.length).split(sep).filter(Boolean)) {
      current = join(current, part)
      const st = await lstat(current)
      if (!st.isDirectory() || st.isSymbolicLink() || !same(resolve(await realpath(current)), resolve(current))) return false
    }
    return true
  } catch { return false }
}
async function scan(path: string): Promise<number | undefined> {
  if (!await safeDirectory(path)) return
  let count = 0, size = 0
  async function visit(dir: string, depth: number): Promise<void> {
    if (depth > 32 || !await safeDirectory(dir)) throw new Error('unsafe')
    for (const item of await readdir(dir)) {
      if (++count > maxEntries) throw new Error('limit')
      const file = join(dir, item), st = await lstat(file)
      const repoPath = relative(path, file).split(sep).join('/')
      if (repoPath === 'repo/commondir' || repoPath === 'repo/objects/info/alternates' ||
          (repoPath.startsWith('repo/objects/pack/') && item.endsWith('.promisor'))) throw new Error('unsafe')
      if (st.isSymbolicLink()) throw new Error('link')
      if (st.isDirectory()) await visit(file, depth + 1)
      else if (st.isFile() && st.nlink <= 1) { size += st.size; if (!Number.isSafeInteger(size)) throw new Error('size') }
      else throw new Error('unsafe')
    }
  }
  try { await visit(path, 0); return size } catch { return }
}
async function absent(path: string) { try { await lstat(path); return false } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true; throw error } }
async function atomic(path: string, content: string) {
  const tmp = `${path}.${randomUUID()}.tmp`
  try { await writeFile(tmp, content, { flag: 'wx', mode: 0o600 }); await rename(tmp, path) }
  finally { await rm(tmp, { force: true }).catch(() => undefined) }
}
export class GitRepositoryCache {
  private root: string
  private now: () => number
  constructor(root: string, now: () => number = Date.now) {
    if (!isAbsolute(root)) throw new Error('仓库缓存目录无效。')
    this.root = resolve(root); this.now = now
  }
  private async rootReady(): Promise<boolean> {
    const parent = dirname(this.root)
    if (!await safeDirectory(parent)) return false
    try { await mkdir(this.root, { mode: 0o700 }); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return false }
    return safeDirectory(this.root)
  }
  private async locked<T>(key: string, fallback: () => Promise<T>, action: () => Promise<T>): Promise<T> {
    if (!await this.rootReady()) return fallback()
    const locks = join(this.root, '.locks')
    try { await mkdir(locks, { mode: 0o700 }) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
    if (!await safeDirectory(locks)) return fallback()
    const path = join(locks, `${key}.lock`), id = randomUUID()
    let handle: Awaited<ReturnType<typeof open>>
    try { handle = await open(path, 'wx', 0o600) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      // Recover locks whose process is gone; an empty, abandoned creation is reclaimed after a grace period.
      try {
        const before = await lstat(path)
        if (!before.isFile() || before.isSymbolicLink() || before.nlink > 1 || before.size > 1024) return fallback()
        let owner: { pid?: unknown } = {}
        try { owner = JSON.parse(await readFile(path, 'utf8')) as { pid?: unknown } } catch { /* interrupted creation */ }
        let dead = false
        if (Number.isInteger(owner.pid) && (owner.pid as number) > 0) {
          try { process.kill(owner.pid as number, 0) } catch (failure) { dead = (failure as NodeJS.ErrnoException).code === 'ESRCH' }
        } else dead = Date.now() - before.mtimeMs > 120000
        const after = await lstat(path)
        if (!dead || before.dev !== after.dev || before.ino !== after.ino || before.mtimeMs !== after.mtimeMs) return fallback()
        await unlink(path)
        try { handle = await open(path, 'wx', 0o600) } catch { return fallback() }
      } catch { return fallback() }
    }
    try {
      await handle.writeFile(JSON.stringify({ pid: process.pid, id }))
      await handle.close()
      return await action()
    } finally {
      await handle.close().catch(() => undefined)
      try {
        const st = await lstat(path)
        if (st.isFile() && !st.isSymbolicLink() && st.size <= 1024 && JSON.parse(await readFile(path, 'utf8')).id === id) await unlink(path)
      } catch { /* leave uncertain lock untouched */ }
    }
  }
  private async receipt(path: string, scope: string, source: string): Promise<RecordFile | undefined> {
    try {
      if (!await safeDirectory(path)) return
      const file = join(path, metaName), st = await lstat(file)
      if (!st.isFile() || st.isSymbolicLink() || st.nlink > 1 || st.size > 2048) return
      const data = JSON.parse(await readFile(file, 'utf8')) as RecordFile
      if (data.version !== 1 || data.scope !== scope || data.source !== source || !Number.isSafeInteger(data.lastUsed) || data.lastUsed < 0 || data.lastUsed > this.now()) return
      return data
    } catch { return }
  }
  private async entries(includeLocked = false) {
    const result: { path: string; receipt: RecordFile; bytes: number }[] = []
    let incomplete = false
    if (!await safeDirectory(this.root)) return { items: result, incomplete: true }
    let scopes: string[]
    try { scopes = await readdir(this.root) } catch { return { items: result, incomplete: true } }
    if (scopes.length > 10000) return { items: result, incomplete: true }
    for (const scope of scopes) {
      if (!name.test(scope)) continue
      const dir = join(this.root, scope)
      if (!await safeDirectory(dir)) { incomplete = true; continue }
      let sources: string[]
      try { sources = await readdir(dir) } catch { incomplete = true; continue }
      if (sources.length > 10000) { incomplete = true; continue }
      for (const source of sources) {
        if (!name.test(source)) continue
        const path = join(dir, source)
        if (!includeLocked && !await absent(join(this.root, '.locks', `${scope}-${source}.lock`))) { incomplete = true; continue }
        const receipt = await this.receipt(path, scope, source)
        if (!receipt) { incomplete = true; continue }
        const bytes = await scan(path)
        if (bytes === undefined) incomplete = true
        else result.push({ path, receipt, bytes })
      }
    }
    return { items: result, incomplete }
  }
  async metrics(): Promise<{ repositoryBytes: number; repositoryCount: number; repositoryIncomplete?: boolean }> {
    if (!await this.rootReady()) return { repositoryBytes: 0, repositoryCount: 0, repositoryIncomplete: true }
    const entries = await this.entries()
    return { repositoryBytes: entries.items.reduce((sum, entry) => sum + entry.bytes, 0), repositoryCount: entries.items.length, ...(entries.incomplete ? { repositoryIncomplete: true } : {}) }
  }
  async prune(retentionDays: number): Promise<{ removed: number; bytes: number; skipped: number }> {
    if (!Number.isInteger(retentionDays) || retentionDays < minimumRepositoryRetentionDays || retentionDays > 3650) throw new Error('仓库缓存保留天数无效。')
    const result = { removed: 0, bytes: 0, skipped: 0 }
    if (await absent(this.root)) return result
    if (!await this.rootReady()) return { ...result, skipped: 1 }
    const entries = await this.entries(true)
    if (entries.incomplete) result.skipped++
    for (const entry of entries.items) {
      if (entry.receipt.lastUsed > this.now() - retentionDays * 86400000) continue
      const scope = relative(this.root, dirname(entry.path)), source = relative(dirname(entry.path), entry.path)
      await this.locked(`${scope}-${source}`, async () => { result.skipped++ }, async () => {
        try {
          const current = await this.receipt(entry.path, scope, source), bytes = await scan(entry.path)
          if (!current || current.lastUsed !== entry.receipt.lastUsed || bytes !== entry.bytes || !await safeDirectory(dirname(entry.path))) { result.skipped++; return }
          const quarantine = join(dirname(entry.path), `.cleanup-${randomUUID()}`)
          await rename(entry.path, quarantine)
          if (await scan(quarantine) !== bytes) { await rename(quarantine, entry.path).catch(() => undefined); result.skipped++; return }
          await rm(quarantine, { recursive: true, force: false }); result.removed++; result.bytes += bytes
        } catch { result.skipped++ }
      })
    }
    return result
  }
  withRepository<T>(input: GitRepositorySource, token: string | undefined, scope: string, signal: AbortSignal | undefined, checkout: (path?: string) => Promise<T>): Promise<T> {
    if (typeof scope !== 'string' || !scope || scope.length > 2048 || /[\x00-\x1f\x7f]/.test(scope)) return Promise.reject(new Error('仓库缓存作用域无效。'))
    const source = validateGitSource(input)
    if (source.kind === 'local') return checkout()
    const scopeKey = hash(scope), sourceKey = hash(JSON.stringify(source)), scopeDir = join(this.root, scopeKey), entry = join(scopeDir, sourceKey)
    return this.locked(`${scopeKey}-${sourceKey}`, () => checkout(), async () => {
      const upstream = source.kind === 'github' ? githubCloneUrl(source.repository) : source.url
      const auth = source.kind === 'github' ? githubCloneEnvironment(source.repository, token ?? '') : undefined
      try {
        signal?.throwIfAborted()
        const refs = await git(['ls-remote', '--symref', '--', upstream, 'HEAD'], signal, auth)
        const ref = /^ref: (refs\/heads\/[^\s]+)\s+HEAD$/m.exec(refs)?.[1]
        const oid = /^([a-f0-9]{40}|[a-f0-9]{64})\s+HEAD$/m.exec(refs)?.[1]
        if (!ref || !oid || oid.length !== 40) return checkout()
        try { await git(['check-ref-format', ref], signal) } catch { return checkout() }
        await mkdir(scopeDir, { recursive: true, mode: 0o700 })
        if (!await safeDirectory(scopeDir)) throw new Error('unsafe scope')
        const known = await this.receipt(entry, scopeKey, sourceKey)
        if (!known && !await absent(entry)) throw new Error('invalid cache')
        if (!known) {
          const staging = join(scopeDir, `.new-${randomUUID()}`)
          await mkdir(staging, { mode: 0o700 })
          try {
            const repo = join(staging, 'repo')
            await git(['init', '--bare', '--template=', '--', repo], signal)
            await atomic(join(repo, 'config'), safeConfig)
            await git([`--git-dir=${repo}`, 'fetch', '--atomic', '--prune', '--prune-tags', '--no-recurse-submodules', '--', upstream, '+refs/heads/*:refs/heads/*', '+refs/tags/*:refs/tags/*'], signal, auth)
            if ((await git([`--git-dir=${repo}`, 'rev-parse', '--verify', ref], signal)).trim() !== oid) throw new Error('upstream HEAD changed')
            await git([`--git-dir=${repo}`, 'symbolic-ref', 'HEAD', ref], signal)
            await writeFile(join(staging, metaName), JSON.stringify({ version: 1, scope: scopeKey, source: sourceKey, lastUsed: 0 }), { flag: 'wx', mode: 0o600 })
            if (await scan(staging) === undefined || !await absent(entry)) throw new Error('invalid cache')
            await rename(staging, entry)
          } finally { if (await safeDirectory(staging) && same(dirname(staging), scopeDir)) await rm(staging, { recursive: true, force: true }).catch(() => undefined) }
        } else {
          const repo = join(entry, 'repo')
          if (await scan(entry) === undefined || !await safeDirectory(repo) || !await absent(join(repo, 'objects', 'info', 'alternates')) || !await absent(join(repo, 'shallow'))) throw new Error('invalid cache')
          await atomic(join(repo, 'config'), safeConfig)
          await git([`--git-dir=${repo}`, 'fetch', '--atomic', '--prune', '--prune-tags', '--no-recurse-submodules', '--', upstream, '+refs/heads/*:refs/heads/*', '+refs/tags/*:refs/tags/*'], signal, auth)
          if ((await git([`--git-dir=${repo}`, 'rev-parse', '--verify', ref], signal)).trim() !== oid) throw new Error('upstream HEAD changed')
          await git([`--git-dir=${repo}`, 'symbolic-ref', 'HEAD', ref], signal)
        }
        signal?.throwIfAborted()
        const result = await checkout(join(entry, 'repo'))
        // A metadata write failure must not turn a completed checkout into a reported failure.
        await atomic(join(entry, metaName), JSON.stringify({ version: 1, scope: scopeKey, source: sourceKey, lastUsed: this.now() })).catch(() => undefined)
        return result
      } catch {
        signal?.throwIfAborted()
        throw new Error('无法验证或更新仓库缓存，请检查仓库访问权限与网络。')
      }
    })
  }
}

export async function pruneStorageRepositoryCaches(storageRoot: string, retentionDays: number): Promise<{ removed: number; bytes: number; skipped: number }> {
  const { roots, incomplete } = await listStorageServiceRoots(storageRoot)
  const result = { removed: 0, bytes: 0, skipped: incomplete ? 1 : 0 }
  for (const root of roots) {
    try {
      const pruned = await new GitRepositoryCache(join(root, 'repository-cache')).prune(retentionDays)
      result.removed += pruned.removed
      result.bytes += pruned.bytes
      result.skipped += pruned.skipped
    } catch { result.skipped++ }
  }
  return result
}
