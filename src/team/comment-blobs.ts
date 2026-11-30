import { constants, closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, opendirSync, readSync, realpathSync, unlinkSync, writeFileSync, fsyncSync } from 'node:fs'
import { dirname, isAbsolute, join, parse, resolve, sep } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { maxTaskCommentAttachmentBytes, taskCommentAttachmentDirectory } from '../shared/project.js'

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const same = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
function safeDir(path: string): boolean {
  if (!isAbsolute(path)) return false
  let current = parse(path).root
  try {
    for (const part of path.slice(current.length).split(sep).filter(Boolean)) {
      current = join(current, part)
      const info = lstatSync(current)
      if (!info.isDirectory() || info.isSymbolicLink() || !same(resolve(realpathSync(current)), resolve(current))) return false
    }
    return true
  } catch { return false }
}
export function attachmentName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 255 || /[\x00-\x1f\x7f/\\]/.test(value) || value.trim() === '.' || value.trim() === '..') throw new Error('附件名称无效。')
  return value.trim()
}
export class CommentBlobStore {
  private root: string
  private cursor?: ReturnType<typeof opendirSync>
  private cursorIdentity?: { dev: bigint; ino: bigint }
  constructor(dataDirectory: string, name = 'workspace.json') {
    const normalized = process.platform === 'win32' ? name.toLowerCase() : name
    const directory = join(resolve(dataDirectory), taskCommentAttachmentDirectory)
    const namespace = (file: string) => join(directory, createHash('sha256').update(file).digest('hex'))
    const other = normalized === name ? name.toLowerCase() : name
    this.root = namespace(normalized)
    // Earlier Windows servers hashed the lowercase basename before storing files.
    if (other !== normalized && !existsSync(this.root) && existsSync(namespace(other))) this.root = namespace(other)
  }
  private directory(create = false): boolean {
    const parent = dirname(this.root), workspaceDirectory = dirname(parent)
    if (create) mkdirSync(workspaceDirectory, { recursive: true })
    if (!safeDir(workspaceDirectory)) throw new Error('附件存储目录不可用。')
    for (const directory of [parent, this.root]) {
      if (create) { try { mkdirSync(directory, { mode: 0o700 }) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e } }
      try { lstatSync(directory) } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e }
      if (!safeDir(directory)) throw new Error('附件存储目录不可用。')
    }
    return true
  }
  private path(id: string) { if (!uuid.test(id)) throw new Error('附件标识无效。'); return join(this.root, `${id}.blob`) }
  create(bytes: Uint8Array): string {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > maxTaskCommentAttachmentBytes) throw new Error('附件大小无效。')
    this.directory(true)
    const id = randomUUID(), path = this.path(id)
    const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW), 0o600)
    try { writeFileSync(fd, bytes); fsyncSync(fd) } catch (error) { try { unlinkSync(path) } catch {} throw error } finally { closeSync(fd) }
    return id
  }
  read(id: string, expectedSize: number): Uint8Array {
    try {
      if (!this.directory()) throw new Error('附件文件不可用。')
      const path = this.path(id), prior = lstatSync(path, { bigint: true })
      if (!Number.isSafeInteger(expectedSize) || !prior.isFile() || prior.isSymbolicLink() || prior.nlink !== 1n || prior.size !== BigInt(expectedSize) || prior.size < 1n || prior.size > BigInt(maxTaskCommentAttachmentBytes)) throw new Error('附件文件不可用。')
      const fd = openSync(path, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW))
      try {
        const stat = fstatSync(fd, { bigint: true })
        if (!stat.isFile() || stat.nlink !== 1n || stat.dev !== prior.dev || stat.ino !== prior.ino || stat.size !== BigInt(expectedSize)) throw new Error('附件文件不可用。')
        const data = Buffer.allocUnsafe(expectedSize + 1)
        let offset = 0
        while (offset < data.length) {
          const count = readSync(fd, data, offset, data.length - offset, null)
          if (!count) break
          offset += count
        }
        const after = fstatSync(fd, { bigint: true })
        if (offset !== expectedSize || !after.isFile() || after.nlink !== 1n || after.dev !== stat.dev || after.ino !== stat.ino || after.size !== stat.size || after.mtimeNs !== stat.mtimeNs || after.ctimeNs !== stat.ctimeNs) throw new Error('附件文件不可用。')
        return data.subarray(0, expectedSize)
      } finally { closeSync(fd) }
    } catch { throw new Error('附件文件不可用。') }
  }

  remove(id: string): void {
    if (!this.directory()) return
    const path = this.path(id)
    try { const info = lstatSync(path); if (info.isFile() && !info.isSymbolicLink() && info.nlink === 1) unlinkSync(path) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
  }
  cleanUnreferenced(referenced: Set<string>, before: number): void {
    if (!this.directory()) { this.closeCursor(); return }
    const identity = lstatSync(this.root, { bigint: true })
    if (this.cursorIdentity && (this.cursorIdentity.dev !== identity.dev || this.cursorIdentity.ino !== identity.ino)) this.closeCursor()
    if (!this.cursor) { this.cursor = opendirSync(this.root); this.cursorIdentity = { dev: identity.dev, ino: identity.ino } }
    try {
      for (let count = 0; count < 256; count++) {
        const entry = this.cursor.readSync()
        if (!entry) { this.closeCursor(); break }
        const match = /^([0-9a-f-]{36})\.blob$/i.exec(entry.name)
        if (!match || !uuid.test(match[1]) || referenced.has(match[1])) continue
        try { const path = this.path(match[1]), info = lstatSync(path); if (info.isFile() && !info.isSymbolicLink() && info.nlink === 1 && info.mtimeMs < before) unlinkSync(path) } catch { /* best effort */ }
      }
    } catch (error) { this.closeCursor(); throw error }
  }
  close(): void { this.closeCursor() }

  private closeCursor(): void {
    try { this.cursor?.closeSync() } finally { this.cursor = undefined; this.cursorIdentity = undefined }
  }
}
