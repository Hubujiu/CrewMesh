import type { SkillHubCategory, SkillHubEntry, SkillHubPage, SkillHubQuery, SpaceSkillInput } from '../shared/ecosystem'
import { parseSkillArchive, maxSkillArchiveBytes } from './skill-archive'

const api = 'https://api.skillhub.cn'
// Tencent's documented public API currently permits anonymous requests. The download
// endpoint returns a version-specific COS redirect; never follow it without validation.
const objectHost = 'skillhub-1388575217.cos.accelerate.myqcloud.com'
const pageSize = 20
const sorts = new Set(['score', 'downloads', 'stars', 'installs', 'updated_at'])
const slugPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/
const versionPattern = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('SkillHub 响应格式无效。')
  return value as Record<string, unknown>
}
function field(value: unknown, max: number, allowEmpty = false): string {
  if (typeof value !== 'string' || value.length > max || /[\x00-\x1f\x7f]/.test(value) || (!allowEmpty && !value.trim())) throw new Error('SkillHub 返回了无效字段。')
  return value
}
function count(value: unknown): number | undefined {
  if (value === undefined || value === null) return
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('SkillHub 统计无效。')
  return value
}
function identity(slug: unknown, version?: unknown) {
  if (typeof slug !== 'string' || !slugPattern.test(slug) || slug === '.' || slug === '..') throw new Error('SkillHub 技能标识无效。')
  if (version !== undefined && (typeof version !== 'string' || version.length > 80 || !versionPattern.test(version))) throw new Error('SkillHub 版本无效。')
}
function skillIcon(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 1024 || !URL.canParse(value)) return
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.search || url.hash) return
  const directory = url.hostname === objectHost ? '/skill-icons/' : url.hostname === 'cloudcache.tencent-cloud.com'
    ? '/qcloud/ui/static/other_external_resource/' : undefined
  if (directory && url.pathname.startsWith(directory) && /\.(png|jpe?g|webp)$/i.test(url.pathname)) return url.href
}
function entry(value: unknown): SkillHubEntry {
  const item = record(value); identity(item.slug)
  const version = field(item.version, 80)
  const publisherHandle = typeof item.ownerName === 'string' ? item.ownerName.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 160) || undefined : undefined
  const publisherName = item.publisher && typeof item.publisher === 'object' && 'name' in item.publisher ? item.publisher.name : undefined
  const publisher = typeof publisherName === 'string' ? publisherName.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 160) || publisherHandle : publisherHandle
  const description = item.description_zh || item.description || ''
  if (typeof description !== 'string') throw new Error('SkillHub 简介无效。')
  const name = typeof item.name === 'string' ? item.name.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 200) : ''
  return { slug: item.slug as string, name: name || item.slug as string, description: description.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').slice(0, 12000),
    iconUrl: skillIcon(item.iconUrl), category: field(item.category || '', 120, true), version, publisher, publisherHandle,
    downloads: count(item.downloads), stars: count(item.stars), installs: count(item.installs) }
}
async function bytes(response: Response, limit: number): Promise<Uint8Array> {
  const length = response.headers.get('content-length')
  if (!response.body || length && (!/^\d+$/.test(length) || Number(length) > limit)) { await response.body?.cancel().catch(() => undefined); throw new Error('SkillHub 响应为空或超过限制。') }
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0
  try {
    while (true) { const next = await reader.read(); if (next.done) break; size += next.value.length
      if (size > limit) { await reader.cancel(); throw new Error('SkillHub 响应超过限制。') }; chunks.push(next.value) }
  } catch (error) {
    if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) throw new Error('连接 SkillHub 超时，请稍后重试。')
    if (error instanceof TypeError) throw new Error('SkillHub 连接中断，请检查网络后重试。')
    throw error
  } finally { reader.releaseLock() }
  const output = new Uint8Array(size); let offset = 0
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length }
  return output
}
async function json(response: Response): Promise<unknown> {
  if (!response.ok) { await response.body?.cancel().catch(() => undefined); throw new Error(`SkillHub 请求失败（HTTP ${response.status}）。`) }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await bytes(response, 1024 * 1024))) }
  catch (error) { if (error instanceof SyntaxError || error instanceof TypeError) throw new Error('SkillHub 响应不是有效 JSON。'); throw error }
}
async function get(path: string, request: typeof fetch, signal: AbortSignal, redirect: 'error' | 'manual' = 'error'): Promise<Response> {
  return send(request, api + path, { method: 'GET', redirect, signal, headers: { Accept: 'application/json' } })
}
async function send(request: typeof fetch, url: string, options: RequestInit): Promise<Response> {
  try { return await request(url, { ...options, credentials: 'omit' }) }
  catch { if (options.signal?.aborted) throw new Error('连接 SkillHub 超时，请稍后重试。'); throw new Error('无法连接 SkillHub，请检查网络后重试。') }
}
export async function listSkillHub(query: SkillHubQuery, request: typeof fetch = fetch): Promise<SkillHubPage> {
  if (!query || typeof query.search !== 'string' || query.search.length > 200 || /[\x00-\x1f\x7f]/.test(query.search) ||
      typeof query.category !== 'string' || (query.category && !slugPattern.test(query.category)) || !sorts.has(query.sort) ||
      !Number.isSafeInteger(query.page) || query.page < 1) throw new Error('SkillHub 搜索条件无效。')
  const params = new URLSearchParams({ page: String(query.page), pageSize: String(pageSize), sortBy: query.sort, order: 'desc' })
  if (query.search.trim()) params.set('keyword', query.search.trim())
  if (query.category) params.set('category', query.category)
  const data = record(await json(await get(`/api/skills?${params}`, request, AbortSignal.timeout(15000))))
  const content = record(data.data)
  if (data.code !== 0 || !Array.isArray(content.skills) || content.skills.length > pageSize) throw new Error('SkillHub 列表格式无效。')
  const total = count(content.total)
  if (total === undefined) throw new Error('SkillHub 列表总数无效。')
  // A malformed upstream item must not hide the rest of the page. The reported
  // total remains SkillHub's total; some entries may be unavailable locally.
  return { entries: content.skills.flatMap(value => { try { return [entry(value)] } catch { return [] } }), total, page: query.page, pageSize }
}
export async function skillHubCategories(request: typeof fetch = fetch): Promise<SkillHubCategory[]> {
  const data = record(await json(await get('/api/v1/categories', request, AbortSignal.timeout(15000))))
  if (!Array.isArray(data.items) || data.items.length > 100) throw new Error('SkillHub 分类格式无效。')
  return data.items.map(value => { const item = record(value); const id = field(item.key, 120); if (!slugPattern.test(id)) throw new Error('SkillHub 分类标识无效。'); return { id, name: field(item.name, 120) } })
}
export async function previewSkillHub(slug: string, version: string, request: typeof fetch = fetch, probe?: (url: string, signal: AbortSignal) => Promise<Response>, publisherHandle?: string): Promise<{ entry: SkillHubEntry; input: SpaceSkillInput }> {
  identity(slug, version)
  if (publisherHandle !== undefined) field(publisherHandle, 160)
  const signal = AbortSignal.timeout(30000)
  const detail = record(await json(await get(`/api/v1/skills/${encodeURIComponent(slug)}`, request, signal)))
  const skill = record(detail.skill), latest = record(detail.latestVersion), owner = detail.owner == null ? {} : record(detail.owner), stats = skill.stats == null ? {} : record(skill.stats)
  if (publisherHandle && owner.handle !== publisherHandle) throw new Error('SkillHub 的同名条目无法通过公开接口确认发布者。请选择其他条目。')
  if (skill.slug !== slug || latest.version !== version) throw new Error('SkillHub 版本已变更，请刷新后重试。')
  const info = entry({ slug, version, name: skill.displayName, description: skill.summary, description_zh: skill.summary_zh,
    category: skill.category, ownerName: owner.displayName || owner.handle, downloads: stats.downloads, stars: stats.stars, installs: stats.installs })
  info.publisherHandle = typeof owner.handle === 'string' ? field(owner.handle, 160) : undefined
  const params = new URLSearchParams({ slug, version })
  const path = `/api/v1/download?${params}`
  const response = probe ? await send(() => probe(api + path, signal), api + path, { signal }) : await get(path, request, signal, 'manual')
  if (response.status !== 302) { await response.body?.cancel().catch(() => undefined); throw new Error(`SkillHub 下载请求失败（HTTP ${response.status}）。`) }
  let location: URL
  try { location = new URL(response.headers.get('location') ?? '') } catch { await response.body?.cancel().catch(() => undefined); throw new Error('SkillHub 下载地址无效。') }
  await response.body?.cancel().catch(() => undefined)
  const segments = location.pathname.split('/').filter(Boolean).map(part => decodeURIComponent(part))
  if (location.protocol !== 'https:' || location.hostname !== objectHost || location.port || location.username || location.password || location.search || location.hash ||
      segments[0] !== 'skills' || segments.at(-2) !== slug || segments.at(-1) !== `${version}.zip` ||
      !(segments.length === 3 || segments.length === 4 && /^\d+$/.test(segments[1]))) throw new Error('SkillHub 下载地址不匹配所选版本。')
  const archive = await send(request, location.href, { method: 'GET', redirect: 'error', signal, headers: { Accept: 'application/zip' } })
  if (!archive.ok) { await archive.body?.cancel().catch(() => undefined); throw new Error(`SkillHub 下载失败（HTTP ${archive.status}）。`) }
  const input = await parseSkillArchive(await bytes(archive, maxSkillArchiveBytes))
  if (!input.name.trim() || input.name.length > 80 || !input.body.trim() || input.description.length > 240) throw new Error('SkillHub 技能内容超出本机技能库限制。')
  return { entry: info, input }
}
