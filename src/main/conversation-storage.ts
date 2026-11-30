import { createHash } from 'node:crypto'
import { constants, createWriteStream } from 'node:fs'
import type { BigIntStats } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, opendir, realpath, rename, rm, statfs } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { ConversationWorkspaceUsage } from '../shared/conversation-storage.js'
import { safeStorageDirectory, sameStoragePath } from './storage-files.ts'

const entryLimit = 50_000
const depthLimit = 64
type Entry = { name: string; stat: BigIntStats }
export interface ConversationStorageInventory {
  usage: ConversationWorkspaceUsage
  entries: Entry[]
  fingerprint: string
}

const identity = (info: BigIntStats) => `${info.dev}:${info.ino}`
const stamp = (info: BigIntStats) => `${identity(info)}:${info.mode}:${info.size}:${info.nlink}:${info.mtimeNs}:${info.ctimeNs}`

export async function inspectConversationStorage(root: string, signal?: AbortSignal): Promise<ConversationStorageInventory> {
  if (!await safeStorageDirectory(root)) throw new Error('工作目录已不可用。')
  const entries: Entry[] = []
  const usage: ConversationWorkspaceUsage = { bytes: 0, fileCount: 0, incomplete: false }
  let visited = 0
  async function visit(name: string, depth: number): Promise<void> {
    signal?.throwIfAborted()
    if (depth > depthLimit || visited >= entryLimit) { usage.incomplete = true; return }
    visited++
    const path = join(root, name)
    try {
      const info = await lstat(path, { bigint: true })
      if (info.isDirectory() && !info.isSymbolicLink() && sameStoragePath(resolve(await realpath(path)), path)) {
        entries.push({ name, stat: info })
        const children = await opendir(path)
        for await (const child of children) {
          if (visited >= entryLimit) { usage.incomplete = true; break }
          await visit(join(name, child.name), depth + 1)
        }
      } else if (info.isFile() && info.nlink === 1n && Number.isSafeInteger(usage.bytes + Number(info.size))) {
        entries.push({ name, stat: info })
        usage.bytes += Number(info.size)
        usage.fileCount++
      } else {
        usage.incomplete = true
      }
    } catch {
      signal?.throwIfAborted()
      usage.incomplete = true
    }
  }
  await visit('', 0)
  entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  const hash = createHash('sha256')
  for (const entry of entries) hash.update(JSON.stringify([entry.name, stamp(entry.stat)]))
  return { usage, entries, fingerprint: hash.digest('hex') }
}

function contains(parent: string, path: string): boolean {
  const part = relative(parent, path)
  return part !== '..' && !part.startsWith(`..${sep}`) && !isAbsolute(part)
}

export async function checkConversationStorageDestination(source: string, destination: string, bytes: number): Promise<void> {
  const parent = dirname(destination)
  if (!isAbsolute(source) || !isAbsolute(destination) || contains(source, destination) || contains(destination, source) || !await safeStorageDirectory(parent)) {
    throw new Error('请选择位于当前工作目录之外的本机文件夹。')
  }
  const existing = await lstat(destination).catch(error => {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return undefined
  })
  if (existing) throw new Error('目标工作目录已存在，请选择另一个文件夹。')
  const disk = await statfs(parent)
  const available = disk.bavail * (disk.frsize || disk.bsize)
  if (!Number.isFinite(available) || available < bytes) throw new Error('目标磁盘空间不足。')
}

async function copyFile(path: string, target: string, expected: BigIntStats, signal: AbortSignal): Promise<void> {
  const noFollow = process.platform === 'win32' ? 0 : constants.O_NOFOLLOW
  const input = await open(path, constants.O_RDONLY | noFollow)
  try {
    const current = await input.stat({ bigint: true })
    if (!current.isFile() || stamp(current) !== stamp(expected)) throw new Error('工作目录内容已更改，请重新预览。')
    await pipeline(input.createReadStream({ end: Number(expected.size) }), createWriteStream(target, { flags: 'wx', mode: 0o600 }), { signal })
  } finally { await input.close() }
  const output = await open(target, constants.O_RDWR | noFollow)
  try {
    if ((await output.stat({ bigint: true })).size !== expected.size || stamp(await lstat(path, { bigint: true })) !== stamp(expected)) {
      throw new Error('文件复制校验失败或源文件已更改。')
    }
    await output.chmod(Number(expected.mode) & 0o777)
    await output.utimes(new Date(Number(expected.atimeMs)), new Date(Number(expected.mtimeMs)))
    await output.sync()
  } finally { await output.close() }
}

export async function copyConversationStorage(
  source: string, destination: string, expectedFingerprint: string, signal: AbortSignal, authorize: () => Promise<void>,
): Promise<void> {
  const listing = await inspectConversationStorage(source, signal)
  if (listing.usage.incomplete || listing.fingerprint !== expectedFingerprint) throw new Error('工作目录内容已更改，请重新预览。')
  await checkConversationStorageDestination(source, destination, listing.usage.bytes)
  signal.throwIfAborted()
  const parent = dirname(destination)
  const stage = await mkdtemp(join(parent, '.crewmesh-workspace-'))
  const stageIdentity = identity(await lstat(stage, { bigint: true }))
  try {
    for (const entry of listing.entries) {
      signal.throwIfAborted()
      if (!entry.name) continue
      const from = join(source, entry.name), to = join(stage, entry.name)
      if (!sameStoragePath(resolve(await realpath(dirname(from))), dirname(from)) ||
        !sameStoragePath(resolve(await realpath(dirname(to))), dirname(to))) throw new Error('迁移期间工作目录已更改。')
      if (entry.stat.isDirectory()) await mkdir(to, { mode: 0o700 })
      else await copyFile(from, to, entry.stat, signal)
    }
    const current = await inspectConversationStorage(source, signal)
    if (current.usage.incomplete || current.fingerprint !== listing.fingerprint) throw new Error('迁移期间工作目录已更改，请重新预览。')
    await authorize()
    await checkConversationStorageDestination(source, destination, 0)
    const staged = await lstat(stage, { bigint: true })
    if (!staged.isDirectory() || staged.isSymbolicLink() || identity(staged) !== stageIdentity || !await safeStorageDirectory(stage)) {
      throw new Error('迁移副本目录已更改。')
    }
    signal.throwIfAborted()
    await rename(stage, destination)
  } finally {
    const staged = await lstat(stage, { bigint: true }).catch(() => undefined)
    if (staged?.ino && identity(staged) === stageIdentity && sameStoragePath(dirname(stage), parent) && await safeStorageDirectory(stage)) {
      await rm(stage, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}
