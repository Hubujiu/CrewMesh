import type { GitLabIdentity, GitLabRuleView, RepositoryAccountId, RepositoryIssueNumber } from '../shared/gitlab.js'

export interface GitLabProject { id: number; path: string; visibility: GitLabRuleView['visibility'] }
export interface GitLabIssue {
  iid: RepositoryIssueNumber
  title: string
  description: string
  state: 'opened' | 'closed'
  updatedAt: number
  assignees: GitLabIdentity[]
  confidential: boolean
  privacyKnown?: boolean
  restrictedToRepository?: boolean
  author?: GitLabIdentity
  authorId?: RepositoryAccountId
}
export interface GitLabNote { id: number; body: string; author: GitLabIdentity; updatedAt: number; createdAt: number; system: boolean; internal: boolean }
export interface GitLabClient { instance: string; token: string }

export class GitLabError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export function gitLabObject(input: unknown): Record<string, unknown> | undefined {
  return input !== null && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : undefined
}
export const gitLabId = (id: unknown): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0
export const gitLabPath = (path: unknown): path is string => typeof path === 'string' && path.length <= 240 &&
  /^[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)+$/i.test(path) && !path.split('/').some(part => part === '.' || part === '..')
export const gitLabToken = (token: unknown): token is string => typeof token === 'string' && /^[\x21-\x7e]{8,512}$/.test(token)

export function normalizeGitLabInstance(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 420 || /[\\\s\x00-\x1f]/.test(value.trim())) return
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !/^\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]*$/i.test(url.pathname)) return
    return url.origin + url.pathname.replace(/\/$/, '')
  } catch { return }
}

export function gitLabIdentity(value: unknown): GitLabIdentity | undefined {
  const account = gitLabObject(value)
  if (account && gitLabId(account.id) && typeof account.username === 'string' && /^[a-z0-9_][a-z0-9_.-]{0,127}$/i.test(account.username)) {
    return { id: account.id, username: account.username }
  }
}

export function gitLabTime(value: unknown): number {
  const timestamp = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : 0
}

export function normalizeGitLabIssue(value: unknown, users?: unknown): GitLabIssue | undefined {
  const issue = gitLabObject(value)
  if (!issue || !gitLabId(issue.iid) || typeof issue.title !== 'string' || issue.title.length > 2048 ||
    !(typeof issue.description === 'string' || issue.description === null) || !['opened', 'closed'].includes(String(issue.state))) return
  const updatedAt = gitLabTime(issue.updated_at)
  if (!updatedAt) return
  const assignees = users ?? issue.assignees
  return { iid: issue.iid, title: issue.title, description: issue.description ?? '', state: issue.state as GitLabIssue['state'], updatedAt,
    assignees: Array.isArray(assignees) ? assignees.slice(0, 50).flatMap(value => gitLabIdentity(value) ?? []) : [],
    confidential: issue.confidential === true, author: gitLabIdentity(issue.author), authorId: gitLabId(issue.author_id) ? issue.author_id : undefined }
}

export function normalizeGitLabNote(value: unknown, eventUser?: unknown): GitLabNote | undefined {
  const item = gitLabObject(value)
  const author = gitLabIdentity(item?.author ?? eventUser)
  const body = item?.body ?? item?.note
  if (!item || !author || !gitLabId(item.id) || typeof body !== 'string') return
  const createdAt = gitLabTime(item.created_at)
  if (!createdAt) return
  return { id: item.id, body, author, createdAt, updatedAt: gitLabTime(item.updated_at) || createdAt,
    system: item.system === true, internal: item.internal === true || item.confidential === true }
}

export interface IssueInput {
  title?: string
  description?: string
  state_event?: 'close' | 'reopen'
  assignee_ids?: RepositoryAccountId[]
  assignee_names?: string[]
}

export function canSyncRepositoryIssue(issue: GitLabIssue, visibility: GitLabProject['visibility']) {
  return !issue.confidential && issue.privacyKnown !== false && !(issue.restrictedToRepository && visibility === 'public')
}
