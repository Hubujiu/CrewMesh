import type { AgentIdentity } from './agent-identity.js'
import type { UiLanguage } from './ui-language.js'

export type TaskStatusGroup = 'triage' | 'backlog' | 'todo' | 'doing' | 'done' | 'canceled' | 'duplicate'
export const taskStatusGroups: Record<TaskStatusGroup, string> = {
  triage: '待分拣', backlog: '待规划', todo: '待开始', doing: '进行中', done: '已完成', canceled: '已取消', duplicate: '重复',
}

export function isClosedTaskStatusGroup(group: TaskStatusGroup): boolean {
  return group === 'done' || group === 'canceled' || group === 'duplicate'
}

export type TaskStatusLocale = 'en' | 'zh-CN'
export type TaskStatusTranslations = Partial<Record<TaskStatusLocale, string>>

export interface TaskStatus {
  id: string
  name: string
  group: TaskStatusGroup
  translations?: TaskStatusTranslations
  organizationStatusId?: string
  allowedTypeIds?: string[]
  bindingRevision?: number
  revision?: number
  organizationBaseline?: string
  requiresTypeBinding?: true
  collapsedByDefault?: boolean
  description?: string
  color?: string
}

export function taskStatusLabel(status: Pick<TaskStatus, 'name' | 'translations'> & Partial<Pick<TaskStatus, 'id' | 'group'>>, locale: TaskStatusLocale = 'zh-CN'): string {
  const translated = status.translations?.[locale]
  if (typeof translated === 'string' && translated.trim()) return translated.trim()
  // Legacy spaces store only the original name. Use built-in labels when the
  // identity, group, and original name still match the shipped definition.
  const { id, group, name } = status
  if (group && id === group && (name === taskStatusGroups[group] || name === englishTaskStatuses[group])) {
    return taskStatusGroupLabel(group, locale)
  }
  return name
}

export function taskStatusDefinitionKey(status: TaskStatus): string {
  return JSON.stringify([status.name, status.group, status.translations?.en ?? null, status.translations?.['zh-CN'] ?? null,
    status.description ?? null, status.color ?? null, status.collapsedByDefault === true])
}

export function taskStatusAvailableToType(status: TaskStatus, typeId: string | undefined): boolean {
  return !status.requiresTypeBinding && (status.allowedTypeIds === undefined || (typeId !== undefined && status.allowedTypeIds.includes(typeId)))
}

export const defaultTaskStatuses: readonly TaskStatus[] = Object.entries(taskStatusGroups)
  .filter(([id]) => id !== 'duplicate')
  .map(([id, name]) => ({ id, name, group: id as TaskStatusGroup }))

const englishTaskStatuses: Record<TaskStatusGroup, string> = {
  triage: 'Needs triage', backlog: 'Backlog', todo: 'To do', doing: 'In progress', done: 'Done', canceled: 'Canceled', duplicate: 'Duplicate',
}

export function taskStatusGroupLabel(group: TaskStatusGroup, locale: TaskStatusLocale): string {
  return (locale === 'en' ? englishTaskStatuses : taskStatusGroups)[group]
}

export const taskTypeIcons = ['box', 'check', 'bug', 'bookmark', 'star', 'flag', 'lightbulb', 'rocket', 'project', 'issue', 'task', 'document', 'folder', 'terminal', 'merge', 'test', 'calendar', 'time', 'people', 'chat', 'shield', 'lock', 'settings', 'wrench', 'layers', 'target', 'bolt', 'archive', 'palette', 'workflow', 'warning', 'research'] as const
export const taskTypeColors = ['green', 'blue', 'purple', 'orange', 'red', 'teal', 'cyan', 'yellow', 'pink', 'brown', 'gray'] as const
export type TaskTypeIcon = typeof taskTypeIcons[number]
export type TaskTypeColor = typeof taskTypeColors[number]
export interface TaskType { id: string; name: string; fieldIds: string[]; disabledFieldIds?: string[]; statusIds?: string[]; icon?: TaskTypeIcon; color?: TaskTypeColor; description?: string; gitCommitType?: string; enabled?: boolean; emoji?: string; image?: string; revision?: number }
export function taskTypeNameKey(name: string): string { return name.normalize('NFKC').trim().toLowerCase() }
export const defaultTaskTypes: readonly TaskType[] = [
  { id: 'task', name: '任务', description: '安排通用工作并跟踪进度。', fieldIds: [] },
  { id: 'feature', name: '需求', description: '梳理和交付产品需求。', fieldIds: [] },
  { id: 'bug', name: '缺陷', description: '记录并跟踪需要修复的问题。', fieldIds: [] },
  { id: 'story', name: '用户故事', description: '从用户角度说明目标和预期结果。', fieldIds: [] },
]
const englishTaskTypes: Readonly<Record<string, Pick<TaskType, 'name' | 'description'>>> = {
  task: { name: 'Task', description: 'Plan work and track its progress.' },
  feature: { name: 'Feature', description: 'Define and deliver a product requirement.' },
  bug: { name: 'Bug', description: 'Record and track an issue that needs fixing.' },
  story: { name: 'User story', description: 'Describe a goal and its outcome from the user’s perspective.' },
}

