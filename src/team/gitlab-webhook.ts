import { json } from './http-response.js'
import { createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { giteeUrl, gitCodeUrl, gongfengUrl } from '../shared/gitlab.js'
import type { RepositoryIssueNumber } from '../shared/gitlab.js'
import { gitLabId, gitLabIdentity, gitLabObject, gitLabTime, normalizeGitLabIssue, normalizeGitLabNote } from './gitlab-contract.js'
import type { GitLabIssue, GitLabNote } from './gitlab-contract.js'
import type { RepositoryTaskEvent } from './github-task-links.js'
import { readWebhookBody, WebhookRequestError } from './webhook-request.js'

export type GitLabEvent =
  | { kind: 'issue'; projectId: number; issue: GitLabIssue }
  | { kind: 'note'; projectId: number; iid: RepositoryIssueNumber; note: GitLabNote }
  | { kind: 'code'; projectId: number; linkKind: 'pull_request' | 'commit'; entries: (Omit<RepositoryTaskEvent['items'][number], 'url' | 'authorName'> & { authorId?: number })[] }
  | { kind: 'issueLookup'; projectId: number; iid: RepositoryIssueNumber }
  | { kind: 'noteLookup'; projectId: number; iid: RepositoryIssueNumber; noteId: number }

export function safeGitLabPath(instance: string, project: string, resource: string, id: number | string) {
  const base = `${instance}/${project.split('/').map(encodeURIComponent).join('/')}`
  if (instance === giteeUrl) return `${base}/${resource === 'merge_requests' ? 'pulls' : resource}/${encodeURIComponent(id)}`
  if (instance === gitCodeUrl) return `${base}/${resource === 'commit' ? 'commits/detail' : resource}/${encodeURIComponent(id)}`
  if (instance === gongfengUrl) return `${base}/${resource}/${encodeURIComponent(id)}`
  return `${base}/-/${resource}/${encodeURIComponent(id)}`
}

function str(value: unknown, limit = 2000): string {
  return typeof value === 'string' ? value.replaceAll('\0', '').slice(0, limit) : ''
}

function parseGitLabEvent(name: string | undefined, payload: unknown): GitLabEvent | undefined {
  const data = gitLabObject(payload)
  if (!data) throw new WebhookRequestError(400, 'GitLab 事件无效。')
  const project = gitLabObject(data.project)
  const info = gitLabObject(data.object_attributes)
  const projectId = project?.id ?? data.project_id
  if (!gitLabId(projectId)) throw new WebhookRequestError(400, 'GitLab 事件缺少项目 ID。')
  if (name === 'Issue Hook' && data.object_kind === 'issue') {
    if (info?.confidential === true || info?.issue_type && info.issue_type !== 'issue') return
    const issue = normalizeGitLabIssue(info, data.assignees)
    if (!issue) throw new WebhookRequestError(400, 'GitLab Issue 格式无效。')
    const author = gitLabIdentity(data.user)
    if (!issue.author && issue.authorId === author?.id) issue.author = author
    return { kind: 'issue', projectId, issue }
  }
  if (name === 'Note Hook' && data.object_kind === 'note') {
    const issue = gitLabObject(data.issue)
    if (info?.noteable_type !== 'Issue' || !gitLabId(issue?.iid) || issue.confidential === true) return
    const note = normalizeGitLabNote(info, data.user)
    if (!note || note.internal || note.system) return
    return { kind: 'note', projectId, iid: issue.iid, note }
  }
  if (name === 'Merge Request Hook' && data.object_kind === 'merge_request') {
    if (!info || !gitLabId(info.iid) || info.target_project_id !== undefined && info.target_project_id !== projectId) return
    const state = info.state === 'merged' ? 'merged' : info.state === 'closed' || info.state === 'locked' ? 'closed'
      : info.state === 'opened' ? info.draft === true || info.work_in_progress === true ? 'draft' : 'open' : undefined
    if (!state) return
    const title = str(info.title)
    return { kind: 'code', projectId, linkKind: 'pull_request', entries: [{ id: String(info.iid), title, state, observedAt: gitLabTime(info.updated_at) || Date.now(),
      text: [title, str(info.description, 65536), str(info.source_branch)].join('\n') }] }
  }
  if (name === 'Push Hook' && data.object_kind === 'push' && Array.isArray(data.commits)) {
    const entries = data.commits.slice(0, 100).flatMap(value => {
      const commit = gitLabObject(value)
      if (typeof commit?.id !== 'string' || !/^[a-f0-9]{40,64}$/i.test(commit.id)) return []
      const message = str(commit.message, 65536)
      return [{ id: commit.id, title: str(commit.title, 2000) || message.split('\n')[0].slice(0, 2000), text: `${message}\n${str(data.ref)}`,
        observedAt: gitLabTime(commit.timestamp) }]
    })
    return { kind: 'code', projectId, linkKind: 'commit', entries }
  }
}

const digest = (key: string) => createHash('sha256').update(key).digest()

export async function handleGitLabWebhook(request: IncomingMessage, response: ServerResponse, store: {
  gitLabWebhookSecret(id: string): string | undefined
  ingestGitLabWebhook(id: string, event: GitLabEvent): number
}, pathname: string) {
  const id = /^\/api\/webhooks\/gitlab\/([a-f0-9-]{36})$/i.exec(pathname)?.[1]
  const token = request.headers['x-gitlab-token']
  const valid = () => {
    const secret = id && store.gitLabWebhookSecret(id)
    return typeof token === 'string' && /^[a-z0-9_-]{43}$/i.test(token) && !!secret && timingSafeEqual(digest(token), digest(secret))
  }
  if (request.method !== 'POST') { json(response, 405, { error: '请使用 POST。' }); return }
  if (!id || !valid()) { json(response, 401, { error: 'GitLab Webhook 认证失败。' }); return }
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') { json(response, 415, { error: '请发送 JSON 事件。' }); return }
  try {
    const raw = await readWebhookBody(request, 2 * 1024 * 1024)
    let body: unknown
    try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)) }
    catch { throw new WebhookRequestError(400, 'GitLab 事件格式无效。') }
    if (!valid()) throw new WebhookRequestError(401, 'GitLab Webhook 认证失败。')
    const header = request.headers['x-gitlab-event']
    const event = parseGitLabEvent(typeof header === 'string' ? header : undefined, body)
    json(response, 200, { applied: event ? store.ingestGitLabWebhook(id, event) : 0 })
  } catch (error) {
    if (error instanceof WebhookRequestError) json(response, error.status, { error: error.message })
    else json(response, 500, { error: 'GitLab 事件处理失败。' })
  }
}
