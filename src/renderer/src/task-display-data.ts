import type { Snapshot } from '../../shared/application-api'
import { taskPriorities, taskPriorityLabel, taskAssignees, taskAssigneeKey } from '../../shared/project'
import type { ProjectTask, ProjectView, TaskDisplayProperty, TaskDisplaySettings, TaskGroupBy, TaskInput, TaskLayout, TaskStatusGroup, TaskStatusLocale } from '../../shared/project'
import { readUiLanguage } from '../../shared/ui-language'
import type { UiLanguage } from '../../shared/ui-language'
import { localDate } from '../../shared/local-date'
import { assigneeDisplayName, assigneeName, configFor, groupOf, statusName } from './project-ui'

const priorityOrder = Object.keys(taskPriorities)
const locale = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
const all = 'all'
const none = 'none'

export type DisplayGroup = { id: string; label: string; tone?: TaskStatusGroup }
export type TaskGroup = DisplayGroup & { tasks: ProjectTask[] }

export function taskGroupId(task: ProjectTask, by: TaskGroupBy): string {
  switch (by) {
    case 'status': return task.status
    case 'priority': return task.priority
    case 'assignee': return taskGroupIds(task, by)[0]
    case 'type': return task.typeId
    case 'epic': return task.epicId ?? none
    case 'iteration': return task.iterationId ?? none
    case 'none': return all
  }
}

// A visible task may belong to several assignee groups. Hidden identities never become unassigned.
export function taskGroupIds(task: ProjectTask, by: TaskGroupBy): string[] {
  if (by !== 'assignee') return [taskGroupId(task, by)]
  const ids = taskAssignees(task).map(taskAssigneeKey)
  if (task.hasHiddenAssignees && !ids.length) return ['hidden']
  return ids.length ? ids : [none]
}

function taskGroupLabel(task: ProjectTask, by: Exclude<TaskGroupBy, 'none'>, project: ProjectView, snapshot: Snapshot, statusLocale: TaskStatusLocale, language: UiLanguage): string {
  const english = language === 'en'
  switch (by) {
    case 'status': return statusName(task, project, statusLocale)
    case 'priority': return taskPriorityLabel(task.priority, language)
    case 'assignee': return assigneeName(task, snapshot, language)
    case 'type': return configFor(project, task.spaceId).types.find(type => type.id === task.typeId)?.name ?? (english ? 'Task type unavailable' : '类型不可用')
    case 'epic': return project.epics.find(item => item.id === task.epicId)?.name ?? (english ? 'No epic' : '无专项')
    case 'iteration': return project.iterations.find(item => item.id === task.iterationId)?.name ?? (english ? 'No iteration' : '无迭代')
  }
}

export function groupTasks(tasks: ProjectTask[], by: TaskGroupBy, seeds: readonly DisplayGroup[], showEmpty: boolean, project: ProjectView, snapshot: Snapshot, statusLocale: TaskStatusLocale = 'zh-CN'): TaskGroup[] {
  const language = readUiLanguage(snapshot.account?.current?.uiLanguage)
  if (by === 'none') return [{ id: all, label: language === 'en' ? 'All tasks' : '全部任务', tasks }]
  const groups = new Map(seeds.map(seed => [seed.id, { ...seed, tasks: [] as ProjectTask[] }]))
  for (const task of tasks) for (const id of taskGroupIds(task, by)) {
    const known = groups.get(id)
    if (known) known.tasks.push(task)
    else {
      const assignee = by === 'assignee' ? taskAssignees(task).find(item => taskAssigneeKey(item) === id) : undefined
      const label = id === 'hidden' && by === 'assignee' ? (language === 'en' ? 'Other assignees' : '其他处理人') :
        assignee ? assigneeDisplayName(assignee, snapshot, language, task) : taskGroupLabel(task, by, project, snapshot, statusLocale, language)
      groups.set(id, { id, label, tone: by === 'status' ? groupOf(task, project) : undefined, tasks: [task] })
    }
  }
  return [...groups.values()].filter(group => showEmpty || group.tasks.length > 0)
}