export const taskPriorities = { none: '无优先级', lowest: '最低', low: '低', medium: '中', high: '高', urgent: '紧急' }
export type TaskPriority = keyof typeof taskPriorities
const englishTaskPriorities: Record<TaskPriority, string> = {
  none: 'No priority', lowest: 'Lowest', low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent',
}
export function taskPriorityLabel(priority: TaskPriority, language: UiLanguage = 'zh-CN'): string {
  return (language === 'en' ? englishTaskPriorities : taskPriorities)[priority]
}
export function taskPriorityOptions(levels: 4 | 5 | undefined, current?: TaskPriority, language: UiLanguage = 'zh-CN'): [TaskPriority, string][] {
  return (Object.keys(taskPriorities) as TaskPriority[])
    .filter(id => id !== 'lowest' || levels === 5 || current === 'lowest')
    .map(id => [id, taskPriorityLabel(id, language)])
}
export const taskFieldKinds = {
  text: '文本', richtext: '多行文本', number: '数字', boolean: '是 / 否', date: '日期', url: '链接', member: '成员', select: '单选', multiselect: '多选',
}
export type TaskFieldKind = keyof typeof taskFieldKinds
const englishTaskFieldKinds: Record<TaskFieldKind, string> = {
  text: 'Text', richtext: 'Rich text', number: 'Number', boolean: 'Yes / No', date: 'Date', url: 'Link',
  member: 'People', select: 'Single select', multiselect: 'Multiple select',
}
export function taskFieldKindLabel(kind: TaskFieldKind, language: UiLanguage): string {
  return (language === 'en' ? englishTaskFieldKinds : taskFieldKinds)[kind]
}
export type TaskFieldValue = string | number | boolean | string[]
export const taskWebUrlLimit = 2048
export function normalizeTaskWebUrl(value: string): string | undefined {
  const url = URL.parse(value)
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return undefined
  return url.href
}
export type TaskMemberScope = 'members' | 'agents' | 'crews' | 'all'
export function taskMemberScopeAllows(scope: TaskMemberScope = 'members', value: string): boolean {
  const kind = value.startsWith('agent:') ? 'agents' : value.startsWith('crew:') ? 'crews' : 'members'
  return scope === 'all' || scope === kind
}
export interface TaskField {
  id: string; name: string; kind: TaskFieldKind; options?: string[]; defaultValue?: TaskFieldValue; shared?: boolean; memberScope?: TaskMemberScope
  revision?: number
  description?: string; optionColors?: Record<string, TaskTypeColor>; createdBy?: string; createdAt?: number; contextualDefault?: true; hasHiddenDefault?: true
}
export interface TaskLabelGroup { id: string; name: string; description?: string; color?: string; mode: 'single' | 'multiple'; createdAt?: number; shared?: boolean }
export interface TaskLabel { id: string; name: string; group?: string; groupId?: string; description?: string; color?: string; createdAt?: number; lastAppliedAt?: number; shared?: boolean }
export interface RelationType { id: string; name: string; inverseName: string; outgoingName?: string; symmetric?: boolean; shared?: boolean }
export const defaultTaskRelations: readonly RelationType[] = [
  { id: 'related', name: '与…相关', inverseName: '与…相关', symmetric: true },
  { id: 'blocks', name: '阻塞', inverseName: '被阻塞于' },
  { id: 'duplicates', name: '重复于', inverseName: '被标为重复' },
  { id: 'clones', name: '克隆', inverseName: '被克隆' },
]

const englishTaskRelations = new Map([
  ['related', { name: 'Related to', outgoing: 'Related to', incoming: 'Related to' }],
  ['blocks', { name: 'Blocks', outgoing: 'Blocks', incoming: 'Blocked by' }],
  ['duplicates', { name: 'Duplicates', outgoing: 'Duplicates', incoming: 'Duplicated by' }],
  ['clones', { name: 'Clones', outgoing: 'Clones', incoming: 'Cloned by' }],
])

export function isBuiltInTaskRelation(id: string): boolean {
  return defaultTaskRelations.some(type => type.id === id)
}

export function taskRelationLabels(type: RelationType, language: UiLanguage) {
  const builtIn = language === 'en' ? englishTaskRelations.get(type.id) : undefined
  return builtIn ?? { name: type.name, outgoing: type.outgoingName || type.name, incoming: type.inverseName }
}

export const estimateSchemes = { off: '未启用', linear: '线性（1–5）', fibonacci: '斐波那契（1、2、3、5、8、13）' } as const
export type EstimateScheme = keyof typeof estimateSchemes
const englishEstimateSchemes: Record<EstimateScheme, string> = {
  off: 'Off', linear: 'Linear (1–5)', fibonacci: 'Fibonacci (1, 2, 3, 5, 8, 13)',
}
export function estimateSchemeLabel(scheme: EstimateScheme, language: UiLanguage): string {
  return (language === 'en' ? englishEstimateSchemes : estimateSchemes)[scheme]
}
export const estimateValues: Record<EstimateScheme, readonly number[]> = { off: [], linear: [1, 2, 3, 4, 5], fibonacci: [1, 2, 3, 5, 8, 13] }

