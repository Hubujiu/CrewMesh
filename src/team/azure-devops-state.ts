import type {
  AzureBoardsRuleView, AzurePersonalIdentity, AzureProject, AzureRepository, AzureRepositoryView,
} from '../shared/azure-devops.js'
import type { AzureWebhookEvent } from './azure-devops-webhook.js'
import { defaultTaskType, taskAssignees, taskStatusGroup, taskStatusesForType } from '../shared/project.js'
import type { ProjectTask, ProjectView, TaskInput } from '../shared/project.js'
import { applyProject, createTask, projectConfig } from './project.js'
import type { ProjectScope } from './project.js'
import type { AzureWorkItem } from './azure-devops-api.js'

export type ProjectCatalog = { projects: AzureProject[]; repositories: AzureRepository[] }

type TargetCredentials = { ownerId: string; secret: string; hooks: string[] }

export type Repository = AzureRepositoryView & TargetCredentials

export type Rule = AzureBoardsRuleView & TargetCredentials & { startsAt: number; links: AzureBoardLink[]; exportType?: string }

export type Personal = AzurePersonalIdentity & { accountId: string; grantId: string; refreshToken: string }

export type Consent = { accountId: string; organization: string; hash: string; verifier: string; expiresAt: number; status: 'pending' | 'exchanging' | 'failed' }

export type Cleanup = { organization: string; hooks: string[]; nextAt: number; attempts: number }

export type Job = { id: string; targetId: string; attempts: number; nextAt: number; error?: string } & (
  | { kind: 'delivery'; event: AzureWebhookEvent }
  | { kind: 'history'; cursor: number }
  | { kind: 'export'; taskId: string; revision: number; tag: string; attempted?: boolean; actorId: string }
  | { kind: 'backlink'; taskId: string; pullId: number }
)

export type Connection = ProjectCatalog & {
  id: string
  ownerId: string
  organization: string
  enabledRepositories: Repository[]
  rules: Rule[]
  linkPullRequests: boolean
  linkCommits: boolean
  pullRequestBacklinks: { private: boolean; public: boolean }
  jobs: Job[]
  recentDeliveries: string[]
}

export interface AzureDevOpsState { connection?: Connection; people: Personal[]; consents: Consent[]; cleanup: Cleanup[] }

export interface AzureBoardLink { taskId: string; itemId: number; revision: number; managedAssignee?: string }

export function azureTaskDescription(html: string): string {
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
  return html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|iframe|object|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\s*br\s*\/?\s*>/gi, '\n').replace(/<\s*\/\s*(?:p|div|li|h[1-6]|tr|blockquote)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
      if (code[0] !== '#') return entities[code.toLowerCase()] ?? match
      const value = code[1]?.toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
      return value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff) ? String.fromCodePoint(value) : ''
    }).replaceAll('\0', '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 24000)
}
export function azureDescriptionHtml(text: string): string {
  return text.replaceAll('\0', '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;').replace(/\r\n?|\n/g, '<br>')
}
function itemUrl(organization: string, item: AzureWorkItem) {
  return `https://dev.azure.com/${encodeURIComponent(organization)}/${encodeURIComponent(item.project)}/_workitems/edit/${item.id}`
}
export function attachAzureWorkItem(organization: string, links: AzureBoardLink[], task: ProjectTask, item: AzureWorkItem): AzureBoardLink {
  const prior = links.find(link => link.taskId === task.id && link.itemId === item.id)
  task.external = { provider: 'azure-boards', id: String(item.id), url: itemUrl(organization, item) }
  if (prior) return prior
  const link: AzureBoardLink = { taskId: task.id, itemId: item.id, revision: 0 }
  links.push(link)
  return link
}

export function syncAzureWorkItem(project: ProjectView, scope: ProjectScope, organization: string,
  rule: { spaceId: string; startsAt: number; links: AzureBoardLink[] }, item: AzureWorkItem, category: string | undefined,
  options: { history?: boolean; preserveTaskId?: string; authorId?: string; assigneeId?: string } = {}) {
  const link = rule.links.find(record => record.itemId === item.id)
  const url = itemUrl(organization, item)
  const existing = link ? project.tasks.find(task => task.id === link.taskId && task.spaceId === rule.spaceId)
    : project.tasks.find(task => task.spaceId === rule.spaceId && !rule.links.some(record => record.taskId === task.id) &&
      (task.external?.url === url || task.id === options.preserveTaskId))
  if (link && !existing || existing?.archived || existing?.deletedAt !== undefined || (link?.revision ?? 0) > item.rev) return
  if (!existing && !options.history && item.updatedAt < rule.startsAt) return
  const config = projectConfig(project, rule.spaceId)
  const type = existing?.typeId ?? defaultTaskType(config)?.id
  if (!type) return
  const groups = category === 'Proposed' ? ['todo', 'backlog'] : category === 'InProgress' || category === 'Resolved' ? ['doing']
    : category === 'Completed' ? ['done'] : category === 'Removed' ? ['canceled'] : []
  const statuses = taskStatusesForType(config, type)
  const currentGroup = existing ? taskStatusGroup(existing, config) : undefined
  const preferred = groups.flatMap(group => statuses.filter(status => status.group === group))[0]
  const status = currentGroup && groups.includes(currentGroup) ? undefined : preferred?.id
  if (existing && options.preserveTaskId === existing.id) {
    const record = attachAzureWorkItem(organization, rule.links, existing, item)
    record.revision = Math.max(record.revision, item.rev)
    return existing
  }
  const title = item.title.replaceAll('\0', '').trim().slice(0, 200) || `Azure Boards #${item.id}`
  const description = azureTaskDescription(item.description)
  const prior = existing ? taskAssignees(existing) : []
  const manual = prior.filter(value => value.kind !== 'member' || value.id !== link?.managedAssignee)
  const allowed = new Set(scope.spaces.find(space => space.id === rule.spaceId)?.memberIds)
  const mapped = options.assigneeId && allowed.has(options.assigneeId) ? options.assigneeId : undefined
  const picked = mapped && !manual.some(value => value.kind === 'member' && value.id === mapped) && (config.allowMultipleAssignees || !manual.length) ? mapped : undefined
  const combined = [...manual, ...(picked ? [{ kind: 'member' as const, id: picked }] : [])]
  const changed = JSON.stringify(prior) !== JSON.stringify(combined)
  const patch: TaskInput = { title, description, status, ...(changed ? config.allowMultipleAssignees
    ? { assignment: { mode: 'replace', assignees: combined } } : { assignee: combined[0] ?? null } : {}) }
  const authorId = options.authorId && allowed.has(options.authorId) ? options.authorId : undefined
  const authorScope = { ...scope, actorId: authorId ?? 'azure:' + organization + ':' + (item.author?.id ?? item.id),
    actorName: authorId ? scope.assigneeName?.(rule.spaceId, { kind: 'member', id: authorId }) ?? scope.actorName : item.author?.name ?? 'Azure Boards' }
  const task = existing ?? createTask(project, authorScope, rule.spaceId, { ...patch, typeId: type })
  if (existing && (task.title !== title || task.description !== description || status !== undefined && task.status !== status || changed))
    applyProject(project, scope, { type: 'task.update', id: task.id, patch })
  const record = attachAzureWorkItem(organization, rule.links, task, item)
  record.revision = item.rev
  record.managedAssignee = picked
  return task
}
