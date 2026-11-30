import type { RepositoryV5Kind } from '../shared/gitlab.js'
import { gitLabId, gitLabObject, gitLabTime } from './gitlab-contract.js'
import type { GitLabEvent } from './gitlab-webhook.js'
import { WebhookRequestError } from './webhook-request.js'

const str = (value: unknown, limit = 2000) => typeof value === 'string' ? value.replaceAll('\0', '').slice(0, limit) : ''

export function parseRepositoryV5Webhook(kind: RepositoryV5Kind, name: string, payload: unknown): GitLabEvent | undefined {
  const data = gitLabObject(payload)
  if (!data) throw new WebhookRequestError(400, 'Webhook 事件无效。')
  const project = gitLabObject(kind === 'gitee' ? data.repository : data.project)
  const projectId = project?.id ?? (kind === 'gitcode' ? data.project_id : undefined)
  if (!gitLabId(projectId)) throw new WebhookRequestError(400, 'Webhook 事件缺少项目 ID。')
  if (kind === 'gitcode') {
    const info = gitLabObject(data.object_attributes)
    if (info?.project_id !== undefined && info.project_id !== projectId) return
    if (name === 'Issue Hook' && data.object_kind === 'issue') {
      if (info?.confidential === true || !gitLabId(info?.iid)) return
      return { kind: 'issueLookup', projectId, iid: info.iid }
    }
    if (name === 'Note Hook' && data.object_kind === 'note') {
      const issue = gitLabObject(data.issue)
      if (info?.noteable_type !== 'Issue' || info.system === true || info.internal === true || info.confidential === true || issue?.confidential === true || !gitLabId(issue?.iid) || !gitLabId(info.id) || issue.project_id !== projectId) return
      return { kind: 'noteLookup', projectId, iid: issue.iid, noteId: info.id }
    }
    if (name === 'Merge Request Hook' && data.object_kind === 'merge_request') {
      if (!info || !gitLabId(info.iid) || info.target_project_id !== projectId) return
      const state = info.state === 'merged' ? 'merged' : info.state === 'closed' ? 'closed' : info.state === 'opened' ? info.work_in_progress === true ? 'draft' : 'open' : undefined
      const observedAt = gitLabTime(info.updated_at)
      if (!state || !observedAt) return
      const title = str(info.title)
      return { kind: 'code', projectId, linkKind: 'pull_request', entries: [{ id: String(info.iid), title, state, observedAt, text: [title, str(info.description, 65536), str(info.source_branch)].join('\n') }] }
    }
  } else if ((name === 'Issue Hook' || name === 'issue_hooks') && data.hook_name === 'issue_hooks') {
    const issue = gitLabObject(data.issue)
    if (issue?.confidential === true || issue?.private === true || typeof issue?.number !== 'string' || !/^[a-z0-9]{1,32}$/i.test(issue.number)) return
    return { kind: 'issueLookup', projectId, iid: issue.number }
  } else if ((name === 'Note Hook' || name === 'note_hooks') && data.hook_name === 'note_hooks') {
    const issue = gitLabObject(data.issue), comment = gitLabObject(data.comment)
    if (data.noteable_type !== 'Issue' || issue?.confidential === true || issue?.private === true || comment?.system === true || comment?.internal === true || comment?.confidential === true || typeof issue?.number !== 'string' || !/^[a-z0-9]{1,32}$/i.test(issue.number) || !gitLabId(comment?.id)) return
    return { kind: 'noteLookup', projectId, iid: issue.number, noteId: comment.id }
  } else if ((name === 'Merge Request Hook' || name === 'merge_request_hooks') && data.hook_name === 'merge_request_hooks') {
    const pr = gitLabObject(data.pull_request)
    if (!pr || !gitLabId(pr.number)) return
    const base = gitLabObject(gitLabObject(pr.base)?.repo)
    if (base && base.id !== projectId) return
    const state = pr.merged_at ? 'merged' : pr.state === 'closed' ? 'closed' : pr.state === 'open' ? 'open' : undefined
    const observedAt = gitLabTime(pr.updated_at)
    if (!state || !observedAt) return
    const title = str(pr.title)
    return { kind: 'code', projectId, linkKind: 'pull_request', entries: [{ id: String(pr.number), title, state, observedAt, text: [title, str(pr.body, 65536), str(gitLabObject(pr.head)?.ref)].join('\n') }] }
  }
  const push = kind === 'gitcode' ? name === 'Push Hook' && data.object_kind === 'push' : (name === 'Push Hook' || name === 'push_hooks') && data.hook_name === 'push_hooks'
  if (push && Array.isArray(data.commits)) {
    const entries = data.commits.slice(0, 100).flatMap(value => {
      const commit = gitLabObject(value)
      if (typeof commit?.id !== 'string' || !/^[a-f0-9]{40,64}$/i.test(commit.id)) return []
      const message = str(commit.message, 65536)
      return [{ id: commit.id, title: str(commit.title) || message.split('\n')[0].slice(0, 2000), text: `${message}\n${str(data.ref)}`, observedAt: gitLabTime(commit.timestamp) }]
    })
    return { kind: 'code', projectId, linkKind: 'commit', entries }
  }
}
