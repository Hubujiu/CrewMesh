import type { Snapshot } from '../../shared/application-api'
import { hasIterationSchedule, isSpaceModuleEnabled } from '../../shared/project'
import { parseWorkspaceDeepLink } from '../../shared/task-deep-link'
import type { WorkspaceDeepLink } from '../../shared/task-deep-link'

export const spaceSearchCommands = {
  'create-task': '新建任务',
  'create-epic': '新建专项',
  'open-space': '打开空间',
  'open-iterations': '打开迭代',
  'open-current-iteration': '打开当前迭代',
  'open-upcoming-iteration': '打开即将开始的迭代',
  'open-iteration-archive': '打开归档',
} as const

export type SpaceSearchCommand = keyof typeof spaceSearchCommands

export function isSpaceSearchCommand(id: string): id is SpaceSearchCommand {
  return Object.hasOwn(spaceSearchCommands, id)
}

export function globalSearchSpaces(snapshot: Snapshot) {
  return snapshot.workspace.spaces.filter(item => item.role && !item.archived)
}

export function searchCommandSpaces(snapshot: Snapshot, command: SpaceSearchCommand) {
  const spaces = globalSearchSpaces(snapshot)
  const project = snapshot.workspace.project
  if (command === 'open-space') return spaces
  if (command === 'create-task') return spaces.filter(space => space.role !== 'guest')
  if (!project) return []
  if (command === 'create-epic') return spaces.filter(space => space.role !== 'guest' && isSpaceModuleEnabled(project, space.id, 'epics'))
  return spaces.filter(space => isSpaceModuleEnabled(project, space.id, 'iterations'))
}

export function searchIterationTarget(snapshot: Snapshot, spaceId: string, command: SpaceSearchCommand) {
  const iterations = snapshot.workspace.project?.iterations.filter(item => item.spaceId === spaceId) ?? []
  if (command === 'open-current-iteration') return {
    iterationId: iterations.find(item => item.status === 'active')?.id,
    iterationStatus: 'active' as const,
  }
  if (command === 'open-upcoming-iteration') return {
    iterationId: iterations.filter(item => item.status === 'planned' && hasIterationSchedule(item))
      .sort((left, right) => left.startDate.localeCompare(right.startDate))[0]?.id,
    iterationStatus: 'planned' as const,
  }
  if (command === 'open-iteration-archive') return { iterationStatus: 'completed' as const }
  return {}
}

type SearchLink =
  | { kind: 'workspace'; title: string; target: WorkspaceDeepLink }
  | { kind: 'task' | 'document' | 'conversation'; title: string; id: string }

export function resolveGlobalSearchLink(value: string): SearchLink | undefined {
  const text = value.trim()
  const target = parseWorkspaceDeepLink(text)
  if (target) {
    const label = 'kind' in target ? '组织' : 'taskId' in target ? '任务' : 'epicId' in target ? '专项' : 'iterationId' in target ? '迭代' : 'documentId' in target ? '文档' : '对话'
    return { kind: 'workspace', title: `打开${label}链接`, target }
  }
  const legacy = /^crewmesh:\/\/(task|document|conversation)\/([A-Za-z0-9_-]{1,128})\/?$/i.exec(text)
  if (!legacy) return
  const kind = legacy[1].toLowerCase() as 'task' | 'document' | 'conversation'
  if (kind === 'document' && text.endsWith('/')) return
  return { kind, id: legacy[2], title: `打开${{ task: '任务', document: '文档', conversation: '对话' }[kind]}链接` }
}