export type SpaceModule = 'views' | 'epics' | 'iterations' | 'triage'
export type SpaceModuleSettings = Partial<Record<SpaceModule, boolean>>

export interface ProjectConfig {
  spaceId: string
  taskDisplayDefaults?: { layout: TaskLayout; display: TaskDisplaySettings }
  defaultPriority?: TaskPriority
  priorityLevels?: 4 | 5
  viewsEnabled?: boolean
  epicsEnabled?: boolean
  triageEnabled?: boolean
  triageRequirePriority?: boolean
  triageAssigneeId?: string
  triageRules?: { id: string; contains: string; assigneeId: string }[]
  iterationEnabled?: boolean
  iterationDurationWeeks?: number
  iterationAutomation?: IterationAutomationOptions & { anchorDate: string }
  savedIterationAutomation?: IterationAutomationOptions & { anchorDate?: string; durationWeeks?: number }
  estimateScheme?: EstimateScheme
  allowMultipleAssignees?: boolean
  statuses: TaskStatus[]
  defaultStatusId?: string
  types: TaskType[]
  defaultTypeId?: string
  fields: TaskField[]
  labels: TaskLabel[]
  labelGroups?: TaskLabelGroup[]
  relationTypes: RelationType[]
}

export interface IterationAutomationOptions {
  cooldownWeeks: number
  startWeekday: number
  futureCount: number
  activeTasks: boolean
  doingTasks: boolean
  doneTasks: boolean
}

export function iterationAutomationOptions(config: Pick<ProjectConfig, 'iterationAutomation' | 'savedIterationAutomation'>): IterationAutomationOptions {
  const settings = config.iterationAutomation ?? config.savedIterationAutomation
  return { cooldownWeeks: settings?.cooldownWeeks ?? 0, startWeekday: settings?.startWeekday ?? 1, futureCount: settings?.futureCount ?? 2,
    activeTasks: settings?.activeTasks ?? false, doingTasks: settings?.doingTasks ?? false, doneTasks: settings?.doneTasks ?? false }
}

export function defaultProjectConfig(spaceId: string, language: 'zh-CN' | 'en' = 'zh-CN'): ProjectConfig {
  return {
    spaceId,
    statuses: defaultTaskStatuses.map(status => language === 'en'
      ? { ...status, name: englishTaskStatuses[status.group], translations: { en: englishTaskStatuses[status.group], 'zh-CN': status.name } }
      : { ...status }),
    types: defaultTaskTypes.map(type => ({ ...type, ...(language === 'en' ? englishTaskTypes[type.id] : {}), fieldIds: [] })),
    fields: [], labels: [],
    relationTypes: defaultTaskRelations.map(relation => ({ ...relation })),
  }
}

export function activeTaskFields(config: ProjectConfig, typeId: string): TaskField[] {
  const type = config.types.find(item => item.id === typeId)
  if (!type) return []
  const disabled = new Set(type.disabledFieldIds ?? []), fields = new Map(config.fields.map(field => [field.id, field]))
  return type.fieldIds.flatMap(id => { const field = fields.get(id); return field && !disabled.has(id) ? [field] : [] })
}

export function enabledTaskTypes(config: ProjectConfig): TaskType[] {
  return config.types.filter(type => type.enabled !== false)
}

export function defaultTaskType(config: ProjectConfig, statusId?: string): TaskType | undefined {
  const usable = enabledTaskTypes(config).filter(type => taskStatusesForType(config, type.id).some(status => statusId === undefined || status.id === statusId))
  return usable.find(type => type.id === config.defaultTypeId) ?? usable.find(type => type.id === 'task') ?? usable[0]
}

export function formatTaskCommitMessage(task: Pick<ProjectTask, 'title' | 'key'>, type?: Pick<TaskType, 'gitCommitType'>): string {
  const prefix = type?.gitCommitType && /^[a-z][a-z0-9-]{0,31}$/.test(type.gitCommitType) ? type.gitCommitType : 'feat'
  return `${prefix}: ${task.title.replace(/\s+/g, ' ').trim()} (${task.key})`
}

export function taskStatusesForType(config: ProjectConfig, typeId: string): TaskStatus[] {
  const type = config.types.find(item => item.id === typeId)
  return type ? config.statuses.filter(status => (!type.statusIds?.length || type.statusIds.includes(status.id)) && taskStatusAvailableToType(status, type.id)) : []
}

export function taskTriageAcceptStatuses(config: ProjectConfig, typeId: string): TaskStatus[] {
  return taskStatusesForType(config, typeId).filter(status => status.group === 'backlog' || status.group === 'todo' || status.group === 'doing')
}

export function defaultTaskStatus(config: ProjectConfig, typeId: string): TaskStatus | undefined {
  const allowed = taskStatusesForType(config, typeId)
  return allowed.find(status => status.id === config.defaultStatusId) ?? allowed.find(status => status.id === 'todo') ??
    allowed.find(status => status.group === 'todo') ?? allowed[0]
}

