import { gitLabId, gitLabObject, gitLabTime } from './gitlab-contract.js'
import type { GitLabEvent } from './gitlab-webhook.js'

const text = (value: unknown, limit: number) => typeof value === 'string' ? value.replaceAll('\0', '').slice(0, limit) : ''

// Every supplied project identifier must be valid and agree; missing identifiers are allowed.
function projectId(...values: unknown[]): number | undefined {
  const present = values.filter(value => value !== undefined && value !== null)
  if (!present.length || !present.every(gitLabId) || present.some(value => value !== present[0])) return
  return present[0] as number
}

export function parseGongfengWebhook(name: string, payload: unknown): GitLabEvent | undefined {
  const data = gitLabObject(payload)
  if (!data) return
  const attrs = gitLabObject(data.object_attributes)
  const project = gitLabObject(data.project)
  const issue = gitLabObject(data.issue)

  if (name === 'Issue Hook' && data.object_kind === 'issue') {
    const id = projectId(data.project_id, project?.id, attrs?.project_id)
    if (!id || !attrs || !gitLabId(attrs.iid) || attrs.confidential === true || attrs.private === true) return
    return { kind: 'issueLookup', projectId: id, iid: attrs.iid }
  }
  if (name === 'Note Hook' && data.object_kind === 'note') {
    const id = projectId(data.project_id, project?.id, attrs?.project_id, issue?.project_id)
    if (!id || !attrs || !issue || attrs.noteable_type !== 'Issue' || !gitLabId(issue.iid) || !gitLabId(attrs.id) ||
      attrs.system === true || attrs.internal === true || attrs.confidential === true || attrs.private === true ||
      issue.confidential === true || issue.private === true ||
      attrs.noteable_id !== undefined && issue.id !== undefined && attrs.noteable_id !== issue.id) return
    return { kind: 'noteLookup', projectId: id, iid: issue.iid, noteId: attrs.id }
  }
  if (name === 'Merge Request Hook' && data.object_kind === 'merge_request') {
    if (!attrs || !gitLabId(attrs.target_project_id) || !gitLabId(attrs.iid)) return
    const id = projectId(attrs.target_project_id, data.project_id, project?.id, gitLabObject(attrs.target)?.id)
    if (!id || attrs.confidential === true || attrs.private === true) return
    const state = attrs.state === 'merged' ? 'merged' : attrs.state === 'closed' ? 'closed'
      : ['opened', 'reopened', 'locked'].includes(String(attrs.state)) ? attrs.draft === true || attrs.work_in_progress === true ? 'draft' : 'open' : undefined
    const observedAt = gitLabTime(attrs.updated_at)
    if (!state || !observedAt || typeof attrs.title !== 'string') return
    const title = text(attrs.title, 2000)
    return { kind: 'code', projectId: id, linkKind: 'pull_request', entries: [{ id: String(attrs.iid), title, state, observedAt, authorId: gitLabId(attrs.author_id) ? attrs.author_id : undefined,
      text: [title, text(attrs.description, 65536), text(attrs.source_branch, 2000)].join('\n') }] }
  }
  if (name === 'Push Hook' && data.object_kind === 'push' && Array.isArray(data.commits)) {
    const id = projectId(data.project_id, project?.id)
    if (!id) return
    const entries = data.commits.slice(0, 100).flatMap(value => {
      const commit = gitLabObject(value)
      if (typeof commit?.id !== 'string' || !/^[a-f0-9]{40,64}$/i.test(commit.id)) return []
      const message = text(commit.message, 65536)
      return [{ id: commit.id, title: text(commit.title, 2000) || message.split('\n')[0].slice(0, 2000),
        text: `${message}\n${text(data.ref, 2000)}`, observedAt: gitLabTime(commit.timestamp) }]
    })
    return { kind: 'code', projectId: id, linkKind: 'commit', entries }
  }
}
