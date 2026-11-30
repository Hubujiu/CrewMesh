export const azureOAuthCallbackPath = '/api/azure-devops/oauth/callback'
export const azureWebhookPath = '/api/webhooks/azure-devops/'

export interface AzureProject {
  id: string
  name: string
  visibility: 'private' | 'public'
}

export interface AzureRepository {
  id: string
  name: string
  projectId: string
}

export interface AzureIdentity { id: string; name: string }
export interface AzurePersonalIdentity extends AzureIdentity { organization: string }

export interface AzureRepositoryView {
  id: string
  repositoryId: string
  projectId: string
  spaceId: string
  lastDeliveryAt?: number
  syncError?: string
}

export interface AzureBoardsRuleView {
  id: string
  projectId: string
  spaceId: string
  exportTasks: boolean
  history: 'idle' | 'queued' | 'complete' | 'failed'
  lastDeliveryAt?: number
  syncError?: string
}

export interface AzureDevOpsView {
  configured: boolean
  routable: boolean
  organization?: string
  personal?: AzurePersonalIdentity
  personalAuthorization?: 'pending' | 'failed'
  projects: AzureProject[]
  repositories: AzureRepository[]
  enabledRepositories: AzureRepositoryView[]
  rules: AzureBoardsRuleView[]
  linkPullRequests: boolean
  linkCommits: boolean
  pullRequestBacklinks: { private: boolean; public: boolean }
}

export type AzureDevOpsCommand =
  | { type: 'azure.connect'; organization: string }
  | { type: 'azure.startPersonal'; organization: string }
  | { type: 'azure.disconnect' }
  | { type: 'azure.refresh' }
  | { type: 'azure.unlinkPersonal' }
  | { type: 'azure.enableRepository'; repositoryId: string; spaceId: string }
  | { type: 'azure.disableRepository'; id: string }
  | { type: 'azure.removeRule'; id: string }
  | { type: 'azure.importHistory'; id: string }
  | { type: 'azure.retry'; id: string }
  | { type: 'azure.saveRule'; id?: string; projectId: string; spaceId: string; importHistory: boolean; exportTasks: boolean }
  | { type: 'azure.linkOptions'; pullRequests: boolean; commits: boolean }
  | { type: 'azure.backlinks'; private: boolean; public: boolean }

const commands = new Set<string>(['azure.connect', 'azure.startPersonal', 'azure.disconnect', 'azure.refresh', 'azure.unlinkPersonal',
  'azure.enableRepository', 'azure.disableRepository', 'azure.removeRule', 'azure.importHistory', 'azure.retry', 'azure.saveRule', 'azure.linkOptions', 'azure.backlinks'])

export function isAzureDevOpsCommand(value: unknown): value is AzureDevOpsCommand {
  if (!value || typeof value !== 'object' || !('type' in value)) return false
  return typeof value.type === 'string' && commands.has(value.type)
}

export function azureOrganization(value: unknown) {
  if (typeof value !== 'string') return
  const name = value.trim()
  if (/^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/i.test(name)) return name.toLowerCase()
}

export function azureId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
}
