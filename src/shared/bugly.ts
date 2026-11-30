import type { TaskPriority } from './project.js'

export const buglyWebhookPath = '/api/webhooks/bugly/'
export const buglyIssueStatuses = { notRepaired: '未处理', repairing: '处理中', recovered: '已解决', ignore: '忽略' }
export type BuglyIssueStatus = keyof typeof buglyIssueStatuses

export interface BuglyMappings {
  statuses: { statusId: string; issueStatus: BuglyIssueStatus }[]
  priorities: { source: string; priority: TaskPriority }[]
}

export interface BuglyBindingInput {
  productId: string
  projectName: string
  spaceId: string
  typeId?: string
}

export interface BuglyReceiptView {
  taskId: string
  productId: string
  issueKey: string
  spaceId: string
  receivedAt: number
  taskKey?: string
}

export interface BuglyWritebackView {
  id: string
  taskId: string
  issueKey: string
  spaceId: string
  issueStatus: BuglyIssueStatus
  state: 'queued' | 'sent' | 'failed' | 'cancelled'
  updatedAt: number
  canRetry?: true
  error?: string
}

export interface BuglyIntegrationView {
  publicUrlConfigured: boolean
  enabled: boolean
  apiId?: string
  defaults: BuglyMappings
  bindings: (BuglyBindingInput & { id: string; active: boolean; hasProductKey: boolean; mappings: BuglyMappings })[]
  receipts: BuglyReceiptView[]
  writebacks: BuglyWritebackView[]
}

export type BuglyCommand =
  | { type: 'bugly.webhook'; action: 'enable' | 'rotate' | 'copy' | 'disconnect' }
  | { type: 'bugly.saveCredentials'; apiId: string; apiKey: string }
  | { type: 'bugly.clearCredentials' }
  | ({ type: 'bugly.saveBinding'; id?: string; productKey?: string | null } & BuglyBindingInput)
  | { type: 'bugly.removeBinding'; id: string }
  | { type: 'bugly.saveMappings'; id?: string; mappings: BuglyMappings }
  | { type: 'bugly.retryWriteback'; id: string }

const commands = new Set<string>(['bugly.webhook', 'bugly.saveCredentials', 'bugly.clearCredentials', 'bugly.saveBinding', 'bugly.removeBinding', 'bugly.saveMappings', 'bugly.retryWriteback'])

export function isBuglyCommand(command: { type: string }): command is BuglyCommand {
  return commands.has(command.type)
}
