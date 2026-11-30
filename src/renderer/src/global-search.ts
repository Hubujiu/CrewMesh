import type { Snapshot } from '../../shared/application-api'
import { normalizeSearchText } from '../../shared/document-search.ts'
import { defaultProjectConfig, isSpaceModuleEnabled, taskStatusLabel } from '../../shared/project.ts'
import type { TaskStatusLocale } from '../../shared/project.ts'

export type GlobalSearchKind = 'tasks' | 'conversations' | 'epics' | 'views' | 'agents' | 'people' | 'spaces' | 'documents' | 'commands'
export interface GlobalSearchEntry {
  id: string
  kind: GlobalSearchKind
  title: string
  spaceId?: string
  scopeIds?: readonly string[]
  subtitle?: string
  detail?: string
  badge?: string
  archived?: true
  code?: string
  previousCodes?: readonly string[]
  keywords?: readonly string[]
}
export interface GlobalSearchGroup { kind: GlobalSearchKind; entries: GlobalSearchEntry[]; total: number }

const order: GlobalSearchKind[] = ['tasks', 'conversations', 'epics', 'views', 'spaces', 'agents', 'people', 'documents', 'commands']
const emptyOrder: GlobalSearchKind[] = ['people', 'commands', 'spaces', 'agents', 'conversations']
const epicStatus = { backlog: '待整理', planned: '计划中', active: '进行中', completed: '已完成', canceled: '已取消' } as const
const normalize = (value: string) => normalizeSearchText(value.trim())

/** Build only from the server's already-authorized projection. */
export function buildGlobalSearchEntries(snapshot: Snapshot, language: 'zh-CN' | 'en' = 'zh-CN', statusLocale: TaskStatusLocale = 'zh-CN'): GlobalSearchEntry[] {
  const tr = (zh: string, en: string) => language === 'en' ? en : zh
  const project = snapshot.workspace.project
  const spaces = snapshot.workspace.spaces.filter(space => !!space.role && !space.archived)
  const spaceIds = new Set(spaces.map(space => space.id))
  const configs = new Map(project?.configs.map(config => [config.spaceId, config]))
  const entries: GlobalSearchEntry[] = []
  for (const task of project?.tasks ?? []) {
    if (!spaceIds.has(task.spaceId) || task.archived || task.deletedAt !== undefined) continue
    const config = configs.get(task.spaceId) ?? defaultProjectConfig(task.spaceId)
    configs.set(task.spaceId, config)
    const status = config.statuses.find(item => item.id === task.status)
    const badge = status && taskStatusLabel(status, statusLocale)
    entries.push({ id: task.id, kind: 'tasks', title: task.title, spaceId: task.spaceId, code: task.key, previousCodes: task.previousKeys,
      ...(task.description ? { detail: task.description } : {}), ...(badge ? { badge } : {}),
      ...(status && status.name !== badge ? { keywords: [status.name] } : {}) })
  }
  for (const chat of [...snapshot.conversations].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (chat.sharing.spaceId && !spaceIds.has(chat.sharing.spaceId)) continue
    entries.push({ id: chat.id, kind: 'conversations', title: chat.title, ...(chat.sharing.spaceId ? { spaceId: chat.sharing.spaceId } : {}),
      ...(chat.sharing.archived ? { archived: true, badge: tr('已归档', 'Archived') } : {}),
      ...(chat.agent?.name ? { subtitle: chat.agent.name } : {}), keywords: [chat.cwd, chat.agent?.name ?? '小助手'] })
  }
  for (const epic of project?.epics ?? []) {
    const scopes = [epic.spaceId, ...epic.additionalSpaceIds].filter(id => spaceIds.has(id) && project && isSpaceModuleEnabled(project, id, 'epics'))
    if (!scopes.length) continue
    entries.push({ id: epic.id, kind: 'epics', title: epic.name, spaceId: scopes[0], scopeIds: [...new Set(scopes)],
      ...(epic.description ? { detail: epic.description } : {}), badge: tr(epicStatus[epic.status], ({ backlog: 'Backlog', planned: 'Planned', active: 'In progress', completed: 'Completed', canceled: 'Canceled' } as const)[epic.status]) })
  }
  for (const view of project?.savedViews ?? []) {
    if (!spaceIds.has(view.spaceId) || !project || !isSpaceModuleEnabled(project, view.spaceId, 'views')) continue
    entries.push({ id: view.id, kind: 'views', title: view.name, spaceId: view.spaceId, ...(view.description ? { detail: view.description } : {}) })
  }
  for (const agent of snapshot.agents) {
    if (agent.authorization.archived || !spaceIds.has(agent.authorization.spaceId)) continue
    entries.push({ id: agent.id, kind: 'agents', title: agent.name, spaceId: agent.authorization.spaceId,
      ...(agent.description ? { detail: agent.description } : {}), ...(agent.authorization.visibility ? { badge: agent.authorization.visibility === 'private' ? tr('私有', 'Private') : tr('共享', 'Shared') } : {}) })
  }
  for (const member of snapshot.workspace.members) {
    const scopeIds = spaces.filter(space => space.members?.some(item => item.id === member.id)).map(space => space.id)
    entries.push({ id: member.id, kind: 'people', title: member.name, scopeIds, ...(member.email ? { subtitle: member.email } : {}) })
  }
  for (const space of spaces) entries.push({ id: space.id, kind: 'spaces', title: space.name, spaceId: space.id, code: space.key, ...(space.visibility ? { badge: space.visibility === 'private' ? tr('私有', 'Private') : tr('公开', 'Public') } : {}),
    ...(space.description ? { detail: space.description } : {}) })
  for (const document of snapshot.workspace.documents ?? []) {
    if (document.spaceId && !spaceIds.has(document.spaceId)) continue
    entries.push({ id: document.id, kind: 'documents', title: document.title, ...(document.spaceId ? { spaceId: document.spaceId } : {}) })
  }
  return entries
}

