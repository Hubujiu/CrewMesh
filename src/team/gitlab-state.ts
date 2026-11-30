import { randomBytes, randomUUID } from 'node:crypto'
import { repositoryLabel } from '../shared/gitlab.js'
import type { GitLabIdentity, GitLabKind, GitLabRuleView, RepositoryAccountId, RepositoryIssueNumber } from '../shared/gitlab.js'
import { defaultTaskType, isClosedTaskStatusGroup, taskAssignees, taskStatusGroup, taskStatusesForType } from '../shared/project.js'
import type { ProjectTask, ProjectView, TaskInput } from '../shared/project.js'
import { applyProject, createTask, projectConfig } from './project.js'
import type { ProjectScope } from './project.js'
import { safeGitLabPath } from './gitlab-webhook.js'
import { canSyncRepositoryIssue } from './gitlab-contract.js'
import type { GitLabIssue, GitLabNote } from './gitlab-contract.js'

export type GitLabState = Partial<Record<GitLabKind, GitLabInstallation>>

export interface GitLabMember {
  accountId: string
  identity: GitLabIdentity
  token: string
}

export interface GitLabLink {
  taskId: string
  iid: RepositoryIssueNumber
  updatedAt: number
  assignees: RepositoryAccountId[]
  managedMembers: string[]
  notes: { remoteId: number; commentId: string; updatedAt: number; authoredBy?: string }[]
}

export interface GitLabRule extends GitLabRuleView {
  ownerId: string
  startsAt: number
  secret: string
  hookId: number
  links: GitLabLink[]
}

type GitLabWork =
  | { kind: 'history'; cursor: number }
  | { kind: 'notes'; taskId: string; cursor: number }
  | { kind: 'export'; taskId: string; revision: number; nonce: string; actorId?: string }
  | { kind: 'comment'; taskId: string; commentId: string; revision: number; nonce: string; actorId: string }
  | { kind: 'backlink'; taskId: string; iid: RepositoryIssueNumber; target: 'issue' | 'merge' }

export type GitLabJob = GitLabWork & { id: string; key: string; ruleId: string; attempts: number; nextAt: number; error?: string }

export interface GitLabInstallation {
  id: string
  ownerId: string
  instance: string
  identity: GitLabIdentity
  token: string
  members: GitLabMember[]
  rules: GitLabRule[]
  issueBacklinks: { private: boolean; public: boolean }
  mergeBacklinks: { private: boolean; public: boolean }
  jobs: GitLabJob[]
}

export function queueGitLabJob(installation: GitLabInstallation, rule: GitLabRule, work: GitLabWork) {
  const suffix = work.kind === 'history' ? work.kind : work.kind === 'comment' ? `${work.kind}:${work.commentId}`
    : work.kind === 'backlink' ? `${work.kind}:${work.target}:${work.iid}:${work.taskId}` : `${work.kind}:${work.taskId}`
  const key = `${rule.id}:${suffix}`
  const prior = installation.jobs.find(job => job.key === key)
  if (prior?.kind === 'export' && work.kind === 'export' && prior.revision < work.revision) {
    Object.assign(prior, { revision: work.revision, actorId: work.actorId, attempts: 0, nextAt: Date.now(), error: undefined })
    return
  }
  if (prior?.kind === 'comment' && work.kind === 'comment' && prior.revision < work.revision) {
    Object.assign(prior, { revision: work.revision, attempts: 0, nextAt: Date.now(), error: undefined })
    return
  }
  if (!prior) installation.jobs.push({ ...work, ruleId: rule.id, key, id: randomUUID(), attempts: 0, nextAt: Date.now() })
}

export function gitLabJobNonce() { return randomBytes(18).toString('base64url') }

export function gitLabCommentMarker(nonce: string) { return `<!-- crewmesh-gitlab-note:${nonce} -->` }
export function gitLabIssueMarker(nonce: string) { return `<!-- crewmesh-gitlab-issue:${nonce} -->` }
export function gitLabBacklinkMarker(id: string, target: 'issue' | 'merge') { return `<!-- crewmesh-gitlab-backlink:${target}:${id} -->` }

const markers = /\n?<!-- crewmesh-gitlab-(?:issue|note):[a-z0-9_-]{24} -->/gi
export function gitLabRemoteDescription(body: string) { return body.replace(markers, '').replaceAll('\0', '').trim().slice(0, 24000) }

