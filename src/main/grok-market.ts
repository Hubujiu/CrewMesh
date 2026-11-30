import { createHash } from 'node:crypto'
import { maxAgentRoleTitleLength, maxAgentSkills } from '../shared/assistant'
import { maxSkillBytes, parseSkillMarkdown } from '../shared/ecosystem'
import type { SpaceSkillInput } from '../shared/ecosystem'
import type { GrokAvatar, GrokCatalog, GrokListing, GrokTemplatePreview } from '../shared/grok-market'
import { grokListingUrl } from '../shared/grok-market'
import { formatSkillMarkdown } from '../shared/skill-package'

const endpoint = 'https://api2.cursor.sh/aiserver.v1.GrokBotService/'
const assetHost = /^grok-bot-marketplace-public-assets\.s3(?:\.us-east-1)?\.amazonaws\.com$/
const slugPattern = /^[a-z0-9][a-z0-9-]{0,119}$/

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Grok Bot 市场返回了无效数据。')
  return value as Record<string, unknown>
}

function plain(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, limit) : ''
}

function singleLine(value: unknown, limit: number): string {
  return plain(value, limit).replace(/\s+/g, ' ')
}

function listingAvatar(value: unknown): GrokAvatar | undefined {
  if (!value || typeof value !== 'object') return
  const { shape, color } = value as Partial<GrokAvatar>
  const validKey = /^[a-z][a-z-]{0,31}$/
  if (typeof shape === 'string' && validKey.test(shape) && typeof color === 'string' && validKey.test(color)) {
    return { shape, color }
  }
}

function listing(raw: unknown): GrokListing {
  const item = object(raw)
  if (typeof item.slug !== 'string' || !slugPattern.test(item.slug)) throw new Error('Grok Bot 模板标识无效。')
  const categories = Array.isArray(item.categories) ? item.categories.map(category => singleLine(category, 80)).filter(Boolean) : []
  const category = singleLine(item.category, 80)
  return { slug: item.slug, name: singleLine(item.name, 160) || item.slug, description: plain(item.description, 6000),
    creator: item.creator ? singleLine(object(item.creator).name, 120) : '', categories: categories.length ? categories : category ? [category] : [],
    updatedAt: /^\d{1,16}$/.test(String(item.updatedAtMs)) ? String(item.updatedAtMs) : '',
    avatar: listingAvatar(item.defaultAvatar) }
}

async function responseJson(request: typeof fetch, url: string, init: RequestInit): Promise<unknown> {
  let response: Response
  try { response = await request(url, { ...init, signal: AbortSignal.timeout(15_000), redirect: 'error', credentials: 'omit' }) }
  catch { throw new Error('无法连接 Grok Bot 市场，请检查网络后重试。') }
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error(response.status === 404 ? 'Grok Bot 模板已下架或链接无效。' : `Grok Bot 市场请求失败（HTTP ${response.status}）。`)
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > 2_000_000) {
        await reader.cancel()
        throw new Error('Grok Bot 市场响应超过大小限制。')
      }
      chunks.push(value)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('Grok Bot 市场响应不是有效 JSON。')
    throw error
  } finally { reader.releaseLock() }
}