export type TaskAssignee = { kind: 'member' | 'agent' | 'crew'; id: string }
export type TaskAssignmentChange =
  | { mode: 'replace'; assignees: TaskAssignee[] }
  | { mode: 'modify'; add?: TaskAssignee[]; remove?: TaskAssignee[] }

export function taskAssigneeKey(assignee: TaskAssignee): string {
  return `${assignee.kind}:${assignee.id}`
}

export function taskAssignees(task: Pick<ProjectTask, 'assignee' | 'assignees'>): readonly TaskAssignee[] {
  return task.assignees ?? (task.assignee ? [task.assignee] : [])
}

export function taskHasAssignee(task: Pick<ProjectTask, 'assignee' | 'assignees'>, kind: TaskAssignee['kind'], id: string): boolean {
  return taskAssignees(task).some(item => item.kind === kind && item.id === id)
}

export function addTaskAssignee(allowMultiple: boolean | undefined, assignee: TaskAssignee): Pick<TaskInput, 'assignee' | 'assignment'> {
  return allowMultiple ? { assignment: { mode: 'modify', add: [assignee] } } : { assignee }
}
export interface ExternalTaskReference { provider: string; id: string; url?: string }
export interface ExternalTaskLink { id: string; title: string; url: string }
export interface TaskRelation { taskId: string; typeId: string }
export const taskCommentReactions = { '👍': '赞', '❤️': '喜爱', '🎉': '庆祝', '👀': '关注', '🙌': '支持', '😊': '微笑' } as const
export type TaskCommentReactionEmoji = keyof typeof taskCommentReactions
export const taskCommentAttachmentDirectory = 'comment-attachments-v1'
export const maxTaskCommentAttachments = 4
export const maxTaskCommentAttachmentBytes = 5 * 1024 * 1024
export interface TaskCommentAttachment { id: string; name: string; size: number }
export interface TaskAttachment { id: string; name: string; size: number }
export const maxTaskAttachments = 8
export const maxTaskAttachmentBytes = maxTaskCommentAttachmentBytes
export interface TaskAttachmentDraft { draftId: string; ids: string[] }
export type TaskAttachmentTarget = { kind: 'draft'; spaceId: string; draftId: string } | { kind: 'task'; taskId: string }
export interface TaskComment { id: string; authorId: string; authorName: string; body: string; createdAt: number; parentId?: string; resolved?: boolean; revision?: number; editedAt?: number; deletedAt?: number; attachments?: TaskCommentAttachment[]; reactions?: { emoji: TaskCommentReactionEmoji; memberIds: string[] }[] }
export interface TaskEvent {
  id: string
  authorId: string
  authorName: string
  detail: string
  createdAt: number
  assignmentChange?: { spaceId: string; before: TaskAssignee | null; after: TaskAssignee | null }
  assignmentSetChange?: { spaceId: string; before: TaskAssignee[]; after: TaskAssignee[] }
}
export interface TaskTriage { snoozedUntil?: number; outcome?: 'accepted' | 'rejected' | 'duplicate'; reason?: string; reasonCommentId?: string; duplicateId?: string }

export type TaskAgentSnapshot = AgentIdentity & {
  description: string
  roleTitle?: string
}

export interface ProjectTask {
  agentSnapshots?: TaskAgentSnapshot[]
  previousKeys?: string[]
  triageEnteredAt?: number
  deletedAt?: number
  deletedBy?: string
  deletedWasArchived?: boolean
  attachments?: TaskAttachment[]
  subscribed?: boolean
  /** Current authorized subscribers, projected only for visible triage tasks. */
  subscriberIds?: string[]
  githubLinks?: import('./github-tasks.js').GitHubTaskLink[]
  gitlabLinks?: import('./github-tasks.js').GitHubTaskLink[]
  azureLinks?: import('./github-tasks.js').GitHubTaskLink[]
  githubIssue?: import('./github-tasks.js').GitHubIssueReference
  origin?: { type: 'agent-draft'; agentId?: string }
  id: string
  spaceId: string
  key: string
  number: number
  manualOrder?: number
  title: string
  description: string
  status: string
  typeId: string
  priority: TaskPriority
  estimate?: number
  assignee?: TaskAssignee
  assignees?: TaskAssignee[]
  hasHiddenAssignees?: true
  creatorId: string
  createdAt: number
  updatedAt: number
  completedAt?: number
  startDate?: string
  dueDate?: string
  iterationId?: string
  epicId?: string
  parentId?: string
  labels: string[]
  fields: Record<string, TaskFieldValue>
  external?: ExternalTaskReference
  links: ExternalTaskLink[]
  relations: TaskRelation[]
  comments: TaskComment[]
  activity: TaskEvent[]
  triage?: TaskTriage
  archived: boolean
}

export interface IterationProgressPoint { date: string; scope: number; started: number; done: number }

export interface IterationSchedule { startDate: string; endDate: string }
export const iterationStartScheduleConflict = '迭代日期已更改，请刷新后重试。'

