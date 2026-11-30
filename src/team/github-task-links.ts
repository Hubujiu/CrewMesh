import type { GitHubTaskLink } from '../shared/github-tasks.js'
import type { ProjectTask } from '../shared/project.js'
import type { GitHubTaskEvent } from './github-task-webhook.js'

const taskReference = /(?<![a-z0-9])([a-z0-9]{2,7}-[1-9][0-9]{0,14})(?![a-z0-9])/gi
const maxLinksPerTask = 200

export function linkGitHubTaskEvent(tasks: ProjectTask[], spaceIds: string[], event: GitHubTaskEvent): number {
  return linkRepositoryTaskEvent(tasks, spaceIds, event, 'githubLinks').length
}

type LinkField = 'githubLinks' | 'gitlabLinks' | 'azureLinks'
export type RepositoryTaskEvent = Pick<GitHubTaskEvent, 'kind' | 'repository'> & {
  items: (GitHubTaskEvent['items'][number] & { authorName?: string })[]
}

export function linkRepositoryTaskEvent(tasks: ProjectTask[], spaceIds: string[], event: RepositoryTaskEvent, field: LinkField, source?: string) {
  const scopedTasks = tasks.filter(task => spaceIds.includes(task.spaceId) && !task.archived && task.deletedAt === undefined)
  const tasksByKey = new Map(scopedTasks.map(task => [task.key.toUpperCase(), task]))
  const previousTargets = new Map<string, ProjectTask[]>()
  for (const task of scopedTasks) {
    for (const link of task[field] ?? []) {
      if (link.kind !== event.kind || link.repository !== event.repository || link.source !== source) continue
      const targets = previousTargets.get(link.id) ?? []
      targets.push(task)
      previousTargets.set(link.id, targets)
    }
  }

  const changed: { task: ProjectTask; link: GitHubTaskLink }[] = []
  for (const item of event.items) {
    const targets = new Set(previousTargets.get(item.id))
    for (const [, key] of item.text.matchAll(taskReference)) {
      const task = tasksByKey.get(key.toUpperCase())
      if (task) targets.add(task)
    }
    const link: GitHubTaskLink = {
      id: item.id, kind: event.kind, repository: event.repository, url: item.url, title: item.title,
      state: item.state, observedAt: item.observedAt, ...(source ? { source } : {}), ...(item.authorName ? { authorName: item.authorName } : {}),
    }
    for (const task of targets) {
      if (applyLink(task, link, field)) changed.push({ task, link })
    }
  }
  return changed
}

function applyLink(task: ProjectTask, link: GitHubTaskLink, field: LinkField): boolean {
  const links = task[field] ??= []
  const index = links.findIndex(existing => existing.kind === link.kind && existing.repository === link.repository && existing.id === link.id && existing.source === link.source)
  if (index === -1) {
    if (links.length >= maxLinksPerTask) return false
    links.push(link)
    return true
  }
  const existing = links[index]
  if ((existing.observedAt ?? 0) > (link.observedAt ?? 0) || (existing.state === 'merged' && link.state !== 'merged')) return false
  if (existing.title === link.title && existing.state === link.state && existing.observedAt === link.observedAt && existing.authorName === link.authorName) return false
  links[index] = link
  return true
}
