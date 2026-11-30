export type SlashCommandOrigin = 'crewmesh' | 'session' | 'skill' | 'mcp' | 'harness'
export type SlashCommandGroup = 'recent' | 'session' | 'skill' | 'mcp' | 'workspace' | 'runtime'
export type SlashCommandMode = 'action' | 'chip'

export type SlashCommandIcon =
  | 'task'
  | 'agent'
  | 'space'
  | 'crew'
  | 'epic'
  | 'doc'
  | 'invite'
  | 'dm'
  | 'channel'
  | 'clear'
  | 'compact'
  | 'bind-task'
  | 'to-task'
  | 'task-draft'
  | 'export'
  | 'share'
  | 'copy'
  | 'model'
  | 'runtime'
  | 'permissions'
  | 'cwd'
  | 'settings'
  | 'search'
  | 'reply'
  | 'skill'
  | 'mcp'
  | 'harness'
  | 'command'

export interface SlashCommandArgument {
  name: string
  description?: string
  required?: boolean
}

export type SlashCommandExecution =
  | { kind: 'host-action'; actionId: string }
  | { kind: 'skill'; skillName: string; path?: string; source?: string }
  | { kind: 'mcp-prompt'; server: string; prompt: string; arguments?: readonly SlashCommandArgument[] }
  | { kind: 'harness-native'; runtimeId: string; command: string; mode: 'rpc' | 'passthrough' }

export interface SlashCommandItem {
  id: string
  name: string
  aliases?: readonly string[]
  description: string
  argumentHint?: string
  origin: SlashCommandOrigin
  originLabel: string
  group: Exclude<SlashCommandGroup, 'recent'>
  mode: SlashCommandMode
  icon: SlashCommandIcon
  keywords?: readonly string[]
  execution: SlashCommandExecution
}

export interface SlashQueryMatch {
  start: number
  end: number
  query: string
}

export interface SlashCommandSection {
  group: SlashCommandGroup
  items: SlashCommandItem[]
}

const whitespacePattern = /\s/
const groupOrder: readonly Exclude<SlashCommandGroup, 'recent'>[] = ['session', 'skill', 'mcp', 'workspace', 'runtime']
const originPriority: Record<SlashCommandOrigin, number> = {
  session: 0,
  crewmesh: 1,
  harness: 2,
  skill: 3,
  mcp: 4,
}

/**
 * Detect an active slash command token right before the caret.
 * Triggers only when `/` starts the text or immediately follows whitespace,
 * and contains no whitespace or second `/` between `/` and caret (avoiding file paths & URLs).
 */
export function detectSlashQuery(text: string, caret: number): SlashQueryMatch | null {
  if (caret <= 0 || caret > text.length) return null
  const prefix = text.slice(0, caret)
  const slashIndex = prefix.lastIndexOf('/')
  if (slashIndex < 0) return null
  if (slashIndex > 0 && !whitespacePattern.test(prefix[slashIndex - 1])) return null
  const query = prefix.slice(slashIndex + 1)
  if (/[\s/]/.test(query)) return null
  return { start: slashIndex, end: caret, query }
}

/**
 * Remove the active slash token from the draft and return the cleaned text and next caret position.
 */
export function stripSlashToken(text: string, match: SlashQueryMatch): { text: string; caret: number } {
  const before = text.slice(0, match.start)
  const after = text.slice(match.end)
  const trimmedAfter = before.length === 0 ? after.replace(/^\s+/, '') : after
  const combined = `${before}${trimmedAfter}`
  return { text: combined, caret: before.length }
}

function normalize(value: string): string {
  return value.trim().toLowerCase()
}

/**
 * Deduplicate slash commands across sources.
 * Higher-priority origins keep bare names; colliding skill/mcp commands receive namespaced names.
 */
