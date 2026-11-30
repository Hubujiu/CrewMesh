import type { Snapshot } from '../../shared/application-api'
import { localDate } from '../../shared/local-date'
import { defaultProjectConfig, taskStatusLabel, taskChoiceFilters, taskFilterChoices, taskStatusGroup, taskAssignees, taskAssigneeKey } from '../../shared/project'
import type { ProjectCommand, ProjectTask, ProjectView, TaskChoiceFilter, TaskFilters, TaskStatusGroup, TaskStatusLocale, TaskAssignee } from '../../shared/project'
import type { WorkspaceResult } from '../../shared/workspace'
import type { UiLanguage } from '../../shared/ui-language'

export type ProjectMutation = (command: ProjectCommand, onSuccess?: (result: WorkspaceResult) => void) => void

export function configFor(project: ProjectView, id: string) {
  return project.configs.find(config => config.spaceId === id) ?? defaultProjectConfig(id)
}

export function statusName(task: ProjectTask, project: ProjectView, locale: TaskStatusLocale = 'zh-CN') {
  const status = configFor(project, task.spaceId).statuses.find(status => status.id === task.status)
  return status ? taskStatusLabel(status, locale) : task.status
}

export function statusColor(task: ProjectTask, project: ProjectView) {
  return configFor(project, task.spaceId).statuses.find(status => status.id === task.status)?.color
}

export function taskAgentIdentity(task: ProjectTask, snapshot: Snapshot, id: string) {
  return snapshot.agents.find(agent => agent.id === id) ?? task.agentSnapshots?.find(agent => agent.id === id)
}

export function assigneeDisplayName(assignee: TaskAssignee, snapshot: Snapshot, language: UiLanguage, task: ProjectTask) {
  const english = language === 'en'
  if (assignee.kind === 'member') return snapshot.workspace.members.find(member => member.id === assignee.id)?.name ?? (english ? 'Former member' : '已离开成员')
  if (assignee.kind === 'crew') {
    const crew = snapshot.workspace.operations?.crews.find(item => item.id === assignee.id)
    return crew ? `${crew.name} · ${english ? 'Crew' : '小队'}` : english ? 'Crew unavailable' : '小队不可用'
  }
  return taskAgentIdentity(task, snapshot, assignee.id)?.name ?? (english ? 'Archived agent' : '已停用 Agent')
}

export function assigneeName(task: ProjectTask, snapshot: Snapshot, language: UiLanguage = 'zh-CN') {
  const names = taskAssignees(task).map(assignee => assigneeDisplayName(assignee, snapshot, language, task))
  if (task.hasHiddenAssignees) names.push(language === 'en' ? 'Other assignees' : '其他处理人')
  return language === 'en' ? names.join(', ') || 'Unassigned' : names.join('、') || '未指派'
}

export function taskMemberFieldChoices(snapshot: Snapshot, spaceId?: string) {
  const spaces = new Set(snapshot.workspace.spaces.filter(space => !space.archived && (spaceId === undefined || space.id === spaceId)).map(space => space.id))
  return {
    agents: snapshot.agents.filter(agent => spaces.has(agent.authorization.spaceId) && !agent.authorization.archived)
      .map(agent => ({ id: agent.id, name: agent.name, private: agent.authorization.visibility === 'private' })),
    crews: (snapshot.workspace.operations?.crews ?? []).filter(crew => spaces.has(crew.spaceId) && !crew.archived)
      .map(crew => ({ id: crew.id, name: crew.name, private: crew.visibility === 'private' })),
  }
}

export function groupOf(task: ProjectTask, project: ProjectView): TaskStatusGroup {
  return taskStatusGroup(task, configFor(project, task.spaceId))
}

export function taskRelationsByTask(tasks: readonly ProjectTask[]) {
  const related = new Map<string, Set<string>>()
  for (const task of tasks) {
    for (const relation of task.relations) {
      for (const id of [task.id, relation.taskId]) {
        const types = related.get(id) ?? new Set<string>()
        types.add(relation.typeId)
        related.set(id, types)
      }
    }
  }
  return related
}

export function matchesTaskChoice(task: ProjectTask, key: TaskChoiceFilter, value: string, accountId?: string, relations?: ReadonlySet<string>) {
  switch (key) {
    case 'assignee':
      if (value === 'none') return taskAssignees(task).length === 0 && !task.hasHiddenAssignees
      if (value === 'mine') return taskAssignees(task).some(assignee => assignee.kind === 'member' && assignee.id === accountId)
      return taskAssignees(task).some(assignee => taskAssigneeKey(assignee) === value)
    case 'labelId': return value === 'none' ? task.labels.length === 0 : task.labels.includes(value)
    case 'relationTypeId':
      if (value === 'any') return !!relations?.size
      if (value === 'none') return !relations?.size
      return !!relations?.has(value)
    case 'epicId':
    case 'iterationId': return (task[key] ?? 'none') === value
    default: return task[key] === value
  }
}

export function matchesTask(task: ProjectTask, filters: TaskFilters, accountId?: string, relations?: ReadonlySet<string>, omit?: TaskChoiceFilter) {
  const query = filters.query?.trim().toLocaleLowerCase()
  if (query && !`${task.key} ${task.title} ${task.description}`.toLocaleLowerCase().includes(query)) return false
  const range = filters.date
  if (range && (range.from || range.to)) {
    const value = range.field === 'created' ? localDate(task.createdAt) : range.field === 'start' ? task.startDate : task.dueDate
    if (!value || (range.from && value < range.from) || (range.to && value > range.to)) return false
  }
  return taskChoiceFilters.every(key => {
    if (key === omit) return true
    const values = taskFilterChoices(filters, key)
    return !values.length || values.some(value => matchesTaskChoice(task, key, value, accountId, relations))
  })
}

export function spaceWritable(space: { archived: boolean; role?: string } | undefined) {
  return !!space?.role && space.role !== 'guest' && !space.archived
}

export const shortDateTime = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
})
