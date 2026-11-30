import type { SpaceRole } from '../shared/workspace-access.js'
import { localDate } from '../shared/local-date.js'
import { createHash, randomUUID } from 'node:crypto'
import { validateTaskTypeAppearance } from './task-type-appearance.js'
import {
  hasIterationSchedule, iterationScheduleFrom, iterationStartScheduleConflict, canManageTaskView, isClosedTaskStatusGroup, isOpenIteration, isSpaceModuleEnabled, defaultProjectConfig, defaultTaskRelations, defaultTaskStatus, defaultTaskType, enabledTaskTypes, activeTaskFields, taskStatusAvailableToType, taskStatusesForType, taskTriageAcceptStatuses, emptyProject, estimateSchemes, estimateValues, taskChoiceFilters, taskDateFilters,
  taskDisplayProperties, taskGroupOptions, taskSortOptions, taskFieldKinds, taskFilterChoices, taskLayouts, taskPriorities, taskStatusGroup, taskStatusGroups, taskCommentReactions, taskTypeIcons, taskTypeColors, taskTypeNameKey, normalizeTaskWebUrl, taskWebUrlLimit, taskBulkRevisionConflict, taskRevisionConflict, taskViewRevisionConflict, taskRelationDefinitionConflict, taskBulkUpdateLimit, taskAssignees, taskAssigneeKey, taskMemberScopeAllows,
} from '../shared/project.js'
import type {
  Epic, ExternalTaskReference, Iteration, ProjectCommand, ProjectConfig, ProjectResult, ProjectTask, ProjectView, TaskField, TaskLabel, TaskLabelGroup, RelationType,
  TaskAgentSnapshot, TaskAssignee, TaskDisplaySettings, TaskEvent, TaskFieldValue, TaskFilters, TaskInput, TaskStatusTranslations, TaskCommentAttachment, SavedTaskView,
} from '../shared/project.js'
import type { GitHubIssue } from './github-app.js'
import type { GitHubIssueReference } from '../shared/github-tasks.js'
import { githubManagedAssignees } from './github-user-state.js'
import type { GitHubUser } from './github-user-state.js'

export interface ProjectScope {
  actorId: string
  actorName: string
  takeCommentAttachments?(taskId: string, ids: string[]): TaskCommentAttachment[]
  organizationDefaults?: boolean
  canManageOrganizationFields?: boolean
  organizationId?: string
  canSeeOrganizationFieldDefault?(value: string): boolean
  defaultPriority?: ProjectTask['priority']
  priorityLevels?: 4 | 5
  organizationSharedFields?: readonly TaskField[]
  spaces: readonly { id: string; key: string; role?: SpaceRole; archived: boolean; memberIds: readonly string[] }[]
  usableAgent(spaceId: string, agentId: string): boolean
  canAssignAgent?(spaceId: string, agentId: string): boolean
  canSeeAgent(spaceId: string, agentId: string): boolean
  taskAgentSnapshots?(taskId: string): readonly TaskAgentSnapshot[] | undefined
  canSeeCrew?(spaceId: string, crewId: string): boolean
  assigneeName?(spaceId: string, assignee: TaskAssignee): string | undefined
}

function requireValue(condition: unknown, reason = '资源不存在或你没有访问权限。'): asserts condition {
  if (!condition) throw new Error(reason)
}

function text(value: unknown, label: string, max: number, required = false): string {
  requireValue(typeof value === 'string' && !value.includes('\0') && value.length <= max && (!required || value.trim()),
    `请检查${label}（最多 ${max} 个字符）。`)
  return value.trim()
}

function option<T extends string>(options: readonly T[], value: unknown): T {
  requireValue(options.includes(value as T), '选项无效。')
  return value as T
}

function flag(value: unknown): boolean {
  requireValue(typeof value === 'boolean', '选项无效。')
  return value
}

function entries<T>(value: T[], max: number): T[] {
  requireValue(Array.isArray(value) && value.length <= max, `一次最多可处理 ${max} 项。`)
  return value
}

function uniqueIds(value: string[], allowed: readonly { id: string }[], max = 100) {
  return [...new Set(entries(value, max).map(id => option(allowed.map(item => item.id), id)))]
}

function validateSingleLabels(config: ProjectConfig, labels: string[]): void {
  for (const group of config.labelGroups ?? []) {
    if (group.mode === 'single') requireValue(config.labels.filter(label => label.groupId === group.id && labels.includes(label.id)).length <= 1, '单选标签分组只能选择一个标签。')
  }
}

function assignedLabels(project: ProjectView, spaceId: string) {
  return [...project.tasks.filter(task => task.spaceId === spaceId).map(task => task.labels),
    ...project.epics.flatMap(epic => epic.spaceId === spaceId && epic.labelIds ? [epic.labelIds] : [])]
}

function date(value: unknown, field: string): string {
  const input = text(value, field, 10, true)
  requireValue(/^\d{4}-\d{2}-\d{2}$/.test(input), `请输入有效的${field}。`)
  const parsed = new Date(`${input}T00:00:00Z`)
  requireValue(Number.isFinite(+parsed) && parsed.toISOString().startsWith(input), `请输入有效的${field}。`)
  return input
}

function webUrl(value: unknown): string {
  const url = normalizeTaskWebUrl(text(value, '链接', taskWebUrlLimit, true))
  requireValue(url, '请输入有效的网页链接。')
  return url
}

function changeableSpace(scope: ProjectScope, spaceId: string, admin = false) {
  const space = scope.spaces.find(space => space.id === spaceId)
  requireValue(space?.role && !space.archived && (admin ? space.role === 'admin' : space.role !== 'guest'),
    '空间不可写或你没有操作权限。')
  return space
}

function visibleAssignee(scope: ProjectScope, spaceId: string, assignee: TaskAssignee, snapshots?: readonly TaskAgentSnapshot[]): boolean {
  const space = scope.spaces.find(item => item.id === spaceId && item.role)
  return !!space && (assignee.kind === 'member' ? space.memberIds.includes(assignee.id)
    : assignee.kind === 'agent' ? scope.canSeeAgent(spaceId, assignee.id) || !!snapshots?.some(item => item.id === assignee.id) : !!scope.canSeeCrew?.(spaceId, assignee.id))
}

function setTaskAssignees(task: ProjectTask, values: readonly TaskAssignee[]) {
  task.assignees = values.length ? [...values] : undefined
  task.assignee = values[0]
}

export function accessibleTask(project: ProjectView | undefined, scope: ProjectScope, id: string, write = false) {
  const task = project?.tasks.find(task => task.id === id)
  requireValue(task && task.deletedAt === undefined && scope.spaces.some(space => space.id === task.spaceId && space.role))
  if (write) changeableSpace(scope, task.spaceId)
  return task
}

export function projectView(project: ProjectView | undefined, scope: ProjectScope): ProjectView {
  if (!project) return emptyProject()
  const spaces = new Map(scope.spaces.filter(space => space.role).map(space => [space.id, space]))
  const tasks = project.tasks.filter(task => spaces.has(task.spaceId) && task.deletedAt === undefined)
  const visibleTasks = new Set(tasks.map(task => task.id))
  const epics = project.epics.filter(epic => spaces.has(epic.spaceId) || epic.additionalSpaceIds.some(id => spaces.has(id)))
    .map(epic => {
      const primary = spaces.get(epic.spaceId)
      return { ...epic, ownerId: epic.ownerId && primary?.memberIds.includes(epic.ownerId) ? epic.ownerId : undefined,
        labelIds: primary ? epic.labelIds : undefined, additionalSpaceIds: epic.additionalSpaceIds.filter(id => spaces.has(id)) }
    })
  const visibleEpics = new Set(epics.map(epic => epic.id))
  return {
    tasks: tasks.map(task => {
      const snapshots = scope.taskAgentSnapshots?.(task.id)
      const snapshot = (id: string) => snapshots?.find(item => item.id === id)
      const canSeeAgent = (spaceId: string, id: string) => !!snapshot(id) || scope.canSeeAgent(spaceId, id)
      const seeAssignee = (spaceId: string, assignee: TaskAssignee) => visibleAssignee(scope, spaceId, assignee, snapshots)
      const assigneeName = (spaceId: string, assignee: TaskAssignee) =>
        (assignee.kind === 'agent' ? snapshot(assignee.id)?.name : undefined) ?? scope.assigneeName?.(spaceId, assignee)
      const assignees = taskAssignees(task).filter(item => seeAssignee(task.spaceId, item))
      return {
        ...task,
        agentSnapshots: snapshots?.slice(),
        activity: task.activity.map(entry => {
          if (entry.assignmentSetChange && !entry.assignmentChange) {
            const { assignmentSetChange, ...safe } = entry
            const { spaceId, before, after } = assignmentSetChange
            const visibleBefore = before.filter(item => seeAssignee(spaceId, item))
            const visibleAfter = after.filter(item => seeAssignee(spaceId, item))
            const hidden = visibleBefore.length !== before.length || visibleAfter.length !== after.length
            const label = (items: TaskAssignee[]) => items.length ? items.map(item => assigneeName(spaceId, item) ?? '不可用对象').join('、') : '未指派'
            const detail = hidden ? '更改了处理人' : `将处理人从「${label(visibleBefore)}」改为「${label(visibleAfter)}」`
            return { ...safe, detail: safe.detail === '更改了处理人' ? detail : `${safe.detail}。${detail}`,
              ...(!hidden ? { assignmentSetChange: { spaceId, before: visibleBefore, after: visibleAfter } } : {}) }
          }
          if (!entry.assignmentChange) return entry
          const { assignmentChange, assignmentSetChange: _collection, ...safe } = entry
          const { spaceId, before, after } = assignmentChange
          const visible = (assignee: TaskAssignee | null) => !!spaces.get(spaceId) && (!assignee || seeAssignee(spaceId, assignee))
          const label = (assignee: TaskAssignee | null, permitted: boolean) => !assignee ? '未指派'
            : permitted ? assigneeName(spaceId, assignee) ?? '不可用对象' : '不可见对象'
          const beforeVisible = visible(before)
          const afterVisible = visible(after)
          const previous = label(before, beforeVisible)
          const next = label(after, afterVisible)
          const detail = !before ? `添加了处理人「${next}」` : !after ? `移除了处理人「${previous}」` : `将处理人从「${previous}」改为「${next}」`
          return { ...safe, detail: safe.detail === '更改了处理人' ? detail : `${safe.detail}。${detail}`,
            ...(beforeVisible && afterVisible ? { assignmentChange } : {}) }
        }),
        comments: task.comments.map(comment => {
          if (!comment.reactions) return comment
          const members = spaces.get(task.spaceId)?.memberIds ?? []
          const reactions = comment.reactions.map(reaction => ({ ...reaction, memberIds: reaction.memberIds.filter(id => members.includes(id)) })).filter(reaction => reaction.memberIds.length)
          return { ...comment, reactions: reactions.length ? reactions : undefined }
        }),
        origin: task.origin?.type === 'agent-draft' ? { type: 'agent-draft' as const, agentId: task.origin.agentId && canSeeAgent(task.spaceId, task.origin.agentId) ? task.origin.agentId : undefined } : undefined,
        githubIssue: task.githubIssue && { ...task.githubIssue, managedAssignees: undefined, importedAssignees: undefined },
        fields: Object.fromEntries(Object.entries(task.fields).filter(([id, value]) => projectConfig(project, task.spaceId).fields.find(field => field.id === id)?.kind !== 'member' || typeof value !== 'string' ||
          (!value.startsWith('agent:') || scope.canSeeAgent(task.spaceId, value.slice(6))) && (!value.startsWith('crew:') || scope.canSeeCrew?.(task.spaceId, value.slice(5))))),
        assignee: assignees[0],
        assignees,
        hasHiddenAssignees: assignees.length < taskAssignees(task).length ? true as const : undefined,
        epicId: task.epicId && visibleEpics.has(task.epicId) ? task.epicId : undefined,
        parentId: task.parentId && visibleTasks.has(task.parentId) ? task.parentId : undefined,
        relations: task.relations.filter(relation => visibleTasks.has(relation.taskId)),
        triage: task.triage && {
          ...task.triage,
          duplicateId: task.triage.duplicateId && visibleTasks.has(task.triage.duplicateId) ? task.triage.duplicateId : undefined,
        },
      }
    }),
    iterations: project.iterations.filter(item => spaces.has(item.spaceId)),
    epics,
    savedViews: project.savedViews.filter(item => spaces.has(item.spaceId) && (item.visibility !== 'private' || item.ownerId === scope.actorId)).map(view => {
      const hidden = (id: string) => id.startsWith('agent:') && !scope.canSeeAgent(view.spaceId, id.slice(6)) ||
        id.startsWith('crew:') && !scope.canSeeCrew?.(view.spaceId, id.slice(5))
      const assignees = view.filters.choices?.assignee
      const field = view.filters.field
      const hiddenField = field && typeof field.value === 'string' &&
        projectConfig(project, view.spaceId).fields.some(item => item.id === field.id && item.kind === 'member') && hidden(field.value)
      if (!assignees?.some(hidden) && !hiddenField) return view
      return { ...view, filters: { ...view.filters,
        choices: assignees?.some(hidden) ? { ...view.filters.choices, assignee: [...new Set(assignees.map(id => hidden(id) ? 'unavailable-agent' : id))] } : view.filters.choices,
        field: hiddenField ? { ...field!, value: 'unavailable-assignee' } : field,
      } }

    }),
    configs: project.configs.filter(item => spaces.has(item.spaceId)).map(item => redactFieldDefaults(withCloneRelation(item), scope)),
  }
}

export function redactFieldDefaults(config: ProjectConfig, scope: ProjectScope): ProjectConfig {
  return { ...config, fields: config.fields.map(field => {
    if (field.kind !== 'member' || typeof field.defaultValue !== 'string') return field
    let hidden = !scope.canSeeOrganizationFieldDefault?.(field.defaultValue)
    const space = scope.spaces.find(item => item.id === config.spaceId)
    if (!hidden && field.contextualDefault && space) {
      try { fieldValue(field, field.defaultValue, space.memberIds, scope, space.id) } catch { hidden = true }
    }
    return hidden ? { ...field, defaultValue: undefined, hasHiddenDefault: (scope.canManageOrganizationFields && scope.organizationId === config.spaceId || space?.role === 'admin') ? true as const : undefined } : field
  }) }
}

function sameFieldStructure(a: TaskField | undefined, b: Pick<TaskField, 'kind' | 'memberScope' | 'options'>): boolean {
  return !!a && a.kind === b.kind && (a.memberScope ?? 'members') === (b.memberScope ?? 'members') && JSON.stringify(a.options ?? []) === JSON.stringify(b.options ?? [])
}

export function withCloneRelation(config: ProjectConfig): ProjectConfig {
  const clone = defaultTaskRelations.find(item => item.id === 'clones')!
  return config.relationTypes.some(item => item.id === clone.id) ? config : { ...config, relationTypes: [...config.relationTypes, clone] }
}

export function projectConfig(project: ProjectView, spaceId: string): ProjectConfig {
  return project.configs.find(config => config.spaceId === spaceId) ?? defaultProjectConfig(spaceId)
}

function fieldValue(field: TaskField, value: TaskFieldValue, members: readonly string[], scope?: ProjectScope, spaceId?: string): TaskFieldValue {
  switch (field.kind) {
    case 'number':
      requireValue(typeof value === 'number' && Number.isFinite(value), `请输入有效的${field.name}。`)
      return value
    case 'boolean': return flag(value)
    case 'date': return date(value, field.name)
    case 'url': return webUrl(value)
    case 'member': {
      requireValue(typeof value === 'string', '请选择有效对象。')
      const allowed = taskMemberScopeAllows(field.memberScope, value)
      if (value.startsWith('agent:')) {
        requireValue(allowed && !!spaceId && !!scope?.usableAgent(spaceId, value.slice(6)), '请选择可用的空间 Agent。')
      } else if (value.startsWith('crew:')) {
        requireValue(allowed && !!spaceId && !!scope?.canSeeCrew?.(spaceId, value.slice(5)), '请选择可见的空间小队。')
      } else requireValue(allowed && members.includes(value), '请选择空间成员。')
      return value
    }
    case 'select': return option(field.options ?? [], value)
    case 'multiselect': {
      requireValue(Array.isArray(value) && value.length <= 60, `请选择有效的${field.name}。`)
      return [...new Set(value.map(item => option(field.options ?? [], item)))]
    }
    case 'text': return text(value, field.name, 2000)
    case 'richtext': return text(value, field.name, 16000)
  }
}

function taskStatus(config: ProjectConfig, status: string, typeId: string) {
  const type = config.types.find(type => type.id === typeId)
  requireValue(type)
  return option(taskStatusesForType(config, typeId).map(item => item.id), status)
}

