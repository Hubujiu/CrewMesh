import type { ExternalTaskReference, TaskPriority, TaskStatusGroup } from './project.js'
import { importedTaskStatus } from './transfer-file.js'

export const tapdWebhookPath = '/api/webhooks/tapd/'
export type TapdKind = 'story' | 'bug'
export type TapdDirection = 'inbound' | 'outbound' | 'two-way'
export type TapdAuthMode = 'account' | 'personal-token'

export interface TapdProject { id: string; name: string }
export interface TapdInstanceView {
  id: string
  label: string
  mode: TapdAuthMode
  companyId?: string
  projects: TapdProject[]
}
export interface TapdRuleView {
  id: string
  instanceId: string
  projectId: string
  projectName: string
  spaceId: string
  direction: TapdDirection
  lastRunAt?: number
  error?: string
}
export interface TapdImportView {
  id: string
  instanceId: string
  projectId: string
  projectName: string
  spaceId: string
  status: 'queued' | 'running' | 'complete' | 'failed'
  imported: number
  updated: number
  skipped: number
  error?: string
  ruleId?: string
}
export interface TapdView {
  configured: boolean
  webhookConfigured: boolean
  instances: TapdInstanceView[]
  rules: TapdRuleView[]
  imports: TapdImportView[]
}

export type TapdCommand =
  | { type: 'tapd.bind'; mode?: 'account'; label: string; companyId: string; username: string; password: string; instanceId?: string }
  | { type: 'tapd.bind'; mode: 'personal-token'; label: string; token: string; instanceId?: string }
  | { type: 'tapd.refresh'; instanceId: string }
  | { type: 'tapd.disconnect'; instanceId: string }
  | { type: 'tapd.saveRule'; ruleId?: string; instanceId: string; projectId: string; spaceId: string; direction: TapdDirection; history?: boolean }
  | { type: 'tapd.removeRule' | 'tapd.runRule' | 'tapd.history' | 'tapd.webhook'; ruleId: string }
  | { type: 'tapd.import'; instanceId: string; projectId: string; spaceId: string; sync?: TapdDirection }
  | { type: 'tapd.retryImport'; importId: string }

const commands = new Set<string>(['tapd.bind', 'tapd.refresh', 'tapd.disconnect', 'tapd.saveRule', 'tapd.removeRule',
  'tapd.runRule', 'tapd.history', 'tapd.webhook', 'tapd.import', 'tapd.retryImport'])
export function isTapdCommand(value: unknown): value is TapdCommand {
  return !!value && typeof value === 'object' && 'type' in value &&
    typeof value.type === 'string' && commands.has(value.type)
}

export interface TapdWorkbookInput { bytes: ArrayBuffer; kind: TapdKind; projectId?: string }

export function isTapdProjectId(value: unknown): value is string { return typeof value === 'string' && /^[1-9][0-9]{0,17}$/.test(value) }
export function isTapdWorkId(value: unknown): value is string { return typeof value === 'string' && /^[1-9][0-9]{18}$/.test(value) }

export function tapdItemId(projectId: string, kind: TapdKind, id: string) { return `${projectId}:${kind}:${id}` }
export function tapdItemUrl(projectId: string, kind: TapdKind, id: string) {
  const path = kind === 'story' ? 'prong/stories' : 'bugtrace/bugs'
  return `https://www.tapd.cn/${projectId}/${path}/view/${id}`
}
export function tapdReference(projectId: string, kind: TapdKind, id: string): ExternalTaskReference {
  return { provider: 'tapd', id: tapdItemId(projectId, kind, id), url: tapdItemUrl(projectId, kind, id) }
}
export function parseTapdItemId(value: string | undefined) {
  const match = value && /^([1-9][0-9]{0,17}):(story|bug):([1-9][0-9]{18})$/.exec(value)
  return match ? { projectId: match[1], kind: match[2] as TapdKind, id: match[3] } : undefined
}

const knownStatuses: Record<string, TaskStatusGroup> = {
  new: 'todo', open: 'todo', reopened: 'todo', 're-opened': 'todo', confirmed: 'todo', opened: 'todo',
  planning: 'backlog', draft: 'backlog', 规划中: 'backlog', 待排期: 'backlog', 新建: 'todo', 待处理: 'todo',
  progressing: 'doing', in_progress: 'doing', 'in progress': 'doing', developing: 'doing', 'in development': 'doing',
  'in testing': 'doing', 'in test': 'doing', 'in review': 'doing', 'pending verification': 'doing', 'to be verified': 'doing',
  测试中: 'doing', 开发中: 'doing', 实现中: 'doing', 处理中: 'doing', 待验证: 'doing', 待验收: 'doing', 修复中: 'doing',
  resolved: 'done', verified: 'done', completed: 'done', released: 'done', accepted: 'done', 已修复: 'done',
  已验证: 'done', 已交付: 'done', 已实现: 'done', 已验收: 'done', rejected: 'canceled', invalid: 'canceled', 已拒绝: 'canceled', 无效: 'canceled',
}
export function tapdStatusGroup(status: string): TaskStatusGroup | undefined {
  const key = status.normalize('NFKC').trim().toLowerCase()
  return Object.hasOwn(knownStatuses, key) ? knownStatuses[key] : importedTaskStatus(key)
}

export function tapdPriority(value: string, kind: TapdKind): TaskPriority | undefined {
  const key = value.normalize('NFKC').trim().toLowerCase()
  if (['urgent', 'emergency', '紧急', '最高', 'p0'].includes(key)) return 'urgent'
  if (['high', '高', 'p1'].includes(key) || kind === 'story' && key === '4') return 'high'
  if (['middle', 'medium', 'normal', '中', '中等', '普通', 'p2'].includes(key) || kind === 'story' && key === '3') return 'medium'
  if (['low', '低', 'p3'].includes(key) || kind === 'story' && key === '2') return 'low'
  if (['nice to have', '最低', '较低', 'p4'].includes(key) || kind === 'story' && key === '1') return 'lowest'
}