/** Rank direct title/key matches ahead of secondary metadata; preserve source order on ties. */
export function searchGlobalEntries(entries: readonly GlobalSearchEntry[], query: string, spaceId?: string | null,
  kind?: GlobalSearchKind | 'all' | null, limit = 12): GlobalSearchGroup[] {
  const needle = normalize(query)
  const maximum = Number.isSafeInteger(limit) && limit >= 0 ? limit : 12
  const ranked = entries.flatMap((entry, index) => {
    if (kind && kind !== 'all' && entry.kind !== kind) return []
    if (spaceId && !(entry.scopeIds?.includes(spaceId) || entry.spaceId === spaceId)) return []
    if (!needle) return entry.archived ? [] : [{ entry, index, rank: 0 }]
    const title = normalize(entry.title), code = normalize(entry.code ?? '')
    const secondary = [entry.subtitle, entry.detail, entry.badge, ...(entry.keywords ?? [])].filter((value): value is string => !!value).map(normalize)
    const exactCode = code === needle || entry.previousCodes?.some(value => normalize(value) === needle)
    const rank = title === needle || exactCode ? 0 : title.startsWith(needle) || !!code && code.startsWith(needle) ? 1
      : title.includes(needle) || !!code && code.includes(needle) ? 2 : secondary.some(value => value.includes(needle)) ? 3 : -1
    return rank < 0 ? [] : [{ entry, index, rank }]
  })
  const groupOrder = !needle && (!kind || kind === 'all') ? emptyOrder : order
  return groupOrder.flatMap(key => {
    const group = ranked.filter(item => item.entry.kind === key).sort((a, b) => a.rank - b.rank || a.index - b.index)
    return group.length ? [{ kind: key, entries: group.slice(0, maximum).map(item => item.entry), total: group.length }] : []
  })
}
