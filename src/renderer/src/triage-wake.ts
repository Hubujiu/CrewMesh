import { defaultProjectConfig, taskStatusGroup } from '../../shared/project.ts'
import type { ProjectConfig, ProjectView } from '../../shared/project.ts'
import type { Space } from '../../shared/workspace'

// Bound clock drift detection while always waking at the nearest future deadline.
export const triageClockCheckMs = 30_000
export function triageWakeDelay(deadlines: readonly (number | undefined)[], now: number): number | undefined {
  let hasDeadline = false
  let nearest = Infinity
  for (const deadline of deadlines) {
    if (typeof deadline !== 'number' || !Number.isFinite(deadline) || deadline <= 0) continue
    hasDeadline = true
    if (deadline > now) nearest = Math.min(nearest, deadline)
  }
  return hasDeadline ? Math.max(1, Math.min(triageClockCheckMs, nearest - now)) : undefined
}

export function triageQueueDeadlines(project: ProjectView | undefined, spaces: readonly Space[]): ReadonlyMap<string, readonly number[]> {
  const queues = new Map<string, number[]>()
  if (!project) return queues
  const configs = new Map<string, ProjectConfig>(project.configs.map(config => [config.spaceId, config]))
  const visible = new Set(spaces.filter(space => space.role && !space.archived && configs.get(space.id)?.triageEnabled !== false).map(space => space.id))
  for (const task of project.tasks) {
    if (task.archived || task.deletedAt !== undefined || !visible.has(task.spaceId)) continue
    let config = configs.get(task.spaceId)
    if (!config) {
      config = defaultProjectConfig(task.spaceId)
      configs.set(task.spaceId, config)
    }
    if (taskStatusGroup(task, config) !== 'triage') continue
    const deadline = task.triage?.snoozedUntil ?? 0
    const queue = queues.get(task.spaceId) ?? []
    queue.push(Number.isFinite(deadline) && deadline > 0 ? deadline : 0)
    queues.set(task.spaceId, queue)
  }
  return queues
}
