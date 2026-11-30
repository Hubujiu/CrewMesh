import type { SkillSupportFile, SpaceSkillInput } from './ecosystem.js'

export const maxPackageFiles = 100
export const maxPackageBytes = 4 * 1024 * 1024
export const maxSupportFileBytes = 1024 * 1024

export function formatSkillMarkdown({ name, description, body }: Pick<SpaceSkillInput, 'name' | 'description' | 'body'>, addedById?: string, sourceUrl?: string, sourceVersion?: string): string {
  const metadata = ['---', `name: ${JSON.stringify(name.trim())}`, `description: ${JSON.stringify(description.trim())}`]
  if (addedById) metadata.push(`addedById: ${JSON.stringify(addedById)}`)
  if (sourceUrl) metadata.push(`sourceUrl: ${JSON.stringify(sourceUrl)}`)
  if (sourceVersion) metadata.push(`sourceVersion: ${JSON.stringify(sourceVersion)}`)
  return `${metadata.join('\n')}\n---\n\n${body.trim()}\n`
}

export function validatePackagePath(path: unknown): asserts path is string {
  if (typeof path !== 'string' || !path || path.length > 240 || path.includes('\\') || path.startsWith('/') || path.endsWith('/')) throw new Error('技能包含不安全的文件路径。')
  const segments = path.split('/')
  if (segments.length > 12 || segments.some(segment => !segment || segment.length > 100 || segment === '.' || segment === '..' || /[\x00-\x1f\x7f<>:"|?*]/.test(segment) || /[. ]$/.test(segment) || /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(segment))) throw new Error('技能包含不安全的文件路径。')
}

export function decodeSupportFile(file: SkillSupportFile): Buffer {
  if (!file || typeof file !== 'object') throw new Error('技能文件格式无效。')
  validatePackagePath(file.path)
  if (file.path.toLowerCase() === 'skill.md' || typeof file.content !== 'string' || !Number.isInteger(file.size) || file.size < 0 || file.size > maxSupportFileBytes || file.content.length > 2 * maxSupportFileBytes) throw new Error('技能文件格式无效或超过 1 MB。')
  let bytes: Buffer
  if (file.encoding === 'utf8') {
    bytes = Buffer.from(file.content, 'utf8')
    if (new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) !== file.content || file.content.includes('\0')) throw new Error('技能文本编码无效。')
  } else if (file.encoding === 'base64') {
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.content)) throw new Error('技能二进制编码无效。')
    bytes = Buffer.from(file.content, 'base64')
    if (bytes.toString('base64') !== file.content) throw new Error('技能二进制编码无效。')
  } else throw new Error('技能文件编码无效。')
  if (bytes.length !== file.size || bytes.length > maxSupportFileBytes) throw new Error('技能文件大小无效。')
  return bytes
}

export function validateSupportFiles(files: unknown, mainBytes: number): { path: string; bytes: Buffer }[] {
  if (!Array.isArray(files) || files.length >= maxPackageFiles) throw new Error('技能包文件过多。')
  const seen = new Set(['skill.md']); const directories = new Map<string, string>(); let total = mainBytes
  return files.map((file: SkillSupportFile) => {
    const bytes = decodeSupportFile(file); const key = file.path.normalize('NFC').toLocaleLowerCase('en-US')
    const parts = key.split('/'); const originalParts = file.path.normalize('NFC').split('/')
    if (seen.has(key) || directories.has(key)) throw new Error('技能包文件名重复或冲突。')
    for (let i = 1; i < parts.length; i++) {
      const parent = parts.slice(0, i).join('/')
      const original = originalParts.slice(0, i).join('/')
      if (seen.has(parent)) throw new Error('技能包文件与目录冲突。')
      if (directories.has(parent) && directories.get(parent) !== original) throw new Error('技能包目录名称冲突。')
      directories.set(parent, original)
    }
    seen.add(key); total += bytes.length
    if (total > maxPackageBytes) throw new Error('技能包解压后超过 4 MB。')
    return { path: file.path, bytes }
  })
}

export function encodeSupportFile(path: string, bytes: Uint8Array): SkillSupportFile {
  validatePackagePath(path)
  const buffer = Buffer.from(bytes)
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer)
    if (!text.includes('\0')) return { path, encoding: 'utf8', content: text, size: buffer.length }
  } catch { /* preserve binary bytes */ }
  return { path, encoding: 'base64', content: buffer.toString('base64'), size: buffer.length }
}
