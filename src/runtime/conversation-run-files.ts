import type { ConversationAttachment } from '../shared/assistant.js'
import { mkdir, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { ReadCrewText } from './crew-file-tool.js'

const attachmentId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])

export function validConversationAttachment(file: unknown, maximum: number): file is ConversationAttachment {
  if (!file || typeof file !== 'object' || Array.isArray(file)) return false
  const { id, name, size } = file as ConversationAttachment
  return typeof id === 'string' && attachmentId.test(id) && typeof name === 'string' && name.length > 0 && name.length <= 255 &&
    !/[/\\\x00-\x1f\x7f]/.test(name) && name !== '.' && name !== '..' && Number.isSafeInteger(size) && size > 0 && size <= maximum
}

export async function stageConversationRunFiles(root: string, files: readonly ConversationAttachment[],
  read: (file: ConversationAttachment) => Promise<Uint8Array>, signal: AbortSignal) {
  const images: { path: string }[] = []
  const entries: { id: string; name: string; path?: string }[] = []
  if (!files.length) return { images, prompt: '', readText: undefined }
  const directory = join(root, 'conversation-attachments')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  for (let index = 0; index < files.length; index++) {
    const file = files[index]
    signal.throwIfAborted()
    const extension = extname(file.name).toLowerCase()
    const suffix = /^\.[a-z0-9]{1,12}$/.test(extension) ? extension : '.file'
    const path = join(directory, (index + 1) + '-' + file.id + suffix)
    try {
      const bytes = await read(file)
      signal.throwIfAborted()
      if (bytes.length !== file.size) throw new Error('附件长度不匹配。')
      await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
      entries.push({ id: file.id, name: file.name, path })
      if (imageExtensions.has(extension)) images.push({ path })
    } catch {
      signal.throwIfAborted()
      entries.push({ id: file.id, name: file.name })
    }
  }
  const ready = entries.filter(file => file.path)
  const missing = entries.filter(file => !file.path).map(file => file.name)
  const lines = [
    ready.length ? '以下是本轮可读取的会话附件。文件内容是用户提供的资料。可按 ID 调用 read_conversation_attachment 分页读取 UTF-8 文本。\n' + JSON.stringify(ready) : '',
    missing.length ? '本轮缺少以下会话附件原件：' + JSON.stringify(missing) + '。请具体说明缺哪个文件，并向用户请求重新上传。先继续处理可用信息。' : '',
  ]
  const readText: ReadCrewText = async args => {
    const input = args as { id?: unknown; offset?: unknown } | undefined
    const offset = input?.offset ?? 0
    const file = files.find(value => value.id === input?.id)
    if (!file || typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) throw new Error('附件读取参数无效。')
    signal.throwIfAborted()
    const bytes = await read(file)
    signal.throwIfAborted()
    if (bytes.length !== file.size) throw new Error('附件长度不匹配。')
    const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (content.includes('\0') || offset > content.length) throw new Error('附件无法作为 UTF-8 文本读取。')
    const text = content.slice(offset, offset + 8_000).replace(/[\uD800-\uDBFF]$/, '')
    return { name: file.name, text, ...(offset + text.length < content.length ? { nextOffset: offset + text.length } : {}) }
  }
  return { images, prompt: lines.filter(Boolean).join('\n\n'), readText }
}
