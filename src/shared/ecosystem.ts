import type { AgentSkill } from './assistant.js'

export const maxSkillBytes = 16 * 1024

export function spaceSkillNameKey(name: string) {
  return name.trim().normalize('NFKC').toLocaleLowerCase('en-US')
}

export function isValidSkillSourceUrl(value: unknown): value is string {
  return typeof value === 'string' && /^https:\/\/skills\.sh\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(value)
}

export interface SkillSupportFile { path: string; encoding: 'utf8' | 'base64'; content: string; size: number }

export interface SpaceSkillInput {
  sourceUrl?: string
  supportFiles?: SkillSupportFile[]
  id?: string
  name: string
  description: string
  body: string
  argumentHint?: string
  userInvocable?: boolean
}

export interface SpaceSkill extends AgentSkill {
  libraryId: string
  source: 'library' | 'market'
  addedById?: string
  sourceUrl?: string
  sourceVersion?: string
  fileCount?: number
}

export interface SpaceSkillDetail extends SpaceSkill {
  body: string
  supportFiles?: SkillSupportFile[]
}

export interface SkillPackageRevision {
  fileCount: number
  revision: string
}

export interface MarketSkillState {
  catalog: SkillPackageRevision
  installed?: SkillPackageRevision & { libraryId: string; path: string; sourceVersion?: string }
}

export type SkillHubSort = 'score' | 'downloads' | 'stars' | 'installs' | 'updated_at'
export interface SkillHubQuery { search: string; category: string; sort: SkillHubSort; page: number }
export interface SkillHubCategory { id: string; name: string }
export interface SkillHubEntry {
  iconUrl?: string
  slug: string
  name: string
  description: string
  category: string
  publisher?: string
  publisherHandle?: string
  version: string
  downloads?: number
  stars?: number
  installs?: number
}
export interface SkillHubPage { entries: SkillHubEntry[]; total: number; page: number; pageSize: number }
export interface SkillHubPreview { previewId: string; entry: SkillHubEntry; input: SpaceSkillInput }
export type MarketSkillReference = { provider: 'skillhub'; previewId: string }

export function skillHubSourceUrl(slug: string) {
  return `https://skillhub.cn/skills/${encodeURIComponent(slug)}`
}

export function isSkillHubSourceUrl(value: unknown): value is string {
  return typeof value === 'string' && /^https:\/\/skillhub\.cn\/skills\/[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(value)
}

export interface ConnectorDefinition {
  id: string
  name: string
  category: string
  description: string
  examples: readonly string[]
  documentation: string
  endpoint: string
  tokenVariable: string
}

export interface ConnectorSetup {
  tokenVariable: string
  configured: boolean
}

export const connectorCatalog: readonly ConnectorDefinition[] = [
  {
    id: 'crewmesh-github',
    name: 'GitHub',
    category: '代码仓库',
    description: '授权 Agent 读取指定仓库的代码、Issue 和 Pull Request。',
    examples: ['总结这个仓库最近还有哪些未解决的 Issue。', '阅读指定 Pull Request 的差异并整理变更要点。'],
    documentation: 'https://github.com/github/github-mcp-server/blob/main/docs/installation-guides/install-codex.md',
    endpoint: 'https://api.githubcopilot.com/mcp/readonly',
    tokenVariable: 'CREWMESH_GITHUB_TOKEN',
  },
  {
    id: 'crewmesh-notion', name: 'Notion', category: '办公协作',
    description: '授权 Agent 只读搜索已共享页面与数据源，并读取页面和内容块。',
    examples: ['搜索已共享的项目页面。', '读取指定页面内容并总结。'],
    documentation: 'https://developers.notion.com/guides/get-started/create-a-connection',
    endpoint: 'https://api.notion.com/v1/search', tokenVariable: 'CREWMESH_NOTION_TOKEN',
  },
]

export function findConnector(id: string): ConnectorDefinition | undefined {
  return connectorCatalog.find(item => item.id === id)
}

// Read the common single-line YAML front matter without interpreting arbitrary YAML tags or objects.
export function parseSkillMarkdown(source: string): SpaceSkillInput {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  if (text.includes('\0')) throw new Error('技能文件包含无效字符。')
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)
  if (!match) return { name: '', description: '', body: text.trim() }
  const fields: Record<string, string> = Object.create(null)
  for (const line of match[1].split('\n')) {
    const field = /^(name|description|argument-hint|argumentHint|user-invocable|userInvocable):\s*(.*?)\s*$/.exec(line)
    if (!field) continue
    const key = field[1] === 'argumentHint' ? 'argument-hint' : field[1] === 'userInvocable' ? 'user-invocable' : field[1]
    if (Object.hasOwn(fields, key)) throw new Error('技能元数据包含重复字段。')
    let value = field[2]
    if (value.startsWith('"')) {
      try { value = JSON.parse(value) } catch { throw new Error('技能元数据格式无效。') }
    } else if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1).replace(/''/g, "'")
    if (typeof value !== 'string' || /[\r\n\0]/.test(value)) throw new Error('技能元数据格式无效。')
    fields[key] = value
  }
  const argumentHint = fields['argument-hint']?.trim().slice(0, 120) || undefined
  const invocableRaw = fields['user-invocable']?.trim().toLowerCase()
  const userInvocable = invocableRaw === 'false' ? false : invocableRaw === 'true' ? true : undefined
  return {
    name: fields.name ?? '',
    description: fields.description ?? '',
    body: text.slice(match[0].length).trim(),
    ...(argumentHint ? { argumentHint } : {}),
    ...(userInvocable !== undefined ? { userInvocable } : {}),
  }
}