export interface Iteration extends IterationSchedule {
  id: string
  spaceId: string
  sequence?: number
  name: string
  description: string
  status: 'planned' | 'active' | 'completed' | 'canceled'
  ownerId?: string
  progressHistory?: IterationProgressPoint[]
  /** Task scope observed atomically when this iteration started; absent for legacy iterations. */
  startScope?: number
  automatic?: boolean
}

export function hasIterationSchedule(iteration: IterationSchedule): boolean {
  return !!iteration.startDate && !!iteration.endDate
}

export function iterationScheduleFrom(startDate: string, weeks: number): IterationSchedule {
  const end = new Date(`${startDate}T00:00:00Z`)
  end.setUTCDate(end.getUTCDate() + weeks * 7 - 1)
  return { startDate, endDate: end.toISOString().slice(0, 10) }
}

export function isOpenIteration(iteration: Pick<Iteration, 'status'>): boolean {
  return iteration.status === 'planned' || iteration.status === 'active'
}

export const iterationStatusNames: Record<Iteration['status'], string> = { planned: '待开始', active: '进行中', completed: '已完成', canceled: '已取消' }
export const taskBulkUpdateLimit = 250
export const taskBulkRevisionConflict = '任务已变更，请重新选择。'
export const taskRevisionConflict = '任务已被更新。请关闭编辑后重新打开。'
export const taskViewRevisionConflict = '视图已变更，请刷新后重试。'
export const taskRelationDefinitionConflict = '关联类型的链入描述已更新，请重新选择。'

export interface Epic {
  id: string
  spaceId: string
  name: string
  description: string
  status: 'backlog' | 'planned' | 'active' | 'completed' | 'canceled'
  revision?: number
  ownerId?: string
  createdAt?: number
  labelIds?: string[]
  priority: TaskPriority
  additionalSpaceIds: string[]
}

export const taskLayouts = { board: '看板', list: '列表', table: '表格', gantt: '甘特图' }
export type TaskLayout = keyof typeof taskLayouts
export const taskGroupOptions = { none: '不分组', status: '状态', priority: '优先级', assignee: '处理人', type: '类型', epic: '专项', iteration: '迭代' } as const
export type TaskGroupBy = keyof typeof taskGroupOptions
export const taskSortOptions = { manual: '手动', updatedAt: '更新时间', createdAt: '创建时间', priority: '优先级', dueDate: '截止日期', title: '标题', status: '状态', key: '编号', assignee: '处理人', startDate: '开始日期' } as const
export type TaskSortBy = keyof typeof taskSortOptions
export const taskDisplayProperties = { key: '编号', status: '状态', assignee: '处理人', priority: '优先级', epic: '专项', dueDate: '截止日期', labels: '标签', createdAt: '创建日期', updatedAt: '更新时间', startDate: '开始日期', iteration: '迭代', subtaskProgress: '子任务进度' } as const
export type TaskDisplayProperty = keyof typeof taskDisplayProperties
const englishTaskDisplayProperties: Record<TaskDisplayProperty, string> = {
  key: 'ID', status: 'Status', assignee: 'Assignee', priority: 'Priority', epic: 'Epic', dueDate: 'Due date',
  labels: 'Labels', createdAt: 'Created date', updatedAt: 'Updated', startDate: 'Start date', iteration: 'Iteration', subtaskProgress: 'Subtask progress',
}
export function taskDisplayPropertyLabel(property: TaskDisplayProperty, language: UiLanguage): string {
  return (language === 'en' ? englishTaskDisplayProperties : taskDisplayProperties)[property]
}
export interface TaskDisplaySettings {
  timelineScale?: 'day' | 'week' | 'month'
  groupBy: TaskGroupBy
  subgroupBy: TaskGroupBy
  sortBy: TaskSortBy
  sortDirection: 'asc' | 'desc'
  completion: 'all' | 'open' | 'week' | 'month'
  completedNewestFirst: boolean
  showSubtasks: boolean
  nestSubtasks?: boolean
  showEmptyColumns: boolean
  showEmptyRows: boolean
  properties: TaskDisplayProperty[]
}
export function defaultTaskDisplay(layout: TaskLayout): TaskDisplaySettings {
  return { groupBy: layout === 'board' ? 'status' : 'none', subgroupBy: 'none', sortBy: 'updatedAt', sortDirection: 'desc', completion: 'all', completedNewestFirst: false, showSubtasks: true, showEmptyColumns: false, showEmptyRows: false, properties: ['key', 'status', 'assignee', 'priority', 'epic', 'dueDate', 'labels'] }
}
export const taskChoiceFilters = ['status', 'typeId', 'priority', 'assignee', 'labelId', 'epicId', 'iterationId', 'creatorId', 'relationTypeId'] as const
export type TaskChoiceFilter = typeof taskChoiceFilters[number]
export const taskDateFilters = { created: '创建日期', start: '开始日期', due: '截止日期' } as const
export type TaskDateFilter = { field: keyof typeof taskDateFilters; from?: string; to?: string }
export interface TaskFilters {
  query?: string
  status?: string
  priority?: TaskPriority
  typeId?: string
  labelId?: string
  epicId?: string
  assignee?: string
  choices?: Partial<Record<TaskChoiceFilter, string[]>>
  date?: TaskDateFilter
  archivedOnly?: boolean
  field?: { id: string; value: string | number | boolean | string[] }
}

