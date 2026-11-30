import type { GitBranchFormat } from './git-branch.js'

export const githubTaskWebhookPath = '/api/webhooks/github/'

export interface GitHubBacklinkOptions { private: boolean; public: boolean }

export interface GitHubIssueRule {
  id: string
  repository: string
  spaceId: string
  enabled: boolean
  exportTasks: boolean
  exportComments?: boolean
  includePublic: boolean
  history: 'idle' | 'queued' | 'running' | 'complete' | 'failed'
  lastSyncedAt?: number
  error?: string
}

export interface GitHubTaskSettings {
  organization?: string
  repositories: string[]
  spaceIds: string[]
  linkPullRequests: boolean
  linkCommits: boolean
  branchFormat: GitBranchFormat
  webhookId?: string
  lastDeliveryAt?: number
  issueRules?: GitHubIssueRule[]
  issueBacklinks?: GitHubBacklinkOptions
  pullRequestBacklinks?: GitHubBacklinkOptions
  app?: { configured: boolean; verifiedRepositories: string[]; installUrl?: string }
  canPostBacklinks?: boolean
}

export type GitHubTaskCommand =
  | ({ type: 'githubTasks.configure'; organization: string } & Pick<GitHubTaskSettings,
    'repositories' | 'spaceIds' | 'linkPullRequests' | 'linkCommits' | 'branchFormat'>)
  | { type: 'githubTasks.rotateWebhook' }
  | { type: 'githubTasks.disconnect' }
  | { type: 'githubTasks.verifyApp'; repository: string }
  | { type: 'githubTasks.saveIssueRule'; id?: string; repository: string; spaceId: string; enabled: boolean; exportTasks: boolean; exportComments?: boolean; includePublic: boolean; importHistory: boolean }
  | { type: 'githubTasks.removeIssueRule'; id: string }
  | { type: 'githubTasks.importIssueHistory'; id: string }
  | ({ type: 'githubTasks.backlinks'; target: 'issue' | 'pull_request' } & GitHubBacklinkOptions)

export interface GitHubIssueReference {
  repository: string
  number: number
  updatedAt: number
  state?: 'open' | 'closed'
  managedAssignee?: { id: number; login: string }
  managedAssignees?: { id: number; login: string }[]
  importedAssignees?: { id: number; accountId: string }[]
}

export interface GitHubTaskLink {
  kind: 'pull_request' | 'commit'
  repository: string
  id: string
  url: string
  title: string
  state?: 'open' | 'draft' | 'closed' | 'merged'
  observedAt?: number
  source?: string
  authorName?: string
}