export function gitLabTaskState(project: ProjectView, task: ProjectTask): GitLabIssue['state'] {
  return isClosedTaskStatusGroup(taskStatusGroup(task, projectConfig(project, task.spaceId))) ? 'closed' : 'opened'
}

export function gitLabIssueLink(rule: GitLabRule, taskId: string) { return rule.links.find(link => link.taskId === taskId) }

export function attachGitLabIssue(installation: GitLabInstallation, kind: GitLabKind, rule: GitLabRule, task: ProjectTask, issue: GitLabIssue): GitLabLink {
  const previous = rule.links.find(item => item.iid === issue.iid && item.taskId === task.id)
  const providers = { jihu: 'jihu-gitlab', selfHosted: 'gitlab', gitee: 'gitee', gitcode: 'gitcode', gongfeng: 'gongfeng' }
  const external = { provider: providers[kind], id: `${rule.project}#${issue.iid}`, url: safeGitLabPath(installation.instance, rule.project, 'issues', issue.iid) }
  task.external = external
  if (previous) return previous
  const link = { taskId: task.id, iid: issue.iid, updatedAt: 0, assignees: [], managedMembers: [], notes: [] }
  rule.links.push(link)
  return link
}

export function gitLabIssueTarget(project: ProjectView, installation: GitLabInstallation, rule: GitLabRule, issue: GitLabIssue) {
  const prior = rule.links.find(item => item.iid === issue.iid)
  if (prior) return project.tasks.find(task => task.id === prior.taskId && task.spaceId === rule.spaceId)
  const url = safeGitLabPath(installation.instance, rule.project, 'issues', issue.iid)
  const nonce = /<!-- crewmesh-gitlab-issue:([a-z0-9_-]{24}) -->/i.exec(issue.description)?.[1]
  const pending = nonce && installation.jobs.find(job => job.kind === 'export' && job.ruleId === rule.id && job.nonce === nonce)
  return project.tasks.find(task => task.spaceId === rule.spaceId && !rule.links.some(item => item.taskId === task.id) &&
    (task.external?.url === url || pending && 'taskId' in pending && pending.taskId === task.id))
}

export function syncGitLabIssue(project: ProjectView, scope: ProjectScope, installation: GitLabInstallation, kind: GitLabKind, rule: GitLabRule, issue: GitLabIssue) {
  if (!canSyncRepositoryIssue(issue, rule.visibility)) return
  const link = rule.links.find(item => item.iid === issue.iid)
  const existing = gitLabIssueTarget(project, installation, rule, issue)
  if (link && !existing || existing?.archived || existing?.deletedAt !== undefined || (link?.updatedAt ?? 0) > issue.updatedAt) return
  const config = projectConfig(project, rule.spaceId)
  const type = existing?.typeId ?? defaultTaskType(config)?.id
  if (!type) return
  const states = taskStatusesForType(config, type)
  const preferred = issue.state === 'closed' ? states.find(item => item.group === 'done') ?? states.find(item => isClosedTaskStatusGroup(item.group))
    : states.find(item => item.group === 'todo') ?? states.find(item => item.group === 'backlog')
  const status = existing && gitLabTaskState(project, existing) === issue.state ? undefined : preferred?.id
  const provider = repositoryLabel(kind)
  const title = issue.title.replaceAll('\0', '').trim().slice(0, 200) || `${provider} Issue #${issue.iid}`
  const description = gitLabRemoteDescription(issue.description)
  const pending = existing && installation.jobs.some(job => job.kind === 'export' && job.ruleId === rule.id && job.taskId === existing.id)
  if (pending && existing) {
    // An event echo must not overwrite fields awaiting export.
    const record = attachGitLabIssue(installation, kind, rule, existing, issue)
    record.updatedAt = Math.max(record.updatedAt, issue.updatedAt)
    return existing
  }
  const allowedMembers = new Set(scope.spaces.find(space => space.id === rule.spaceId)?.memberIds)
  const remoteIds = new Set(issue.assignees.map(item => item.id))
  const mapped = installation.members.filter(member => remoteIds.has(member.identity.id) && allowedMembers.has(member.accountId)).map(member => member.accountId)
  const prior = existing ? taskAssignees(existing) : []
  const managed = new Set(link?.managedMembers)
  const manual = prior.filter(item => item.kind !== 'member' || !managed.has(item.id))
  const picked = config.allowMultipleAssignees ? mapped.filter(id => !manual.some(item => item.id === id)) : manual.length ? [] : mapped.slice(0, 1)
  const combined = [...manual, ...picked.map(id => ({ kind: 'member' as const, id }))]
  const changed = JSON.stringify(prior) !== JSON.stringify(combined)
  const patch: TaskInput = { title, description, status, ...(changed ? config.allowMultipleAssignees
    ? { assignment: { mode: 'replace', assignees: combined } } : { assignee: combined[0] ?? null } : {}) }
  const remoteAuthor = issue.author?.id ?? issue.authorId
  const localAuthor = installation.members.find(member => member.identity.id === remoteAuthor && allowedMembers.has(member.accountId))
  const actorName = localAuthor && scope.assigneeName?.(rule.spaceId, { kind: 'member', id: localAuthor.accountId })
  const authorScope = { ...scope, actorId: localAuthor?.accountId ?? (remoteAuthor ? `gitlab:${installation.id}:${remoteAuthor}` : scope.actorId),
    actorName: actorName ?? (issue.author ? `@${issue.author.username} · ${provider}` : provider) }
  const task = existing ?? createTask(project, authorScope, rule.spaceId, { ...patch, typeId: type })
  if (existing && (title !== task.title || description !== task.description || status !== undefined && task.status !== status || changed)) {
    applyProject(project, scope, { type: 'task.update', id: task.id, patch })
  }
  const record = attachGitLabIssue(installation, kind, rule, task, issue)
  record.updatedAt = issue.updatedAt
  record.assignees = [...remoteIds]
  record.managedMembers = picked
  return task
}

