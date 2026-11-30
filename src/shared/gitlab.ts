export const gitLabWebhookPath = '/api/webhooks/gitlab/'
export const jiHuGitLabUrl = 'https://jihulab.com'
export const giteeUrl = 'https://gitee.com'
export const gitCodeUrl = 'https://gitcode.com'
export const gongfengUrl = 'https://git.tencent.com'
export const gitLabLabels = { jihu: '极狐 GitLab.cn', selfHosted: 'GitLab 自部署版', gitee: 'Gitee', gitcode: 'GitCode（AtomGit）', gongfeng: '腾讯工蜂' }
export type GitLabKind = keyof typeof gitLabLabels
export const repositoryWebhookKinds = ['gitee', 'gitcode', 'gongfeng'] as const
export const repositoryKinds = ['jihu', 'selfHosted', ...repositoryWebhookKinds] as const
export const fixedRepositoryOrigins = { jihu: jiHuGitLabUrl, gitee: giteeUrl, gitcode: gitCodeUrl, gongfeng: gongfengUrl } as const
export const repositoryWebhookPaths = { gitee: '/api/webhooks/gitee/', gitcode: '/api/webhooks/gitcode/', gongfeng: '/api/webhooks/gongfeng/' } as const
export type RepositoryWebhookKind = typeof repositoryWebhookKinds[number]
export type RepositoryV5Kind = Exclude<RepositoryWebhookKind, 'gongfeng'>

export function isRepositoryV5(kind: GitLabKind): kind is RepositoryV5Kind { return kind === 'gitee' || kind === 'gitcode' }
export function hasIndependentRepositoryAccount(kind: GitLabKind): kind is RepositoryWebhookKind {
  return kind === 'gongfeng' || isRepositoryV5(kind)
}
export function repositoryLabel(kind: GitLabKind): string {
  if (kind === 'gitcode') return 'GitCode'
  return hasIndependentRepositoryAccount(kind) ? gitLabLabels[kind] : 'GitLab'
}
export function repositoryWebhookPath(kind: GitLabKind): string {
  return hasIndependentRepositoryAccount(kind) ? repositoryWebhookPaths[kind] : gitLabWebhookPath
}

export type RepositoryAccountId = number | string
export type RepositoryIssueNumber = number | string
export interface RepositoryReference { id: number; path: string }

export interface GitLabIdentity { id: RepositoryAccountId; username: string; expiresAt?: string }

export interface GitLabRuleView {
  id: string
  project: string
  projectId: number
  spaceId: string
  visibility: 'private' | 'internal' | 'public'
  exportTasks: boolean
  exportComments: boolean
  includePublic: boolean
  linkMergeRequests: boolean
  linkCommits: boolean
  closeOnMerge: boolean
  history: 'idle' | 'queued' | 'complete' | 'failed'
  lastDeliveryAt?: number
  syncError?: string
}

export interface GitLabConnectionView {
  configured: boolean
  routable: boolean
  instances: string[]
  connection?: { instance: string; identity?: GitLabIdentity }
  personal?: GitLabIdentity
  issueBacklinks: { private: boolean; public: boolean }
  mergeBacklinks: { private: boolean; public: boolean }
  rules: GitLabRuleView[]
}

export type GitLabRuleInput = Pick<GitLabRuleView, 'exportTasks' | 'exportComments' | 'includePublic' | 'linkMergeRequests' | 'linkCommits' | 'closeOnMerge'>
export type GitLabCommand = { kind: GitLabKind } & (
  | { type: 'gitlab.connect'; instance: string; token: string }
  | { type: 'gitlab.disconnect' }
  | { type: 'gitlab.linkAccount'; token: string }
  | { type: 'gitlab.unlinkAccount' }
  | ({ type: 'gitlab.saveRule'; id?: string; project: string; spaceId: string; importHistory: boolean } & GitLabRuleInput)
  | { type: 'gitlab.removeRule'; id: string }
  | { type: 'gitlab.importHistory'; id: string }
  | { type: 'gitlab.retry'; id: string }
  | { type: 'gitlab.backlinks'; target: 'issue' | 'merge'; private: boolean; public: boolean }
)

const commands = new Set<string>(['gitlab.connect', 'gitlab.disconnect', 'gitlab.linkAccount', 'gitlab.unlinkAccount', 'gitlab.saveRule', 'gitlab.removeRule', 'gitlab.importHistory', 'gitlab.backlinks', 'gitlab.retry'])
export function isGitLabCommand(value: unknown): value is GitLabCommand {
  if (!value || typeof value !== 'object') return false
  const command = value as Partial<GitLabCommand>
  return typeof command.type === 'string' && commands.has(command.type) && repositoryKinds.some(kind => kind === command.kind)
}