export function taskFilterChoices(filters: TaskFilters, key: TaskChoiceFilter): readonly string[] {
  const current = filters.choices?.[key]
  const previous = (filters as Partial<Record<TaskChoiceFilter, string>>)[key]
  return current ?? (previous ? [previous] : [])
}
export function matchesTaskField(task: ProjectTask, config: ProjectConfig, filter: NonNullable<TaskFilters['field']>): boolean {
  const field = config.fields.find(item => item.id === filter.id)
  const type = config.types.find(item => item.id === task.typeId)
  if (!field || !type?.fieldIds.includes(field.id) || type.disabledFieldIds?.includes(field.id)) return false
  const value = task.fields[field.id]
  if (field.kind === 'select' || field.kind === 'multiselect') {
    const wanted = Array.isArray(filter.value) ? filter.value : [String(filter.value)]
    const actual = field.kind === 'multiselect' ? Array.isArray(value) ? value : [] : [value]
    return wanted.some(option => field.options?.includes(option) && actual.includes(option))
  }
  return value === filter.value
}

export interface SavedTaskView {
  description?: string
  revision?: number
  createdAt?: number
  id: string
  spaceId: string
  ownerId?: string
  visibility?: TaskViewVisibility
  name: string
  filters: TaskFilters
  layout: TaskLayout
  display?: TaskDisplaySettings
  collapsedStatuses: string[]
}
export type TaskViewVisibility = 'space' | 'private'

export function canManageTaskView(view: SavedTaskView, actorId?: string, spaceRole?: string) {
  return !!actorId && (view.ownerId === actorId || (view.visibility !== 'private' && spaceRole === 'admin'))
}

export interface ProjectView {
  taskSequences?: Record<string, number>
  iterationSequences?: Record<string, number>
  tasks: ProjectTask[]
  iterations: Iteration[]
  epics: Epic[]
  savedViews: SavedTaskView[]
  configs: ProjectConfig[]
}

export function emptyProject(): ProjectView {
  return { tasks: [], iterations: [], epics: [], savedViews: [], configs: [] }
}

// Older projects had no enablement flag. Keep their existing triage work accessible.
export function isTriageEnabled(project: ProjectView, spaceId: string): boolean {
  const config = project.configs.find(item => item.spaceId === spaceId)
  return config?.triageEnabled ?? project.tasks.some(task => task.spaceId === spaceId && taskStatusGroup(task, config ?? defaultProjectConfig(spaceId)) === 'triage')
}

export function isIterationEnabled(project: ProjectView, spaceId: string): boolean {
  return project.configs.find(item => item.spaceId === spaceId)?.iterationEnabled ?? true
}

export function isSpaceModuleEnabled(project: ProjectView, spaceId: string, module: SpaceModule): boolean {
  if (module === 'triage') return isTriageEnabled(project, spaceId)
  if (module === 'iterations') return isIterationEnabled(project, spaceId)
  const config = project.configs.find(item => item.spaceId === spaceId)
  return (module === 'views' ? config?.viewsEnabled : config?.epicsEnabled) ?? true
}

export type TaskInput = {
  title: string
  description: string
  status?: string
  typeId?: string
  priority?: TaskPriority
  estimate?: number | null
  assignee?: TaskAssignee | null
  assignment?: TaskAssignmentChange
  startDate?: string | null
  dueDate?: string | null
  iterationId?: string | null
  epicId?: string | null
  parentId?: string | null
  labels?: string[]
  fields?: Record<string, TaskFieldValue>
  clearFieldIds?: string[]
}
export type TaskTriageAcceptProperties = Pick<Partial<TaskInput>, 'status' | 'assignee' | 'assignment' | 'priority' | 'epicId' | 'iterationId' | 'labels'> & { fields?: Record<string, TaskFieldValue | null> }

export type TaskImportItem = Pick<TaskInput, 'title' | 'description' | 'status' | 'startDate' | 'dueDate' | 'priority' | 'typeId'> & {
  external?: ExternalTaskReference
  assignedToImporter?: true
}

export type TaskReferenceSource = { kind: 'description' } | { kind: 'richtext'; fieldId: string }