export function dedupeSlashCommands(items: readonly SlashCommandItem[]): SlashCommandItem[] {
  const ordered = [...items].sort((left, right) => originPriority[left.origin] - originPriority[right.origin])
  const seenNames = new Set<string>()
  const seenIds = new Set<string>()
  const result: SlashCommandItem[] = []
  for (const item of ordered) {
    if (seenIds.has(item.id)) continue
    seenIds.add(item.id)
    const key = normalize(item.name)
    if (!seenNames.has(key)) {
      seenNames.add(key)
      result.push(item)
      continue
    }
    if (item.origin === 'skill') {
      const namespaced = `skill:${item.name}`
      if (!seenNames.has(normalize(namespaced))) {
        seenNames.add(normalize(namespaced))
        result.push({ ...item, name: namespaced })
      }
    } else if (item.origin === 'mcp') {
      const namespaced = item.name.startsWith('mcp:') ? item.name : `mcp:${item.name}`
      if (!seenNames.has(normalize(namespaced))) {
        seenNames.add(normalize(namespaced))
        result.push({ ...item, name: namespaced })
      }
    }
  }
  return result
}

function scoreCommand(item: SlashCommandItem, needle: string): number {
  const name = normalize(item.name)
  const aliases = (item.aliases ?? []).map(normalize)
  const keywords = (item.keywords ?? []).map(normalize)
  const description = normalize(item.description)
  const originLabel = normalize(item.originLabel)

  if (name === needle || aliases.includes(needle)) return 0
  if (name.startsWith(needle)) return 1
  if (aliases.some(alias => alias.startsWith(needle))) return 2
  if (keywords.some(keyword => keyword === needle || keyword.startsWith(needle))) return 3
  if (name.includes(needle) || aliases.some(alias => alias.includes(needle))) return 4
  if (keywords.some(keyword => keyword.includes(needle))) return 5
  if (description.includes(needle) || originLabel.includes(needle)) return 6
  return -1
}

export function filterAndGroupSlashCommands(
  items: readonly SlashCommandItem[],
  query: string,
  originFilter: SlashCommandOrigin | 'all' = 'all',
  recentIds: readonly string[] = [],
): SlashCommandSection[] {
  const filteredByOrigin = originFilter === 'all' ? items : items.filter(item => item.origin === originFilter)
  const needle = normalize(query)

  if (needle) {
    const scored = filteredByOrigin
      .map((item, index) => ({ item, index, score: scoreCommand(item, needle) }))
      .filter(entry => entry.score >= 0)
      .sort((left, right) => left.score - right.score || left.index - right.index)
    if (!scored.length) return []
    return [{ group: 'session', items: scored.map(entry => entry.item) }]
  }

  const sections: SlashCommandSection[] = []
  const recentSet = new Set<string>()
  if (originFilter === 'all' && recentIds.length > 0) {
    const byId = new Map(filteredByOrigin.map(item => [item.id, item]))
    const recentItems = recentIds
      .map(id => byId.get(id))
      .filter((item): item is SlashCommandItem => Boolean(item))
      .slice(0, 3)
    if (recentItems.length > 0) {
      for (const item of recentItems) recentSet.add(item.id)
      sections.push({ group: 'recent', items: recentItems })
    }
  }

  for (const group of groupOrder) {
    const groupItems = filteredByOrigin.filter(item => item.group === group && !recentSet.has(item.id))
    if (groupItems.length > 0) sections.push({ group, items: groupItems })
  }

  return sections
}

/**
 * Parse a direct `/command args` submission when the user typed a complete slash command
 * and pressed Enter without clicking the popup.
 */
export function parseInlineSlashInvocation(
  text: string,
  items: readonly SlashCommandItem[],
): { command: SlashCommandItem; args: string } | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith('/')) return null
  const match = /^\/([^\s/]+)(?:\s+([\s\S]*))?$/.exec(trimmed)
  if (!match) return null
  const token = normalize(match[1])
  const args = (match[2] ?? '').trim()
  const command = items.find(item => normalize(item.name) === token || (item.aliases ?? []).some(alias => normalize(alias) === token))
  if (!command) return null
  return { command, args }
}