export function taskGroupPatch(by: TaskGroupBy, id: string): Partial<TaskInput> {
  switch (by) {
    case 'status': return { status: id }
    case 'priority': return { priority: id as ProjectTask['priority'] }
    case 'type': return { typeId: id }
    case 'iteration': return { iterationId: id === none ? null : id }
    case 'epic': return { epicId: id === none ? null : id }
    case 'assignee': {
      const [kind, value] = id.split(':')
      if (kind === 'member' || kind === 'agent' || kind === 'crew') return { assignee: { kind, id: value } }
      return { assignee: null }
    }
    case 'none': return {}
  }
}

export function taskListGroups({ tasks, layout, display, columnOptions, rowOptions, project, snapshot, statusLocale }: {
  tasks: ProjectTask[]; layout: TaskLayout; display: TaskDisplaySettings; columnOptions: readonly DisplayGroup[]; rowOptions: readonly DisplayGroup[]
  project: ProjectView; snapshot: Snapshot; statusLocale: TaskStatusLocale
}) {
  const { groupBy, subgroupBy } = display
  const emptyGroups = layout === 'list' && display.showEmptyColumns && groupBy !== 'none'
  const emptySubgroups = layout === 'list' && display.showEmptyRows && subgroupBy !== 'none'
  const first = groupTasks(tasks, groupBy, columnOptions, emptyGroups, project, snapshot, statusLocale)
  return first.flatMap(group => {
    const subgroup = emptyGroups && !group.tasks.length ? 'none' : subgroupBy
    return groupTasks(group.tasks, subgroup, rowOptions, emptySubgroups, project, snapshot, statusLocale).map(sub => ({
      id: JSON.stringify([group.id, sub.id]),
      groupId: group.id,
      subgroupId: sub.id,
      preset: { ...taskGroupPatch(groupBy, group.id), ...taskGroupPatch(subgroup, sub.id) },
      label: [groupBy !== 'none' ? group.label : undefined, subgroup !== 'none' ? sub.label : undefined].filter(Boolean).join(' · ') || undefined,
      tasks: sub.tasks,
    }))
  })
}

export function taskMatchesDisplay(task: ProjectTask, display: TaskDisplaySettings, project: ProjectView, now: number) {
  if (!display.showSubtasks && task.parentId) return false
  if (display.completion === 'all' || groupOf(task, project) !== 'done') return true
  if (display.completion === 'open') return false
  return task.completedAt !== undefined && task.completedAt >= now - (display.completion === 'week' ? 7 : 30) * 86_400_000
}

type TaskListRow = { task: ProjectTask; depth: number; context?: true }

export function taskListRows(tasks: readonly ProjectTask[], visible: ReadonlyMap<string, ProjectTask>, folded: ReadonlySet<string>, nested = true) {
  const children = new Map<string, ProjectTask[]>()
  if (!nested) return { rows: tasks.map((task): TaskListRow => ({ task, depth: 0 })), children }
  const ids = new Set(tasks.map(task => task.id))
  const parents = new Map<string, ProjectTask>()
  for (const task of tasks) {
    const parent = task.parentId ? visible.get(task.parentId) : undefined
    if (!parent || parent.id === task.id || parent.spaceId !== task.spaceId) continue
    parents.set(task.id, parent)
    const siblings = children.get(parent.id) ?? []
    siblings.push(task)
    children.set(parent.id, siblings)
  }

  const rows: TaskListRow[] = []
  const visited = new Set<string>()
  const contextParents = new Set<string>()
  function visit(root: ProjectTask, level: number) {
    const stack = [{ task: root, depth: level, hidden: false }]
    while (stack.length) {
      const { task, depth, hidden } = stack.pop()!
      if (visited.has(task.id)) continue
      visited.add(task.id)
      if (!hidden) rows.push({ task, depth })
      const descendantsHidden = hidden || folded.has(task.id)
      const direct = children.get(task.id) ?? []
      for (let index = direct.length - 1; index >= 0; index--) stack.push({ task: direct[index], depth: depth + 1, hidden: descendantsHidden })
    }
  }
  for (const task of tasks) {
    const parent = parents.get(task.id)
    if (parent && ids.has(parent.id)) continue
    if (!parent) {
      visit(task, 0)
    } else if (!contextParents.has(parent.id)) {
      contextParents.add(parent.id)
      rows.push({ task: parent, depth: 0, context: true })
      for (const child of children.get(parent.id) ?? []) visit(child, 1)
    }
  }
  // Old or invalid cyclic links leave each task visible once.
  for (const task of tasks) if (!visited.has(task.id)) visit(task, 0)
  return { rows, children }
}

