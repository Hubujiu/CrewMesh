import type { GitHubActor, GitHubAppProvider, GitHubIssue } from './github-app.js'
import type { GitHubUser } from './github-user-state.js'

type Base = { teamId: string; repository: string }
export type GitHubWork =
  | (Base & { kind: 'history'; page: number })
  | (Base & { kind: 'export'; number?: number; title: string; body: string; state: 'open' | 'closed'; includePublic: boolean; marker: string; recoverySince?: number; fields?: { title?: boolean; body?: boolean; state?: boolean; assignee?: boolean }; actor?: GitHubActor; assignee?: { previous?: GitHubUser | GitHubUser[]; desired?: GitHubUser | GitHubUser[] } })
  | (Base & { kind: 'comment'; number: number; body: string; marker: string; includePublic: boolean; actor?: GitHubActor })
  | (Base & { kind: 'backlink'; number: number; body: string; marker: string; private: boolean; public: boolean })
export type GitHubWorkResult =
  | { kind: 'history'; items: GitHubIssue[]; hasNext: boolean }
  | { kind: 'export'; issue?: GitHubIssue }
  | { kind: 'backlink' }
  | { kind: 'comment'; posted: boolean }

export function githubAssigneeList(value: GitHubUser | GitHubUser[] | undefined): GitHubUser[] {
  return Array.isArray(value) ? value : value ? [value] : []
}

export async function runGitHubWork(provider: GitHubAppProvider, work: GitHubWork): Promise<GitHubWorkResult> {
  const { teamId, repository } = work
  if (work.kind === 'history') {
    const result = await provider.issues(teamId, repository, work.page)
    return { kind: 'history', ...result }
  }
  // A failed visibility lookup must never be treated as permission to write.
  const visibility = await provider.check(teamId, repository)
  if (work.kind === 'backlink') {
    if (visibility.private ? !work.private : !work.public) return { kind: 'backlink' }
    await provider.ensureBacklink(teamId, repository, work.number, { body: work.body, marker: work.marker })
    return { kind: 'backlink' }
  }
  if (work.kind === 'comment') {
    if (!visibility.private && !work.includePublic) return { kind: 'comment', posted: false }
    if (!work.actor) throw new Error('Connect your GitHub account to post this comment')
    if (!provider.ensureUserComment) throw new Error('GitHub user comments are unavailable')
    await provider.ensureUserComment(teamId, repository, work.number, { body: work.body, marker: work.marker }, work.actor)
    return { kind: 'comment', posted: true }
  }
  if (!visibility.private && !work.includePublic) return { kind: 'export' }
  if (!work.marker || !work.marker.trim()) throw new Error('Missing GitHub export marker')
  const body = `${work.body}\n\n${work.marker}`
  let number = work.number
  let recovered = false
  if (number === undefined && work.recoverySince !== undefined) {
    if (!Number.isFinite(work.recoverySince)) throw new Error('Invalid GitHub recovery time')
    const since = new Date(work.recoverySince).toISOString()
    for (let page = 1; page <= 100; page++) {
      const result = await provider.issues(teamId, repository, page, since)
      const found = result.items.find(item => item.body.includes(work.marker))
      if (found) { number = found.number; recovered = true; break }
      if (!result.hasNext) break
      if (page === 100) throw new Error('GitHub recovery search exceeded its page limit')
    }
  }
  const desired = githubAssigneeList(work.assignee?.desired)
  const desiredIds = new Set(desired.map(item => item.id))
  const obsolete = new Set(githubAssigneeList(work.assignee?.previous).filter(item => !desiredIds.has(item.id)).map(item => item.id))
  const validAssignees = (items: GitHubIssue['assignees']): items is GitHubUser[] => Array.isArray(items) && items.every(item =>
    item && Number.isSafeInteger(item.id) && item.id > 0 && typeof item.login === 'string' && !!item.login)
  const verifyDesired = (issue: GitHubIssue) => {
    if (desired.length && (!validAssignees(issue.assignees) || desired.some(item => !issue.assignees!.some(remote => remote.id === item.id)))) throw new Error('GitHub did not assign the requested user; check repository access and retry')
  }
  if (number !== undefined) {
    const fields = recovered ? undefined : work.fields
    const patch: { title?: string; body?: string; state?: 'open' | 'closed'; assignees?: string[] } = {
      ...(!fields || fields.title ? { title: work.title } : {}),
      ...(!fields || fields.body ? { body: recovered ? body : work.body } : {}),
      ...(!fields || fields.state ? { state: work.state } : {}),
    }
    let current: GitHubIssue | undefined
    if (work.assignee && (!fields || fields.assignee)) {
      if (!provider.getIssue) throw new Error('GitHub assignee lookup is unavailable')
      current = await provider.getIssue(teamId, repository, number)
      if (!validAssignees(current.assignees)) throw new Error('GitHub did not return a valid assignee list')
      if (provider.addAssignee && provider.removeAssignee) {
        for (const target of desired) {
          if (!validAssignees(current.assignees)) throw new Error('GitHub did not return a valid assignee list')
          if (!current.assignees.some(item => item.id === target.id)) current = await provider.addAssignee(teamId, repository, number, target.login)
        }
        verifyDesired(current)
        for (const id of obsolete) {
          if (!validAssignees(current.assignees)) throw new Error('GitHub did not return a valid assignee list')
          const previous = current.assignees.find(item => item.id === id)
          if (previous) current = await provider.removeAssignee(teamId, repository, number, previous.login)
        }
      } else {
        const next = current.assignees.filter(item => !obsolete.has(item.id))
        for (const target of desired) if (!next.some(item => item.id === target.id)) next.push(target)
        const changed = next.length !== current.assignees.length || next.some(item => !current!.assignees!.some(existing => existing.id === item.id))
        if (changed) patch.assignees = next.map(item => item.login)
      }
    }
    if (Object.keys(patch).length === 0 && current) { verifyDesired(current); return { kind: 'export', issue: current } }
    const issue = await provider.updateIssue(teamId, repository, number, patch, work.actor)
    if (work.assignee && (!fields || fields.assignee)) verifyDesired(issue)
    return { kind: 'export', issue }
  }
  const separateAssignment = !!(desired.length && provider.addAssignee && provider.removeAssignee)
  let issue = await provider.createIssue(teamId, repository, { title: work.title, body, ...(desired.length && !separateAssignment ? { assignees: desired.map(item => item.login) } : {}) }, work.actor)
  if (separateAssignment) for (const target of desired) issue = await provider.addAssignee!(teamId, repository, issue.number, target.login)
  verifyDesired(issue)
  if (work.state === 'closed') issue = await provider.updateIssue(teamId, repository, issue.number, { state: 'closed' }, work.actor)
  return { kind: 'export', issue }
}
