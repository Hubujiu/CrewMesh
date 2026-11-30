import type { Snapshot } from '../../shared/application-api'
import { taskFilterChoices, taskPriorityOptions, taskRelationLabels, taskStatusLabel } from '../../shared/project'
import { readUiLanguage } from '../../shared/ui-language'
import type { ProjectTask, ProjectView, TaskChoiceFilter, TaskFilters, TaskGroupBy, TaskStatusGroup, TaskStatusLocale } from '../../shared/project'
import type { Space } from '../../shared/workspace'
import { configFor } from './project-ui'
import type { DisplayGroup } from './task-display-data'

export type TaskFilterOption = { id: string; name: string; marker?: string }
type TaskFilterOptions = Record<TaskChoiceFilter, TaskFilterOption[]>

export function taskFilterOptions(project: ProjectView, snapshot: Snapshot, spaces: Space[], tasks: ProjectTask[], filters: TaskFilters, statusLocale: TaskStatusLocale, t: (zh: string, en: string) => string): TaskFilterOptions {
  const ids = new Set(spaces.map(item => item.id))
  const configs = spaces.map(space => configFor(project, space.id))
  const inMultipleSpaces = spaces.length > 1
  const spaceName = (id: string) => spaces.find(space => space.id === id)?.name
  const inSpace = (name: string, id: string) => inMultipleSpaces && spaceName(id) ? `${name} · ${spaceName(id)}` : name
  const unique = (items: TaskFilterOption[]) => [...new Map(items.map(item => [item.id, item])).values()]
  const members = unique(spaces.flatMap(space => (space.members ?? []).map(member => ({ id: member.id, name: member.name }))))
  const memberNames = new Map([...snapshot.workspace.members, ...members].map(member => [member.id, member.name]))
  const creators = [...new Set(tasks.map(task => task.creatorId))]
  const legacyLowest = tasks.some(task => task.priority === 'lowest') || taskFilterChoices(filters, 'priority').includes('lowest')
  const language = readUiLanguage(snapshot.account.current?.uiLanguage)
  return {
    status: unique(configs.flatMap(config => config.statuses.map(status => ({ id: status.id, name: taskStatusLabel(status, statusLocale), marker: status.group })))),
    priority: taskPriorityOptions(snapshot.workspace.organizationTaskDefaults?.priorityLevels, legacyLowest ? 'lowest' : undefined, language).map(([id, name]) => ({ id, name })),
    typeId: unique(configs.flatMap(config => config.types.map(type => ({ id: type.id, name: type.name })))),
    assignee: [{ id: 'mine', name: t('我', 'Me') }, { id: 'none', name: t('未指派', 'Unassigned') },
      ...members.filter(member => member.id !== snapshot.account.current?.id).map(member => ({ id: `member:${member.id}`, name: member.name })),
      ...snapshot.agents.filter(agent => ids.has(agent.authorization.spaceId ?? '')).map(agent => ({ id: `agent:${agent.id}`, name: `${agent.name} · Agent` })),
      ...(snapshot.workspace.operations?.crews ?? []).filter(crew => ids.has(crew.spaceId)).map(crew => ({ id: `crew:${crew.id}`, name: t(`${crew.name} · 小队`, `${crew.name} · Crew`) }))],
    labelId: [{ id: 'none', name: t('无标签', 'No label') }, ...unique(configs.flatMap(config => config.labels.map(label => ({ id: label.id, name: inSpace(label.name, config.spaceId) }))))],
    epicId: [{ id: 'none', name: t('无专项', 'No epic') }, ...project.epics.filter(epic => ids.has(epic.spaceId) || epic.additionalSpaceIds.some(id => ids.has(id))).map(epic => ({ id: epic.id, name: inSpace(epic.name, epic.spaceId) }))],
    iterationId: [{ id: 'none', name: t('无迭代', 'No iteration') }, ...project.iterations.filter(item => ids.has(item.spaceId)).map(item => ({ id: item.id, name: inSpace(item.name, item.spaceId) }))],
    creatorId: creators.map(id => ({ id, name: memberNames.get(id) ?? t('已离开成员', 'Former member') })),
    relationTypeId: [{ id: 'any', name: t('有关联', 'Has relations') }, { id: 'none', name: t('无关联', 'No relations') }, ...unique(configs.flatMap(config => config.relationTypes.map(type => {
      const labels = taskRelationLabels(type, language)
      return { id: type.id, name: type.symmetric ? labels.name : `${labels.name} / ${labels.incoming}` }
    })))],
  }
}

const groupFilters = { status: 'status', assignee: 'assignee', priority: 'priority', type: 'typeId', epic: 'epicId', iteration: 'iterationId' } as const

export function taskGroupingOptions(key: TaskGroupBy, options: TaskFilterOptions, filters: TaskFilters, actor: { id: string; name: string } | null): DisplayGroup[] {
  if (key === 'none') return []
  const filterKey = groupFilters[key]
  const selected = taskFilterChoices(filters, filterKey)
  return options[filterKey].flatMap(option => {
    const id = option.id === 'mine' && actor ? `member:${actor.id}` : option.id
    if (selected.length && !selected.includes(option.id) && !selected.includes(id)) return []
    return [{ id, label: option.id === 'mine' ? actor?.name ?? option.name : option.name, tone: option.marker as TaskStatusGroup | undefined }]
  })
}