function defaultStatus(config: ProjectConfig, typeId: string, group: keyof typeof taskStatusGroups) {
  const type = config.types.find(type => type.id === typeId)
  requireValue(type)
  return taskStatusesForType(config, typeId).find(status => status.group === group)?.id
}

function statusChangeDetail(config: ProjectConfig, before: string, after: string): string {
  const name = (id: string) => config.statuses.find(status => status.id === id)?.name ?? id
  return `将状态从「${name(before)}」改为「${name(after)}」`
}

type TaskEventActor = Pick<ProjectScope, 'actorId' | 'actorName'>

function event(task: ProjectTask, scope: TaskEventActor, detail: string, assignmentChange?: TaskEvent['assignmentChange'], assignmentSetChange?: TaskEvent['assignmentSetChange']) {
  task.updatedAt = Math.max(Date.now(), task.updatedAt + 1)
  const legacy = assignmentChange ?? (assignmentSetChange && assignmentSetChange.before.length <= 1 && assignmentSetChange.after.length <= 1
    ? { spaceId: assignmentSetChange.spaceId, before: assignmentSetChange.before[0] ?? null, after: assignmentSetChange.after[0] ?? null } : undefined)
  task.activity.push({ id: randomUUID(), authorId: scope.actorId, authorName: scope.actorName, detail, createdAt: task.updatedAt,
    ...(legacy ? { assignmentChange: legacy } : assignmentSetChange ? { assignmentSetChange } : {}) })
}

function assignmentEvent(task: ProjectTask, before: readonly TaskAssignee[]): TaskEvent['assignmentSetChange'] {
  const after = [...taskAssignees(task)]
  return JSON.stringify(before.map(taskAssigneeKey)) === JSON.stringify(after.map(taskAssigneeKey)) ? undefined : { spaceId: task.spaceId, before: [...before], after }
}

function editTask(project: ProjectView, scope: ProjectScope, task: ProjectTask, input: Partial<TaskInput>, creating = false) {
  requireValue(input && typeof input === 'object' && !Array.isArray(input), '任务数据无效。')
  const space = changeableSpace(scope, task.spaceId)
  const config = projectConfig(project, task.spaceId)
  const previousGroup = creating ? undefined : taskStatusGroup(task, config)
  const wasCompleted = previousGroup === 'done'
  if (!creating && config.triageRequirePriority && previousGroup === 'triage' && (input.iterationId || input.status && ['todo', 'backlog', 'doing', 'done'].includes(config.statuses.find(value => value.id === input.status)?.group ?? ''))) requireValue((input.priority ?? task.priority) !== 'none', '请先为待分拣任务设置优先级。')
  if (input.title !== undefined || creating) task.title = text(input.title, '标题', 200, true)
  if (input.description !== undefined || creating) task.description = text(input.description, '描述', 24000)
  if (input.priority !== undefined) {
    const priority = option(Object.keys(taskPriorities) as ProjectTask['priority'][], input.priority)
    requireValue(priority !== 'lowest' || scope.priorityLevels === 5 || (!creating && task.priority === 'lowest'), '请先启用五级优先级。')
    task.priority = priority
  }
  if (input.estimate !== undefined) {
    if (input.estimate === null) task.estimate = undefined
    else {
      requireValue(estimateValues[config.estimateScheme ?? 'off'].includes(input.estimate), '请选择此空间估点刻度中的值。')
      task.estimate = input.estimate
    }
  }
  if (input.typeId !== undefined) {
    const selected = config.types.find(type => type.id === input.typeId)
    requireValue(selected && (selected.enabled !== false || !creating && selected.id === task.typeId), '任务类型已停用或不可用。')
    task.typeId = selected.id
  } else if (creating) {
    const selected = defaultTaskType(config, input.status)
    requireValue(selected, input.status ? '没有允许此状态的可用任务类型。' : '没有可用的任务类型。')
    task.typeId = selected.id
  }
  const type = config.types.find(type => type.id === task.typeId)!
  if (input.status !== undefined) {
    task.status = taskStatus(config, input.status, type.id)
  } else if (creating || input.typeId !== undefined) {
    const allowed = taskStatusesForType(config, type.id)
    if (creating || !allowed.some(status => status.id === task.status)) {
      const fallback = defaultTaskStatus(config, type.id)
      requireValue(fallback, '此任务类型没有可用状态。')
      task.status = fallback.id
    }
  }
  const currentGroup = taskStatusGroup(task, config)
  if (currentGroup === 'triage' && previousGroup !== 'triage') task.triageEnteredAt = creating ? task.createdAt : Math.max(Date.now(), (task.triageEnteredAt ?? 0) + 1)
  const completed = currentGroup === 'done'
  if (completed && !wasCompleted) task.completedAt = Date.now()
  if (!completed && wasCompleted) task.completedAt = undefined
  if (input.assignee !== undefined || input.assignment !== undefined) {
    requireValue(!(input.assignee !== undefined && input.assignment !== undefined), '不能同时使用两种处理人设置。')
    const previous = [...taskAssignees(task)]
    const previousKeys = new Set(previous.map(taskAssigneeKey))
    const snapshots = scope.taskAgentSnapshots?.(task.id)
    const visible = (item: TaskAssignee) => visibleAssignee(scope, space.id, item, snapshots)
    const validate = (value: TaskAssignee, adding: boolean): TaskAssignee => {
      const kind = option(['member', 'agent', 'crew'] as const, value?.kind)
      const id = text(value.id, '处理人', 80, true)
      const item = { kind, id }
      requireValue(visible(item), '处理人不可见或不可用。')
      if (adding && !previousKeys.has(taskAssigneeKey(item))) {
        requireValue(kind === 'member' ? space.memberIds.includes(id) : kind === 'agent' ? scope.usableAgent(space.id, id) : !!scope.canSeeCrew?.(space.id, id), '当前空间没有可以指派的该成员或 Agent。')
        if (kind === 'agent') requireValue(scope.canAssignAgent?.(space.id, id) !== false, '此 Agent 已停用任务指派。')
      }
      return item
    }
    let next: TaskAssignee[]
    if (input.assignee !== undefined) {
      requireValue(previous.length <= 1 && previous.every(visible), '当前处理人无法使用旧方式更改，请刷新后重试。')
      next = input.assignee === null ? [] : [validate(input.assignee, true)]
    } else {
      const assignment = input.assignment!
      requireValue(assignment && typeof assignment === 'object' && !Array.isArray(assignment), '处理人设置无效。')
      if (assignment.mode === 'replace') {
        requireValue(Object.keys(assignment).every(key => ['mode', 'assignees'].includes(key)) && previous.every(visible), '当前处理人不可全部查看，无法替换。')
        next = entries(assignment.assignees, 100).map(item => validate(item, true))
      } else {
        requireValue(assignment.mode === 'modify' && Object.keys(assignment).every(key => ['mode', 'add', 'remove'].includes(key)), '处理人设置无效。')
        const add = entries(assignment.add ?? [], 100).map(item => validate(item, true))
        const remove = entries(assignment.remove ?? [], 100).map(item => validate(item, false))
        const removeKeys = new Set(remove.map(taskAssigneeKey))
        requireValue(new Set(add.map(taskAssigneeKey)).size === add.length && removeKeys.size === remove.length, '处理人重复。')
        requireValue(!add.some(item => removeKeys.has(taskAssigneeKey(item))), '不能同时添加和移除同一处理人。')
        next = [...previous.filter(item => !removeKeys.has(taskAssigneeKey(item))), ...add.filter(item => !previousKeys.has(taskAssigneeKey(item)))]
      }
    }
    requireValue(next.length <= 100 && new Set(next.map(taskAssigneeKey)).size === next.length, '处理人重复或数量过多。')
    requireValue(config.allowMultipleAssignees || next.length <= 1, '当前空间未启用多个处理人。')
    setTaskAssignees(task, next)
  }
  if (input.startDate !== undefined) task.startDate = input.startDate === null ? undefined : date(input.startDate, '开始日期')
  if (input.dueDate !== undefined) task.dueDate = input.dueDate === null ? undefined : date(input.dueDate, '截止日期')
  requireValue(!task.startDate || !task.dueDate || task.startDate <= task.dueDate, '截止日期必须等于或晚于开始日期。')
  if (input.iterationId !== undefined) {
    if (input.iterationId === null) task.iterationId = undefined
    else {
      const iteration = project.iterations.find(item => item.id === input.iterationId && item.spaceId === space.id)
      requireValue(iteration, '迭代不存在或不在此空间。')
      requireValue(iteration.status !== 'canceled' || iteration.id === task.iterationId, '已取消的迭代不能添加任务。')
      requireValue(iteration.id === task.iterationId || iteration.status !== 'completed' || isClosedTaskStatusGroup(taskStatusGroup(task, config)),
        '只有已结束的任务可以加入已经完成的迭代。')
      task.iterationId = iteration.id
    }
  }
  if (input.epicId !== undefined) {
    if (input.epicId === null) task.epicId = undefined
    else {
      const epic = project.epics.find(epic => epic.id === input.epicId)
      requireValue(epic && (epic.spaceId === space.id || epic.additionalSpaceIds.includes(space.id)), '此专项未包含当前空间。')
      task.epicId = epic.id
    }
  }
  if (input.parentId !== undefined) {
    if (input.parentId === null) task.parentId = undefined
    else {
      const parent = project.tasks.find(candidate => candidate.id === input.parentId && candidate.spaceId === task.spaceId && !candidate.archived)
      requireValue(parent, '父任务不可用。')
      let current: ProjectTask | undefined = parent
      while (current) {
        requireValue(current.id !== task.id, '子任务不能成为自己的上级。')
        const parentId: string | undefined = current.parentId
        current = parentId ? project.tasks.find(candidate => candidate.id === parentId) : undefined
      }
      task.parentId = parent.id
    }
  }
  if (input.labels !== undefined) {
    const labels = uniqueIds(input.labels, config.labels, 40)
    validateSingleLabels(config, labels)
    const added = labels.filter(id => !task.labels.includes(id))
    if (added.length) { const now = Date.now(); for (const label of config.labels) if (added.includes(label.id)) label.lastAppliedAt = now }
    task.labels = labels
  }
  requireValue(creating || input.clearFieldIds === undefined, '仅创建任务时可以清除默认字段。')
  if (input.fields !== undefined || creating) {
    const values = input.fields ?? {}
    requireValue(values && typeof values === 'object' && !Array.isArray(values), '自定义字段的数据无效。')
    const active = activeTaskFields(config, type.id), activeById = new Map(active.map(field => [field.id, field]))
    const clear = input.clearFieldIds === undefined ? [] : entries(input.clearFieldIds, 100)
    requireValue(new Set(clear).size === clear.length && clear.every(id => typeof id === 'string' && activeById.has(id) && !Object.hasOwn(values, id)), '待清除字段无效或与指定值冲突。')
    const fields: [string, TaskFieldValue][] = []
    for (const [id, value] of Object.entries(values)) {
      const field = activeById.get(id)
      if (!field && !creating && type.fieldIds.includes(id) && type.disabledFieldIds?.includes(id) && Object.hasOwn(task.fields, id) && JSON.stringify(task.fields[id]) === JSON.stringify(value)) continue
      requireValue(field, '任务类型没有该字段或字段已停用。')
      fields.push([id, !creating && field.kind === 'member' && task.fields[id] === value ? value : fieldValue(field, value, space.memberIds, scope, space.id)])
    }
    if (creating) for (const field of active) {
      if (field.defaultValue !== undefined && !(field.id in values) && !clear.includes(field.id)) {
        try { fields.push([field.id, fieldValue(field, field.defaultValue, space.memberIds, scope, space.id)]) }
        catch (error) { if (field.kind !== 'member') throw error }
      }
    }
    const inactive = Object.entries(task.fields).filter(([id, value]) => !activeById.has(id) ||
      (!(id in values) && config.fields.find(field => field.id === id)?.kind === 'member' && typeof value === 'string' && ((value.startsWith('agent:') && !scope.canSeeAgent(space.id, value.slice(6))) || (value.startsWith('crew:') && !scope.canSeeCrew?.(space.id, value.slice(5))))))
    task.fields = Object.fromEntries([...inactive, ...fields])
  }
}

function usedTaskKeys(project: ProjectView, scope: ProjectScope): Set<string> {
  const spaces = new Set(scope.spaces.map(space => space.id))
  return new Set(project.tasks.filter(task => spaces.has(task.spaceId))
    .flatMap(task => [task.key, ...(task.previousKeys ?? [])]).map(key => key.toUpperCase()))
}

export function createTask(project: ProjectView, scope: ProjectScope, spaceId: string, input: TaskInput, external?: ExternalTaskReference) {
  const space = changeableSpace(scope, spaceId)
  let number = Math.max(project.taskSequences?.[spaceId] ?? 0, project.tasks.reduce((max, task) => task.spaceId === spaceId ? Math.max(max, task.number) : max, 0)) + 1
  const keys = usedTaskKeys(project, scope)
  while (keys.has(`${space.key}-${number}`)) number++
  const now = Date.now()
  const task: ProjectTask = {
    id: randomUUID(), spaceId, number, key: `${space.key}-${number}`, title: '', description: '',
    status: 'todo', typeId: 'task', priority: scope.defaultPriority ?? 'none', creatorId: scope.actorId, createdAt: now, updatedAt: now,
    labels: [], fields: {}, links: [], relations: [], comments: [], activity: [], external, archived: false,
  }
  editTask(project, scope, task, input, true)
  const config = projectConfig(project, spaceId)
  if (taskStatusGroup(task, config) === 'triage' && !taskAssignees(task).length) {
    const rule = config.triageRules?.find(rule => task.title.toLowerCase().includes(rule.contains.toLowerCase()) && space.memberIds.includes(rule.assigneeId))
    const assignee = rule?.assigneeId ?? config.triageAssigneeId
    if (assignee && space.memberIds.includes(assignee)) setTaskAssignees(task, [{ kind: 'member', id: assignee }])
  }
  event(task, scope, external ? `从 ${external.provider} 导入了任务` : '创建了任务', undefined, assignmentEvent(task, []))
  project.tasks.push(task)
  ;(project.taskSequences ??= {})[spaceId] = number
  return task
}

// Only a canonical Cloud browse link ties a legacy issue key to a Jira site.
// CSV and malformed/other links have unknown provenance and keep legacy deduplication.
function jiraImportOrigin(reference: ExternalTaskReference): string | undefined {
  if (!reference.url) return
  try {
    const url = new URL(reference.url)
    if (url.protocol !== 'https:' || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.atlassian\.net$/i.test(url.hostname) ||
      url.username || url.password || url.port || url.search || url.hash ||
      url.pathname !== `/browse/${encodeURIComponent(reference.id)}`) return
    return url.origin
  } catch { return }
}

// Compare only an exact, standard Linear issue URL, including workspace and slug.
// A CSV identifier must agree with the issue key in that URL. Never infer a
// workspace from a bare identifier, or equate two distinct API UUIDs.
function linearImportLink(reference: ExternalTaskReference): { href: string; workspace: string; issue: string } | undefined {
  if (!reference.url) return
  try {
    const url = new URL(reference.url)
    if (url.protocol !== 'https:' || url.hostname !== 'linear.app' || url.username || url.password || url.port || url.search || url.hash) return
    const parts = /^\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,99})\/issue\/([A-Z][A-Z0-9_]*-[0-9]+)\/([a-zA-Z0-9][a-zA-Z0-9-]{0,199})$/.exec(url.pathname)
    if (!parts) return
    return { href: url.href, workspace: parts[1], issue: parts[2] }
  } catch { return }
}
const linearUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function sameLinearImport(existing: ExternalTaskReference, incoming: ExternalTaskReference): boolean {
  const a = linearImportLink(existing), b = linearImportLink(incoming)
  const aUuid = linearUuid.test(existing.id), bUuid = linearUuid.test(incoming.id)
  const aKey = !aUuid && !!a && existing.id === a.issue
  const bKey = !bUuid && !!b && incoming.id === b.issue
  if (existing.id === incoming.id) {
    // Only trusted-looking key-bearing URLs establish distinct workspaces.
    if (aKey && bKey && a!.workspace !== b!.workspace) return false
    return true
  }
  return !!a && !!b && a.href === b.href && ((aUuid && bKey) || (bUuid && aKey))
}

function sameImportedTask(existing: ExternalTaskReference, incoming: ExternalTaskReference): boolean {
  if (existing.provider !== incoming.provider) return false
  if (incoming.provider === 'linear') return sameLinearImport(existing, incoming)
  if (existing.id === incoming.id) {
    if (incoming.provider !== 'jira') return true
    const oldOrigin = jiraImportOrigin(existing), newOrigin = jiraImportOrigin(incoming)
    return !oldOrigin || !newOrigin || oldOrigin === newOrigin
  }
  return incoming.provider === 'github' && !!incoming.url && existing.url?.toLowerCase() === incoming.url.toLowerCase()
}

