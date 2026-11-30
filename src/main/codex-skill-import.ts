import { parseSkillMarkdown, maxSkillBytes } from '../shared/ecosystem'
import type { SpaceSkillInput } from '../shared/ecosystem'
import { constants } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { encodeSupportFile, formatSkillMarkdown, maxPackageBytes, maxPackageFiles, maxSupportFileBytes, validatePackagePath, validateSupportFiles } from '../shared/skill-package'

/** Snapshot only the selected skill directory; assets are data and are never executed. */
export async function readCodexSkillPackage(path: string, addedById?: string, options?: { metadataOnly?: boolean; requireName?: boolean }): Promise<SpaceSkillInput> {
  if (!isAbsolute(path) || basename(path).toUpperCase() !== 'SKILL.MD') throw new Error('请选择有效的 SKILL.md 文件。')
  const root = dirname(path)
  const rootInfo = await lstat(root)
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error('技能目录不能是链接。')
  const canonicalRoot = await realpath(root)
  const canonicalInfo = await lstat(canonicalRoot)
  if (!canonicalInfo.isDirectory() || canonicalInfo.dev !== rootInfo.dev || canonicalInfo.ino !== rootInfo.ino) {
    throw new Error('技能目录已变化，请重试。')
  }
  let total = 0
  let visited = 0
  const supportFiles: NonNullable<SpaceSkillInput['supportFiles']> = []
  async function readFile(relativePath: string, maximum: number): Promise<Buffer> {
    const target = join(canonicalRoot, ...relativePath.split('/'))
    const stat = await lstat(target)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maximum) throw new Error('技能文件不可用或超过大小限制。')
    const resolved = await realpath(target)
    if (relative(target, resolved)) throw new Error('技能文件超出所选目录。')
    const flags = constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const handle = await open(resolved, flags)
    try {
      const opened = await handle.stat()
      if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size !== stat.size) throw new Error('技能文件已变化，请重试。')
      if (relative(target, await realpath(target))) throw new Error('技能文件已变化，请重试。')
      const bytes = Buffer.alloc(opened.size + 1)
      let offset = 0
      while (offset < bytes.length) {
        const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
        if (!bytesRead) break
        offset += bytesRead
      }
      const after = await handle.stat()
      if (offset !== opened.size || after.size !== opened.size || after.mtimeMs !== opened.mtimeMs || relative(target, await realpath(target))) {
        throw new Error('技能文件已变化，请重试。')
      }
      total += offset
      if (total > maxPackageBytes) throw new Error('技能包解压后超过 4 MB。')
      return bytes.subarray(0, offset)
    } finally { await handle.close() }
  }
  const main = await readFile(basename(path), maxSkillBytes)
  const content = new TextDecoder('utf-8', { fatal: true }).decode(main)
  const result = codexSkillInput(content, options?.requireName ? '' : basename(root), addedById)
  if (options?.metadataOnly) return result
  const stack = ['']
  while (stack.length) {
    const folder = stack.pop()!
    const directory = join(canonicalRoot, ...folder.split('/').filter(Boolean))
    const info = await lstat(directory)
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('技能目录已变化，请重试。')
    if (relative(directory, await realpath(directory))) throw new Error('技能目录超出所选范围。')
    for await (const entry of await opendir(directory)) {
      if (++visited > maxPackageFiles * 12) throw new Error('技能目录文件过多。')
      const name = folder ? `${folder}/${entry.name}` : entry.name
      const mainFile = process.platform === 'win32' ? entry.name.toUpperCase() === basename(path).toUpperCase() : entry.name === basename(path)
      if (!folder && mainFile) continue
      const child = join(directory, entry.name)
      const info = await lstat(child)
      if (info.isSymbolicLink()) continue
      validatePackagePath(name)
      if (info.isDirectory()) stack.push(name)
      else if (info.isFile()) {
        if (supportFiles.length >= maxPackageFiles - 1) throw new Error('技能包文件过多。')
        supportFiles.push(encodeSupportFile(name, await readFile(name, maxSupportFileBytes)))
      } else throw new Error('技能目录包含不支持的文件。')
    }
  }
  validateSupportFiles(supportFiles, Buffer.byteLength(formatSkillMarkdown(result, addedById), 'utf8'))
  supportFiles.sort((a, b) => a.path.localeCompare(b.path))
  return { ...result, supportFiles }
}

export function codexSkillInput(content: string, fallbackName: string, addedById?: string): SpaceSkillInput {
  const parsed = parseSkillMarkdown(content)
  const name = (parsed.name || fallbackName).trim()
  const description = parsed.description.trim()
  const body = parsed.body.trim()
  if (!name || name.length > 80 || /[\r\n\0]/.test(name) || description.length > 240 || /[\r\n\0]/.test(description) || !body || body.includes('\0')) throw new Error('Codex 技能元数据或正文无效。')
  const input = { name, description, body }
  if (Buffer.byteLength(formatSkillMarkdown(input, addedById), 'utf8') > maxSkillBytes) throw new Error('导入后的技能超过 16 KB。')
  return input
}