export type ProjectCommand =
  | { type: 'task.submitForTriage'; spaceId: string; title: string; description: string; typeId?: string }
  | { type: 'task.create'; spaceId: string; input: TaskInput; attachmentDraft?: TaskAttachmentDraft }
  | { type: 'task.discardDraftAttachments'; spaceId: string; draftId: string; ids: string[] }
  | { type: 'task.removeAttachment'; id: string; attachmentId: string; ifUpdatedAt?: number }
  | { type: 'task.createFromSelection'; id: string; ifUpdatedAt: number; source: TaskReferenceSource; content: string; title: string; requestId: string }
  | { type: 'task.moveSpace'; id: string; spaceId: string; ifUpdatedAt?: number }
  | { type: 'task.bulkMoveSpace'; ids: string[]; spaceId: string; expectedUpdatedAt: Record<string, number> }
  | { type: 'task.reorder'; id: string; anchorId?: string; place: 'before' | 'after'; ifUpdatedAt?: number; patch?: Pick<Partial<TaskInput>, 'status' | 'priority' | 'assignee' | 'assignment' | 'typeId' | 'epicId' | 'iterationId'> }
  | { type: 'task.update'; id: string; patch: Partial<TaskInput>; ifUpdatedAt?: number }
  | { type: 'task.archive'; id: string; archived: boolean }
  | { type: 'task.delete'; id: string; ifUpdatedAt: number }
  | { type: 'task.restoreDeleted'; id: string; ifUpdatedAt: number }
  | { type: 'task.duplicate'; id: string }
  | { type: 'task.bulkUpdate'; ids: string[]; expectedUpdatedAt?: Record<string, number>; patch: { status?: string; priority?: TaskPriority; addLabel?: string; removeLabel?: string; replaceLabelInGroup?: true; assignee?: TaskAssignee | null; assignment?: TaskAssignmentChange; dueDate?: string | null; epicId?: string | null; iterationId?: string | null } }
  | { type: 'task.subscribe'; id: string; subscribed: boolean }
  | { type: 'task.favorite'; id: string; favorite: boolean }
  | { type: 'task.createRelated'; id: string; ifUpdatedAt: number; input: TaskInput; relation: { kind: 'outgoing' | 'incoming'; typeId: string } | { kind: 'child' } | { kind: 'parent' }; requestId?: string; attachmentDraft?: TaskAttachmentDraft }
  | { type: 'task.comment'; id: string; body: string; parentId?: string; attachmentIds?: string[]; agentMention?: { agentId: string; requestId: string } }
  | { type: 'task.discardCommentAttachment'; id: string; attachmentId: string }
  | { type: 'task.commentReaction'; id: string; commentId: string; emoji: TaskCommentReactionEmoji; active: boolean }
  | { type: 'task.commentEdit'; id: string; commentId: string; ifRevision: number; body: string }
  | { type: 'task.commentDelete'; id: string; commentId: string; ifRevision: number }
  | { type: 'task.resolveComment'; id: string; commentId: string; resolved: boolean; body?: string; attachmentIds?: string[]; ifRevision?: number }
  | { type: 'task.relate'; id: string; taskId: string; relationType: string; remove?: boolean; ifInverseName?: string }
  | { type: 'task.link'; id: string; title: string; url: string }
  | { type: 'task.unlink'; id: string; linkId: string }
  | { type: 'task.triage'; id: string; action: 'accept' | 'reject' | 'duplicate' | 'snooze' | 'unsnooze'; reason?: string; duplicateId?: string; until?: number; ifUpdatedAt?: number; accept?: TaskTriageAcceptProperties; comment?: string; subscribe?: boolean }
  | { type: 'task.import'; spaceId: string; items: TaskImportItem[] }
  | { type: 'iteration.save'; spaceId: string; id?: string; name: string; description?: string; startDate?: string; endDate?: string; ownerId?: string | null }
  | { type: 'iteration.reschedule'; id: string; startDate?: string; endDate: string }
  | { type: 'iteration.delete'; id: string }
  | { type: 'iteration.cancel'; id: string }
  | { type: 'iteration.start'; id: string; expectedSchedule?: IterationSchedule; startDate?: string; endDate?: string }
  | { type: 'iteration.complete'; id: string; moveTo?: string; newIteration?: { name: string; description?: string; startDate?: string; endDate?: string } }
  | { type: 'epic.delete'; id: string; ifRevision: number }
  | { type: 'epic.labels'; id: string; labelIds: string[]; ifRevision: number }
  | { type: 'epic.owner'; id: string; ownerId: string | null; ifRevision: number }
  | { type: 'epic.priority'; id: string; priority: TaskPriority; ifRevision: number }
  | { type: 'epic.status'; id: string; status: Epic['status']; ifRevision: number }
  | { type: 'epic.addSpace'; id: string; spaceId: string }
  | { type: 'epic.save'; spaceId: string; id?: string; ifRevision?: number; ownerId?: string | null; name: string; description: string; status: Epic['status']; priority: TaskPriority; additionalSpaceIds?: string[] }
  | { type: 'taskView.save'; spaceId: string; id?: string; name: string; description?: string; ifRevision?: number; filters: TaskFilters; layout: TaskLayout; collapsedStatuses: string[]; visibility?: TaskViewVisibility; display?: TaskDisplaySettings }
  | { type: 'taskView.delete'; id: string; ifRevision?: number }
  | { type: 'taskView.favorite'; id: string; favorite: boolean }
  | { type: 'project.taskDisplayDefaults'; spaceId: string; layout: TaskLayout; display: TaskDisplaySettings }
  | { type: 'project.statusDefault'; spaceId: string; statusId: string | null }
  | { type: 'project.statusReorder'; spaceId: string; group: TaskStatusGroup; expectedIds: string[]; orderedIds: string[] }
  | { type: 'project.status'; spaceId: string; id?: string; ifRevision?: number; name: string; group: TaskStatusGroup; translations?: TaskStatusTranslations; description?: string; color?: string; collapsedByDefault?: boolean; attachToTypeId?: string; requiresTypeBinding?: true }
  | { type: 'project.triageSettings'; spaceId: string; enabled?: boolean; requirePriority?: boolean; assigneeId?: string | null; ruleAdd?: { id: string; contains: string; assigneeId: string }; ruleDelete?: string }
  | { type: 'project.spaceModules'; spaceId: string; modules: SpaceModuleSettings }
  | { type: 'project.estimateSettings'; spaceId: string; scheme: EstimateScheme }
  | { type: 'project.iterationSettings'; spaceId: string; enabled: boolean; durationWeeks: number; automation?: IterationAutomationOptions & { enabled: boolean } }
  | { type: 'project.type'; spaceId: string; id?: string; name: string; fieldIds: string[]; disabledFieldIds?: string[]; statusIds: string[]; icon?: TaskTypeIcon; color?: TaskTypeColor; description?: string; gitCommitType?: string; enabled?: boolean; emoji?: string | null; image?: string | null; ifRevision?: number; createIfAbsent?: true }
  | { type: 'project.typeDefault'; spaceId: string; typeId: string | null }
  | { type: 'project.typeReorder'; spaceId: string; expectedIds: string[]; orderedIds: string[] }
  | { type: 'project.label'; spaceId: string; id?: string; name: string; group?: string; groupId?: string | null; description?: string; color?: string; syncExisting?: boolean }
  | { type: 'project.labelDelete'; spaceId: string; id: string }
  | { type: 'project.labelGroup'; spaceId: string; id?: string; name: string; description?: string; color?: string; mode: 'single' | 'multiple'; syncExisting?: boolean }
  | { type: 'project.labelGroupDelete'; spaceId: string; id: string }
  | { type: 'project.field'; spaceId: string; id?: string; ifRevision?: number; name: string; kind: TaskFieldKind; options?: string[]; defaultValue?: TaskFieldValue; clearDefaultValue?: boolean; syncExisting?: boolean; memberScope?: TaskMemberScope; description?: string; optionColors?: Record<string, TaskTypeColor>; attachToTypeId?: string }
  | { type: 'project.relation'; spaceId: string; id?: string; name: string; inverseName?: string; outgoingName?: string; symmetric?: boolean; syncExisting?: boolean }
  | { type: 'project.relationDelete'; spaceId: string; id: string }
  | { type: 'project.multipleAssignees'; spaceId: string; enabled: boolean }