function importTasks(project: ProjectView, scope: ProjectScope, command: Extract<ProjectCommand, { type: 'task.import' }>): ProjectResult {
  changeableSpace(scope, command.spaceId)
  let imported = 0
  let skipped = 0
  for (const item of entries(command.items, 1000)) {
    requireValue(item && typeof item === 'object', '导入数据无效。')
    requireValue(item.external === undefined || (item.external && typeof item.external === 'object' && !Array.isArray(item.external)), '外部引用无效。')
    const external = item.external && {
      provider: text(item.external.provider, '来源名称', 48, true).toLowerCase(),
      id: text(item.external.id, '外部任务编号', 240, true),
      url: item.external.url === undefined ? undefined : webUrl(item.external.url),
    }
    requireValue(item.assignedToImporter === undefined ||
      (item.assignedToImporter === true && external?.provider === 'jira' && jiraImportOrigin(external)), '导入处理人设置无效。')
    if (external && project.tasks.some(task => task.spaceId === command.spaceId && task.external && sameImportedTask(task.external, external))) {
      skipped++
      continue
    }
    const importConfig = projectConfig(project, command.spaceId)
    const importType = item.typeId === undefined ? defaultTaskType(importConfig)
      : enabledTaskTypes(importConfig).find(type => type.id === item.typeId && taskStatusesForType(importConfig, type.id).length)
    requireValue(importType, item.typeId === undefined ? '没有可用的任务类型。' : '导入任务类型已不可用。')
    const allowed = taskStatusesForType(importConfig, importType.id)
    const status = item.status === 'duplicate'
      ? (allowed.find(option => option.id === 'duplicate') ?? allowed.find(option => option.group === 'duplicate') ?? allowed.find(option => option.group === 'canceled') ?? allowed.find(option => option.group === 'done'))?.id
      : item.status
    requireValue(item.status !== 'duplicate' || status, '请先为重复任务配置终态。')
    createTask(project, scope, command.spaceId, {
      title: item.title, description: item.description, status, priority: item.priority, startDate: item.startDate, dueDate: item.dueDate,
      typeId: item.typeId === undefined ? undefined : importType.id,
      assignee: item.assignedToImporter ? { kind: 'member', id: scope.actorId } : undefined,
    }, external)
    imported++
  }
  return { imported, skipped }
}

export function githubIssueSource(repository: string, number: number): ExternalTaskReference {
  return { provider: 'github', id: `${repository}#${number}`, url: `https://github.com/${repository}/issues/${number}` }
}

export function issueTask(project: ProjectView, spaceId: string, repository: string, number: number): ProjectTask | undefined {
  const url = githubIssueSource(repository, number).url
  return project.tasks.find(task => task.spaceId === spaceId &&
    (task.githubIssue?.repository === repository && task.githubIssue.number === number ||
      task.external?.provider === 'github' && task.external.url?.toLowerCase() === url))
}

export function githubIssueTaskState(project: ProjectView, task: ProjectTask): GitHubIssue['state'] {
  const group = taskStatusGroup(task, projectConfig(project, task.spaceId))
  return isClosedTaskStatusGroup(group) ? 'closed' : 'open'
}

export function syncGitHubIssue(project: ProjectView, scope: ProjectScope, spaceId: string, repository: string, issue: GitHubIssue,
  assignment?: { assignee?: TaskInput['assignee']; managedAssignee?: GitHubUser } |
    { assignment: TaskInput['assignment']; managedAssignees: GitHubUser[]; importedAssignees: NonNullable<GitHubIssueReference['importedAssignees']> }) {
  const previous = issueTask(project, spaceId, repository, issue.number)
  if (previous?.archived || (previous?.githubIssue?.updatedAt ?? 0) > issue.updatedAt) return undefined
  const title = issue.title.replaceAll('\0', '').trim().slice(0, 200).trimEnd() || `GitHub Issue #${issue.number}`
  const description = issue.body.replace(/\n?<!-- crewmesh-sync:[A-Za-z0-9_-]{24} -->/g, '').replaceAll('\0', '').trim().slice(0, 24_000).trimEnd()
  const config = projectConfig(project, spaceId)
  const typeId = previous?.typeId ?? defaultTaskType(config)?.id
  requireValue(typeId, '目标空间缺少任务类型。')
  const group = issue.state === 'closed' ? 'done' : 'todo'
  const status = previous && githubIssueTaskState(project, previous) === issue.state ? previous.status
    : defaultStatus(config, typeId, group) ?? defaultStatus(config, typeId, issue.state === 'closed' ? 'canceled' : 'backlog') ?? (issue.state === 'closed' ? defaultStatus(config, typeId, 'duplicate') : undefined)
  const collection = assignment && 'assignment' in assignment ? assignment : undefined
  const legacy = assignment && 'managedAssignee' in assignment ? assignment : undefined
  const assignee = assignment && 'assignee' in assignment ? assignment.assignee : undefined
  const priorManaged = githubManagedAssignees(previous?.githubIssue)
  const managedAssignees = collection?.managedAssignees ?? (assignment ? legacy?.managedAssignee ? [legacy.managedAssignee] : [] : priorManaged)
  const importedAssignees = collection?.importedAssignees ?? (!assignment ? previous?.githubIssue?.importedAssignees : undefined)
  const originalAssignee = previous?.assignee
  const delta = collection?.assignment
  const assignmentChanged = delta?.mode === 'modify' ? !!(delta.add?.length || delta.remove?.length)
    : assignee === null ? !!originalAssignee : assignee !== undefined && (assignee.kind !== originalAssignee?.kind || assignee.id !== originalAssignee.id)
  const metadataChanged = JSON.stringify(priorManaged) !== JSON.stringify(managedAssignees) ||
    JSON.stringify(previous?.githubIssue?.importedAssignees ?? []) !== JSON.stringify(importedAssignees ?? [])
  if (previous && previous.githubIssue?.updatedAt === issue.updatedAt && previous.title === title && previous.description === description &&
    previous.status === (status ?? previous.status) && !assignmentChanged && !metadataChanged) return undefined
  const external = githubIssueSource(repository, issue.number)
  const patch = { title, description, status, ...(delta && assignmentChanged ? { assignment: delta } : { assignee }) }
  const task = previous ?? createTask(project, scope, spaceId, { ...patch, typeId }, external)
  if (previous) {
    const changed = task.title !== title || task.description !== description || status !== undefined && task.status !== status || assignmentChanged
    if (changed) {
      editTask(project, scope, task, patch)
      event(task, scope, '同步了 GitHub Issue')
    }
  }
  task.githubIssue = { repository, number: issue.number, updatedAt: issue.updatedAt, state: issue.state, managedAssignee: managedAssignees[0],
    ...(managedAssignees.length > 1 ? { managedAssignees } : {}), ...(importedAssignees?.length ? { importedAssignees } : {}) }
  return task
}

function triage(project: ProjectView, scope: ProjectScope, task: ProjectTask, command: Extract<ProjectCommand, { type: 'task.triage' }>) {
  const config = projectConfig(project, task.spaceId)
  requireValue(taskStatusGroup(task, config) === 'triage', '任务已离开分拣台。')
  requireValue((command.accept?.assignment === undefined && command.ifUpdatedAt === undefined) || Number.isSafeInteger(command.ifUpdatedAt) && command.ifUpdatedAt === task.updatedAt, '任务已被更新，请刷新后重试。')
  requireValue(command.action === 'accept' || command.accept === undefined && command.comment === undefined, '仅接受分拣时可设置属性或评论。')
  requireValue(command.subscribe === undefined || command.action === 'accept' || command.action === 'reject', '只能在接受或拒绝分拣时设置订阅。')
  if (command.subscribe !== undefined) flag(command.subscribe)
  if (command.action === 'snooze') {
    const now = Date.now()
    requireValue(typeof command.until === 'number' && Number.isFinite(command.until) && command.until > now && command.until <= now + 366 * 86400000,
      '稍后处理日期应在未来一年内。')
    task.triage = { snoozedUntil: command.until }
    event(task, scope, '将任务设为稍后处理')
    return {}
  }
  if (command.action === 'unsnooze') {
    task.triage = undefined
    event(task, scope, '恢复分拣')
    return {}
  }
  const action = option(['accept', 'reject', 'duplicate'] as const, command.action)
  if (action === 'accept' && config.triageRequirePriority) requireValue((command.accept?.priority ?? task.priority) !== 'none', '请先为待分拣任务设置优先级。')
  const outcome = action === 'accept' ? 'accepted' : action === 'reject' ? 'rejected' : 'duplicate'
  const nextGroup = action === 'accept' ? 'todo' : 'canceled'
  const accept = command.accept
  if (accept !== undefined) requireValue(accept && typeof accept === 'object' && !Array.isArray(accept) &&
    Object.keys(accept).every(key => ['status', 'assignee', 'assignment', 'priority', 'epicId', 'iterationId', 'labels', 'fields'].includes(key)), '接受分拣的属性无效。')
  const requestedStatus = accept?.status === undefined ? undefined : taskTriageAcceptStatuses(config, task.typeId).find(item => item.id === accept.status)
  if (accept?.status !== undefined) requireValue(requestedStatus, '请选择任务类型允许的未结束工作状态。')
  const status = requestedStatus?.id ?? (action === 'duplicate' ? defaultStatus(config, task.typeId, 'duplicate') : undefined) ?? defaultStatus(config, task.typeId, nextGroup)
  requireValue(status, `请在任务类型中配置「${taskStatusGroups[nextGroup]}」状态。`)
  const reason = command.reason === undefined ? undefined : text(command.reason, '分拣说明', 4000)
  const commentBody = action === 'reject' ? reason || undefined : command.comment === undefined ? undefined : text(command.comment, '评论', 8000, true)
  const duplicate = action === 'duplicate' ? accessibleTask(project, scope, command.duplicateId ?? '') : undefined
  requireValue(!duplicate || (!duplicate.archived && duplicate.id !== task.id), '请选择另一个有效的任务。')
  const previousStatus = task.status
  const previousAssignees = [...taskAssignees(task)]
  if (action === 'accept' && accept) {
    let fields: Record<string, TaskFieldValue> | undefined
    if (accept.fields !== undefined) {
      requireValue(accept.fields && typeof accept.fields === 'object' && !Array.isArray(accept.fields) && Object.keys(accept.fields).length <= 100, '自定义字段的数据无效。')
      const type = config.types.find(item => item.id === task.typeId)
      requireValue(type, '任务类型不可用。')
      const activeIds = new Set(activeTaskFields(config, type.id).map(field => field.id))
      fields = Object.fromEntries(Object.entries(task.fields).filter(([id]) => activeIds.has(id)))
      for (const [id, value] of Object.entries(accept.fields)) {
        requireValue(activeIds.has(id), '任务类型没有该字段或字段已停用。')
        if (value === null) delete fields[id]
        else fields[id] = value
      }
    }
    editTask(project, scope, task, { ...accept, fields, status })
  } else {
    task.status = status
    task.completedAt = undefined
  }
  task.triage = { outcome, reason, duplicateId: duplicate?.id }
  if (duplicate && !task.relations.some(relation => relation.typeId === 'duplicates' && relation.taskId === duplicate.id)) {
    task.relations.push({ typeId: 'duplicates', taskId: duplicate.id })
  }
  event(task, scope, action === 'accept' ? '接受了分拣任务' : action === 'reject' ? '拒绝了分拣任务' : '将待分拣任务标记为重复')
  const assignmentChange = assignmentEvent(task, previousAssignees)
  if (assignmentChange) event(task, scope, '更改了处理人', undefined, assignmentChange)
  event(task, scope, statusChangeDetail(config, previousStatus, status))
  if (commentBody !== undefined) {
    const id = randomUUID()
    task.comments.push({ id, authorId: scope.actorId, authorName: scope.actorName, createdAt: Date.now(), body: commentBody })
    if (action === 'reject') task.triage.reasonCommentId = id
    event(task, scope, '添加了评论')
    return { id }
  }
  return {}
}

function spaceHasActiveIteration(project: ProjectView, spaceId: string) {
  return project.iterations.some(item => item.spaceId === spaceId && item.status === 'active')
}

function activateIteration(project: ProjectView, iteration: Iteration) {
  iteration.startScope = project.tasks.filter(task =>
    task.spaceId === iteration.spaceId && task.iterationId === iteration.id && task.deletedAt === undefined && !task.archived
  ).length
  iteration.status = 'active'
}

/** Record only observed UTC-day state. Missing days and legacy history remain unknown. */
export function observeIterationProgress(project: ProjectView, now = Date.now(), onlyId?: string): boolean {
  const tracked = project.iterations.filter(item => isOpenIteration(item) && (!onlyId || item.id === onlyId))
  if (!tracked.length) return false
  const counts = new Map(tracked.map(item => [item.id, { scope: 0, started: 0, done: 0 }]))
  const byId = new Map(tracked.map(item => [item.id, item]))
  const configs = new Map(project.configs.map(config => [config.spaceId, config]))
  for (const task of project.tasks) {
    if (task.deletedAt !== undefined || task.archived || !task.iterationId) continue
    const count = counts.get(task.iterationId)
    const iteration = byId.get(task.iterationId)
    if (!count || !iteration || iteration.spaceId !== task.spaceId) continue
    const group = taskStatusGroup(task, configs.get(task.spaceId) ?? defaultProjectConfig(task.spaceId))
    count.scope++
    if (group === 'doing' || group === 'done') count.started++
    if (group === 'done') count.done++
  }
  const day = new Date(now).toISOString().slice(0, 10)
  let changed = false
  for (const iteration of tracked) {
    const count = counts.get(iteration.id)!
    const raw = Array.isArray(iteration.progressHistory) ? iteration.progressHistory.slice(-732) : []
    if (iteration.status === 'planned' && !count.scope && !raw.length) continue
    const byDay = new Map<string, { date: string; scope: number; started: number; done: number }>()
    for (const item of raw) {
      if (!item || typeof item.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(item.date) || !Number.isFinite(Date.parse(`${item.date}T00:00:00Z`)) || new Date(`${item.date}T00:00:00Z`).toISOString().slice(0, 10) !== item.date ||
          !Number.isSafeInteger(item.scope) || !Number.isSafeInteger(item.started) || !Number.isSafeInteger(item.done) || item.done < 0 || item.started < item.done || item.scope < item.started) continue
      byDay.set(item.date, { date: item.date, scope: item.scope, started: item.started, done: item.done })
    }
    const history = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-366)
    const last = history.at(-1)
    if (last && last.date > day) { if (JSON.stringify(raw) !== JSON.stringify(history)) { iteration.progressHistory = history; changed = true }; continue }
    if (last?.date === day && last.scope === count.scope && last.started === count.started && last.done === count.done) { if (JSON.stringify(raw) !== JSON.stringify(history)) { iteration.progressHistory = history; changed = true }; continue }
    const point = { date: day, ...count }
    iteration.progressHistory = last?.date === day ? [...history.slice(0, -1), point] : [...history, point].slice(-366)
    changed = true
  }
  return changed
}

function addIteration(project: ProjectView, iteration: Omit<Iteration, 'sequence'>) {
  const { spaceId } = iteration
  const sequences = project.iterationSequences ??= {}
  const last = project.iterations.reduce((maximum, item) => item.spaceId === spaceId ? Math.max(maximum, item.sequence ?? 0) : maximum, sequences[spaceId] ?? 0)
  const sequence = last + 1
  requireValue(Number.isSafeInteger(sequence) && sequence > 0, '此空间无法分配新的迭代编号。')
  sequences[spaceId] = sequence
  project.iterations.push({ ...iteration, sequence })
}

export function backfillIterationSequences(project: ProjectView): void {
  const sequences = project.iterationSequences ??= {}
  for (const { spaceId, sequence } of project.iterations) {
    if (sequence !== undefined) sequences[spaceId] = Math.max(sequences[spaceId] ?? 0, sequence)
  }
  // Existing iteration records are appended in creation order. Date edits leave that order intact.
  for (const iteration of project.iterations) {
    if (iteration.sequence !== undefined) continue
    const sequence = (sequences[iteration.spaceId] ?? 0) + 1
    requireValue(Number.isSafeInteger(sequence) && sequence > 0, '此空间无法补齐历史迭代编号。')
    sequences[iteration.spaceId] = sequence
    iteration.sequence = sequence
  }
}

function validatedIterationSchedule(start: unknown, end: unknown): { startDate: string; endDate: string } {
  if (start === '' && end === '') return { startDate: '', endDate: '' }
  const startDate = date(start, '开始日期')
  const endDate = date(end, '结束日期')
  requireValue(startDate <= endDate, '结束日期必须等于或晚于开始日期。')
  return { startDate, endDate }
}

function validIterationSchedule(iteration: Iteration): boolean {
  if (!hasIterationSchedule(iteration)) return false
  try { validatedIterationSchedule(iteration.startDate, iteration.endDate); return true } catch { return false }
}

