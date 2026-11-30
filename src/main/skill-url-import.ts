import { maxSkillBytes, parseSkillMarkdown } from '../shared/ecosystem'
import type { SpaceSkillInput } from '../shared/ecosystem'
import { validateSupportFiles } from '../shared/skill-package'

export type SkillUrlPreview = SpaceSkillInput & { sourceUrl: string; additionalFiles: number; descriptionTruncated?: boolean }
const maxResponseBytes = 1024 * 1024
const maxFiles = 100

// The upstream Skills CLI uses this snapshot route:
// https://github.com/vercel-labs/skills/blob/main/src/blob.ts
export async function previewSkillUrl(url: unknown, request: typeof fetch = fetch): Promise<SkillUrlPreview> {
  if (typeof url !== 'string' || url.length > 512) throw new Error('请输入有效的 Skills.sh 技能链接。')
  let source: URL
  try { source = new URL(url) } catch { throw new Error('请输入有效的 Skills.sh 技能链接。') }
  if (source.protocol !== 'https:' || !['skills.sh', 'www.skills.sh'].includes(source.hostname) || source.username || source.password || source.port || source.search || source.hash) throw new Error('仅支持 Skills.sh 的公开技能页面链接。')
  const parts = source.pathname.split('/').filter(Boolean)
  if (parts.length !== 3 || source.pathname !== `/${parts.join('/')}` || parts.some(part => !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(part) || part === '.' || part === '..')) throw new Error('链接格式应为 https://skills.sh/作者/仓库/技能。')
  const sourceUrl = `https://skills.sh/${parts.join('/')}`
  const endpoint = `https://skills.sh/api/download/${parts.map(encodeURIComponent).join('/')}`
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await request(endpoint, { method: 'GET', redirect: 'error', signal: controller.signal, headers: { Accept: 'application/json' } })
    if (!response.ok) throw new Error(`Skills.sh 请求失败（HTTP ${response.status}），请检查链接或稍后重试。`)
    if (!response.body || Number(response.headers.get('content-length')) > maxResponseBytes) throw new Error('Skills.sh 响应为空或超过 1 MB。')
    const chunks: Uint8Array[] = []; let size = 0; const reader = response.body.getReader()
    try {
      while (true) {
        const { done, value } = await reader.read(); if (done) break
        size += value.byteLength
        if (size > maxResponseBytes) { await reader.cancel(); throw new Error('Skills.sh 响应超过 1 MB。') }
        chunks.push(value)
      }
    } finally { reader.releaseLock() }
    const bytes = new Uint8Array(size); let offset = 0
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
    let data: unknown
    try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
    catch { throw new Error('Skills.sh 响应不是有效 UTF-8 JSON。') }
    if (!data || typeof data !== 'object' || !('files' in data) || !Array.isArray(data.files) || !data.files.length || data.files.length > maxFiles) throw new Error('Skills.sh 快照为空或文件过多。')
    if (data.files.some(file => !file || typeof file !== 'object' || typeof file.path !== 'string' || typeof file.contents !== 'string')) throw new Error('Skills.sh 快照格式无效。')
    const matches = data.files.filter(file => file.path === 'SKILL.md')
    if (matches.length !== 1) throw new Error('技能快照必须包含且仅包含一个根目录 SKILL.md。')
    const content: string = matches[0].contents
    if (Buffer.byteLength(content, 'utf8') > maxSkillBytes || !content.trim()) throw new Error('SKILL.md 为空或超过 16 KB。')
    const supportFiles = data.files.filter(file => file !== matches[0]).map(file => ({ path: file.path, encoding: 'utf8' as const, content: file.contents, size: Buffer.byteLength(file.contents, 'utf8') }))
    validateSupportFiles(supportFiles, Buffer.byteLength(content, 'utf8'))
    const parsed = parseSkillMarkdown(content)
    if (!parsed.name.trim() || parsed.name.length > 80 || /[\r\n\0]/.test(parsed.name) || /[\r\n\0]/.test(parsed.description) || !parsed.body.trim()) throw new Error('技能名称、简介或正文不符合本机技能库要求。')
    const originalDescription = parsed.description.trim()
    const descriptionTruncated = originalDescription.length > 240
    const shortDescription = descriptionTruncated ? `${originalDescription.slice(0, 239).replace(/[\uD800-\uDBFF]$/, '')}…` : originalDescription
    return { name: parsed.name.trim(), description: shortDescription, body: parsed.body.trim(), sourceUrl, additionalFiles: supportFiles.length, supportFiles, ...(descriptionTruncated ? { descriptionTruncated: true } : {}) }
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Skills.sh 请求超时，请重试。')
    if (error instanceof TypeError) throw new Error('无法连接 Skills.sh 或请求发生重定向。')
    throw error
  } finally { clearTimeout(timer) }
}