export function sortDisplayTasks(tasks: ProjectTask[], display: TaskDisplaySettings, project: ProjectView, snapshot: Snapshot) {
  const manual = display.sortBy === 'manual'
  const direction = manual || display.sortDirection === 'asc' ? 1 : -1
  const values = tasks.map(task => {
    const by = display.sortBy
    let value: string | number | undefined
    if (by === 'manual') value = task.manualOrder ?? task.number
    else if (by === 'priority') value = priorityOrder.indexOf(task.priority)
    else if (by === 'status') value = configFor(project, task.spaceId).statuses.findIndex(status => status.id === task.status)
    else if (by === 'assignee') value = taskAssignees(task).length || task.hasHiddenAssignees ? assigneeName(task, snapshot) : undefined
    else value = task[by]
    return { task, value, completed: !manual && display.completedNewestFirst && groupOf(task, project) === 'done' }
  })
  return values.sort((a, b) => {
    if (a.completed !== b.completed) return Number(a.completed) - Number(b.completed)
    if (a.completed && b.completed) {
      const byCompletion = (b.task.completedAt ?? 0) - (a.task.completedAt ?? 0)
      if (byCompletion) return byCompletion
    }
    if (a.value === undefined || b.value === undefined) {
      if (a.value !== b.value) return a.value === undefined ? 1 : -1
    } else {
      const order = typeof a.value === 'number' && typeof b.value === 'number' ? a.value - b.value : locale.compare(String(a.value), String(b.value))
      if (order) return direction * order
    }
    if (manual && a.task.number !== b.task.number) return a.task.number - b.task.number
    return locale.compare(a.task.key, b.task.key) || locale.compare(a.task.id, b.task.id)
  }).map(entry => entry.task)
}

export function taskPropertyValue(task: ProjectTask, property: TaskDisplayProperty, project: ProjectView, snapshot: Snapshot, subtasks: ReadonlyMap<string, { done: number; total: number }>, statusLocale: TaskStatusLocale = 'zh-CN'): string | undefined {
  const language = readUiLanguage(snapshot.account?.current?.uiLanguage)
  switch (property) {
    case 'key': return task.key
    case 'status': return statusName(task, project, statusLocale)
    case 'assignee': return assigneeName(task, snapshot, language)
    case 'priority': return taskPriorityLabel(task.priority, language)
    case 'epic': return project.epics.find(item => item.id === task.epicId)?.name
    case 'iteration': return project.iterations.find(item => item.id === task.iterationId)?.name
    case 'dueDate':
    case 'startDate': return task[property]
    case 'createdAt':
    case 'updatedAt': return Number.isFinite(task[property]) ? localDate(task[property]) : undefined
    case 'labels': {
      const labels = configFor(project, task.spaceId).labels
      return task.labels.flatMap(id => labels.find(item => item.id === id)?.name ?? []).join(language === 'en' ? ', ' : '、') || undefined
    }
    case 'subtaskProgress': {
      const progress = subtasks.get(task.id)
      if (!progress) return undefined
      return language === 'en' ? `${progress.done}/${progress.total} subtasks` : `${progress.done}/${progress.total} 子任务`
    }
  }
}

export function visibleSubtaskCounts(project: ProjectView) {
  const totals = new Map<string, { done: number; total: number }>()
  for (const task of project.tasks) {
    if (!task.parentId || task.archived) continue
    const progress = totals.get(task.parentId) ?? { done: 0, total: 0 }
    progress.total++
    if (groupOf(task, project) === 'done') progress.done++
    totals.set(task.parentId, progress)
  }
  return totals
}