async function rpc(method: string, data: object, request: typeof fetch) {
  return object(await responseJson(request, endpoint + method, { method: 'POST', body: JSON.stringify(data),
    headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1' } }))
}

export async function listGrokMarket(request: typeof fetch): Promise<GrokCatalog> {
  const entries = new Map<string, GrokListing>()
  const categories = new Set<string>()
  const tokens = new Set<string>()
  let pageToken = ''
  do {
    const page = await rpc('ListPublicGrokBotMarketplaceListings', pageToken ? { pageToken } : {}, request)
    if (!Array.isArray(page.listings)) throw new Error('Grok Bot 市场目录格式无效。')
    for (const value of Array.isArray(page.allCategoriesOrder) ? page.allCategoriesOrder : []) {
      const name = singleLine(value, 80)
      if (name) categories.add(name)
    }
    for (const value of [...(Array.isArray(page.featuredListings) ? page.featuredListings : []), ...page.listings]) {
      const item = listing(value)
      entries.set(item.slug, item)
      for (const name of item.categories) categories.add(name)
    }
    pageToken = typeof page.nextPageToken === 'string' ? page.nextPageToken : ''
    if (pageToken && (tokens.has(pageToken) || tokens.size >= 40 || pageToken.length > 2048)) throw new Error('Grok Bot 市场分页响应无效。')
    tokens.add(pageToken)
  } while (pageToken)
  return { listings: [...entries.values()], categories: [...categories] }
}

export async function previewGrokMarket(slug: string, accountId: string, request: typeof fetch): Promise<GrokTemplatePreview> {
  if (typeof slug !== 'string' || !slugPattern.test(slug)) throw new Error('Grok Bot 模板标识无效。')
  const reply = await rpc('GetPublicGrokBotMarketplaceListing', { slug }, request)
  const entry = listing(reply.listing)
  const asset = typeof reply.templateGetUrl === 'string' && URL.canParse(reply.templateGetUrl) ? new URL(reply.templateGetUrl) : undefined
  if (entry.slug !== slug || !asset || asset.protocol !== 'https:' || !assetHost.test(asset.hostname) || asset.port || asset.username || asset.password) {
    throw new Error('Grok Bot 模板包下载地址无效。')
  }
  const recipe = object(await responseJson(request, asset.href, {}))
  const profile = object(recipe.profile)
  const memory = Array.isArray(recipe.memory) ? recipe.memory.map(object) : []
  const explicitInstructions = plain(profile.instructions, 24_001)
  const profileDescription = plain(profile.description, 24_001)
  const profileRules = memory.filter(item => item.kind === 'profile').map(item => plain(item.content, 24_001))
  const background = memory.filter(item => item.kind !== 'profile').map(item => plain(item.content, 24_001)).filter(Boolean)
  const instructions = [...new Set([
    explicitInstructions,
    profileDescription !== entry.description || (!explicitInstructions && !profileRules.some(Boolean)) ? profileDescription : '',
    ...profileRules,
    background.length ? `模板背景\n${background.join('\n\n')}` : '',
  ].filter(Boolean))].join('\n\n')
  if (instructions.length > 24_000) throw new Error('Grok Bot 的人设指令超过 CrewMesh 的 24,000 字符限制。')
  const version = createHash('sha256').update(JSON.stringify(recipe)).digest('hex')
  const skills: SpaceSkillInput[] = []
  const seenSkills = new Set<string>()
  const omittedSkills: string[] = []
  for (const value of Array.isArray(recipe.skills) ? recipe.skills : []) {
    const item = object(value)
    const name = singleLine(item.name, 80)
    const source = typeof item.content === 'string' ? item.content : ''
    try {
      const parsed = parseSkillMarkdown(source)
      const input = { ...parsed, name: name || singleLine(parsed.name, 80), description: singleLine(item.description || parsed.description, 240) }
      const key = JSON.stringify(input)
      if (seenSkills.has(key)) continue
      seenSkills.add(key)
      if (!input.name || !input.body || skills.length >= maxAgentSkills || Buffer.byteLength(formatSkillMarkdown(input, accountId, grokListingUrl(slug), version)) > maxSkillBytes) {
        omittedSkills.push(input.name || '未命名技能')
      } else skills.push(input)
    } catch { omittedSkills.push(name || '未命名技能') }
  }
  const routines = (Array.isArray(recipe.routines) ? recipe.routines : []).map(value => {
    const item = object(value)
    return { name: singleLine(item.name, 120), content: plain(item.content, 24_000) }
  })
  const plugins = (Array.isArray(recipe.plugins) ? recipe.plugins : []).map(value => singleLine(object(value).name, 120)).filter(Boolean)
  const description = plain(profile.description || entry.description, 240)
  const template = { id: `grok-${slug}-${version}`, name: singleLine(profile.name || entry.name, 48), role: singleLine(profile.title, maxAgentRoleTitleLength),
    description, category: entry.categories[0] || 'Grok Bot', avatar: 'bot' as const, instructions, skillIds: [] }
  return { listing: entry, template, version, skills, routines, plugins, omittedSkills }
}
