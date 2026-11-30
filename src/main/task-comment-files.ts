import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, rename, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { maxTaskCommentAttachmentBytes } from '../shared/project'

export async function readTaskCommentFile(path: string, maximumBytes = maxTaskCommentAttachmentBytes): Promise<Buffer> {
  const before = await lstat(path, { bigint: true })
  if (!before.isFile() || before.isSymbolicLink() || before.size < 1n || before.size > BigInt(maximumBytes)) {
    throw new Error('请选择不超过 5 MiB 的非空文件。')
  }
  const file = await open(path, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK))
  try {
    const info = await file.stat({ bigint: true })
    if (!info.isFile() || info.dev !== before.dev || info.ino !== before.ino || info.size !== before.size || info.mtimeNs !== before.mtimeNs) {
      throw new Error('文件已变化，请重新选择。')
    }
    const size = Number(info.size)
    const content = Buffer.alloc(size + 1)
    let offset = 0
    while (offset < content.length) {
      const { bytesRead } = await file.read(content, offset, content.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    const after = await file.stat({ bigint: true })
    if (offset !== size || after.size !== info.size || after.mtimeNs !== info.mtimeNs) throw new Error('文件已变化，请重新选择。')
    return content.subarray(0, offset)
  } finally {
    await file.close()
  }
}

export function commentAttachmentDownloadName(name: string): string {
  const safe = name.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_').trim().replace(/[. ]+$/, '')
  if (!safe) return 'attachment'
  return /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(safe) ? `attachment-${safe}` : safe
}

export async function saveTaskCommentFile(destination: string, bytes: Uint8Array, checkContext: () => void | Promise<void>) {
  const pending = join(dirname(destination), `.crewmesh-attachment-${randomUUID()}.tmp`)
  const file = await open(pending, 'wx', 0o600)
  try {
    try {
      await file.writeFile(bytes)
      await file.sync()
    } finally { await file.close() }
    await checkContext()
    await rename(pending, destination)
  } finally {
    await unlink(pending).catch(() => undefined)
  }
}