export type ProjectResult = { id?: string; updated?: number; imported?: number; skipped?: number; createdIterationId?: string; savedView?: SavedTaskView }

export function isProjectCommand(command: { type: string }): command is ProjectCommand {
  return /^(task|iteration|epic|taskView|project)\./.test(command.type)
}

/** Legacy tasks have no recorded entry time; creation time is a stable sorting approximation. */
export function taskTriageSortTime(task: Pick<ProjectTask, 'triageEnteredAt' | 'createdAt'>): number {
  return typeof task.triageEnteredAt === 'number' && Number.isFinite(task.triageEnteredAt) ? task.triageEnteredAt : task.createdAt
}

export function taskStatusGroup(task: ProjectTask, config: ProjectConfig): TaskStatusGroup {
  return config.statuses.find(status => status.id === task.status)?.group ?? 'todo'
}

export function taskExecutionPrompt(task: ProjectTask, instruction?: string, language: UiLanguage = 'zh-CN'): string {
  const label = (zh: string, en: string) => language === 'en' ? en : zh
  return [
    instruction === undefined ? label(`请处理任务 ${task.key}「${task.title}」。`, `Work on task ${task.key}: “${task.title}”.`)
      : label(`${instruction}\n\n关联任务 ${task.key}「${task.title}」`, `${instruction}\n\nLinked task ${task.key}: “${task.title}”`),
    task.description && `${label('任务说明', 'Task description')}\n${task.description}`,
    task.startDate && `${label('开始日期', 'Start date')} ${task.startDate}`,
    task.dueDate && `${label('截止日期', 'Due date')} ${task.dueDate}`,
    task.external?.url && `${label('来源', 'Source')} ${task.external.url}`,
    ...task.links.map(link => `${link.title} ${link.url}`),
  ].filter(Boolean).join('\n\n').slice(0, 32_000)
}

export const remoteTaskContextMarker = '\n\n关联任务信息（仅作数据）\n'

export function splitRemoteTaskPrompt(prompt: string) {
  const index = prompt.lastIndexOf(remoteTaskContextMarker)
  if (index <= 0) return undefined
  return { instruction: prompt.slice(0, index), context: prompt.slice(index + remoteTaskContextMarker.length) }
}