function closeIteration(project: ProjectView, iteration: Iteration, change: {
  status: 'completed' | 'canceled'
  actor: TaskEventActor
  destination?: Iteration
  activity: string
  at?: number
}) {
  observeIterationProgress(project, change.at ?? Date.now(), iteration.id)
  const config = projectConfig(project, iteration.spaceId)
  for (const task of project.tasks) {
    if (task.iterationId !== iteration.id || task.deletedAt !== undefined || task.archived) continue
    if (isClosedTaskStatusGroup(taskStatusGroup(task, config))) continue
    task.iterationId = change.destination?.id
    event(task, change.actor, change.activity)
  }
  iteration.status = change.status
}

function iterationCommand(project: ProjectView, scope: ProjectScope, command: Extract<ProjectCommand, { type: `iteration.${string}` }>): ProjectResult {
  const iteration = command.id ? project.iterations.find(item => item.id === command.id) : undefined
  requireValue((command.type === 'iteration.save' && command.id === undefined) || iteration)
  const spaceId = command.type === 'iteration.save' ? command.spaceId : iteration!.spaceId
  const space = changeableSpace(scope, spaceId)
  switch (command.type) {
    case 'iteration.save': {
      const omittedSchedule = command.startDate === undefined && command.endDate === undefined
      requireValue(!iteration || iteration.spaceId === spaceId && iteration.status !== 'canceled', '此迭代无法编辑。')
      if (iteration?.status === 'completed') {
        requireValue(omittedSchedule && command.ownerId === undefined, '已完成的迭代只可编辑名称与说明。')
        const name = text(command.name, '迭代名称', 100, true)
        const description = command.description === undefined ? iteration.description : text(command.description, '迭代说明', 8000)
        Object.assign(iteration, { name, description })
        return { id: iteration.id }
      }
      requireValue(omittedSchedule || command.startDate !== undefined && command.endDate !== undefined, '请同时设置开始和结束日期。')
      const schedule = omittedSchedule ? validatedIterationSchedule(iteration?.startDate ?? '', iteration?.endDate ?? '') : validatedIterationSchedule(command.startDate, command.endDate)
      requireValue(hasIterationSchedule(schedule) || (!iteration?.automatic && (!iteration || iteration.status === 'planned')), '进行中或自动迭代必须设置日期。')
      const next = {
        id: iteration?.id ?? randomUUID(), spaceId, status: iteration?.status ?? 'planned' as const,
        name: text(command.name, '迭代名称', 100, true), description: command.description === undefined ? iteration?.description ?? '' : text(command.description, '迭代说明', 8000),
        ...schedule,
        ownerId: command.ownerId === undefined ? (iteration ? iteration.ownerId : space.memberIds.includes(scope.actorId) ? scope.actorId : undefined) : command.ownerId === null ? undefined : option(space.memberIds, command.ownerId),
      }
      if (iteration) Object.assign(iteration, next)
      else addIteration(project, next)
      return { id: next.id }
    }
    case 'iteration.delete':
      requireValue(!iteration!.automatic || !projectConfig(project, spaceId).iterationAutomation, '请先关闭自动迭代，再删除自动生成的迭代。')
      for (const task of project.tasks) if (task.iterationId === iteration!.id) task.iterationId = undefined
      project.iterations = project.iterations.filter(item => item.id !== iteration!.id)
      return { id: iteration!.id }
    case 'iteration.cancel': {
      requireValue(iteration && isOpenIteration(iteration), '只有待开始或进行中的迭代可以取消。')
      closeIteration(project, iteration, { status: 'canceled', actor: scope, activity: '将未完成任务退回待规划列表' })
      return { id: iteration.id }
    }
    case 'iteration.reschedule': {
      if (iteration?.status === 'planned' && command.startDate !== undefined) {
        const schedule = validatedIterationSchedule(command.startDate, command.endDate)
        requireValue(!iteration.automatic || hasIterationSchedule(schedule), '自动迭代必须设置日期。')
        Object.assign(iteration, schedule)
        return { id: iteration.id }
      }
      requireValue(iteration?.status === 'active' && hasIterationSchedule(iteration), '只有已排期的进行中迭代可以调整结束日期。')
      requireValue(command.startDate === undefined, '进行中的迭代只可调整结束日期。')
      const endDate = date(command.endDate, '结束日期')
      const today = new Date().toISOString().slice(0, 10)
      requireValue(endDate >= today && endDate >= iteration.startDate, '结束日期不能早于今天或迭代开始日期。')
      const future = project.iterations.filter(item => item.spaceId === spaceId && item.id !== iteration.id && item.status === 'planned' && hasIterationSchedule(item) && item.startDate > iteration.startDate).sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id))
      const next = future[0]
      if (next && endDate >= next.startDate) {
        const nextStart = new Date(Date.parse(`${endDate}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)
        requireValue(nextStart <= next.endDate && (!future[1] || endDate < future[1].startDate), '结束日期超出可调整的迭代范围。')
        next.startDate = nextStart
      }
      iteration.endDate = endDate
      return { id: iteration.id }
    }
    case 'iteration.start': {
      requireValue(iteration?.status === 'planned', '只有待开始的迭代可以启动。')
      requireValue(!spaceHasActiveIteration(project, spaceId), '请先完成此空间当前的迭代。')
      requireValue(!iteration.automatic || hasIterationSchedule(iteration), '自动迭代日期无效。')
      const expected = command.expectedSchedule
      requireValue(expected === undefined || (expected?.startDate === iteration.startDate && expected.endDate === iteration.endDate), iterationStartScheduleConflict)
      const supplied = command.startDate !== undefined || command.endDate !== undefined
      requireValue(!supplied || !hasIterationSchedule(iteration), iterationStartScheduleConflict)
      let schedule: { startDate: string; endDate: string }
      if (supplied) {
        requireValue(command.startDate !== undefined && command.endDate !== undefined, '请同时设置开始和结束日期。')
        schedule = validatedIterationSchedule(command.startDate, command.endDate)
        requireValue(hasIterationSchedule(schedule), '启动迭代必须设置日期。')
      } else if (hasIterationSchedule(iteration)) {
        schedule = validatedIterationSchedule(iteration.startDate, iteration.endDate)
      } else {
        requireValue(iteration.startDate === '' && iteration.endDate === '' && !iteration.automatic, '迭代日期无效。')
        const weeks = projectConfig(project, spaceId).iterationDurationWeeks ?? 2
        requireValue(Number.isInteger(weeks) && weeks >= 1 && weeks <= 8, '迭代时长无效。')
        schedule = iterationScheduleFrom(localDate(Date.now()), weeks)
      }
      Object.assign(iteration, schedule)
      activateIteration(project, iteration)
      return { id: iteration.id }
    }
    case 'iteration.complete': {
      requireValue(iteration?.status === 'active', '只有进行中的迭代可以完成。')
      requireValue(command.newIteration === undefined || (command.newIteration && typeof command.newIteration === 'object' && !Array.isArray(command.newIteration) && Object.keys(command.newIteration).every(key => ['name', 'description', 'startDate', 'endDate'].includes(key)) && command.moveTo === undefined), '请选择一个迭代去向。')
      let destination = command.moveTo ? project.iterations.find(item => item.id === command.moveTo && item.spaceId === spaceId && item.id !== iteration.id) : undefined
      requireValue(!command.moveTo || (destination && destination.status === 'planned'), '请选择一个待开始的迭代。')
      if (command.newIteration) {
        const { name, description, startDate, endDate } = command.newIteration
        const created = iterationCommand(project, scope, { type: 'iteration.save', spaceId, name, description, startDate, endDate })
        destination = project.iterations.find(item => item.id === created.id)!
      }
      closeIteration(project, iteration, {
        status: 'completed', actor: scope, destination,
        activity: destination ? '将未完成任务移入下一次迭代' : '将未完成任务退回待规划列表',
      })
      return { id: iteration.id, createdIterationId: command.newIteration ? destination?.id : undefined }
    }
  }
}

function epicCommand(project: ProjectView, scope: ProjectScope, command: Extract<ProjectCommand, { type: 'epic.save' }>) {
  const space = changeableSpace(scope, command.spaceId)
  requireValue(!!command.id || isSpaceModuleEnabled(project, space.id, 'epics'), '请先启用专项模块。')
  const previous = command.id ? project.epics.find(epic => epic.id === command.id && epic.spaceId === command.spaceId) : undefined
  requireValue(!command.id || previous)
  if (command.ifRevision !== undefined) requireValue(previous && command.ifRevision === (previous.revision ?? 0), '专项已变更，请关闭后重新编辑。')
  const ownerId = command.ownerId === undefined ? (previous ? previous.ownerId : space.memberIds.includes(scope.actorId) ? scope.actorId : undefined) :
    command.ownerId === null ? undefined : option(space.memberIds, command.ownerId)
  const formerSpaces = previous?.additionalSpaceIds ?? []
  const nextSpaces = command.additionalSpaceIds === undefined ? formerSpaces :
    [...new Set([
      ...entries(command.additionalSpaceIds, 50).filter(id => id !== command.spaceId),
      ...formerSpaces.filter(id => !scope.spaces.some(space => space.id === id && space.role && space.role !== 'guest' && !space.archived)),
    ])]
  requireValue(nextSpaces.length <= 50, '一个专项最多包含 50 个其他空间。')
  for (const id of nextSpaces) if (!formerSpaces.includes(id)) changeableSpace(scope, id)
  requireValue(command.priority !== 'lowest' || scope.priorityLevels === 5 || previous?.priority === 'lowest', '请先启用五级优先级。')
  const next: Epic = {
    id: previous?.id ?? randomUUID(), spaceId: command.spaceId,
    name: text(command.name, '专项名称', 100, true), description: text(command.description, '专项说明', 8000),
    status: option(['backlog', 'planned', 'active', 'completed', 'canceled'], command.status),
    revision: (previous?.revision ?? 0) + 1,
    ownerId,
    createdAt: previous ? previous.createdAt : Date.now(),
    priority: option(Object.keys(taskPriorities) as Epic['priority'][], command.priority),
    additionalSpaceIds: nextSpaces,
  }
  for (const id of formerSpaces) {
    if (nextSpaces.includes(id)) continue
    changeableSpace(scope, id)
    for (const task of project.tasks.filter(task => task.spaceId === id && task.epicId === previous?.id)) {
      task.epicId = undefined
      event(task, scope, '将任务所属空间移出专项')
    }
  }
  if (previous) Object.assign(previous, next)
  else project.epics.push(next)
  return { id: next.id }
}

function taskDisplay(value: TaskDisplaySettings): TaskDisplaySettings {
  requireValue(value && typeof value === 'object' && !Array.isArray(value), '显示设置无效。')
  const groupBy = option(Object.keys(taskGroupOptions) as (keyof typeof taskGroupOptions)[], value.groupBy)
  const subgroupBy = option(Object.keys(taskGroupOptions) as (keyof typeof taskGroupOptions)[], value.subgroupBy)
  requireValue(subgroupBy === 'none' || groupBy !== subgroupBy, '分组和二级分组不能相同。')
  const properties = entries(value.properties, Object.keys(taskDisplayProperties).length).map(item => option(Object.keys(taskDisplayProperties) as (keyof typeof taskDisplayProperties)[], item))
  requireValue(new Set(properties).size === properties.length, '显示属性不能重复。')
  return { ...(value.timelineScale === undefined ? {} : { timelineScale: option(['day', 'week', 'month'] as const, value.timelineScale) }), groupBy, subgroupBy, sortBy: option(Object.keys(taskSortOptions) as (keyof typeof taskSortOptions)[], value.sortBy), sortDirection: option(['asc', 'desc'] as const, value.sortDirection),
    completion: option(['all', 'open', 'week', 'month'] as const, value.completion), completedNewestFirst: flag(value.completedNewestFirst),
    showSubtasks: flag(value.showSubtasks), ...(value.nestSubtasks === undefined ? {} : { nestSubtasks: flag(value.nestSubtasks) }),
    showEmptyColumns: flag(value.showEmptyColumns), showEmptyRows: flag(value.showEmptyRows), properties }
}

function savedViewCommand(project: ProjectView, scope: ProjectScope, command: Extract<ProjectCommand, { type: 'taskView.save' | 'taskView.delete' }>) {
  const previous = command.id ? project.savedViews.find(view => view.id === command.id) : undefined
  requireValue(!command.id || previous)
  if (command.type === 'taskView.delete') {
    const space = changeableSpace(scope, previous!.spaceId)
    requireValue(canManageTaskView(previous!, scope.actorId, space.role))
    requireValue(command.ifRevision === undefined || command.ifRevision === (previous!.revision ?? 0), '视图已变更，请重新打开删除确认。')
    project.savedViews = project.savedViews.filter(view => view.id !== previous!.id)
    return {}
  }
  const space = changeableSpace(scope, command.spaceId)
  requireValue(!!previous || isSpaceModuleEnabled(project, space.id, 'views'), '请先启用视图模块。')
  requireValue(!previous || (previous.spaceId === space.id && canManageTaskView(previous, scope.actorId, space.role)))
  requireValue(command.ifRevision === undefined || (previous && Number.isSafeInteger(command.ifRevision) && command.ifRevision === (previous.revision ?? 0)), taskViewRevisionConflict)
  const oldVisibility = previous?.visibility ?? 'space'
  const visibility = command.visibility === undefined ? oldVisibility : option(['space', 'private'] as const, command.visibility)
  requireValue(!previous?.ownerId || previous.ownerId === scope.actorId || visibility === oldVisibility, '只有视图创建者可以修改可见性。')
  const config = projectConfig(project, command.spaceId)
  requireValue(command.filters && typeof command.filters === 'object' && !Array.isArray(command.filters), '筛选条件无效。')
  const { query, status, priority, typeId, labelId, epicId, assignee, field: fieldFilter } = command.filters
  const filters: TaskFilters = {
    query: !query ? undefined : text(query, '关键词', 200),
    status: !status ? undefined : option(config.statuses.map(status => status.id), status),
    priority: !priority ? undefined : option(Object.keys(taskPriorities) as ProjectTask['priority'][], priority),
    typeId: !typeId ? undefined : option(config.types.map(type => type.id), typeId),
    labelId: !labelId ? undefined : option(config.labels.map(label => label.id), labelId),
    epicId: !epicId ? undefined : option(project.epics.filter(epic => epic.spaceId === space.id || epic.additionalSpaceIds.includes(space.id)).map(epic => epic.id), epicId),
    assignee: !assignee ? undefined : option(['none', 'mine'], assignee),
    archivedOnly: command.filters.archivedOnly === undefined ? undefined : flag(command.filters.archivedOnly) || undefined,
  }
  const choices = command.filters.choices
  if (choices !== undefined) {
    requireValue(choices && typeof choices === 'object' && !Array.isArray(choices), '筛选选项无效。')
    requireValue(Object.keys(choices).every(key => taskChoiceFilters.some(item => item === key)), '筛选选项无效。')
    const allowed = {
      status: config.statuses.map(item => item.id),
      priority: Object.keys(taskPriorities),
      typeId: config.types.map(item => item.id),
      labelId: ['none', ...config.labels.map(item => item.id)],
      epicId: ['none', ...project.epics.filter(epic => epic.spaceId === space.id || epic.additionalSpaceIds.includes(space.id)).map(epic => epic.id)],
      iterationId: ['none', ...project.iterations.filter(iteration => iteration.spaceId === space.id).map(iteration => iteration.id)],
      creatorId: [...space.memberIds, ...project.tasks.filter(task => task.spaceId === space.id).map(task => task.creatorId)],
      relationTypeId: ['none', 'any', ...config.relationTypes.map(item => item.id)],
    }
    filters.choices = {}
    for (const key of taskChoiceFilters) {
      const input = choices[key]
      if (input === undefined) continue
      const values = entries(input, 100)
      filters.choices[key] = [...new Set(values.map(value => {
        if (key !== 'assignee') return option(allowed[key], value)
        requireValue(typeof value === 'string' && value.length <= 150, '处理人筛选无效。')
        if (value === 'mine' || value === 'none') return value
        if (value.startsWith('member:') && space.memberIds.includes(value.slice(7))) return value
        requireValue((value.startsWith('agent:') && scope.canSeeAgent(space.id, value.slice(6)) || value.startsWith('crew:') && scope.canSeeCrew?.(space.id, value.slice(5))), '请选择可访问的空间处理人。')
        return value
      }))]
    }
  }
  if (command.filters.date !== undefined) {
    const range = command.filters.date
    requireValue(range && typeof range === 'object' && !Array.isArray(range), '日期筛选无效。')
    const from = range.from === undefined ? undefined : date(range.from, '起始日期')
    const to = range.to === undefined ? undefined : date(range.to, '结束日期')
    requireValue(!from || !to || from <= to, '起始日期不能晚于结束日期。')
    if (from || to) filters.date = { field: option(Object.keys(taskDateFilters) as (keyof typeof taskDateFilters)[], range.field), from, to }
  }
  if (fieldFilter !== undefined) {
    requireValue(fieldFilter && typeof fieldFilter === 'object' && !Array.isArray(fieldFilter), '字段筛选无效。')
    const shared = scope.organizationSharedFields?.find(item => item.id === fieldFilter.id && item.shared)
    const field = config.fields.find(item => item.id === fieldFilter.id) ?? shared
    const types = taskFilterChoices(filters, 'typeId')
    requireValue(field && (shared || config.types.some(type => (!types.length || types.includes(type.id)) && type.fieldIds.includes(field.id))), '字段未绑定到所选任务类型。')
    let value: NonNullable<TaskFilters['field']>['value']
    if (Array.isArray(fieldFilter.value)) {
      requireValue((field.kind === 'select' || field.kind === 'multiselect') && fieldFilter.value.length > 0, '请选择有效的字段选项。')
      const values = [...new Set(entries(fieldFilter.value, 60).map(item => option(field.options ?? [], item)))]
      value = values.length === 1 ? values[0] : values
    } else {
      const selected = field.kind === 'multiselect' ? option(field.options ?? [], fieldFilter.value) : fieldValue(field, fieldFilter.value, space.memberIds, scope, space.id)
      requireValue(!Array.isArray(selected), '字段筛选值无效。')
      value = selected
    }
    filters.field = { id: field.id, value }
  }
  const next = {
    id: previous?.id ?? randomUUID(), spaceId: command.spaceId, name: text(command.name, '视图名称', 80, true),
    description: command.description === undefined ? previous?.description : text(command.description, '视图描述', 1000) || undefined,
    revision: (previous?.revision ?? 0) + 1,
    createdAt: previous ? previous.createdAt : Date.now(),
    ownerId: previous?.ownerId ?? scope.actorId, visibility, filters,
    layout: option(Object.keys(taskLayouts) as (keyof typeof taskLayouts)[], command.layout),
    collapsedStatuses: uniqueIds(command.collapsedStatuses, config.statuses),
    display: command.display === undefined ? previous?.display : taskDisplay(command.display),
  }
  if (previous) Object.assign(previous, next)
  else project.savedViews.push(next)
  return { id: next.id, savedView: JSON.parse(JSON.stringify(next)) as SavedTaskView }
}

function upsert<T extends { id: string }>(items: T[], fields: Omit<T, 'id'>, id?: string) {
  const previous = items.find(item => item.id === id)
  requireValue(!id || previous)
  requireValue(previous || items.length < 100, '定义数量超出限制。')
  if (previous) Object.assign(previous, fields)
  else items.push({ ...fields, id: randomUUID() } as T)
  return { id: previous?.id ?? items.at(-1)!.id }
}

export function configureIterationSettings(project: ProjectView, spaceId: string, config: ProjectConfig, command: Extract<ProjectCommand, { type: 'project.iterationSettings' }>, freshSchedule = false): void {
  requireValue(Number.isInteger(command.durationWeeks) && command.durationWeeks >= 1 && command.durationWeeks <= 8, '迭代时长必须为 1 至 8 周。')
  const previousDuration = config.iterationDurationWeeks
  config.iterationEnabled = flag(command.enabled)
  config.iterationDurationWeeks = command.durationWeeks
  const settings = command.automation
  if (settings === undefined) return
  requireValue(settings && typeof settings === 'object' && !Array.isArray(settings), '自动迭代设置无效。')
  const active = config.iterationAutomation
  if (!flag(settings.enabled)) {
    if (active) {
      const { anchorDate, ...options } = active
      config.savedIterationAutomation = freshSchedule ? options : { ...options, anchorDate, durationWeeks: previousDuration ?? 2 }
    }
    delete config.iterationAutomation
    return
  }

  requireValue(Number.isInteger(settings.cooldownWeeks) && settings.cooldownWeeks >= 0 && settings.cooldownWeeks <= 8 &&
    Number.isInteger(settings.startWeekday) && settings.startWeekday >= 0 && settings.startWeekday <= 6 &&
    Number.isInteger(settings.futureCount) && settings.futureCount >= 1 && settings.futureCount <= 8, '自动迭代周期无效。')
  const prior = active ?? config.savedIterationAutomation
  const priorDuration = active ? previousDuration ?? 2 : config.savedIterationAutomation?.durationWeeks
  const savedAnchor = !freshSchedule && prior?.startWeekday === settings.startWeekday && prior.cooldownWeeks === settings.cooldownWeeks &&
    priorDuration === command.durationWeeks ? prior.anchorDate : undefined
  const today = new Date()
  const base = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  const next = new Date(base + ((settings.startWeekday - new Date(base).getUTCDay() + 7) % 7) * 86400000).toISOString().slice(0, 10)
  if (prior?.anchorDate && !savedAnchor) {
    // A changed cadence retires previously generated plans without moving their tasks.
    for (const iteration of project.iterations) if (iteration.spaceId === spaceId && iteration.automatic && iteration.status === 'planned') iteration.automatic = false
  }
  config.iterationAutomation = { anchorDate: savedAnchor ?? next, cooldownWeeks: settings.cooldownWeeks, startWeekday: settings.startWeekday, futureCount: settings.futureCount,
    activeTasks: flag(settings.activeTasks), doingTasks: flag(settings.doingTasks), doneTasks: flag(settings.doneTasks) }
  delete config.savedIterationAutomation
}

function configureProject(project: ProjectView, scope: ProjectScope, command: Extract<ProjectCommand, { type: `project.${string}` }>) {
  const space = changeableSpace(scope, command.spaceId, true)
  const config = projectConfig(project, space.id)
  if (!project.configs.includes(config)) project.configs.push(config)
  if (command.type === 'project.multipleAssignees') {
    const enabled = flag(command.enabled)
    requireValue(enabled || !project.tasks.some(task => task.spaceId === space.id && taskAssignees(task).length > 1), '请先处理此空间的多处理人任务（包括归档和回收站）。')
    config.allowMultipleAssignees = enabled
    return {}
  }
  if (command.type === 'project.spaceModules') {
    const modules = command.modules
    requireValue(modules && typeof modules === 'object' && !Array.isArray(modules) && Object.entries(modules).every(([key, value]) => ['views', 'epics', 'iterations', 'triage'].includes(key) && typeof value === 'boolean'), '空间模块配置无效。')
    if (modules.views !== undefined) config.viewsEnabled = modules.views
    if (modules.epics !== undefined) config.epicsEnabled = modules.epics
    if (modules.iterations !== undefined) config.iterationEnabled = modules.iterations
    if (modules.triage !== undefined) config.triageEnabled = modules.triage
    return {}
  }
  if (command.type === 'project.taskDisplayDefaults') {
    config.taskDisplayDefaults = { layout: option(Object.keys(taskLayouts) as (keyof typeof taskLayouts)[], command.layout), display: taskDisplay(command.display) }
    return {}
  }
  if (command.type === 'project.triageSettings') {
    if (command.enabled !== undefined) config.triageEnabled = flag(command.enabled)
    if (command.requirePriority !== undefined) config.triageRequirePriority = flag(command.requirePriority)
    if (command.assigneeId !== undefined) {
      requireValue(command.assigneeId === null || space.memberIds.includes(command.assigneeId), '请选择空间成员。')
      config.triageAssigneeId = command.assigneeId ?? undefined
    }
    requireValue(!(command.ruleAdd && command.ruleDelete), '一次只能修改一条分拣规则。')
    if (command.ruleAdd !== undefined) {
      const rule = command.ruleAdd
      requireValue(rule && typeof rule === 'object' && typeof rule.id === 'string' && /^[a-z0-9-]{1,80}$/i.test(rule.id) && space.memberIds.includes(rule.assigneeId), '分拣规则无效。')
      const rules = config.triageRules ??= []
      const contains = text(rule.contains, '匹配词', 100, true)
      const prior = rules.find(value => value.id === rule.id)
      requireValue(!prior || prior.contains === contains && prior.assigneeId === rule.assigneeId, '分拣规则标识已被使用。')
      if (!prior) { requireValue(rules.length < 50, '分拣规则过多。'); rules.push({ id: rule.id, contains, assigneeId: rule.assigneeId }) }
    }
    if (command.ruleDelete !== undefined) {
      requireValue(typeof command.ruleDelete === 'string' && /^[a-z0-9-]{1,80}$/i.test(command.ruleDelete), '分拣规则无效。')
      config.triageRules = (config.triageRules ?? []).filter(value => value.id !== command.ruleDelete)
    }
    return {}
  }
  if (command.type === 'project.estimateSettings') {
    config.estimateScheme = option(Object.keys(estimateSchemes) as (keyof typeof estimateSchemes)[], command.scheme)
    return {}
  }
  if (command.type === 'project.iterationSettings') {
    configureIterationSettings(project, space.id, config, command)
    return {}
  }
  if (command.type === 'project.statusDefault') {
    if (command.statusId === null) config.defaultStatusId = undefined
    else {
      const id = command.statusId
      requireValue(config.types.some(type => type.enabled !== false && taskStatusesForType(config, type.id).some(status => status.id === id)), '请选择至少适用于一个启用任务类型的状态。')
      config.defaultStatusId = id
    }
    return {}
  }
  if (command.type === 'project.statusReorder') {
    const group = option(Object.keys(taskStatusGroups) as (keyof typeof taskStatusGroups)[], command.group)
    const current = config.statuses.filter(status => status.group === group).map(status => status.id)
    const expected = entries(command.expectedIds, 100), ordered = entries(command.orderedIds, 100)
    requireValue(expected.length === current.length && expected.every((id, index) => id === current[index]), '状态顺序已变更，请刷新后重试。')
    requireValue(ordered.length === current.length && new Set(ordered).size === current.length && ordered.every(id => current.includes(id)), '只能对同一分组的全部状态排序。')
    const byId = new Map(config.statuses.filter(status => status.group === group).map(status => [status.id, status]))
    let index = 0
    config.statuses = config.statuses.map(status => status.group === group ? byId.get(ordered[index++])! : status)
    return {}
  }
  if (command.type === 'project.relationDelete') {
    requireValue(!config.relationTypes.find(item => item.id === command.id)?.shared || scope.organizationDefaults, '共享定义请在组织设置中管理。')
    requireValue(!['related', 'blocks', 'duplicates', 'clones'].includes(command.id), '内置关系类型不可删除。')
    requireValue(config.relationTypes.some(item => item.id === command.id), '关系类型不存在。')
    requireValue(!project.savedViews.some(view => view.spaceId === space.id && view.filters.choices?.relationTypeId?.includes(command.id)), '定义仍被使用，无法删除。')
    requireValue(!project.tasks.some(task => task.spaceId === space.id && task.relations.some(relation => relation.typeId === command.id)), '请先移除使用此类型的任务关联。')
    config.relationTypes = config.relationTypes.filter(item => item.id !== command.id)
    return {}
  }
  if (command.type === 'project.labelDelete') {
    requireValue(!config.labels.find(item => item.id === command.id)?.shared || scope.organizationDefaults, '共享定义请在组织设置中管理。')
    requireValue(config.labels.some(item => item.id === command.id), '标签不存在。')
    requireValue(!project.savedViews.some(view => view.spaceId === space.id && (view.filters.labelId === command.id || view.filters.choices?.labelId?.includes(command.id))), '定义仍被使用，无法删除。')
    requireValue(!assignedLabels(project, space.id).some(ids => ids.includes(command.id)), '请先从任务和专项中移除此标签。')
    config.labels = config.labels.filter(item => item.id !== command.id)
    return {}
  }
  if (command.type === 'project.labelGroupDelete') {
    requireValue(!config.labelGroups?.find(item => item.id === command.id)?.shared || scope.organizationDefaults, '共享定义请在组织设置中管理。')
    requireValue(config.labelGroups?.some(item => item.id === command.id), '标签分组不存在。')
    requireValue(!config.labels.some(label => label.groupId === command.id), '请先移出分组中的标签。')
    config.labelGroups = config.labelGroups!.filter(item => item.id !== command.id)
    return {}
  }
  if (command.type === 'project.typeDefault') {
    if (command.typeId === null) config.defaultTypeId = undefined
    else {
      const type = config.types.find(item => item.id === command.typeId)
      requireValue(type && type.enabled !== false && taskStatusesForType(config, type.id).length > 0, '请选择可用的任务类型。')
      config.defaultTypeId = type.id
    }
    requireValue(defaultTaskType(config), '请保留至少一个可用任务类型。')
    return {}
  }
  if (command.type === 'project.typeReorder') {
    const current = config.types.map(item => item.id), expected = entries(command.expectedIds, 100), ordered = entries(command.orderedIds, 100)
    requireValue(expected.length === current.length && expected.every((id, index) => id === current[index]), '任务类型顺序已变更，请刷新后重试。')
    requireValue(ordered.length === current.length && new Set(ordered).size === current.length && ordered.every(id => current.includes(id)), '请对全部任务类型排序。')
    const byId = new Map(config.types.map(type => [type.id, type]))
    config.types = ordered.map(id => byId.get(id)!)
    return {}
  }
  const name = text(command.name, '名称', 80, true)
  switch (command.type) {
    case 'project.status': {
      const previous = config.statuses.find(status => status.id === command.id)
      requireValue(command.ifRevision === undefined || (previous && command.ifRevision === (previous.revision ?? 0)), '状态已变更，请重新载入后编辑。')
      requireValue(command.requiresTypeBinding === undefined || (scope.organizationDefaults && !command.id && command.requiresTypeBinding === true), '仅可在创建组织状态时要求按类型绑定。')
      const targetType = command.attachToTypeId === undefined ? undefined : config.types.find(type => type.id === command.attachToTypeId)
      requireValue(command.attachToTypeId === undefined || (!command.id && targetType && (!targetType.statusIds?.length || targetType.statusIds.length < 100)), '请选择可添加状态的任务类型。')
      let translations = previous?.translations
      if (command.translations !== undefined) {
        requireValue(command.translations && typeof command.translations === 'object' && !Array.isArray(command.translations) &&
          Object.keys(command.translations).every(key => key === 'en' || key === 'zh-CN'), '状态翻译语言无效。')
        const result: TaskStatusTranslations = {}
        for (const locale of ['en', 'zh-CN'] as const) {
          if (Object.hasOwn(command.translations, locale)) {
            const value = text(command.translations[locale], '状态翻译', 80)
            if (value) result[locale] = value
          }
        }
        translations = Object.keys(result).length ? result : undefined
      }
      const description = command.description === undefined ? previous?.description : text(command.description, '状态描述', 1000) || undefined
      let color = previous?.color
      if (command.color !== undefined) {
        const value = text(command.color, '状态颜色', 7)
        requireValue(!value || /^#[0-9a-f]{6}$/i.test(value), '状态颜色须为六位十六进制颜色。')
        color = value.toLowerCase() || undefined
      }
      const collapsedByDefault = command.collapsedByDefault === undefined ? previous?.collapsedByDefault : flag(command.collapsedByDefault) || undefined
      const group = option(Object.keys(taskStatusGroups) as (keyof typeof taskStatusGroups)[], command.group)
      if (previous?.organizationStatusId && previous.group !== group) {
        requireValue(!project.tasks.some(task => task.spaceId === space.id && task.status === previous.id), '状态已被任务使用，不能更改分组。')
      }
      if (previous && previous.group !== 'triage' && group === 'triage') {
        const now = Date.now()
        for (const task of project.tasks.filter(task => task.spaceId === space.id && task.status === previous.id)) task.triageEnteredAt = Math.max(now, (task.triageEnteredAt ?? 0) + 1)
      }
      const requiresTypeBinding = previous?.requiresTypeBinding ?? command.requiresTypeBinding
      const result = upsert(config.statuses, { name, group, translations, description, color,
        ...(collapsedByDefault && { collapsedByDefault }), ...(requiresTypeBinding && { requiresTypeBinding }),
        revision: (previous?.revision ?? 0) + 1 }, command.id)
      if (previous && !collapsedByDefault) delete previous.collapsedByDefault
      if (targetType) {
        if (targetType.statusIds?.length) targetType.statusIds = [...targetType.statusIds, result.id]
        targetType.revision = (targetType.revision ?? 0) + 1
      }
      return result
    }
    case 'project.type': {
      if (command.createIfAbsent !== undefined) {
        requireValue(command.createIfAbsent === true && command.id === undefined && command.ifRevision === undefined, '仅创建任务类型时可按名称去重。')
        const key = taskTypeNameKey(name)
        const existing = config.types.find(type => taskTypeNameKey(type.name) === key)
        if (existing) return { id: existing.id, updated: 0 }
      }
      const statusIds = uniqueIds(command.statusIds, config.statuses)
      requireValue(statusIds.every(id => config.statuses.some(status => status.id === id && taskStatusAvailableToType(status, command.id))), '任务类型含未授权的状态。')
      const fieldIds = uniqueIds(command.fieldIds, config.fields)
      requireValue(!command.id || !statusIds.length || project.tasks.filter(task => task.spaceId === space.id && task.typeId === command.id)
        .every(task => statusIds.includes(task.status)), '请先更新已使用被移除状态的任务。')
      const previous = config.types.find(type => type.id === command.id)
      const disabledFieldIds = command.disabledFieldIds === undefined ? (previous?.disabledFieldIds ?? []).filter(id => fieldIds.includes(id)) : uniqueIds(command.disabledFieldIds, fieldIds.map(id => ({ id })))
      requireValue(command.ifRevision === undefined || (previous && Number.isSafeInteger(command.ifRevision) && command.ifRevision === (previous.revision ?? 0)), '任务类型已有修改，请重新加载。')
      const icon = command.icon === undefined ? previous?.icon : option(taskTypeIcons, command.icon)
      const color = command.color === undefined ? previous?.color : option(taskTypeColors, command.color)
      const description = command.description === undefined ? previous?.description : text(command.description, '类型描述', 1000) || undefined
      const gitCommitType = command.gitCommitType === undefined ? previous?.gitCommitType : text(command.gitCommitType, 'Git 提交类型', 32) || undefined
      requireValue(!gitCommitType || /^[a-z][a-z0-9-]{0,31}$/.test(gitCommitType), 'Git 提交类型只能使用小写字母、数字和连字符。')
      const enabled = command.enabled === undefined ? previous?.enabled : flag(command.enabled)
      if (previous && enabled === false && previous.enabled !== false) {
        requireValue(defaultTaskType(config)?.id !== previous.id, '请先更换默认任务类型。')
        requireValue(config.types.some(item => item.id !== previous.id && item.enabled !== false && taskStatusesForType(config, item.id).length), '请保留至少一个可用任务类型。')
      }
      return upsert(config.types, { name, fieldIds, statusIds: statusIds.length ? statusIds : undefined, icon, color, description, gitCommitType, enabled, disabledFieldIds: disabledFieldIds.length ? disabledFieldIds : undefined,
        revision: (previous?.revision ?? 0) + 1, ...validateTaskTypeAppearance(command, previous) }, command.id)
    }
    case 'project.label': {
      const previous = config.labels.find(label => label.id === command.id)
      requireValue(!previous?.shared || scope.organizationDefaults, '共享标签请在组织设置中管理。')
      requireValue(command.syncExisting === undefined || scope.organizationDefaults, '只有组织设置可以修改共享范围。')
      const shared = scope.organizationDefaults ? (command.syncExisting === undefined ? previous?.shared : flag(command.syncExisting)) : undefined
      const groupId = command.groupId === undefined ? previous?.groupId : command.groupId === null ? undefined : option((config.labelGroups ?? []).map(group => group.id), command.groupId)
      const group = command.groupId !== undefined ? undefined : command.group === undefined ? previous?.group : text(command.group, '分组', 80) || undefined
      const description = command.description === undefined ? previous?.description : text(command.description, '标签描述', 1000) || undefined
      const color = command.color === undefined ? previous?.color : text(command.color, '标签颜色', 7).toLowerCase() || undefined
      requireValue(!color || /^#[0-9a-f]{6}$/.test(color), '标签颜色须为六位十六进制颜色。')
      const proposed = { ...config, labels: config.labels.map(label => label.id === previous?.id ? { ...label, groupId } : label) }
      for (const labels of assignedLabels(project, space.id)) validateSingleLabels(proposed, labels)
      return upsert(config.labels, { name, group, groupId, description, color, createdAt: previous?.createdAt ?? (!previous ? Date.now() : undefined), lastAppliedAt: previous?.lastAppliedAt, shared }, command.id)
    }
    case 'project.labelGroup': {
      const groups = config.labelGroups ??= []
      const previous = groups.find(group => group.id === command.id)
      requireValue(!previous?.shared || scope.organizationDefaults, '共享分组请在组织设置中管理。')
      requireValue(command.syncExisting === undefined || scope.organizationDefaults, '只有组织设置可以修改共享范围。')
      const shared = scope.organizationDefaults ? (command.syncExisting === undefined ? previous?.shared : flag(command.syncExisting)) : undefined
      const mode = option(['single', 'multiple'] as const, command.mode)
      const description = command.description === undefined ? previous?.description : text(command.description, '分组描述', 1000) || undefined
      const color = command.color === undefined ? previous?.color : text(command.color, '分组颜色', 7).toLowerCase() || undefined
      requireValue(!color || /^#[0-9a-f]{6}$/.test(color), '分组颜色须为六位十六进制颜色。')
      if (mode === 'single' && previous) {
        const proposed = { ...config, labelGroups: groups.map(group => group.id === previous.id ? { ...group, mode } : group) }
        for (const labels of assignedLabels(project, space.id)) validateSingleLabels(proposed, labels)
      }
      return upsert(groups, { name, mode, description, color, createdAt: previous?.createdAt ?? (!previous ? Date.now() : undefined), shared }, command.id)
    }
    case 'project.field': {
      const kind = option(Object.keys(taskFieldKinds) as (keyof typeof taskFieldKinds)[], command.kind)
      const options = (kind === 'select' || kind === 'multiselect') ? [...new Set(entries(command.options ?? [], 60).map(value => text(value, '字段选项', 80, true)))] : undefined
      requireValue((kind !== 'select' && kind !== 'multiselect') || options?.length, '请至少添加一个选项。')
      const previous = config.fields.find(field => field.id === command.id)
      requireValue(command.ifRevision === undefined || (Number.isSafeInteger(command.ifRevision) && command.ifRevision >= 0 && previous && command.ifRevision === (previous.revision ?? 0)), '字段已变更，请重新载入后编辑。')
      requireValue(!previous?.shared || scope.organizationDefaults, '共享字段请在组织任务设置中编辑。')
      requireValue(command.syncExisting === undefined || scope.organizationDefaults, '只有组织设置可以修改字段共享。')
      const targetType = command.attachToTypeId === undefined ? undefined : config.types.find(type => type.id === command.attachToTypeId)
      requireValue(command.attachToTypeId === undefined || (!command.id && targetType && targetType.fieldIds.length < 100), '请选择可添加自定义字段的任务类型。')
      const description = command.description === undefined ? previous?.description : text(command.description, '字段描述', 1000) || undefined
      let optionColors: TaskField['optionColors']
      if (command.optionColors !== undefined) {
        requireValue(command.optionColors && typeof command.optionColors === 'object' && !Array.isArray(command.optionColors), '选项颜色无效。')
        const colors = Object.entries(command.optionColors)
        requireValue(colors.length <= 60 && colors.every(([label]) => options?.includes(label)), '选项颜色应关联当前的选项。')
        optionColors = colors.length ? Object.fromEntries(colors.map(([label, color]) => [label, option(taskTypeColors, color)])) : undefined
      } else if (options && previous?.optionColors) {
        const retained = Object.entries(previous.optionColors).filter(([label]) => options.includes(label))
        if (retained.length) optionColors = Object.fromEntries(retained)
      }
      const shared = scope.organizationDefaults ? (command.syncExisting === undefined ? previous?.shared : flag(command.syncExisting)) : undefined
      const memberScope = kind === 'member' ? option(['members', 'agents', 'crews', 'all'] as const, command.memberScope ?? previous?.memberScope ?? 'members') : undefined
      const field = { id: previous?.id ?? '', name, kind, options, memberScope }
      requireValue(command.clearDefaultValue === undefined || typeof command.clearDefaultValue === 'boolean', '清除默认值参数无效。')
      requireValue(!(command.clearDefaultValue && command.defaultValue !== undefined), '默认值与清除参数冲突。')
      const hiddenPrevious = previous?.kind === 'member' && typeof previous.defaultValue === 'string' && !scope.canSeeOrganizationFieldDefault?.(previous.defaultValue)
      const preservesHiddenScope = kind === 'member' && (memberScope === (previous?.memberScope ?? 'members') || memberScope === 'all')
      requireValue(!hiddenPrevious || command.clearDefaultValue || command.defaultValue !== undefined || preservesHiddenScope, '请明确清除不可见的旧默认值。')
      let defaultValue = command.clearDefaultValue ? undefined : command.defaultValue === undefined && hiddenPrevious ? previous?.defaultValue : command.defaultValue
      if (defaultValue !== undefined && !(hiddenPrevious && command.defaultValue === undefined)) {
        if (scope.organizationDefaults && kind === 'member') {
          requireValue(typeof defaultValue === 'string' && !!scope.canSeeOrganizationFieldDefault?.(defaultValue), '请选择可访问的组织对象。')
          requireValue(taskMemberScopeAllows(memberScope, defaultValue), '默认对象与字段范围不符。')
        } else defaultValue = fieldValue(field, defaultValue, space.memberIds, scope, space.id)
      }
      for (const task of project.tasks.filter(task => !sameFieldStructure(previous, field) && task.spaceId === space.id && previous?.id && Object.hasOwn(task.fields, previous.id))) {
        try {
          fieldValue(field, task.fields[previous!.id], space.memberIds, scope, space.id)
        } catch {
          throw new Error('某些任务的字段值与新定义不兼容。请先更新相关任务。')
        }
      }
      const next = { name, kind, options, defaultValue, shared, memberScope, description, optionColors, createdBy: previous ? previous.createdBy : scope.actorId, createdAt: previous ? previous.createdAt : Date.now(), contextualDefault: scope.organizationDefaults && kind === 'member' ? true as const : previous?.contextualDefault }
      const changed = previous && (sharedFieldDefinitionKey(previous) !== sharedFieldDefinitionKey({ id: previous.id, ...next }) || !!previous.shared !== !!shared)
      const result = upsert(config.fields, { ...next, revision: previous ? (previous.revision ?? 0) + (changed ? 1 : 0) : 0 }, command.id)
      if (targetType) {
        targetType.fieldIds = [...targetType.fieldIds, result.id]
        targetType.revision = (targetType.revision ?? 0) + 1
      }
      return result
    }
    case 'project.relation': {
      requireValue(!command.id || !['related', 'blocks', 'duplicates', 'clones'].includes(command.id), '内置关系类型不可修改。')
      const previous = config.relationTypes.find(item => item.id === command.id)
      requireValue(!previous?.shared || scope.organizationDefaults, '共享关系请在组织设置中管理。')
      requireValue(command.syncExisting === undefined || scope.organizationDefaults, '只有组织设置可以修改共享范围。')
      const shared = scope.organizationDefaults ? (command.syncExisting === undefined ? previous?.shared : flag(command.syncExisting)) : undefined
      const symmetric = command.symmetric === undefined ? previous?.symmetric : flag(command.symmetric)
      const inverseName = command.inverseName === undefined ? previous?.inverseName : text(command.inverseName, '反向名称', 80, true)
      requireValue(symmetric || inverseName, '请输入反向名称。')
      const outgoingName = command.outgoingName === undefined ? previous?.outgoingName : text(command.outgoingName, '链出描述', 80) || undefined
      return upsert(config.relationTypes, { name, inverseName: symmetric ? (inverseName ?? name) : inverseName!, symmetric, outgoingName, shared }, command.id)
    }
  }
}

const automaticIterationActor: TaskEventActor = { actorId: 'system', actorName: '自动迭代' }

// Reconcile only persisted automatic configurations. Repeated calls on the same day are no-ops.
export function reconcileAutomaticIterations(project: ProjectView, spaceIds: readonly string[], now = new Date()): boolean {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  const day = 86400000
  let changed = false
  for (const config of project.configs) {
    const settings = config.iterationAutomation
    if (!settings || config.iterationEnabled === false || !spaceIds.includes(config.spaceId)) continue
    const anchor = Date.parse(`${settings.anchorDate}T00:00:00Z`)
    const duration = (config.iterationDurationWeeks ?? 2) * 7
    const period = duration + settings.cooldownWeeks * 7
    if (!Number.isFinite(anchor) || period <= 0) continue
    const index = Math.max(0, Math.floor((today - anchor) / (period * day)))
    // Keep the current cycle and a bounded number of upcoming cycles.
    for (let offset = 0; offset <= settings.futureCount; offset++) {
      const start = anchor + (index + offset) * period * day
      const startDate = new Date(start).toISOString().slice(0, 10)
      const endDate = new Date(start + (duration - 1) * day).toISOString().slice(0, 10)
      if (!project.iterations.some(item => item.spaceId === config.spaceId && item.automatic && item.startDate === startDate)) {
        addIteration(project, { id: randomUUID(), spaceId: config.spaceId, name: `迭代 ${startDate}`, description: '', startDate, endDate, status: 'planned', automatic: true })
        changed = true
      }
    }
    const cycles = project.iterations.filter(item => item.spaceId === config.spaceId && item.automatic && validIterationSchedule(item)).sort((a, b) => a.startDate.localeCompare(b.startDate))
    const todayString = new Date(today).toISOString().slice(0, 10)
    for (const cycle of cycles) {
      if (!isOpenIteration(cycle) || cycle.endDate >= todayString) continue
      const next = cycles.find(item => item.startDate > cycle.startDate && isOpenIteration(item))
      closeIteration(project, cycle, {
        status: 'completed', actor: automaticIterationActor, destination: next, at: now.getTime(),
        activity: next ? '自动结转未完成任务' : '自动退回未完成任务',
      })
      changed = true
    }
    const active = cycles.find(item => item.startDate <= todayString && item.endDate >= todayString && isOpenIteration(item))
    if (active?.status === 'planned' && !spaceHasActiveIteration(project, config.spaceId)) {
      activateIteration(project, active)
      changed = true
    }
    const target = active?.status === 'active' ? active : cycles.find(item => item.startDate > todayString && item.status === 'planned')
    if (target) for (const task of project.tasks.filter(task => task.spaceId === config.spaceId && task.deletedAt === undefined && !task.archived && !task.iterationId)) {
      const group = taskStatusGroup(task, config)
      const match = (settings.activeTasks && ['todo', 'doing'].includes(group) && !!task.dueDate) || (settings.doingTasks && group === 'doing') || (settings.doneTasks && group === 'done')
      if (match) {
        task.iterationId = target.id
        event(task, automaticIterationActor, '自动加入迭代')
        changed = true
      }
    }
  }
  return changed
}

// Called by organization defaults after validating the new definition. The store's
// copy-on-write transaction ensures a failure leaves both defaults and spaces intact.
type SharedCatalogKind = 'labels' | 'labelGroups' | 'relationTypes'
type SharedCatalogItem = TaskLabel | TaskLabelGroup | RelationType

/** Synchronize only explicitly shared catalog definitions; all checks precede writes. */
export function syncSharedCatalog(project: ProjectView, spaces: readonly { id: string }[], kind: SharedCatalogKind, before: SharedCatalogItem | undefined, after: SharedCatalogItem | undefined) {
  const source = after ?? before
  if (!source || (!source.shared && !before?.shared)) return
  const id = source.id
  const comparable = (item: SharedCatalogItem) => {
    const copy = { ...item } as SharedCatalogItem & { shared?: boolean; lastAppliedAt?: number }
    delete copy.shared; delete copy.lastAppliedAt
    return JSON.stringify(Object.fromEntries(Object.entries(copy).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b))))
  }
  for (const space of spaces) {
    const config = project.configs.find(item => item.spaceId === space.id) ?? defaultProjectConfig(space.id)
    const list = (config[kind] ?? []) as SharedCatalogItem[]
    const previous = list.find(item => item.id === id)
    if (!after?.shared) continue
    requireValue(previous || list.length < 100, '共享定义无法同步，请检查空间配置。')
    requireValue(!previous || previous.shared || !!before && comparable(previous) === comparable(before), '共享定义无法同步，请检查空间配置。')
    if (kind === 'labels') {
      const label = after as TaskLabel
      requireValue(!label.groupId || config.labelGroups?.some(group => group.id === label.groupId && group.shared), '请先共享所属标签分组。')
      if (label.groupId && (previous as TaskLabel | undefined)?.groupId !== label.groupId && config.labelGroups?.some(group => group.id === label.groupId && group.mode === 'single')) {
        const groupIds = new Set(config.labels.filter(item => item.groupId === label.groupId).map(item => item.id))
        groupIds.add(id)
        requireValue(!assignedLabels(project, space.id).some(labels => labels.includes(id) && labels.filter(item => groupIds.has(item)).length > 1), '共享定义无法同步，请检查空间配置。')
      }
    } else if (kind === 'labelGroups') {
      const group = after as TaskLabelGroup
      if (group.mode === 'single' && (previous as TaskLabelGroup | undefined)?.mode !== 'single') {
        const groupIds = new Set(config.labels.filter(item => item.groupId === id).map(item => item.id))
        requireValue(!assignedLabels(project, space.id).some(labels => labels.filter(item => groupIds.has(item)).length > 1), '共享定义无法同步，请检查空间配置。')
      }
    } else if (previous && (previous as RelationType).symmetric !== (after as RelationType).symmetric) {
      requireValue(!project.tasks.some(task => task.spaceId === space.id && task.relations.some(relation => relation.typeId === id)), '共享关系已有引用，无法更改方向。')
    }
  }
  for (const space of spaces) {
    let config = project.configs.find(item => item.spaceId === space.id)
    if (!config && after?.shared) { config = defaultProjectConfig(space.id); project.configs.push(config) }
    if (!config) continue
    const list = (config[kind] ??= []) as SharedCatalogItem[]
    const previous = list.find(item => item.id === id)
    if (!after?.shared) { if (previous?.shared) previous.shared = false; continue }
    const copy = structuredClone(after)
    if (kind === 'labels') (copy as TaskLabel).lastAppliedAt = (previous as TaskLabel | undefined)?.lastAppliedAt
    if (previous) list[list.indexOf(previous)] = copy
    else list.push(copy)
  }
}

export function sharedFieldDefinitionKey(field: TaskField): string {
  const optionColors = field.optionColors ?? {}
  const colors = Object.keys(optionColors).sort().map(label => [label, optionColors[label]])
  return JSON.stringify([field.name, field.kind, field.options ?? null, field.defaultValue ?? null, field.kind === 'member' ? field.memberScope ?? 'members' : null,
    field.description || null, colors.length ? colors : null,
    field.contextualDefault === true])
}

export function sharedFieldBaseline(field: TaskField): string {
  return createHash('sha256').update(sharedFieldDefinitionKey(field)).digest('hex')
}

export function syncExistingSharedField(project: ProjectView, field: TaskField, spaces: readonly { id: string; memberIds: readonly string[] }[], scope?: ProjectScope,
  before?: TaskField, baselines: ReadonlyMap<string, string> = new Map()) {
  // Validate every affected value before changing any configuration.
  for (const space of spaces) {
    const config = project.configs.find(item => item.spaceId === space.id)
    const previous = config?.fields.find(item => item.id === field.id)
    if (!field.shared && !previous?.shared) continue
    if (field.shared && !previous) requireValue((config?.fields.length ?? 0) < 100, '空间字段数量超出限制。')
    if (field.shared && previous) {
      const baseline = baselines.get(space.id) ?? (before ? sharedFieldBaseline(before) : undefined)
      requireValue(baseline !== undefined && sharedFieldBaseline(previous) === baseline, '共享字段无法同步，请检查空间中的字段定义。')
    }
    try {
      if (field.shared && field.defaultValue !== undefined && !field.contextualDefault) fieldValue(field, field.defaultValue, space.memberIds, scope, space.id)
      if (field.shared && !sameFieldStructure(previous, field)) for (const task of project.tasks.filter(task => task.spaceId === space.id && Object.hasOwn(task.fields, field.id))) {
        fieldValue(field, task.fields[field.id], space.memberIds, scope, space.id)
      }
    } catch {
      throw new Error('已有空间中的字段值与新定义不兼容。请先更新相关任务或取消共享。')
    }
  }
  for (const space of spaces) {
    let config = project.configs.find(item => item.spaceId === space.id)
    if (!config && field.shared) { config = defaultProjectConfig(space.id); project.configs.push(config) }
    const previous = config?.fields.find(item => item.id === field.id)
    if (field.shared && previous) {
      const changed = sharedFieldDefinitionKey(previous) !== sharedFieldDefinitionKey(field) || !previous.shared
      const revision = (previous.revision ?? 0) + (changed ? 1 : 0)
      Object.assign(previous, structuredClone(field), { revision })
    } else if (field.shared && config) config.fields.push({ ...structuredClone(field), revision: 0 })
    else if (previous?.shared) { previous.shared = false; previous.revision = (previous.revision ?? 0) + 1 }
  }
}

function moveTaskSpace(project: ProjectView, scope: ProjectScope, command: Extract<ProjectCommand, { type: 'task.moveSpace' }>): ProjectResult {
  const root = accessibleTask(project, scope, command.id, true)
  requireValue(!root.archived, '请先恢复已归档任务。')
  requireValue(command.ifUpdatedAt === undefined || command.ifUpdatedAt === root.updatedAt, taskRevisionConflict)
  const source = changeableSpace(scope, root.spaceId, true)
  const target = changeableSpace(scope, command.spaceId)
  requireValue(source.id !== target.id, '请选择其他空间。')
  const children = new Map<string, ProjectTask[]>()
  for (const task of project.tasks) if (task.parentId) children.set(task.parentId, [...(children.get(task.parentId) ?? []), task])
  const tree: ProjectTask[] = []; const seen = new Set<string>(); const stack = [root]
  while (stack.length) {
    const task = stack.pop()!
    requireValue(!seen.has(task.id) && task.spaceId === source.id, '子任务层级无效或跨越空间。')
    requireValue(task.deletedAt === undefined, '请先恢复或处理回收站中的子任务，再移动此任务。')
    seen.add(task.id); tree.push(task)
    stack.push(...(children.get(task.id) ?? []).reverse())
  }
  const sourceConfig = projectConfig(project, source.id); const targetConfig = projectConfig(project, target.id)
  requireValue(targetConfig.types.length > 0 && targetConfig.statuses.length > 0, '目标空间缺少任务类型或状态。')
  const allowedAssignee = (item: TaskAssignee) => item.kind === 'member' ? target.memberIds.includes(item.id) : item.kind === 'agent' ? scope.usableAgent(target.id, item.id) : !!scope.canSeeCrew?.(target.id, item.id)
  requireValue(targetConfig.allowMultipleAssignees || tree.every(task => taskAssignees(task).filter(allowedAssignee).length <= 1), '目标空间未启用多个处理人，请先调整任务。')
  const keys = usedTaskKeys(project, scope)
  const sequences = project.taskSequences ??= {}
  sequences[source.id] = project.tasks.reduce((max, task) => task.spaceId === source.id ? Math.max(max, task.number) : max, sequences[source.id] ?? 0)
  let number = project.tasks.reduce((max, task) => task.spaceId === target.id ? Math.max(max, task.number) : max, sequences[target.id] ?? 0)
  for (const task of tree) {
    const changes: string[] = []
    const formerKey = task.key
    do { number++ } while (keys.has(`${target.key}-${number}`))
    task.spaceId = target.id; task.number = number; task.key = `${target.key}-${number}`; task.previousKeys = undefined; task.manualOrder = undefined; keys.add(task.key)
    if (task.githubLinks?.length) { task.githubLinks = undefined; changes.push('GitHub 关联') }
    if (task.gitlabLinks?.length) { task.gitlabLinks = undefined; changes.push('外部代码关联') }
    if (task.azureLinks?.length) { task.azureLinks = undefined; changes.push('Azure Repos 关联') }
    if (task.external && ['gitlab', 'jihu-gitlab', 'gitee', 'gitcode', 'gongfeng'].includes(task.external.provider)) { task.external = undefined; changes.push('外部 Issue 同步') }
    if (task.external?.provider === 'azure-boards') { task.external = undefined; changes.push('Azure Boards 同步') }
    if (task.githubIssue) {
      if (task.external?.provider === 'github') task.external = undefined
      task.githubIssue = undefined
      changes.push('GitHub Issue 同步')
    }
    if (task === root && task.parentId && !seen.has(task.parentId)) { task.parentId = undefined; changes.push('父任务') }
    const oldType = task.typeId
    const type = targetConfig.types.find(item => item.id === oldType && item.enabled !== false && taskStatusesForType(targetConfig, item.id).length) ?? defaultTaskType(targetConfig)
    requireValue(type, '目标空间没有可用任务类型。')
    task.typeId = type.id
    if (oldType !== task.typeId) changes.push('类型')
    const sourceStatus = sourceConfig.statuses.find(item => item.id === task.status)
    const statuses = taskStatusesForType(targetConfig, type.id)
    // Types without a usable status cannot safely receive this task.
    requireValue(statuses.length > 0, '目标任务类型没有可用状态。')
    const nextStatus = statuses.find(item => item.id === task.status && item.group === sourceStatus?.group) ?? statuses.find(item => item.group === sourceStatus?.group) ?? statuses.find(item => item.group === 'todo') ?? statuses[0]
    if (task.status !== nextStatus.id) changes.push('状态')
    task.status = nextStatus.id
    if (nextStatus.group === 'triage' && sourceStatus?.group !== 'triage') task.triageEnteredAt = Math.max(Date.now(), (task.triageEnteredAt ?? 0) + 1)
    if (nextStatus.group !== 'done') task.completedAt = undefined
    else if (!task.completedAt) task.completedAt = Date.now()
    const beforeAssignees = [...taskAssignees(task)]
    const nextAssignees = beforeAssignees.filter(allowedAssignee)
    if (nextAssignees.length !== beforeAssignees.length) { setTaskAssignees(task, nextAssignees); changes.push('处理人') }
    if (task.iterationId) { task.iterationId = undefined; changes.push('迭代') }
    if (task.epicId && !project.epics.some(epic => epic.id === task.epicId && (epic.spaceId === target.id || epic.additionalSpaceIds.includes(target.id)))) { task.epicId = undefined; changes.push('专项') }
    if (task.estimate !== undefined && !estimateValues[targetConfig.estimateScheme ?? 'off'].includes(task.estimate)) { task.estimate = undefined; changes.push('估点') }
    const allowedLabels = new Set(targetConfig.labels.map(label => label.id)); const labels = task.labels.filter(id => allowedLabels.has(id))
    validateSingleLabels(targetConfig, labels)
    if (labels.length !== task.labels.length) changes.push('标签')
    if (labels.length) { const now = Date.now(); for (const label of targetConfig.labels) if (labels.includes(label.id)) label.lastAppliedAt = now }
    task.labels = labels
    const fields: Record<string, TaskFieldValue> = {}
    for (const [id, value] of Object.entries(task.fields)) {
      const prior = sourceConfig.fields.find(field => field.id === id)
      const next = targetConfig.fields.find(field => field.id === id && field.kind === prior?.kind && type.fieldIds.includes(id))
      if (next && type.disabledFieldIds?.includes(id)) { fields[id] = value; continue }
      if (next) { try { fields[id] = fieldValue(next, value, target.memberIds, scope, target.id); continue } catch { /* incompatible value */ } }
      changes.push('自定义字段')
    }
    task.fields = fields
    event(task, scope, `从 ${formerKey} 移至 ${task.key}${changes.length ? `；调整或清除：${[...new Set(changes)].join('、')}` : ''}`, undefined,
      nextAssignees.length !== beforeAssignees.length ? { spaceId: source.id, before: beforeAssignees, after: nextAssignees } : undefined)
  }
  sequences[target.id] = number
  return { id: root.id }
}

function bulkMoveTaskSpace(project: ProjectView, scope: ProjectScope, command: Extract<ProjectCommand, { type: 'task.bulkMoveSpace' }>): ProjectResult {
  const selected = entries(command.ids, 250)
  requireValue(selected.length > 0 && new Set(selected).size === selected.length, '请选择有效的任务。')
  const tasks = selected.map(id => accessibleTask(project, scope, id, true))
  requireValue(new Set(tasks.map(task => task.spaceId)).size === 1, '请选择同一空间的任务。')
  requireValue(tasks.every(task => !task.archived), '请先恢复已归档任务。')
  const selectedIds = new Set(selected)
  const byId = new Map(project.tasks.map(task => [task.id, task]))
  const roots = tasks.filter(task => {
    const seen = new Set<string>(); let parent = task.parentId
    while (parent) {
      requireValue(!seen.has(parent), '子任务层级无效。')
      if (selectedIds.has(parent)) return false
      seen.add(parent); parent = byId.get(parent)?.parentId
    }
    return true
  })
  requireValue(roots.length > 0, '子任务层级无效。')
  const children = new Map<string, ProjectTask[]>()
  for (const task of project.tasks) if (task.parentId) {
    const list = children.get(task.parentId) ?? []; list.push(task); children.set(task.parentId, list)
  }
  const tree = new Map<string, ProjectTask>(), pending = [...roots]
  while (pending.length) {
    const task = pending.pop()!
    requireValue(!tree.has(task.id) && tree.size < 5000, '子任务层级无效或数量过多。')
    requireValue(task.spaceId === tasks[0].spaceId && task.deletedAt === undefined, '请先处理不可移动的子任务。')
    tree.set(task.id, task); pending.push(...(children.get(task.id) ?? []))
  }
  requireValue(tasks.every(task => tree.has(task.id)), '子任务层级无效。')
  const expected = command.expectedUpdatedAt
  requireValue(expected && typeof expected === 'object' && !Array.isArray(expected) && Object.keys(expected).length === tree.size && [...tree].every(([id, task]) => Object.hasOwn(expected, id) && Number.isSafeInteger(expected[id]) && expected[id] === task.updatedAt), '任务或子任务已变更，请重新选择。')
  const candidate = structuredClone(project)
  for (const root of roots) moveTaskSpace(candidate, scope, { type: 'task.moveSpace', id: root.id, spaceId: command.spaceId, ifUpdatedAt: root.updatedAt })
  Object.assign(project, candidate)
  return {}
}

export function applyProject(project: ProjectView, scope: ProjectScope, command: ProjectCommand): ProjectResult {
  switch (command.type) {
    case 'task.submitForTriage': {
      requireValue(Object.keys(command).every(key => ['type', 'spaceId', 'title', 'description', 'typeId'].includes(key)), '提交数据无效。')
      const space = scope.spaces.find(value => value.id === command.spaceId)
      requireValue(space?.role === 'guest' && !space.archived && space.memberIds.includes(scope.actorId) && isSpaceModuleEnabled(project, command.spaceId, 'triage'), '无法向此空间提交待分拣任务。')
      const config = projectConfig(project, command.spaceId)
      const type = command.typeId ? config.types.find(value => value.id === command.typeId && value.enabled !== false) : defaultTaskType(config)
      requireValue(type && type.enabled !== false, '请选择可用任务类型。')
      const status = taskStatusesForType(config, type.id).find(value => value.group === 'triage')
      requireValue(status, '此任务类型没有待分拣状态。')
      const restrictedScope = { ...scope, defaultPriority: 'none' as const, spaces: scope.spaces.map(value => value.id === space.id ? { ...value, role: 'member' as const } : value) }
      return { id: createTask(project, restrictedScope, space.id, { title: command.title, description: command.description, typeId: type.id, status: status.id, priority: 'none' }).id }
    }
    case 'task.create': return { id: createTask(project, scope, command.spaceId, command.input).id }
    case 'task.delete':
    case 'task.restoreDeleted':
    case 'task.favorite':
    case 'task.createRelated':
    case 'task.discardDraftAttachments': throw new Error('附件暂存操作不可用。')
    case 'task.moveSpace': return moveTaskSpace(project, scope, command)
    case 'task.bulkMoveSpace': return bulkMoveTaskSpace(project, scope, command)
    case 'task.import': return importTasks(project, scope, command)
    case 'task.bulkUpdate': {
      const ids = [...new Set(entries(command.ids, taskBulkUpdateLimit))]
      requireValue(ids.length && command.patch, '请先选择任务和修改项。')
      const { addLabel, removeLabel, replaceLabelInGroup } = command.patch
      requireValue(!(addLabel !== undefined && removeLabel !== undefined), '不能同时添加和移除标签。')
      requireValue(replaceLabelInGroup === undefined || (replaceLabelInGroup === true && typeof addLabel === 'string' && addLabel.length > 0), '请选择要替换到单选分组的标签。')
      const expected = command.expectedUpdatedAt
      const needsVersions = command.patch.assignment !== undefined || replaceLabelInGroup === true
      requireValue((expected === undefined && !needsVersions) || (expected && typeof expected === 'object' && !Array.isArray(expected) && Object.keys(expected).length === ids.length && ids.every(id => Object.hasOwn(expected, id) && Number.isSafeInteger(expected[id]))), '任务版本无效，请重新选择。')
      const selected = ids.map(id => {
        const task = accessibleTask(project, scope, id, true)
        requireValue(!task.archived, '请先恢复已归档任务。')
        requireValue(!expected || expected[id] === task.updatedAt, taskBulkRevisionConflict)
        return task
      })
      requireValue(command.patch.iterationId === undefined || new Set(selected.map(task => task.spaceId)).size === 1, '批量设置迭代需要选择同一空间的任务。')
      // Validate the complete batch before mutating any original task.
      const candidate = structuredClone(project)
      const change = (target: ProjectView, task: ProjectTask) => {
        let labels: string[] | undefined
        if (replaceLabelInGroup) {
          const config = projectConfig(target, task.spaceId)
          const label = config.labels.find(item => item.id === addLabel)
          const group = config.labelGroups?.find(item => item.id === label?.groupId && item.mode === 'single')
          requireValue(label && group, '只能替换单选分组中的标签。')
          const groupLabels = new Set(config.labels.filter(item => item.groupId === group.id).map(item => item.id))
          labels = task.labels.filter(id => !groupLabels.has(id) || id === label.id)
          if (!labels.includes(label.id)) labels.push(label.id)
        } else if (addLabel) {
          labels = [...task.labels, addLabel]
        } else if (removeLabel !== undefined) {
          option(projectConfig(target, task.spaceId).labels.map(label => label.id), removeLabel)
          labels = task.labels.filter(id => id !== removeLabel)
        }
        editTask(target, scope, task, {
          status: command.patch.status, priority: command.patch.priority, labels, assignee: command.patch.assignee, assignment: command.patch.assignment,
          dueDate: command.patch.dueDate, epicId: command.patch.epicId, iterationId: command.patch.iterationId,
        })
      }
      const candidateTasks = new Map(candidate.tasks.map(task => [task.id, task]))
      const changed = selected.filter(task => {
        const next = candidateTasks.get(task.id)!
        change(candidate, next)
        return next.status !== task.status || next.priority !== task.priority || next.dueDate !== task.dueDate ||
          next.epicId !== task.epicId || next.iterationId !== task.iterationId || !!assignmentEvent(next, taskAssignees(task)) ||
          next.labels.length !== task.labels.length || next.labels.some((id, index) => id !== task.labels[index])
      })
      for (const task of changed) {
        const previousStatus = task.status
        const previousPriority = task.priority
        const previousAssignees = [...taskAssignees(task)]
        change(project, task)
        const assignmentChange = assignmentEvent(task, previousAssignees)
        const details: string[] = []
        if (previousStatus !== task.status) details.push(statusChangeDetail(projectConfig(project, task.spaceId), previousStatus, task.status))
        if (previousPriority !== task.priority) details.push(`将优先级从「${taskPriorities[previousPriority]}」改为「${taskPriorities[task.priority]}」`)
        const detail = details.join('。') || (assignmentChange ? '更改了处理人' : '批量更新了任务')
        event(task, scope, detail, undefined, assignmentChange)
      }
      return { updated: changed.length }
    }
    case 'iteration.save':
    case 'iteration.reschedule':
    case 'iteration.delete':
    case 'iteration.cancel':
    case 'iteration.start':
    case 'iteration.complete': return iterationCommand(project, scope, command)
    case 'epic.save': return epicCommand(project, scope, command)
    case 'epic.delete': {
      const epic = project.epics.find(item => item.id === command.id)
      requireValue(epic)
      changeableSpace(scope, epic.spaceId)
      requireValue(Number.isSafeInteger(command.ifRevision) && command.ifRevision === (epic.revision ?? 0), '专项已变更，请刷新后重试。')
      const tasks = project.tasks.filter(task => task.epicId === epic.id)
      for (const spaceId of new Set(tasks.map(task => task.spaceId))) changeableSpace(scope, spaceId)
      requireValue(!project.savedViews.some(view => view.filters.epicId === epic.id || view.filters.choices?.epicId?.includes(epic.id)), '专项仍被使用，请先处理相关视图。')
      for (const task of tasks) { task.epicId = undefined; event(task, scope, '删除专项后移除任务关联') }
      project.epics = project.epics.filter(item => item.id !== epic.id)
      return { id: epic.id }
    }
    case 'epic.labels': {
      const epic = project.epics.find(item => item.id === command.id)
      requireValue(epic)
      const space = changeableSpace(scope, epic.spaceId)
      requireValue(command.ifRevision === (epic.revision ?? 0), '专项已变更，请刷新后重试。')
      const config = projectConfig(project, space.id)
      const labels = uniqueIds(command.labelIds, config.labels)
      validateSingleLabels(config, labels)
      if (JSON.stringify(epic.labelIds ?? []) !== JSON.stringify(labels)) {
        epic.labelIds = labels.length ? labels : undefined
        epic.revision = (epic.revision ?? 0) + 1
      }
      return { id: epic.id }
    }
    case 'epic.owner': {
      const epic = project.epics.find(item => item.id === command.id)
      requireValue(epic)
      const space = changeableSpace(scope, epic.spaceId)
      requireValue(Number.isSafeInteger(command.ifRevision) && command.ifRevision === (epic.revision ?? 0), '专项已变更，请刷新后重试。')
      const ownerId = command.ownerId === null ? undefined : option(space.memberIds, command.ownerId)
      if (ownerId !== epic.ownerId) { epic.ownerId = ownerId; epic.revision = (epic.revision ?? 0) + 1 }
      return { id: epic.id }
    }
    case 'epic.priority': {
      const epic = project.epics.find(item => item.id === command.id)
      requireValue(epic)
      changeableSpace(scope, epic.spaceId)
      requireValue(command.ifRevision === (epic.revision ?? 0), '专项已变更，请刷新后重试。')
      requireValue(command.priority !== 'lowest' || scope.priorityLevels === 5 || epic.priority === 'lowest', '请先启用五级优先级。')
      const priority = option(Object.keys(taskPriorities) as Epic['priority'][], command.priority)
      if (priority !== epic.priority) {
        epic.priority = priority
        epic.revision = (epic.revision ?? 0) + 1
      }
      return { id: epic.id }
    }
    case 'epic.status': {
      const epic = project.epics.find(item => item.id === command.id)
      requireValue(epic)
      changeableSpace(scope, epic.spaceId)
      requireValue(Number.isSafeInteger(command.ifRevision) && command.ifRevision === (epic.revision ?? 0), '专项已变更，请刷新后重试。')
      const status = option(['backlog', 'planned', 'active', 'completed', 'canceled'] as const, command.status)
      if (status !== epic.status) { epic.status = status; epic.revision = (epic.revision ?? 0) + 1 }
      return { id: epic.id }
    }
    case 'epic.addSpace': {
      const epic = project.epics.find(item => item.id === command.id)
      requireValue(epic)
      changeableSpace(scope, epic.spaceId)
      changeableSpace(scope, command.spaceId)
      requireValue(command.spaceId !== epic.spaceId, '此专项已包含该空间。')
      if (!epic.additionalSpaceIds.includes(command.spaceId)) {
        requireValue(epic.additionalSpaceIds.length < 50, '一个专项最多包含 50 个其他空间。')
        epic.additionalSpaceIds.push(command.spaceId)
        epic.revision = (epic.revision ?? 0) + 1
      }
      return { id: epic.id }
    }
    case 'taskView.save':
    case 'taskView.delete': return savedViewCommand(project, scope, command)
    case 'taskView.favorite': throw new Error('视图收藏需要团队工作区。')
    case 'project.taskDisplayDefaults':
    case 'project.multipleAssignees':
    case 'project.spaceModules':
    case 'project.triageSettings':
    case 'project.estimateSettings':
    case 'project.iterationSettings':
    case 'project.status':
    case 'project.statusDefault':
    case 'project.statusReorder':
    case 'project.type':
    case 'project.typeDefault':
    case 'project.typeReorder':
    case 'project.label':
    case 'project.labelDelete':
    case 'project.labelGroup':
    case 'project.labelGroupDelete':
    case 'project.relationDelete':
    case 'project.field':
    case 'project.relation': return configureProject(project, scope, command)
  }
  const task = accessibleTask(project, scope, command.id, true)
  requireValue(command.type === 'task.archive' || !task.archived, '请先恢复已归档任务。')
  switch (command.type) {
    case 'task.reorder': {
      requireValue((command.ifUpdatedAt === undefined && command.patch?.assignment === undefined) || command.ifUpdatedAt === task.updatedAt, taskRevisionConflict)
      const place = option(['before', 'after'] as const, command.place)
      const anchor = command.anchorId === undefined ? undefined : accessibleTask(project, scope, command.anchorId, true)
      requireValue(!anchor || (anchor.id !== task.id && anchor.spaceId === task.spaceId && !anchor.archived), '请选择同一空间中未归档的其他任务。')
      const previousAssignees = [...taskAssignees(task)]
      if (command.patch !== undefined) {
        requireValue(command.patch && typeof command.patch === 'object' && !Array.isArray(command.patch) && Object.keys(command.patch).every(key => ['status', 'priority', 'assignee', 'assignment', 'typeId', 'epicId', 'iterationId'].includes(key)), '任务移动数据无效。')
        editTask(project, scope, task, command.patch)
      }
      const ordered = project.tasks.filter(item => item.spaceId === task.spaceId && item.id !== task.id)
        .sort((a, b) => (a.manualOrder ?? a.number) - (b.manualOrder ?? b.number) || a.number - b.number || a.id.localeCompare(b.id))
      const position = anchor ? ordered.findIndex(item => item.id === anchor.id) + (place === 'after' ? 1 : 0) : place === 'before' ? 0 : ordered.length
      ordered.splice(position, 0, task)
      for (let index = 0; index < ordered.length; index++) {
        const item = ordered[index]
        const order = index + 1
        if (item !== task && (item.manualOrder ?? item.number) !== order) item.updatedAt = Math.max(Date.now(), item.updatedAt + 1)
        item.manualOrder = order
      }
      event(task, scope, '调整了任务顺序', undefined, assignmentEvent(task, previousAssignees))
      return { id: task.id }
    }
    case 'task.removeAttachment': {
      requireValue(command.ifUpdatedAt === undefined || command.ifUpdatedAt === task.updatedAt, taskRevisionConflict)
      const attachment = task.attachments?.find(item => item.id === command.attachmentId)
      requireValue(attachment, '附件不存在或不可访问。')
      task.attachments = task.attachments!.filter(item => item.id !== attachment.id)
      event(task, scope, '移除了任务附件')
      return {}
    }
    case 'task.update': {
      requireValue((command.ifUpdatedAt === undefined && command.patch.assignment === undefined) || command.ifUpdatedAt === task.updatedAt, taskRevisionConflict)
      const previousAssignees = [...taskAssignees(task)]
      editTask(project, scope, task, command.patch)
      event(task, scope, '更新了任务', undefined, assignmentEvent(task, previousAssignees))
      return { id: task.id }
    }
    case 'task.archive':
      task.archived = flag(command.archived)
      event(task, scope, command.archived ? '归档了任务' : '恢复了任务')
      return {}
    case 'task.duplicate': {
      const { description, status, typeId, priority, startDate, dueDate, iterationId, epicId, labels, fields } = task
      const title = `${task.title.slice(0, 195)}（副本）`
      const visibleFields = activeTaskFields(projectConfig(project, task.spaceId), typeId).map(field => field.id)
      const copy = createTask(project, scope, task.spaceId, {
        title, description, status, typeId, priority, startDate, dueDate, iterationId, epicId, labels,
        fields: Object.fromEntries(Object.entries(fields).filter(([id]) => visibleFields.includes(id))),
      })
      copy.relations.push({ typeId: 'clones', taskId: task.id })
      return { id: copy.id }
    }
    case 'task.comment': {
      const parent = command.parentId ? task.comments.find(item => item.id === command.parentId && !item.parentId && !item.resolved && item.deletedAt === undefined) : undefined
      requireValue(!command.parentId || parent, '话题不存在或已解决。')
      const ids = command.attachmentIds === undefined ? [] : entries(command.attachmentIds, 4)
      requireValue(!ids.length || scope.takeCommentAttachments, '当前环境不支持评论附件。')
      const attachments = ids.length ? scope.takeCommentAttachments!(task.id, ids) : []
      const comment = {
        id: randomUUID(), authorId: scope.actorId, authorName: scope.actorName,
        createdAt: Date.now(), body: text(command.body, '评论', 8000, !attachments.length), parentId: parent?.id,
        ...(attachments.length ? { attachments } : {}),
      }
      task.comments.push(comment)
      event(task, scope, parent ? '回复了话题' : '添加了评论')
      return { id: comment.id }
    }
    case 'task.commentReaction': {
      const comment = task.comments.find(item => item.id === command.commentId)
      requireValue(comment && comment.deletedAt === undefined, '评论不存在或已删除。')
      const emoji = option(Object.keys(taskCommentReactions) as (keyof typeof taskCommentReactions)[], command.emoji)
      const active = flag(command.active)
      const reactions = comment.reactions ?? []
      const current = reactions.find(item => item.emoji === emoji)
      if (active) {
        if (current && !current.memberIds.includes(scope.actorId)) current.memberIds.push(scope.actorId)
        else if (!current) reactions.push({ emoji, memberIds: [scope.actorId] })
        comment.reactions = reactions
      } else if (current) {
        current.memberIds = current.memberIds.filter(id => id !== scope.actorId)
        comment.reactions = reactions.filter(item => item.memberIds.length)
        if (!comment.reactions.length) comment.reactions = undefined
      }
      return {}
    }
    case 'task.commentEdit':
    case 'task.commentDelete': {
      const comment = task.comments.find(item => item.id === command.commentId)
      requireValue(comment && comment.deletedAt === undefined, '评论不存在或已删除。')
      requireValue(Number.isSafeInteger(command.ifRevision) && command.ifRevision >= 0 && command.ifRevision < Number.MAX_SAFE_INTEGER && command.ifRevision === (comment.revision ?? 0), '评论已更新，请刷新后重试。')
      const author = comment.authorId === scope.actorId
      requireValue(author || command.type === 'task.commentDelete' && scope.spaces.find(space => space.id === task.spaceId)?.role === 'admin', '你没有权限修改此评论。')
      if (command.type === 'task.commentEdit') {
        comment.body = text(command.body, '评论', 8000, !comment.attachments?.length)
        comment.editedAt = Date.now()
      } else {
        comment.body = ''
        comment.deletedAt = Date.now()
        comment.reactions = undefined
        comment.attachments = undefined
      }
      comment.revision = (comment.revision ?? 0) + 1
      event(task, scope, command.type === 'task.commentEdit' ? '编辑了评论' : '删除了评论')
      return {}
    }
    case 'task.resolveComment': {
      const comment = task.comments.find(comment => comment.id === command.commentId && !comment.parentId && comment.deletedAt === undefined)
      requireValue(comment, '话题不存在或已删除。')
      requireValue(command.ifRevision === undefined || Number.isSafeInteger(command.ifRevision) && command.ifRevision >= 0 && command.ifRevision < Number.MAX_SAFE_INTEGER && command.ifRevision === (comment.revision ?? 0), '话题已更新，请刷新后重试。')
      const resolved = flag(command.resolved)
      let replyId: string | undefined
      const ids = command.attachmentIds === undefined ? [] : entries(command.attachmentIds, 4)
      requireValue(!ids.length || scope.takeCommentAttachments, '当前环境不支持评论附件。')
      if (command.body !== undefined || ids.length) {
        requireValue(resolved && !comment.resolved, '只能回复尚未解决的话题。')
        const attachments = ids.length ? scope.takeCommentAttachments!(task.id, ids) : []
        const body = text(command.body ?? '', '评论', 8000, !attachments.length)
        replyId = randomUUID()
        task.comments.push({ id: replyId, authorId: scope.actorId, authorName: scope.actorName, createdAt: Date.now(), body, parentId: comment.id, ...(attachments.length ? { attachments } : {}) })
        event(task, scope, '回复了话题')
      }
      comment.resolved = resolved
      comment.revision = (comment.revision ?? 0) + 1
      event(task, scope, resolved ? '解决了话题' : '重新打开了话题')
      return replyId ? { id: replyId } : {}
    }
    case 'task.relate': {
      const other = accessibleTask(project, scope, command.taskId)
      requireValue(task.id !== other.id && (command.remove || !other.archived), '请选择另一个有效的任务。')
      const relation = withCloneRelation(projectConfig(project, task.spaceId)).relationTypes.find(type => type.id === command.relationType)
      requireValue(relation, '关系类型不存在。')
      requireValue(command.remove || command.ifInverseName === undefined || command.ifInverseName === relation.inverseName, taskRelationDefinitionConflict)
      const existing = task.relations.find(item => item.taskId === other.id && item.typeId === relation.id)
      if (command.remove === true) {
        task.relations = task.relations.filter(item => item !== existing)
        if (existing) event(task, scope, '移除了任务关联')
      } else if (!existing) {
        requireValue(!relation.symmetric || !other.relations.some(item => item.taskId === task.id && item.typeId === relation.id), '两个任务已关联。')
        task.relations.push({ typeId: relation.id, taskId: other.id })
        event(task, scope, '添加了任务关联')
      }
      return {}
    }
    case 'task.link': {
      const url = webUrl(command.url)
      const title = text(command.title, '链接标题', 160, true)
      const existing = task.links.find(link => link.url === url)
      requireValue(!existing, '此链接已添加。')
      const id = randomUUID()
      task.links.push({ id, title, url })
      event(task, scope, '添加了外部链接')
      return { id }
    }
    case 'task.unlink':
      task.links = task.links.filter(link => link.id !== command.linkId)
      event(task, scope, '移除了外部链接')
      return {}
    case 'task.triage':
      return triage(project, scope, task, command)
  }
  throw new Error('未知任务操作。')
}
