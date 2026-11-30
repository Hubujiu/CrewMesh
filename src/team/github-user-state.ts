import type { GitHubDeviceAuthorization } from '../shared/github-identity.js'
import { taskHasAssignee } from '../shared/project.js'
import type { ProjectTask, TaskAssignmentChange, TaskAssignee } from '../shared/project.js'
import type { GitHubIssueReference } from '../shared/github-tasks.js'

export type GitHubUser = { id: number; login: string }
export interface GitHubUserBinding extends GitHubUser { accountId: string; grant: string; credential: string }
export interface GitHubAuthor { accountId: string; grant: string }

export interface GitHubDeviceSession {
  owner: string
  expiresAt: number
  pollAfter: number
  interval: number
  deviceCode?: string
  userCode?: string
  verificationUrl?: string
  inProgress?: boolean
}

export function devicePrompt(session: GitHubDeviceSession): GitHubDeviceAuthorization | undefined {
  if (!session.userCode || !session.verificationUrl) return undefined
  const { expiresAt, pollAfter, userCode, verificationUrl } = session
  return { expiresAt, pollAfter, userCode, verificationUrl }
}

export function githubAccountKey(teamId: string, accountId: string): string { return `${teamId}:${accountId}` }

export function mappedGitHubAssignee(
  assignees: GitHubUser[] | undefined,
  current: TaskAssignee | undefined,
  members: GitHubUserBinding[],
): { assignee?: TaskAssignee | null; managedAssignee?: GitHubUser } | undefined {
  if (assignees === undefined || current && current.kind !== 'member') return undefined
  const existing = current && members.find(member => member.accountId === current.id)
  const remoteCurrent = existing && assignees.find(user => user.id === existing.id)
  if (remoteCurrent) return { managedAssignee: remoteCurrent }
  for (const remote of assignees) {
    const local = members.find(member => member.id === remote.id)
    if (local) return { assignee: { kind: 'member', id: local.accountId }, managedAssignee: remote }
  }
  return { assignee: existing ? null : undefined }
}

export function githubManagedAssignees(issue: GitHubIssueReference | undefined): GitHubUser[] {
  return issue?.managedAssignees ?? (issue?.managedAssignee ? [issue.managedAssignee] : [])
}

export function mappedGitHubAssignees(assignees: GitHubUser[] | undefined, task: ProjectTask | undefined, members: GitHubUserBinding[]):
  { assignment: TaskAssignmentChange; managedAssignees: GitHubUser[]; importedAssignees: NonNullable<GitHubIssueReference['importedAssignees']> } | undefined {
  if (assignees === undefined) return undefined
  const previous = (task?.githubIssue?.importedAssignees ?? []).filter(item => members.some(member => member.accountId === item.accountId && member.id === item.id))
  const remoteUsers = new Map(assignees.map(item => [item.id, item]))
  const retained = previous.filter(item => remoteUsers.has(item.id) && task && taskHasAssignee(task, 'member', item.accountId))
  const remove: TaskAssignee[] = previous.filter(item => !remoteUsers.has(item.id) && task && taskHasAssignee(task, 'member', item.accountId))
    .map(item => ({ kind: 'member', id: item.accountId }))
  const add: TaskAssignee[] = []
  const managedAssignees: GitHubUser[] = []
  for (const member of members) {
    const remote = remoteUsers.get(member.id)
    if (!remote) continue
    managedAssignees.push(remote)
    if (task && taskHasAssignee(task, 'member', member.accountId)) continue
    add.push({ kind: 'member', id: member.accountId })
    retained.push({ id: member.id, accountId: member.accountId })
  }
  return { assignment: { mode: 'modify', add, remove }, managedAssignees, importedAssignees: retained }
}