export function syncGitLabNote(task: ProjectTask, link: GitLabLink, installation: GitLabInstallation, kind: GitLabKind, note: GitLabNote,
    author: (accountId: string) => string | undefined) {
  if (note.internal || note.system || /<!-- crewmesh-gitlab-backlink:/.test(note.body)) return false
  const existing = link.notes.find(item => item.remoteId === note.id)
  if (existing && existing.updatedAt >= note.updatedAt) return false
  const nonce = /<!-- crewmesh-gitlab-note:([a-z0-9_-]{24}) -->/i.exec(note.body)?.[1]
  const pending = nonce && installation.jobs.find(item => item.kind === 'comment' && item.nonce === nonce && item.taskId === task.id)
  if (pending && pending.kind === 'comment') {
    if (!existing && !link.notes.some(item => item.commentId === pending.commentId)) link.notes.push({ remoteId: note.id, commentId: pending.commentId, updatedAt: note.updatedAt, authoredBy: pending.actorId })
    return false
  }
  const body = gitLabRemoteDescription(note.body).slice(0, 8000)
  if (!body) return false
  const comment = existing && task.comments.find(item => item.id === existing.commentId)
  if (existing && (!comment || comment.deletedAt !== undefined)) return false
  if (comment) {
    comment.body = body
    comment.editedAt = note.updatedAt
    comment.revision = Math.max(comment.revision ?? comment.createdAt, Date.now()) + 1
    existing!.updatedAt = note.updatedAt
  } else {
    const member = installation.members.find(item => item.identity.id === note.author.id)
    const name = member && author(member.accountId)
    const id = randomUUID()
    task.comments.push({ id, authorId: member && name ? member.accountId : `gitlab:${installation.id}:${note.author.id}`,
      authorName: `${name ?? `@${note.author.username}`} · ${repositoryLabel(kind)}`, body, createdAt: note.createdAt })
    link.notes.push({ remoteId: note.id, commentId: id, updatedAt: note.updatedAt })
  }
  task.updatedAt = Math.max(Date.now(), task.updatedAt + 1)
  return true
}

export function queueGitLabHistory(installation: GitLabInstallation, rule: GitLabRule) {
  installation.jobs = installation.jobs.filter(job => job.ruleId !== rule.id || job.kind !== 'history')
  rule.history = 'queued'
  queueGitLabJob(installation, rule, { kind: 'history', cursor: 1 })
}
