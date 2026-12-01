import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useUiLanguage } from './ui-language'
import { TriageDisplayOptions, readTriagePreferences } from './TriageDisplayOptions'
import type { TriagePreferences } from './TriageDisplayOptions'
import { useTaskStatusLanguage } from './task-status-language'
import { taskStatusLabel, taskStatusesForType, enabledTaskTypes } from '../../shared/project'
import { Button } from './ui-kit/Button'
import { SegmentedToggle } from './ui-kit/SegmentedToggle'
import { Combobox } from './ui-kit/Combobox'
import type { ComboboxGroup } from './ui-kit/Combobox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Input } from './ui-kit/Input'
import { Select } from './ui-kit/Select'
import { Textarea } from './ui-kit/Textarea'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui-kit/Table'
import { Calendar } from './ui-kit/Calendar'
import { formatDateInput, localDate, parseDateInput } from '../../shared/local-date'
import { Popover, PopoverAnchor, PopoverContent } from './ui-kit/Popover'
import { enUS, zhCN } from 'react-day-picker/locale'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowLeftRight, Box, CalendarDays, ChartNoAxesColumn, CheckCircle2, ChevronDown, ChevronRight, ClipboardList, Layers, MoreHorizontal, Plus, Search, Settings, Star, Tag, Trash2, X } from './ui-kit/icons'
import { canManageTaskView, defaultTaskDisplay, defaultTaskType, emptyProject, isIterationEnabled, isOpenIteration, isSpaceModuleEnabled, isTriageEnabled, matchesTaskField, taskBulkRevisionConflict, taskBulkUpdateLimit, taskChoiceFilters, taskFilterChoices, taskLayouts, taskPriorityOptions, taskTriageSortTime, taskAssignees, taskViewRevisionConflict } from '../../shared/project'
import type { ProjectTask, SavedTaskView, TaskAssignee, TaskChoiceFilter, TaskDisplaySettings, TaskFilters, TaskGroupBy, TaskInput, TaskLayout, TaskPriority, TaskSortBy, TaskViewVisibility } from '../../shared/project'
import type { Space } from '../../shared/workspace'
import type { Chord, SendKey } from '../../shared/shortcuts'
import { Modal } from './Modal'
import { MultipleAssigneePicker, taskAgentAssignees } from './AssigneePicker'
import { TaskDetails, TaskForm } from './TaskDetails'
import { TaskCardMenu } from './TaskMoreMenu'
import { TaskStatusMark } from './TaskStatusPicker'
import { TaskTypeIconMark } from './TaskTypeIconPicker'
import type { RunTask } from './TaskAgentActions'
import type { AgentTaskDraftSubmission } from './AgentTaskDraft'
import { TaskAssigneeScope, TaskFilterControls } from './TaskFilters'
import { taskFilterOptions, taskGroupingOptions } from './task-filter-options'
import type { TaskFilterOption } from './task-filter-options'
import { TaskDisplayOptions } from './TaskDisplayOptions'
import { TaskBoard, TaskList } from './TaskBoard'
import { TaskTable } from './TaskTable'
import { TaskTimeline } from './TaskTimeline'
import { TaskTrash } from './TaskTrash'
import { BulkTaskMoveDialog } from './BulkTaskMoveDialog'
import { BulkTaskLabels } from './BulkTaskLabels'
import { planningPriorityLabel } from './planning-language'
import { ProjectPlanning, ProjectSettings } from './ProjectPlanning'
import type { ConfigCategory } from './ProjectPlanning'
import type { IterationView, PlanningTab, PlanningFilter, ProjectPage } from './workspace-navigation'
import { configFor, groupOf, matchesTask, matchesTaskChoice, spaceWritable, statusName, taskRelationsByTask } from './project-ui'
import type { ProjectMutation } from './project-ui'
import { sortDisplayTasks, taskListGroups, taskMatchesDisplay } from './task-display-data'
import { formatError, useWorkspaceAction } from './workspace-ui'
import './project.css'
import './saved-view-directory.css'
import { PersonalTaskStatistics } from './PersonalTaskStatistics'

const blankProject = emptyProject()
type PersonalScope = 'mine' | 'created' | 'all' | 'favorites'
type Presentation = { layout: TaskLayout; display: TaskDisplaySettings }
type ViewEditor = { id?: string; name: string; description: string; visibility: TaskViewVisibility }

function earliestBulkDueDate(tasks: readonly ProjectTask[]) {
  return parseDateInput(tasks.reduce((latest, { startDate }) => startDate && startDate > latest ? startDate : latest, ''))
}

function viewSettingsKey(settings: Pick<SavedTaskView, 'filters' | 'layout' | 'display' | 'collapsedStatuses'>) {
  const { filters, layout, display, collapsedStatuses } = settings
  return JSON.stringify([
    filters.query?.trim() || '', !!filters.archivedOnly, taskChoiceFilters.map(key => [...taskFilterChoices(filters, key)].sort()),
    filters.date && [filters.date.field, filters.date.from, filters.date.to],
    filters.field && [filters.field.id, Array.isArray(filters.field.value) ? [...filters.field.value].sort() : filters.field.value],
    layout, Object.entries(display ?? defaultTaskDisplay(layout)).filter(([key, value]) => key !== 'nestSubtasks' || value === false)
      .sort(([a], [b]) => a.localeCompare(b)), [...collapsedStatuses].sort(),
  ])
}

function viewChanged(baseline: SavedTaskView, latest: SavedTaskView) {
  return baseline.revision !== latest.revision || baseline.name !== latest.name || baseline.description !== latest.description ||
    baseline.visibility !== latest.visibility || baseline.ownerId !== latest.ownerId || viewSettingsKey(baseline) !== viewSettingsKey(latest)
}

function initialTaskDisplay(layout: TaskLayout, personal: boolean): TaskDisplaySettings {
  const display = defaultTaskDisplay(layout)
  if (personal && layout === 'board') display.properties.push('startDate', 'subtaskProgress', 'createdAt')
  return display
}

export function TasksPage({ api, snapshot, currentTime, triageCount = 0, spaceId, taskId, commentId, onSelectTask, openChat, newTaskChat, runTask, openDocument, openTaskLink, draftTaskWithAgent, initialDraft, onConsumeDraft, page: controlledPage, onPageChange, iterationId, onSelectIteration, iterationView, onIterationViewChange, iterationStatus, epicId, onSelectEpic, consumeEpicCreate, planningTab, planningFilter, onPlanningTabChange, openEpicSpace, openTriageSettings, triageFavorite, openIterationSettings, openModuleSettings, settingsCategory, fixedSettingsCategory, settingsTypeId, settingsTypeTab, chooseLabelScope, viewId: controlledViewId, onViewChange, sendKey, branchShortcut, openMove }: {
  api: AssistantApi; snapshot: Snapshot; currentTime: number; triageCount?: number; spaceId?: string | null; taskId?: string | null; commentId?: string; onSelectTask?: (id: string | null) => void;
  openChat?: (id: string) => void; newTaskChat?: (task: ProjectTask, agentId: string) => void; runTask?: RunTask; openDocument?: (id: string) => void
  sendKey?: SendKey; branchShortcut?: Chord; openMove?: (id: string) => void; openTaskLink?: (link: string) => void
  draftTaskWithAgent?: (spaceId: string, request: AgentTaskDraftSubmission) => Promise<void>; initialDraft?: Partial<TaskInput>; onConsumeDraft?: () => void
  page?: ProjectPage; onPageChange?: (page: ProjectPage) => void; openTriageSettings?: (spaceId: string) => void
  triageFavorite?: { selected: boolean; toggle: () => void }
  iterationId?: string; onSelectIteration?: (id: string | undefined, tab?: PlanningTab) => void
  iterationView?: IterationView; onIterationViewChange?: (view: IterationView) => void
  iterationStatus?: import('../../shared/project').Iteration['status']
  consumeEpicCreate?: () => void
  epicId?: string; onSelectEpic?: (id: string | undefined) => void
  planningTab?: PlanningTab; planningFilter?: PlanningFilter; onPlanningTabChange?: (tab: PlanningTab, filter?: PlanningFilter) => void
  openEpicSpace?: (spaceId: string, taskId?: string) => void
  openIterationSettings?: (spaceId: string) => void
  openModuleSettings?: (spaceId: string) => void
  settingsCategory?: ConfigCategory; fixedSettingsCategory?: boolean; settingsTypeId?: string; settingsTypeTab?: import('./TaskTypeSettings').TaskTypeTab
  chooseLabelScope?: (spaceId: string | null) => void
  viewId?: string; onViewChange?: (id: string) => void
}) {
  const { t, language } = useUiLanguage()
  const statusLocale = useTaskStatusLanguage()
  const project = snapshot.workspace.project ?? blankProject
  const actor = snapshot.account.current?.id
  const spaces = snapshot.workspace.spaces.filter(item => !!item.role)
  const space = spaces.find(item => item.id === spaceId)
  const writable = spaceWritable(space)
  const defaultSpace = spaces.find(spaceWritable)
  const [scope, setScope] = useState<PersonalScope>('all')
  const [showStatistics, setShowStatistics] = useState(false)
  const [showTrash, setShowTrash] = useState(false)
  const [deletedTaskKey, setDeletedTaskKey] = useState('')
  const [spaceFilter, setSpaceFilter] = useState('')
  const trashSpace = space ?? spaces.find(item => item.id === spaceFilter)
  const canUseTrash = snapshot.workspace.supportsTaskTrash === true && (trashSpace ? spaceWritable(trashSpace) : !!defaultSpace)
  const [internalPage, setPage] = useState<ProjectPage>('tasks')
  const page = controlledPage ?? internalPage
  const triageEnabled = !!space && isTriageEnabled(project, space.id)
  const viewsEnabled = !space || isSpaceModuleEnabled(project, space.id, 'views')
  const epicsEnabled = !space || isSpaceModuleEnabled(project, space.id, 'epics')
  const moduleDisabled = page === 'views' && !viewsEnabled || page === 'epics' && !epicsEnabled
  const config = space ? configFor(project, space.id) : undefined
  const triageStatus = page === 'triage' && config?.statuses.find(status => status.group === 'triage' && defaultTaskType(config, status.id))
  const triageType = triageStatus && config ? defaultTaskType(config, triageStatus.id) : undefined
  const triagePreset = triageStatus && triageType ? { status: triageStatus.id, typeId: triageType.id } : undefined
  const canCreateTriage = triageEnabled && writable && !!triagePreset
  const [presentation, setPresentation] = useState<Presentation>()
  const defaultLayout = 'board'
  const inherited = page === 'tasks' ? config?.taskDisplayDefaults : undefined
  const { layout, display } = presentation ?? inherited ?? { layout: defaultLayout, display: initialTaskDisplay(defaultLayout, !space) }
  const layoutPreferences = useRef<Partial<Record<TaskLayout, TaskDisplaySettings>>>({})
  const [filters, setFilters] = useState<TaskFilters>({})
  const [fieldChoice, setFieldChoice] = useState('')
  const archived = filters.archivedOnly ?? false
  const setArchived = (value: boolean) => setFilters(previous => ({ ...previous, archivedOnly: value || undefined }))
  const triagePreferenceKey = `crewmesh.triage.v1.${encodeURIComponent(actor ?? 'local')}.${encodeURIComponent(snapshot.workspace.organizationId ?? 'local')}.${encodeURIComponent(spaceId ?? '')}`
  const [triagePreferences, setTriagePreferences] = useState<Record<string, TriagePreferences>>({})
  const triageDisplay = triagePreferences[triagePreferenceKey] ?? readTriagePreferences(triagePreferenceKey)
  function updateTriageDisplay(next: TriagePreferences) {
    setTriagePreferences(previous => ({...previous, [triagePreferenceKey]: next}))
    try { localStorage.setItem(triagePreferenceKey, JSON.stringify(next)) } catch { /* preferences remain available for this session */ }
  }
  const snoozed = triageDisplay.snoozed
  const triageSubscriptions = page === 'triage' && snapshot.workspace.supportsTaskSubscriptions === true
  const subscribedFilter = triageSubscriptions && triageDisplay.subscribed
  const filterByMember = triageSubscriptions && !!space?.role && !space.archived && snapshot.workspace.supportsTaskSubscriberFilter === true
  const subscriberMembers = filterByMember ? (space.members ?? []).filter(member => member.id !== actor) : undefined
  const subscriberIds = filterByMember ? triageDisplay.subscriberIds : []
  const effectiveSubscriberIds = new Set(subscriberMembers?.filter(member => subscriberIds.includes(member.id)).map(member => member.id))
  function changeSubscribers(onlyMine: boolean, memberIds: string[]) {
    updateTriageDisplay({ ...triageDisplay, subscribed: onlyMine, subscriberIds: memberIds })
  }
  const [collapsed, setCollapsed] = useState<string[]>()
  const [otherCollapsed, setOtherCollapsed] = useState<Partial<Record<TaskGroupBy, string[]>>>({})
  const [selected, setSelected] = useState<string[]>([])
  const [detailExpanded, setDetailExpanded] = useState(false)
  const [internalTask, setInternalTask] = useState<string | null>(null)
  const [triageNotice, setTriageNotice] = useState<{ text: string; until?: number }>()
  const triageSelection = useRef<string | undefined>(undefined)
  triageSelection.current = page === 'triage' ? (taskId === undefined ? internalTask : taskId) ?? undefined : undefined
  useEffect(() => { setTriageNotice(undefined) }, [spaceId, page])
  const [creating, setCreating] = useState<Partial<TaskInput> | null>(null)
  const [guestSubmit, setGuestSubmit] = useState(false)
  const [showTaskHelp, setShowTaskHelp] = useState(false)
  const createShortcutButton = useRef<HTMLButtonElement>(null)
  const firstTaskHelp = useRef<HTMLButtonElement>(null)
  const [guestTitle, setGuestTitle] = useState('')
  const [guestDescription, setGuestDescription] = useState('')
  const [createMode, setCreateMode] = useState<'manual' | 'agent'>('manual')
  const [createSpaceId, setCreateSpaceId] = useState('')
  const [choosingCreateSpace, setChoosingCreateSpace] = useState(false)
  const [creatingForEpic, setCreatingForEpic] = useState(false)
  const [pendingCreateSpace, setPendingCreateSpace] = useState<{ id: string; draft: Pick<TaskInput, 'title' | 'description'> }>()
  const [internalViewId, setInternalViewId] = useState('')
  const viewId = controlledViewId ?? internalViewId
  const setViewId = (id: string) => { setInternalViewId(id); onViewChange?.(id) }
  const [loadedView, setLoadedView] = useState<SavedTaskView>()
  const [viewEditor, setViewEditor] = useState<ViewEditor>()
  const [viewNotice, setViewNotice] = useState<{ viewId: string; message: string }>()
  const [viewError, setViewError] = useState('')
  const [showViewHelp, setShowViewHelp] = useState(false)
  const viewNameInput = useRef<HTMLInputElement>(null)
  const directoryCreateTrigger = useRef<HTMLButtonElement>(null)
  const viewHelpTrigger = useRef<HTMLButtonElement>(null)
  const viewSaveTrigger = useRef<HTMLButtonElement>(null)
  const focusViewEditor = useRef(false)
  const viewAction = useWorkspaceAction()
  const viewRoute = `${spaceId ?? ''}:${page}:${viewId}`
  const renderedViewRoute = useRef({ key: viewRoute })
  if (renderedViewRoute.current.key !== viewRoute) renderedViewRoute.current = { key: viewRoute }
  const lastViewRoute = useRef<string | undefined>(undefined)
  const [deletingView, setDeletingView] = useState<SavedTaskView>()
  const [pendingDirectoryEdit, setPendingDirectoryEdit] = useState('')
  const [defaultDialog, setDefaultDialog] = useState(false)
  const [defaultSaved, setDefaultSaved] = useState(false)
  const [bulkMove, setBulkMove] = useState(false)
  const [bulkAssignment, setBulkAssignment] = useState<{ mode: 'add' | 'remove' | 'replace'; values: string[]; revisions: Record<string, number> }>()
  const [bulkStatusManager, setBulkStatusManager] = useState(false)
  const [bulkNotice, setBulkNotice] = useState('')
  const [bulkError, setBulkError] = useState('')
  const [bulkLabelIds, setBulkLabelIds] = useState<string[]>()
  const [bulkCalendar, setBulkCalendar] = useState<{ month: Date; selection?: Date; dateText: string; error?: string }>()
  const bulkRevisions = useRef<Record<string, number> | undefined>(undefined)
  const bulkActions = useRef<HTMLDivElement>(null)
  const bulkDateInput = useRef<HTMLInputElement>(null)
  const bulkTransferFocus = useRef(false)
  const returnBulkStatusFocus = useRef(false)
  const action = useWorkspaceAction()

  useEffect(() => {
    if (bulkStatusManager || !returnBulkStatusFocus.current) return
    returnBulkStatusFocus.current = false
    bulkActions.current?.querySelector<HTMLButtonElement>('[role="combobox"]')?.focus({ preventScroll: true })
  }, [bulkStatusManager])

  useEffect(() => {
    if (!initialDraft || !space || !writable) return
    setCreateMode('manual')
    setCreateSpaceId(space.id)
    setCreatingForEpic(false)
    setCreating(initialDraft)
    setChoosingCreateSpace(false)
    onConsumeDraft?.()
  }, [initialDraft, onConsumeDraft, space?.id, writable])

  const mutate: ProjectMutation = (command, onSuccess) => {
    if (command.type === 'task.triage') setTriageNotice(undefined)
    void action.run(async () => {
      const result = await api.workspaceCommand(command)
      onSuccess?.(result)
      if (command.type === 'task.triage' && (command.action === 'snooze' || command.action === 'unsnooze')) {
        setTriageNotice(command.action === 'snooze' ? { text: t('已设为稍后处理。', 'Snoozed.'), until: command.until } : { text: t('已恢复分拣。', 'Returned to triage.') })
        if (command.action === 'snooze' && !snoozed && triageSelection.current === command.id) selectTask(null)
      }
    })
  }
  const context = { project, snapshot, pending: action.pending, error: action.error, mutate }
  const chosen = project.tasks.find(item => item.id === (taskId === undefined ? internalTask : taskId))
  const selectTask = onSelectTask ?? setInternalTask
  const activeView = project.savedViews.find(item => item.id === viewId && item.spaceId === space?.id)
  const baselineView = loadedView?.id === viewId ? loadedView : undefined
  const editingView = viewEditor?.id ? baselineView : undefined
  const canEditView = !!activeView && canManageTaskView(activeView, actor, space?.role)
  const viewUnavailable = !!baselineView && !activeView
  const viewProjectionAhead = !!activeView && !!baselineView && (activeView.revision ?? 0) >= (baselineView.revision ?? 0) && viewChanged(baselineView, activeView)
  const canSaveView = !!space && writable && viewsEnabled && (page === 'views' || page === 'tasks')
  const editingVisibilityAllowed = !editingView?.ownerId || editingView.ownerId === actor
  const creationEpic = creatingForEpic ? project.epics.find(epic => epic.id === creating?.epicId) : undefined
  const candidateSpaces = creatingForEpic ? spaces.filter(item => creationEpic &&
    (item.id === creationEpic.spaceId || creationEpic.additionalSpaceIds.includes(item.id)) && spaceWritable(item)) : creationSpaces(creating ?? {})
  const createTarget = candidateSpaces.find(item => item.id === createSpaceId) ?? (creatingForEpic ? undefined : candidateSpaces[0])
  const visibleSpaceIds = new Set(spaces.map(item => item.id))
  const work = project.tasks.filter(task => space ? task.spaceId === space.id : visibleSpaceIds.has(task.spaceId) && (!spaceFilter || spaceFilter === task.spaceId))
  const filterTypes = taskFilterChoices(filters, 'typeId')
  const scopedType = config && filterTypes.length === 1 ? enabledTaskTypes(config).find(type => type.id === filterTypes[0]) : undefined
  const emptyType = scopedType && !work.some(task => !task.archived && task.deletedAt === undefined && task.typeId === scopedType.id) ? scopedType : undefined
  const showFirstTask = page === 'tasks' && !!space && !archived && (!!emptyType || !work.some(task => !task.archived && task.deletedAt === undefined))
  const createShortcutEnabled = canCreateTriage || (showFirstTask && writable)
  useEffect(() => {
    if (!createShortcutEnabled) return
    const createOnShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.ctrlKey ||
        event.metaKey || event.shiftKey || event.key.toLowerCase() !== 'c' ||
        document.querySelector('dialog[open], [role="menu"], [role="listbox"], [data-slot="popover-content"][data-state="open"]') ||
        event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role="textbox"]')) return
      const button = createShortcutButton.current
      if (!button || button.disabled) return
      event.preventDefault()
      button.click()
    }
    window.addEventListener('keydown', createOnShortcut)
    return () => window.removeEventListener('keydown', createOnShortcut)
  }, [createShortcutEnabled])
  const favorites = new Set(snapshot.workspace.favoriteTaskIds ?? [])
  const personal = work.filter(task => {
    if (space) return true
    const assigned = !!actor && taskAssignees(task).some(assignee => assignee.kind === 'member' && assignee.id === actor)
    const created = !!actor && task.creatorId === actor
    if (scope === 'mine') return assigned
    if (scope === 'created') return created
    if (scope === 'favorites') return favorites.has(task.id)
    return assigned || created
  })
  const sharedFilterFields = snapshot.workspace.organizationTaskDefaults?.fields.filter(field => field.shared) ?? []
  const sharedFilterIds = new Set(sharedFilterFields.map(field => field.id))
  // Space definitions win when an older or divergent snapshot contains both copies.
  const filterFields = config ? [...config.fields.filter(field => sharedFilterIds.has(field.id) || config.types.some(type => (!filterTypes.length || filterTypes.includes(type.id)) && type.fieldIds.includes(field.id))),
    ...sharedFilterFields.filter(field => !config.fields.some(local => local.id === field.id))] : []
  const assignedRelations = useMemo(() => taskRelationsByTask(project.tasks), [project.tasks])
  const unfilteredTasks = personal.filter(task => {
    if (task.archived !== archived) return false
    const inTriage = groupOf(task, project) === 'triage'
    if (page === 'triage' && (!inTriage || (!snoozed && (task.triage?.snoozedUntil ?? 0) > currentTime))) return false
    return page === 'triage' || taskMatchesDisplay(task, display, project, currentTime)
  })
  const statisticsVisible = !space && showStatistics
  const statisticsBase = statisticsVisible ? personal.filter(task => task.archived === archived) : []
  const taskMatches = (task: ProjectTask, omit?: TaskChoiceFilter) =>
    matchesTask(task, filters, actor, assignedRelations.get(task.id), omit) &&
    (!filters.field || (!!config && matchesTaskField(task, config, filters.field))) &&
    ((!subscribedFilter && !subscriberIds.length) || (subscribedFilter && task.subscribed) || task.subscriberIds?.some(id => effectiveSubscriberIds.has(id)))
  const personalScopeCounts = !space ? work.filter(task => task.archived === archived &&
    (statisticsVisible || taskMatchesDisplay(task, display, project, currentTime)) && taskMatches(task)).reduce((counts, task) => {
      const assigned = !!actor && taskAssignees(task).some(assignee => assignee.kind === 'member' && assignee.id === actor)
      const created = !!actor && task.creatorId === actor
      if (assigned || created) counts.all++
      if (assigned) counts.mine++
      if (created) counts.created++
      if (favorites.has(task.id)) counts.favorites++
      return counts
    }, { all: 0, mine: 0, created: 0, favorites: 0 }) : undefined
  const typeScopeCandidates = space && page === 'tasks' ? unfilteredTasks.filter(task => taskMatches(task, 'typeId')) : []
  const toolbarLayout = page === 'triage' ? 'list' : layout
  const activeDisplay = page === 'triage' ? {...defaultTaskDisplay('list'), groupBy: 'none' as const, subgroupBy: 'none' as const, properties: [...(triageDisplay.key ? ['key' as const] : []), ...(triageDisplay.dueDate ? ['dueDate' as const] : [])]} : display
  const matchedTasks = unfilteredTasks.filter(task => taskMatches(task))
  const tasks = page === 'triage' ? [...matchedTasks].sort((a, b) => {
    const stamp = (task: ProjectTask) => triageDisplay.sort === 'created' ? task.createdAt : triageDisplay.sort === 'updated' ? task.updatedAt : taskTriageSortTime(task)
    return (stamp(a) - stamp(b)) * (triageDisplay.ascending ? 1 : -1) || a.id.localeCompare(b.id)
  }) : sortDisplayTasks(matchedTasks, activeDisplay, project, snapshot)
  const processed = page === 'triage' && chosen?.triage?.outcome && chosen.archived === archived
    && groupOf(chosen, project) !== 'triage' && work.includes(chosen) && taskMatches(chosen) ? chosen : undefined
  const visibleSpaces = space ? [space] : spaces.filter(item => !spaceFilter || item.id === spaceFilter)
  const filterOptions = taskFilterOptions(project, snapshot, visibleSpaces, work, filters, statusLocale, t)
  const fieldMembers = !space ? [] : [
    ...(space.members ?? []).map(item => ({ id: item.id, name: item.name, marker: 'members' })),
    ...snapshot.agents.filter(item => item.authorization.spaceId === space.id && item.authorization.canStart).map(item => ({ id: `agent:${item.id}`, name: `${item.name} · Agent`, marker: 'agents' })),
    ...(snapshot.workspace.operations?.crews ?? []).filter(item => item.spaceId === space.id && !item.archived).map(item => ({ id: `crew:${item.id}`, name: `${item.name} · 小队`, marker: 'crews' })),
  ]
  const defaultCollapsed = space && page === 'tasks' && toolbarLayout === 'list' && display.groupBy === 'status' && !viewId && snapshot.workspace.supportsTaskStatusCollapseDefaults ? config?.statuses.filter(status => status.collapsedByDefault).map(status => status.id) ?? [] : []
  const effectiveCollapsed = collapsed ?? defaultCollapsed
  const collapsedStatuses = effectiveCollapsed.filter(id => config?.statuses.some(status => status.id === id))
  const viewSettings = { filters, layout, display, collapsedStatuses }
  const flatListSaveUnavailable = display.nestSubtasks === false && !snapshot.workspace.supportsTaskListNesting
  const flatListSaveMessage = '升级团队服务后即可保存平铺子任务设置。'
  const viewSettingsSignature = canSaveView || baselineView ? viewSettingsKey(viewSettings) : ''
  const renderedViewSettings = useRef(viewSettingsSignature)
  renderedViewSettings.current = viewSettingsSignature
  const dirtyView = !!baselineView && viewSettingsSignature !== viewSettingsKey(baselineView)
  const viewConflict = viewProjectionAhead && (dirtyView || !!viewEditor)
  const viewDirectory = !!space && page === 'views' && viewsEnabled && !viewId && !viewEditor
  const favoriteViewIds = new Set(snapshot.workspace.favoriteTaskViewIds)
  const directoryViews = project.savedViews.filter(view => view.spaceId === space?.id)
    .sort((left, right) => Number(favoriteViewIds.has(right.id)) - Number(favoriteViewIds.has(left.id)))
  const openSavedView = page === 'views' && viewsEnabled && !viewEditor ? activeView : undefined
  const canFavoriteView = !!space?.role && !space.archived && !!actor && snapshot.workspace.supportsTaskViewFavorites === true
  const isFavoriteView = !!openSavedView && favoriteViewIds.has(openSavedView.id)
  const viewNoticeText = viewNotice?.viewId === viewId ? viewNotice.message : undefined
  const pageTitles: Record<ProjectPage, string> = {
    tasks: t('任务', 'Tasks'), triage: t('分拣台', 'Triage'), iterations: t('迭代', 'Iterations'),
    epics: t('专项', 'Epics'), views: t('视图', 'Views'), config: t('任务设置', 'Task settings'),
  }
  const projectTitle = !space ? t('我的任务', 'My tasks') : settingsCategory === 'labels' ? t('任务标签', 'Task labels')
    : page === 'views' ? activeView?.name ?? (viewEditor && !viewId ? t('新建视图', 'New view') : pageTitles.views) : pageTitles[page]

  useEffect(() => {
    if (lastViewRoute.current !== viewRoute) {
      lastViewRoute.current = viewRoute
      if (!baselineView) loadView(activeView)
      setViewEditor(undefined)
      setViewError('')
      setViewNotice(previous => previous?.viewId === viewId ? previous : undefined)
      setShowViewHelp(false)
      setSelected([])
      setBulkNotice('')
      setBulkError('')
      setBulkAssignment(undefined)
      setBulkCalendar(undefined)
      setDefaultSaved(false)
      setOtherCollapsed({})
    } else if (activeView && (!baselineView || viewProjectionAhead && !dirtyView && !viewEditor && !viewAction.pending)) {
      loadView(activeView)
    }
  }, [viewRoute, activeView, baselineView, viewProjectionAhead, dirtyView, viewEditor, viewAction.pending])
  const tasksById = new Map(tasks.map(task => [task.id, task]))
  const selectedTasks = selected.flatMap(id => {
    const task = tasksById.get(id)
    return task ? [task] : []
  })
  const validSelection = selectedTasks.map(task => task.id)
  const bulkLabelsOpen = !!bulkLabelIds && writable && !archived && validSelection.length === bulkLabelIds.length &&
    bulkLabelIds.every((id, index) => id === validSelection[index])
  useEffect(() => {
    if (bulkLabelIds && !bulkLabelsOpen) setBulkLabelIds(undefined)
  }, [bulkLabelIds, bulkLabelsOpen])
  const selectedTypeIds = [...new Set(selectedTasks.map(task => task.typeId))]
  const allowedByType = config ? selectedTypeIds.map(type => new Set(taskStatusesForType(config, type).map(status => status.id))) : []
  const bulkStatuses = config?.statuses.filter(status => allowedByType.every(allowed => allowed.has(status.id))) ?? []
  const currentBulkStatus = selectedTasks[0]?.status
  const bulkCurrentChoice = currentBulkStatus && bulkStatuses.some(status => status.id === currentBulkStatus) &&
    selectedTasks.every(task => task.status === currentBulkStatus) ? `status:${currentBulkStatus}` : ''
  const bulkEarliestDate = earliestBulkDueDate(selectedTasks)
  const canBulkMove = snapshot.workspace.supportsBulkTaskMove === true && !archived && !!space && space.role === 'admin' && !space.archived && spaces.some(item => item.id !== space.id && spaceWritable(item))
  const canBatchIteration = !!space && writable && !archived && snapshot.workspace.supportsBulkTaskIteration === true && isIterationEnabled(project, space.id)
  const batchIterations = canBatchIteration ? project.iterations.filter(iteration => iteration.spaceId === space.id && isOpenIteration(iteration)) : []
  const multipleBulk = snapshot.workspace.supportsMultipleTaskAssignees && config?.allowMultipleAssignees
  const bulkChoices: ComboboxGroup[] = config && validSelection.length ? [
    { label: t('更改优先级', 'Change priority'), options: taskPriorityOptions(snapshot.workspace.organizationTaskDefaults?.priorityLevels).map(([id]) => ({ value: `priority:${id}`, label: planningPriorityLabel(id, language) })) },
    { label: t('截止日期', 'Due date'), options: [{ value: 'dueDate:set', label: t('设置截止日期', 'Set due date'), leading: <CalendarDays size={15} /> }, { value: 'dueDate:clear', label: t('清除截止日期', 'Clear due date') }] },
    { label: t('加入专项', 'Add to epic'), options: epicsEnabled ? [...project.epics.filter(epic => epic.spaceId === space?.id || (!!space && epic.additionalSpaceIds.includes(space.id))).map(epic => ({ value: `epic:${epic.id}`, label: epic.name, leading: <Box size={15} /> })), { value: 'epic:none', label: t('移除专项', 'Remove from epic') }] : [] },
    { label: t('更改状态', 'Change status'), options: bulkStatuses.map(status => ({ value: `status:${status.id}`, label: taskStatusLabel(status, statusLocale), leading: <TaskStatusMark status={status} /> })) },
    { options: canBulkMove ? [{ value: 'move:space', label: t('移动到空间', 'Move to space'), leading: <ArrowLeftRight size={15} /> }] : [] },
    { label: t('指派处理人', 'Assign'), options: multipleBulk ? [] : [
      ...(actor && space?.members?.some(member => member.id === actor) ? [{ value: `assignee:member:${actor}`, label: t('指派给我', 'Assign to me') }] : []),
      { value: 'assignee:none', label: t('取消指派', 'Unassign') },
      ...(space?.members ?? []).filter(member => member.id !== actor).map(member => ({ value: `assignee:member:${member.id}`, label: member.name })),
      ...(space ? taskAgentAssignees(snapshot, space.id) : [])
        .map(agent => ({ value: `assignee:agent:${agent.id}`, label: t(`${agent.name}（Agent）`, `${agent.name} (agent)`),
          description: agent.description })),
      ...(snapshot.workspace.operations?.crews ?? []).filter(crew => crew.spaceId === space?.id && !crew.archived && crew.canStart)
        .map(crew => ({ value: `assignee:crew:${crew.id}`, label: t(`${crew.name}（小队）`, `${crew.name} (crew)`) })),
    ] },
    { options: [{ value: 'labels:manage', label: t('更改或添加标签', 'Change or add labels'), leading: <Tag size={15} /> }] },
    { label: t('加入迭代', 'Add to iteration'), options: canBatchIteration ? [{ value: 'iteration:none', label: t('退回待规划', 'Move to backlog') }, ...batchIterations.map(iteration => ({ value: `iteration:${iteration.id}`, label: iteration.name }))] : [] },
  ].map(group => ({ ...group, options: group.options.map(option => ({ ...option, keywords: group.label ? [group.label] : [] })) })) : []

  useEffect(() => {
    if (!pendingDirectoryEdit) return
    if (page !== 'views' || (viewId && viewId !== pendingDirectoryEdit)) { setPendingDirectoryEdit(''); return }
    if (viewId !== pendingDirectoryEdit) return
    setPendingDirectoryEdit('')
    if (!activeView || !baselineView || !canEditView) return
    setViewEditor({ id: baselineView.id, name: baselineView.name, description: baselineView.description ?? '', visibility: baselineView.visibility ?? 'space' })
    requestAnimationFrame(() => viewNameInput.current?.focus())
  }, [pendingDirectoryEdit, page, viewId, activeView, baselineView, canEditView])

  function groupingOptions(key: TaskGroupBy) {
    return taskGroupingOptions(key, filterOptions, filters, snapshot.account.current)
  }

  function displayGroups() {
    return taskListGroups({ tasks, layout: toolbarLayout, display: activeDisplay, project, snapshot, statusLocale,
      columnOptions: groupingOptions(activeDisplay.groupBy), rowOptions: groupingOptions(activeDisplay.subgroupBy) })
  }

  function countFilterOptions(key: TaskChoiceFilter, options: TaskFilterOption[], source = unfilteredTasks) {
    const candidates = source.filter(task => taskMatches(task, key))
    return Object.fromEntries(options.map(({ id }) => [id, candidates.reduce((count, task) =>
      count + Number(matchesTaskChoice(task, key, id, actor, assignedRelations.get(task.id))), 0)]))
  }

  function updateFilters(next: TaskFilters) {
    const nextTypes = taskFilterChoices(next, 'typeId')
    if (fieldChoice && config && !sharedFilterIds.has(fieldChoice) && filterTypes.join() !== nextTypes.join() &&
        !config.types.some(type => (!nextTypes.length || nextTypes.includes(type.id)) && type.fieldIds.includes(fieldChoice))) {
      setFieldChoice('')
      setFilters({ ...next, field: undefined })
    } else setFilters(next)
  }

  function choosePage(next: ProjectPage) {
    setPage(next)
    onPageChange?.(next)
    setFilters({})
    setSelected([])
    setInternalViewId('')
    if (chosen) selectTask(null)
  }

  function statusType(spaceId: string, status: string) {
    return defaultTaskType(configFor(project, spaceId), status)
  }

  function creationSpaces(preset: Partial<TaskInput>) {
    if (space) return writable ? [space] : []
    return spaces.filter(item => spaceWritable(item) && (!preset.status || (
      (!spaceFilter || item.id === spaceFilter) && !!statusType(item.id, preset.status) &&
      (preset.assignee?.kind !== 'member' || !!item.members?.some(member => member.id === preset.assignee?.id))
    )))
  }

  function newTask(preset: Partial<TaskInput> = {}, mode: 'manual' | 'agent' = 'manual') {
    const candidates = creationSpaces(preset)
    const target = candidates.find(item => item.id === spaceFilter) ?? candidates[0]
    if (!target) return
    setCreatingForEpic(false)
    setPendingCreateSpace(undefined)
    setCreateSpaceId(target.id)
    setChoosingCreateSpace(candidates.length > 1)
    // A single type filter supplies a default only when it agrees with
    // all explicit creation presets (notably a status selected by a column).
    const filteredType = config && page === 'tasks' && !preset.typeId && filterTypes.length === 1
      ? enabledTaskTypes(config).find(type => type.id === filterTypes[0] && taskStatusesForType(config, type.id).some(status => !preset.status || status.id === preset.status))
      : undefined
    const [filteredEpicId, ...otherEpics] = taskFilterChoices(filters, 'epicId')
    const filteredEpic = space && epicsEnabled && toolbarLayout === 'board' && (page === 'tasks' || page === 'views') &&
      preset.epicId === undefined && filteredEpicId && !otherEpics.length
      ? project.epics.find(epic => epic.id === filteredEpicId && (epic.spaceId === target.id || epic.additionalSpaceIds.includes(target.id)))
      : undefined
    setCreating({ ...preset, ...(filteredType ? { typeId: filteredType.id } : {}), ...(filteredEpic ? { epicId: filteredEpic.id } : {}) })
    setCreateMode(mode)
  }

  function newEpicTask(epic: { id: string; spaceId: string; additionalSpaceIds: string[] }) {
    const ids = [epic.spaceId, ...epic.additionalSpaceIds]
    const candidates = spaces.filter(item => ids.includes(item.id) && spaceWritable(item))
    const target = candidates.find(item => item.id === space?.id) ?? candidates[0]
    if (!target) return
    setCreatingForEpic(true)
    setPendingCreateSpace(undefined)
    setCreateSpaceId(target.id)
    setChoosingCreateSpace(false)
    setCreating({ epicId: epic.id })
    setCreateMode('manual')
  }

  function switchEpicTaskSpace(id: string, draft: Pick<TaskInput, 'title' | 'description'>) {
    if (!candidateSpaces.some(item => item.id === id)) return
    setCreating(previous => previous && { ...previous, ...draft })
    setCreateSpaceId(id)
    setPendingCreateSpace(undefined)
  }

  const canCreateInPersonalColumn = !space && !archived && scope !== 'favorites' && display.groupBy === 'status' && display.subgroupBy === 'none'
  const personalAssignee = scope === 'mine' && actor ? { kind: 'member' as const, id: actor } : undefined

  function loadView(view?: SavedTaskView) {
    setLoadedView(view)
    setFilters(view?.filters ?? {})
    setFieldChoice(view?.filters.field?.id ?? '')
    setPresentation(view ? { layout: view.layout, display: view.display ?? defaultTaskDisplay(view.layout) } : undefined)
    layoutPreferences.current = {}
    setCollapsed(view?.collapsedStatuses)
    setSelected([])
  }

  function selectView(id: string) {
    setViewId(id)
    loadView(project.savedViews.find(view => view.id === id && view.spaceId === spaceId))
  }

  function saveView() {
    if (!space || !canSaveView || !viewEditor?.name.trim() || viewAction.pending || flatListSaveUnavailable) return
    if (viewEditor.id && (!canEditView || viewEditor.id !== editingView?.id || viewProjectionAhead)) return
    const route = renderedViewRoute.current, submittedSettings = viewSettingsSignature
    setViewError('')
    setViewNotice(undefined)
    void viewAction.run(async () => {
      try {
        const result = await api.workspaceCommand({
          type: 'taskView.save', id: viewEditor.id, spaceId: space.id, name: viewEditor.name,
          description: snapshot.workspace.supportsTaskViewEditing ? viewEditor.description : undefined,
          ifRevision: snapshot.workspace.supportsTaskViewEditing && editingView ? editingView.revision ?? 0 : undefined,
          visibility: viewEditor.visibility, ...viewSettings,
        })
        if (renderedViewRoute.current !== route || !result.id) return
        if (result.savedView) {
          if (renderedViewSettings.current === submittedSettings) loadView(result.savedView)
          else setLoadedView(result.savedView)
        } else {
          setLoadedView(undefined)
        }
        setViewEditor(undefined)
        if (result.id !== viewId || page !== 'views') {
          setPage('views')
          setViewId(result.id)
        }
        setViewNotice({ viewId: result.id, message: viewEditor.id ? t('视图已保存。', 'View saved.') : t('视图已创建。', 'View created.') })
        requestAnimationFrame(() => viewSaveTrigger.current?.focus())
      } catch (error) {
        if (renderedViewRoute.current !== route) return
        const message = formatError(error)
        if (viewEditor.id && message === taskViewRevisionConflict) {
          setViewError(t('另一个客户端已保存此视图，正在获取最新版本。', 'Another client saved this view. Loading the latest revision.'))
          const latest = await api.refreshWorkspace?.(true).catch(() => undefined)
          if (renderedViewRoute.current === route) setViewError(latest ? '' : t(taskViewRevisionConflict, 'This view has changed. Refresh and try again.'))
        } else setViewError(message)
      }
    })
  }

  function changeLayout(next: TaskLayout) {
    if (layout === next) return
    layoutPreferences.current[layout] = display
    setPresentation({ layout: next, display: layoutPreferences.current[next] ?? initialTaskDisplay(next, !space) })
    setDefaultSaved(false)
  }

  function changeDisplay(next: TaskDisplaySettings) {
    setPresentation({ layout, display: next })
    setDefaultSaved(false)
  }

  function resetDisplay() {
    setPresentation(baselineView ? { layout: baselineView.layout, display: baselineView.display ?? defaultTaskDisplay(baselineView.layout) } : undefined)
    setCollapsed(baselineView?.collapsedStatuses)
    setOtherCollapsed({})
    layoutPreferences.current = {}
    setDefaultSaved(false)
  }

  function tableSort(by: TaskSortBy) {
    const sortDirection = display.sortBy === by && display.sortDirection === 'asc' ? 'desc' : 'asc'
    changeDisplay({ ...display, sortBy: by, sortDirection })
  }

  function persistDefault() {
    if (!space || space.role !== 'admin' || !writable || page !== 'tasks' || flatListSaveUnavailable) return
    mutate({ type: 'project.taskDisplayDefaults', spaceId: space.id, layout, display }, () => {
      setDefaultDialog(false)
      setDefaultSaved(true)
    })
  }

  function toggleColumn(id: string) {
    const flip = (values: string[]) => values.includes(id) ? values.filter(value => value !== id) : [...values, id]
    if (display.groupBy === 'status') setCollapsed(flip(effectiveCollapsed))
    else setOtherCollapsed(previous => ({ ...previous, [display.groupBy]: flip(previous[display.groupBy] ?? []) }))
  }

  function moveTask(task: ProjectTask, move: { anchor?: ProjectTask; place: 'before' | 'after'; patch?: Partial<TaskInput> }) {
    if (!space || !writable || archived || action.pending) return
    if (display.sortBy === 'manual') mutate({ type: 'task.reorder', id: task.id, anchorId: move.anchor?.id, place: move.place, patch: move.patch, ifUpdatedAt: task.updatedAt })
    else if (move.patch && Object.keys(move.patch).length) mutate({ type: 'task.update', id: task.id, patch: move.patch, ifUpdatedAt: task.updatedAt })
  }

  function cardMenu(task: ProjectTask) {
    const taskSpace = spaces.find(item => item.id === task.spaceId)
    const active = !!taskSpace?.role && !taskSpace.archived && !task.archived
    const favorite = snapshot.workspace.supportsTaskFavorites && active
      ? () => mutate({ type: 'task.favorite', id: task.id, favorite: !favorites.has(task.id) }) : undefined
    return <TaskCardMenu api={api} task={task} snapshot={snapshot} project={project} pending={action.pending}
      open={() => selectTask(task.id)} favorite={favorite} change={active && spaceWritable(taskSpace) ? patch => {
        mutate({ type: 'task.update', id: task.id, patch, ifUpdatedAt: task.updatedAt })
      } : undefined} />
  }

  function showViewEditor(update: boolean, fromMenu = false) {
    if (fromMenu) focusViewEditor.current = true
    const name = viewEditor?.name || baselineView?.name || ''
    setViewEditor({ id: update ? baselineView?.id : undefined,
      name: !update && baselineView ? t(`${name.slice(0, 77)} 副本`, `${name.slice(0, 75)} copy`) : name,
      description: viewEditor?.description ?? baselineView?.description ?? '',
      visibility: viewEditor?.visibility ?? baselineView?.visibility ?? 'space',
    })
    setViewError('')
    setViewNotice(undefined)
    requestAnimationFrame(() => viewNameInput.current?.focus())
  }

  function closeViewEditor() {
    setViewEditor(undefined)
    setViewError('')
    requestAnimationFrame(() => (viewSaveTrigger.current ?? directoryCreateTrigger.current)?.focus())
  }

  function createDirectoryView() {
    loadView(undefined)
    showViewEditor(false)
  }

  function toggleSavedViewFavorite(view: SavedTaskView) {
    if (!canFavoriteView) return
    mutate({ type: 'taskView.favorite', id: view.id, favorite: !favoriteViewIds.has(view.id) })
  }

  function openBulkActions(open: boolean) {
    if (!open) return
    bulkRevisions.current = Object.fromEntries(selectedTasks.map(task => [task.id, task.updatedAt]))
    setBulkError('')
    setBulkNotice('')
  }

  function chooseBulkAction(choice: string) {
    if (choice === 'labels:manage') {
      bulkTransferFocus.current = true
      setBulkCalendar(undefined)
      setBulkLabelIds(validSelection)
      return
    }
    if (choice !== 'dueDate:set') { bulkUpdate(choice); return }
    const current = selectedTasks[0]?.dueDate
    const selection = current && selectedTasks.every(task => task.dueDate === current) ? parseDateInput(current) : undefined
    const today = new Date()
    const month = selection ?? (bulkEarliestDate && bulkEarliestDate > today ? bulkEarliestDate : today)
    bulkTransferFocus.current = true
    setBulkCalendar({ month, selection, dateText: selection ? formatDateInput(selection) : '' })
  }

  function submitBulkDate(dateText: string) {
    if (action.pending || !bulkCalendar || !validSelection.length) return
    const expectedUpdatedAt = matchingBulkRevisions()
    if (!expectedUpdatedAt) {
      reviewBulkDate(selectedTasks, dateText)
      return
    }
    const date = parseDateInput(dateText)
    if (!date || bulkEarliestDate && date < bulkEarliestDate) {
      const error = date ? t('截止日期须等于或晚于所有已选任务的开始日期。', 'Choose a due date on or after every selected task’s start date.')
        : t('请输入有效日期，格式为 YYYY-MM-DD。', 'Enter a valid date in YYYY-MM-DD format.')
      setBulkCalendar(current => current && { ...current, error })
      return
    }
    const dueDate = formatDateInput(date)
    const ids = new Set(validSelection)
    const route = renderedViewRoute.current
    setBulkCalendar({ ...bulkCalendar, selection: date, dateText: dueDate, error: undefined })
    setBulkNotice('')
    setBulkError('')
    void action.run(async () => {
      try {
        const result = await api.workspaceCommand({ type: 'task.bulkUpdate', ids: validSelection, patch: { dueDate }, expectedUpdatedAt })
        if (renderedViewRoute.current !== route) return
        setBulkCalendar(undefined)
        showBulkResult(result.updated)
      } catch (error) {
        if (renderedViewRoute.current !== route) return
        const message = formatError(error)
        if (message !== taskBulkRevisionConflict || !api.refreshWorkspace) {
          markBulkDateError(message)
          return
        }
        try {
          const latest = await api.refreshWorkspace(true)
          if (renderedViewRoute.current !== route) return
          const currentTasks = latest.workspace.project?.tasks.filter(task => ids.has(task.id) && !task.archived) ?? []
          if (currentTasks.length === ids.size) {
            reviewBulkDate(currentTasks, dueDate)
          } else {
            markBulkDateError(t('部分任务已不可用。请关闭日历并重新选择任务。', 'Some selected tasks are unavailable. Close the calendar and select tasks again.'))
          }
        } catch {
          if (renderedViewRoute.current === route) markBulkDateError(t('无法刷新所选任务。请重试。', 'Could not refresh the selected tasks. Try again.'))
        }
      }
    })
  }

  function matchingBulkRevisions() {
    const expectedUpdatedAt = bulkRevisions.current
    if (expectedUpdatedAt && Object.keys(expectedUpdatedAt).length === selectedTasks.length &&
        selectedTasks.every(task => expectedUpdatedAt[task.id] === task.updatedAt)) return expectedUpdatedAt
    return undefined
  }

  function focusBulkDate() {
    requestAnimationFrame(() => {
      if (document.activeElement === document.body || document.activeElement?.closest('.project-bulk-calendar')) bulkDateInput.current?.focus()
    })
  }

  function markBulkDateError(error: string) {
    setBulkCalendar(current => current && { ...current, error })
    focusBulkDate()
  }

  function reviewBulkDate(tasks: readonly ProjectTask[], dateText: string) {
    bulkRevisions.current = Object.fromEntries(tasks.map(task => [task.id, task.updatedAt]))
    const earliest = earliestBulkDueDate(tasks)
    const date = parseDateInput(dateText)
    const tooEarly = earliest && date && date < earliest
    const error = tooEarly
      ? t(`所选任务已更新。截止日期最早为 ${formatDateInput(earliest)}。`, `Selected tasks changed. Choose ${formatDateInput(earliest)} or later.`)
      : t('所选任务已更新。请核对日期后重新提交。', 'Selected tasks changed. Review the date and submit again.')
    setBulkCalendar(current => current && { ...current, dateText, selection: tooEarly ? undefined : date, month: tooEarly ? earliest : current.month, error })
    focusBulkDate()
  }

  function showBulkResult(updated?: number) {
    setBulkNotice(updated === 0 ? t('所选任务已符合当前设置。', 'Selected tasks already match these settings.') :
      typeof updated === 'number' ? t(`已更新 ${updated} 个任务。`, `Updated ${updated} ${updated === 1 ? 'task' : 'tasks'}.`) : t('批量操作已完成。', 'Bulk action completed.'))
    requestAnimationFrame(focusBulkActions)
  }

  function bulkUpdate(choice: string) {
    if (action.pending || !bulkChoices.some(group => group.options.some(option => option.value === choice))) return
    if (choice === 'move:space') { setBulkMove(true); return }
    const expectedUpdatedAt = matchingBulkRevisions()
    if (!expectedUpdatedAt) {
      setBulkError(t('所选任务已变更，请重新打开操作菜单。', 'Selected tasks changed. Reopen the action menu.'))
      return
    }
    const colon = choice.indexOf(':')
    const kind = choice.slice(0, colon)
    const value = choice.slice(colon + 1)
    const [assigneeKind, id] = value.split(':')
    const patch = kind === 'status' ? { status: value } :
      kind === 'assignee' ? { assignee: value === 'none' ? null : { kind: assigneeKind, id } as TaskAssignee } :
      kind === 'dueDate' ? { dueDate: null } :
      kind === 'iteration' ? { iterationId: value === 'none' ? null : value } :
      kind === 'epic' ? { epicId: value === 'none' ? null : value } : { priority: value as TaskPriority }
    setBulkNotice('')
    setBulkError('')
    const route = renderedViewRoute.current
    mutate({ type: 'task.bulkUpdate', ids: validSelection, patch, expectedUpdatedAt }, result => {
      if (renderedViewRoute.current === route) showBulkResult(result.updated)
    })
  }

  function focusBulkActions() {
    if (document.activeElement === document.body) bulkActions.current?.querySelector<HTMLButtonElement>('[role="combobox"]')?.focus({ preventScroll: true })
  }

  function updateBulkLabel(id: string, checked: boolean, replaceInGroup: boolean) {
    if (!bulkLabelsOpen || action.pending || validSelection.length > taskBulkUpdateLimit || !config?.labels.some(label => label.id === id) ||
        !checked && !snapshot.workspace.supportsBulkLabelRemoval) return
    const expectedUpdatedAt = Object.fromEntries(selectedTasks.map(task => [task.id, task.updatedAt]))
    const route = renderedViewRoute.current
    setBulkNotice('')
    setBulkError('')
    void action.run(async () => {
      try {
        const result = await api.workspaceCommand({ type: 'task.bulkUpdate', ids: validSelection, expectedUpdatedAt,
          patch: checked ? { addLabel: id, ...(replaceInGroup && { replaceLabelInGroup: true }) } : { removeLabel: id } })
        if (renderedViewRoute.current !== route) return
        const count = result.updated
        setBulkNotice(count === 0 ? t('所选任务的标签已符合设置。', 'Selected tasks already have these labels.')
          : typeof count === 'number' ? t(`已更新 ${count} 个任务的标签。`, `Updated labels on ${count} ${count === 1 ? 'task' : 'tasks'}.`) : t('已更新任务标签。', 'Task labels updated.'))
      } catch (error) {
        if (renderedViewRoute.current === route) setBulkError(formatError(error))
      }
    })
  }

  return <section className="project-page" aria-label={space ? t(`${space.name}任务`, `Tasks in ${space.name}`) : t('我的任务', 'My tasks')}>
    <span className="project-key-feedback" role="status">{deletedTaskKey ? t(`${deletedTaskKey} 已移入任务回收站。`, `${deletedTaskKey} moved to task trash.`) : ''}</span>
    <header className="project-header">
      <div>
        {space && page === 'views' && viewsEnabled && !viewDirectory ? <Button type="button" variant="ghost" mode="icon" size="sm" aria-label={t('返回视图目录', 'Back to view directory')} onClick={() => {
          closeViewEditor()
          selectView('')
        }}><ArrowLeft size={16} /></Button> : <ClipboardList size={21} />}
        {space && <span className="project-space-crumb">{space.name}<ChevronRight size={12} /></span>}
        <h1>{moduleDisabled ? pageTitles[page] : projectTitle}</h1>
        {page === 'triage' && triageEnabled && <span className="project-count" title={t(`${triageCount} 个待分拣任务`, `${triageCount} tasks awaiting triage`)}>{triageCount}</span>}
        {page === 'triage' && triageEnabled && triageFavorite && !space?.archived && <Button type="button" size="sm" mode="icon" variant="ghost" className="project-triage-star"
          aria-label={t('收藏分拣台', 'Favorite triage queue')} aria-pressed={triageFavorite.selected}
          title={triageFavorite.selected ? t('取消收藏分拣台', 'Remove triage queue from favorites') : t('收藏分拣台', 'Favorite triage queue')}
          onClick={triageFavorite.toggle}><Star size={16} fill={triageFavorite.selected ? 'currentColor' : 'none'} aria-hidden="true" /></Button>}
        {viewDirectory && directoryViews.length > 0 && <span className="project-count">{directoryViews.length} {t('项', 'items')}</span>}
        {space?.archived && <span className="team-tag">{t('已归档', 'Archived')}</span>}
      </div>
      {viewDirectory && directoryViews.length > 0 && canSaveView && <Button ref={directoryCreateTrigger} type="button" variant="primary" onClick={createDirectoryView}>
        <Plus size={15} />{t('新建视图', 'New view')}</Button>}
      {openSavedView && <div className="team-inline">
        {canFavoriteView && <Button type="button" variant="ghost" size="sm" mode="icon" className="saved-view-star"
          aria-pressed={isFavoriteView} aria-label={t('收藏视图', 'Favorite view')}
          title={isFavoriteView ? t('取消收藏', 'Remove from favorites') : t('收藏视图', 'Favorite view')}
          disabled={action.pending} onClick={() => toggleSavedViewFavorite(openSavedView)}>
          <Star size={16} fill={isFavoriteView ? 'currentColor' : 'none'} aria-hidden="true" />
        </Button>}
        {canSaveView && <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t('更多视图操作', 'More view actions')}>
            <MoreHorizontal size={16} aria-hidden="true" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" onCloseAutoFocus={event => {
            if (focusViewEditor.current || document.querySelector('dialog:modal')) { event.preventDefault(); focusViewEditor.current = false }
          }}>
            {canEditView && <DropdownMenuItem disabled={viewProjectionAhead} onSelect={() => showViewEditor(true, true)}>{t('编辑视图', 'Edit view')}</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => showViewEditor(false, true)}>{t('新建副本', 'Duplicate view')}</DropdownMenuItem>
            {canEditView && <DropdownMenuItem onSelect={() => setDeletingView(openSavedView)}>{t('删除视图', 'Delete view')}</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>}
      </div>}
      {snapshot.workspace.supportsTaskTriagePolicies && space?.role === 'guest' && !space.archived && page === 'triage' && triageEnabled && triagePreset && <Button type="button" variant="primary" onClick={() => setGuestSubmit(true)}>{t('提交任务', 'Submit task')}</Button>}
      {(space ? writable : !!defaultSpace) && (page === 'tasks' || (page === 'triage' && triageEnabled)) &&
        <div className="team-inline">
          {page === 'tasks' && canUseTrash && <Button type="button" className="icon-button" aria-label={t('任务回收站', 'Task trash')} title={t('任务回收站', 'Task trash')} onClick={() => setShowTrash(true)}><Trash2 size={16} aria-hidden="true" /></Button>}
          {page === 'tasks' && draftTaskWithAgent && <Button type="button" className="secondary-button" onClick={() => newTask({}, 'agent')}>{t('让 Agent 起草', 'Draft with an Agent')}</Button>}
          <Button ref={canCreateTriage ? createShortcutButton : undefined} type="button" className="team-primary" aria-keyshortcuts={canCreateTriage ? 'C' : undefined}
            disabled={page === 'triage' && (!triagePreset || action.pending)} title={page === 'triage' && !triagePreset ? t('没有启用的任务类型支持待分拣状态', 'No enabled task type supports triage') : undefined} onClick={() => newTask(triagePreset)}>
            <Plus size={16} />{t('新建任务', 'New task')}</Button>
        </div>}
    </header>
    {space ? !onPageChange && controlledPage === undefined && <div className="project-navigation">
      <SegmentedToggle
        size="sm"
        ariaLabel={t('空间任务导航', 'Space task navigation')}
        value={page}
        onValueChange={next => choosePage(next)}
        options={Object.entries(pageTitles)
          .filter(([id]) => (id !== 'config' || space.role === 'admin') && (id !== 'triage' || triageEnabled) && (id !== 'views' || viewsEnabled) && (id !== 'epics' || epicsEnabled))
          .map(([id, title]) => ({
            value: id as ProjectPage,
            label: title,
            badge: id === 'triage' && triageCount > 0 ? triageCount : undefined,
          }))}
      />
    </div> : <div className="project-navigation project-navigation-row">
      <SegmentedToggle
        size="sm"
        ariaLabel={t('个人任务范围', 'Personal task scope')}
        value={scope}
        onValueChange={next => { setScope(next); setSelected([]); setArchived(false); if (chosen) selectTask(null) }}
        options={([['all', t('全部', 'All')], ['mine', t('指派给我的', 'Assigned to me')], ['created', t('我创建的', 'Created by me')], ...(snapshot.workspace.supportsTaskFavorites ? [['favorites', t('收藏', 'Favorites')] as const] : [])] as const)
          .map(([id, name]) => ({
            value: id,
            label: name,
            badge: personalScopeCounts?.[id] ?? 0,
          }))}
      />
      <Button type="button" size="sm" variant="ghost" className="project-stats-toggle" aria-pressed={showStatistics} onClick={() => { setShowStatistics(!showStatistics); if (chosen) selectTask(null) }}><ChartNoAxesColumn size={15} />{t('统计', 'Statistics')}</Button>
    </div>}
    {action.error && !creating && <p className="project-error" role="alert" data-feedback="error">{action.error}</p>}
    <div className={`project-work-area${chosen ? ` project-with-detail${detailExpanded ? ' project-detail-expanded' : ''}` : page === 'triage' && triageEnabled ? ' project-triage-with-empty' : ''}`}>
      <div className="project-browser-frame">
      <div className="project-browser">
        {space && page === 'triage' && !triageEnabled ? <div className="project-triage-empty">
          <div>
            <span className="project-triage-icon"><ArrowLeftRight size={24} /></span>
            <h2>{t('分拣台尚未启用', 'Triage is not enabled')}</h2>
            <p>{t('启用后，可以集中审核待分拣任务，决定如何纳入空间工作流。', 'Enable triage to review incoming tasks before adding them to the workflow.')}</p>
            {space.role === 'admin' && openTriageSettings
              ? <Button type="button" className="team-primary" onClick={() => openTriageSettings(space.id)}>{t('前往分拣台设置', 'Open triage settings')}</Button>
              : <p>{t('请联系空间管理员启用分拣台。', 'Ask a space administrator to enable triage.')}</p>}
          </div>
        </div>
        : space && page === 'iterations' && !isIterationEnabled(project, space.id) ? <div className="project-pad"><h2>{t('迭代尚未启用', 'Iterations are not enabled')}</h2><p>{t('启用迭代后可规划和跟踪工作。已有迭代数据会保留。', 'Enable iterations to plan and track work. Existing data will be retained.')}</p>{space.role === 'admin' && openIterationSettings ? <Button type="button" className="team-primary" onClick={() => openIterationSettings(space.id)}>{t('前往迭代设置', 'Open iteration settings')}</Button> : <p>{t('请联系空间管理员启用迭代。', 'Ask a space administrator to enable iterations.')}</p>}</div>
        : space && moduleDisabled ? <div className="project-triage-empty"><div>
          <span className="project-triage-icon">{page === 'views' ? <Layers size={24} aria-hidden="true" /> : <Box size={24} aria-hidden="true" />}</span>
          <h2>{t(`${pageTitles[page]}尚未启用`, `${pageTitles[page]} are disabled`)}</h2>
          <p>{t(`重新启用后可继续使用已有${pageTitles[page]}。`, `Re-enable to access your existing ${pageTitles[page].toLowerCase()}.`)}</p>
          {space.role === 'admin' && openModuleSettings
            ? <Button type="button" variant="primary" onClick={() => openModuleSettings(space.id)}>{t('前往空间设置', 'Open space settings')}</Button>
            : <p>{t(`请联系空间管理员启用${pageTitles[page]}。`, `Ask a space administrator to enable ${pageTitles[page].toLowerCase()}.`)}</p>}
        </div></div>
        : space && (page === 'iterations' || page === 'epics') ? <ProjectPlanning key={`${page}:${space.id}`} api={api} mode={page} context={context} space={space} openTask={selectTask} newTask={newTask}
          iterationId={iterationId} onSelectIteration={onSelectIteration} iterationView={iterationView} onIterationViewChange={onIterationViewChange} iterationStatus={iterationStatus}
          consumeEpicCreate={consumeEpicCreate}
          epicId={epicId} onSelectEpic={onSelectEpic} planningTab={planningTab} planningFilter={planningFilter} onPlanningTabChange={onPlanningTabChange} newEpicTask={newEpicTask} openEpicSpace={openEpicSpace} />
        : viewDirectory && space && !directoryViews.length ? <div className="project-first-task">
          <div>
            <span className="project-first-task-icon"><Layers size={23} aria-hidden="true" /></span>
            <h2>{t('还没有保存的视图', 'No saved views yet')}</h2>
            <p>{t('把常用的任务筛选和显示方式保存成视图，随时重新打开。', 'Save your task filters and layout so you can return to them later.')}</p>
            <div className="project-first-task-actions">
              {canSaveView && <Button ref={directoryCreateTrigger} type="button" variant="primary" onClick={createDirectoryView}>
                {t('创建第一个视图', 'Create your first view')}</Button>}
              <Button ref={viewHelpTrigger} type="button" variant="outline" onClick={() => setShowViewHelp(true)}>{t('视图帮助', 'View help')}</Button>
            </div>
          </div>
        </div>
        : viewDirectory && space ? <section className="saved-view-directory" aria-label={t('视图目录', 'View directory')}>
          {(['space', 'private'] as const).map(visibility => {
            const views = directoryViews.filter(view => visibility === 'private' ? view.visibility === 'private' : view.visibility !== 'private')
            return <section key={visibility} aria-label={visibility === 'space' ? t('空间共享视图', 'Space views') : t('仅我可见视图', 'Private views')} className="saved-view-directory-group">
              <h3>{visibility === 'space' ? t('共享', 'Shared') : t('仅我', 'Only me')} <small>{views.length} · {visibility === 'space' ? t('此空间内所有人可见', 'Visible to everyone in the space') : t('仅你自己可见', 'Visible to you')}</small></h3>
              {views.length ? <Table aria-label={visibility === 'space' ? t('共享视图列表', 'Shared views') : t('私有视图列表', 'Private views')}>
                <TableHeader><TableRow><TableHead scope="col">{t('名称', 'Name')}</TableHead><TableHead scope="col" className="saved-view-directory-owner">{t('创建者', 'Created by')}</TableHead>
                  <TableHead scope="col" className="saved-view-directory-date">{t('创建时间', 'Created')}</TableHead><TableHead scope="col" aria-label={t('操作', 'Action')} /></TableRow></TableHeader>
                <TableBody>{views.map(view => {
                const manageable = writable && canManageTaskView(view, actor, space.role)
                const owner = space.members?.find(member => member.id === view.ownerId)?.name ?? (view.ownerId ? t('成员不可见', 'Member unavailable') : t('未记录', 'Not recorded'))
                return <TableRow key={view.id}><TableCell><Button type="button" variant="ghost" className="saved-view-directory-open" onClick={() => selectView(view.id)}>
                  {favoriteViewIds.has(view.id) ? <Star size={16} fill="currentColor" role="img" aria-label={t('已收藏', 'Favorite')} /> : <Layers size={16} aria-hidden="true" />}
                  <span><strong>{view.name}</strong>{view.description && <small>{view.description}</small>}</span></Button></TableCell>
                  <TableCell className="saved-view-directory-owner">{owner}</TableCell>
                  <TableCell className="saved-view-directory-date">{view.createdAt ? <time dateTime={new Date(view.createdAt).toISOString()}>{localDate(view.createdAt)}</time> : t('未记录', 'Not recorded')}</TableCell>
                  <TableCell className="saved-view-directory-actions">{manageable && <DropdownMenu modal={false}><DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t(`${view.name}的操作`, `Actions for ${view.name}`)}><MoreHorizontal size={16} /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => { setPendingDirectoryEdit(view.id); selectView(view.id) }}>{t('编辑', 'Edit')}</DropdownMenuItem><DropdownMenuItem onSelect={() => setDeletingView(view)}>{t('删除视图', 'Delete view')}</DropdownMenuItem></DropdownMenuContent></DropdownMenu>}</TableCell></TableRow>
              })}</TableBody></Table> : <p className="saved-view-directory-empty">{visibility === 'space' ? t('暂无共享视图', 'No shared views yet') : t('暂无私有视图', 'No private views yet')}</p>}
            </section>
          })}
        </section>
        : space && page === 'config' ? <ProjectSettings context={context} space={space} initialCategory={settingsCategory} fixedCategory={fixedSettingsCategory} initialTypeId={settingsTypeId} initialTypeTab={settingsTypeTab} chooseLabelScope={chooseLabelScope} />
        : statisticsVisible ? <div className="project-pad">
          <div className="project-toolbar">
            <SpaceFilter spaces={spaces} selected={spaceFilter} select={setSpaceFilter} />
            <label className="project-search"><Search size={15} /><Input data-task-search type="search" aria-label={t('搜索任务', 'Search tasks')}
              placeholder={t('搜索标题或编号', 'Search title or ID')} maxLength={200} value={filters.query ?? ''}
              onChange={event => setFilters(previous => ({ ...previous, query: event.target.value }))} /></label>
            <TaskFilterControls key="personal-statistics" filters={filters} options={filterOptions} fields={filterFields}
              fieldMembers={fieldMembers} multiFieldChoices={snapshot.workspace.supportsTaskFieldMultiFilter} fieldChoice={fieldChoice}
              changeFieldChoice={id => { setFieldChoice(id); setFilters(previous => ({ ...previous, field: undefined })) }}
              changeFilters={updateFilters} countOptions={(key, options) => countFilterOptions(key, options, statisticsBase)}
              archived={archived} setArchived={setArchived} clear={() => { setFilters({}); setFieldChoice('') }} />
          </div>
          <PersonalTaskStatistics tasks={statisticsBase.filter(task => taskMatches(task))} project={project}
            snapshot={snapshot} now={currentTime} openTask={selectTask} />
        </div>
        : <>
          {page === 'views' && space && <div className="project-toolbar">
            <Select aria-label={t('已保存视图', 'Saved views')} value={viewId} onChange={event => selectView(event.target.value)}>
              <option value="">{t('选择已保存的视图', 'Select a saved view')}</option>
              {viewId && !activeView && <option value={viewId} disabled>{baselineView?.name ?? t('视图不可用', 'View unavailable')}</option>}
              <optgroup label={t('空间共享', 'Shared with space')}>
                {project.savedViews.filter(view => view.spaceId === space.id && view.visibility !== 'private').map(view => <option key={view.id} value={view.id}>{view.name}</option>)}
              </optgroup>
              <optgroup label={t('仅我可见', 'Only me')}>
                {project.savedViews.filter(view => view.spaceId === space.id && view.visibility === 'private').map(view => <option key={view.id} value={view.id}>{view.name}</option>)}
              </optgroup>
            </Select>
            {!viewEditor && (baselineView ?? activeView)?.description && <p className="project-view-description">{(baselineView ?? activeView)?.description}</p>}
          </div>}
          {viewEditor && <form className="project-view-editor" aria-label={viewEditor.id ? t('编辑已保存视图', 'Edit saved view') : t('新建任务视图', 'New task view')} onSubmit={event => { event.preventDefault(); saveView() }}>
            <div className="project-view-editor-fields">
              <label>{t('视图名称', 'View name')}<Input ref={viewNameInput} aria-label={t('视图名称', 'View name')} value={viewEditor.name} maxLength={80} required disabled={viewAction.pending}
                onChange={event => setViewEditor({ ...viewEditor, name: event.target.value })} /></label>
              <label>{t('可见性', 'Visibility')}<Select aria-label={t('可见性', 'Visibility')} value={viewEditor.visibility} disabled={viewAction.pending || !editingVisibilityAllowed}
                onChange={event => setViewEditor({ ...viewEditor, visibility: event.target.value as TaskViewVisibility })}>
                <option value="space">{t('空间共享', 'Shared with space')}</option><option value="private">{t('仅我可见', 'Only me')}</option>
              </Select></label>
              {snapshot.workspace.supportsTaskViewEditing && <label className="project-view-description-field">{t('视图描述', 'View description')}<Textarea aria-label={t('视图描述', 'View description')} rows={2} maxLength={1000} value={viewEditor.description} disabled={viewAction.pending}
                onChange={event => setViewEditor({ ...viewEditor, description: event.target.value })} placeholder={t('说明此视图的用途', 'Describe what this view is for')} /></label>}
            </div>
            {viewError && <p className="team-error" role="alert" data-feedback="error">{viewError}</p>}
            {flatListSaveUnavailable && <p className="team-muted">{flatListSaveMessage}</p>}
            <div className="team-actions"><Button type="button" variant="outline" disabled={viewAction.pending} onClick={closeViewEditor}>{t('取消', 'Cancel')}</Button>
              <Button type="submit" variant="primary" disabled={viewAction.pending || !viewEditor.name.trim() || !canSaveView || flatListSaveUnavailable || (!!viewEditor.id && (!canEditView || viewProjectionAhead))}>{t('保存视图', 'Save view')}</Button></div>
          </form>}
          {space && page === 'tasks' && config && <div className="project-task-scopes">
            <TaskAssigneeScope className="project-assignee-scope" label={t('任务处理人范围', 'Task assignee scope')}
              filters={filters} options={filterOptions.assignee} change={updateFilters} />
            <SegmentedToggle
              size="sm"
              className="task-type-scope-toggle"
              ariaLabel={t('任务类型范围', 'Task type scope')}
              value={!filterTypes.length ? '__all__' : filterTypes.length === 1 ? filterTypes[0] : null}
              onValueChange={next => {
                updateFilters({ ...filters, typeId: undefined, choices: { ...filters.choices, typeId: next === '__all__' ? [] : [next] } })
                setSelected([])
                if (chosen) selectTask(null)
              }}
              options={[
                { value: '__all__', label: t('全部', 'All'), badge: typeScopeCandidates.length },
                ...enabledTaskTypes(config).map(type => ({
                  value: type.id,
                  label: type.name,
                  icon: <TaskTypeIconMark {...type} compact />,
                  badge: typeScopeCandidates.filter(task => task.typeId === type.id).length,
                })),
              ]}
            />
          </div>}
          <div className="project-toolbar">
            {!space && <SpaceFilter spaces={spaces} selected={spaceFilter} select={setSpaceFilter} />}
            <label className="project-search"><Search size={15} /><Input type="search" data-task-search aria-label={t('搜索任务', 'Search tasks')} placeholder={t('搜索标题或编号', 'Search title or ID')} maxLength={200} value={filters.query ?? ''}
              onChange={event => setFilters(previous => ({ ...previous, query: event.target.value }))} /></label>
            <TaskFilterControls key={`${spaceId ?? 'personal'}:${page}`} filters={filters} options={filterOptions} fields={filterFields} fieldMembers={fieldMembers} multiFieldChoices={snapshot.workspace.supportsTaskFieldMultiFilter}
              fieldChoice={fieldChoice} changeFieldChoice={id => { setFieldChoice(id); setFilters(previous => ({ ...previous, field: undefined })) }}
              changeFilters={updateFilters} countOptions={countFilterOptions} archived={archived} setArchived={setArchived}
              triage={page === 'triage'} subscriber={triageSubscriptions ? { onlyMine: subscribedFilter, memberIds: subscriberIds, members: subscriberMembers, change: changeSubscribers } : undefined}
              clear={() => { setFilters({}); setFieldChoice(''); if (subscribedFilter || subscriberIds.length) changeSubscribers(false, []) }}
              saveView={canSaveView && !viewEditor ? () => showViewEditor(false) : undefined} />
            <span className="project-count" role="status">{tasks.length} {t('项', 'items')}</span>
            {defaultSaved && <FeedbackNotice tone="success" message={t('空间默认已更新', 'Space defaults updated')} />}
            {page === 'triage' && <TriageDisplayOptions value={triageDisplay} change={updateTriageDisplay} />}
            {page !== 'triage' && <TaskDisplayOptions layout={layout} display={display} onLayout={changeLayout} onChange={changeDisplay}
              onReset={resetDisplay} onSaveDefault={space?.role === 'admin' && writable && page === 'tasks' ? () => setDefaultDialog(true) : undefined} pending={action.pending} />}
            {canSaveView && !viewEditor && <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild><Button ref={viewSaveTrigger} type="button" aria-label={t('保存视图选项', 'Save view options')} variant="outline" size="sm" className="project-view-save" disabled={viewAction.pending}><Layers size={14} />{t('保存视图', 'Save view')}<ChevronDown size={13} /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" aria-label="保存任务视图" onCloseAutoFocus={event => { if (focusViewEditor.current) { event.preventDefault(); focusViewEditor.current = false } }}>
                {baselineView && <DropdownMenuItem disabled={!canEditView || viewProjectionAhead} onSelect={() => showViewEditor(true, true)}><Layers size={14} />{t('保存到此视图', 'Save to this view')}</DropdownMenuItem>}
                <DropdownMenuItem onSelect={() => showViewEditor(false, true)}><Plus size={14} />{t('新建视图', 'New view')}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>}
          </div>
          {viewUnavailable || viewConflict ? <div className="project-view-status" role="status" data-feedback="warning">
            <span>{viewUnavailable ? t('视图已删除或不可访问。当前筛选和草稿已保留。', 'This view was deleted or is no longer accessible. Your filters and draft are still here.') :
              t('此视图有更新，当前筛选和草稿已保留。', 'This view has a newer revision. Your filters and draft are still here.')}</span>
            {activeView && <Button type="button" variant="outline" disabled={viewAction.pending} onClick={() => { loadView(activeView); closeViewEditor() }}>{t('重新加载视图', 'Reload view')}</Button>}
            {canSaveView && (!viewEditor || viewEditor.id) && <Button type="button" variant="outline" disabled={viewAction.pending} onClick={() => showViewEditor(false)}>{t('另存为新视图', 'Save as new view')}</Button>}
          </div> : dirtyView || viewNoticeText ? <div className="project-view-status" role="status" data-feedback="warning">
            <span>{dirtyView ? t('当前筛选或显示设置尚未保存。', 'Your filters or display settings have unsaved changes.') : viewNoticeText}</span>
            {dirtyView && <Button type="button" variant="ghost" disabled={viewAction.pending} onClick={() => loadView(baselineView)}>{t('恢复已保存设置', 'Restore saved settings')}</Button>}
          </div> : null}
          {page === 'triage' && triageNotice && (triageNotice.until === undefined || triageNotice.until > currentTime) && <p className="project-triage-retained" role="status"><CheckCircle2 size={15} aria-hidden="true" />{triageNotice.text}</p>}
          {processed && <div className="project-triage-retained" aria-label={t('当前处理的任务', 'Task being processed')}>
            <CheckCircle2 size={16} aria-hidden="true" /><div><strong>{processed.title}</strong><small>{processed.key} · {statusName(processed, project, statusLocale)}</small></div>
          </div>}
          {showFirstTask ? <section className="project-first-task" aria-label={emptyType ? t(`暂无${emptyType.name}`, `No tasks of type ${emptyType.name}`) : t('空空间任务', 'Empty space tasks')}>
            <div>
              <span className="project-first-task-icon" aria-hidden="true"><ClipboardList size={25} /></span>
              <h2>{emptyType ? t(`暂无${emptyType.name}`, `No tasks of type ${emptyType.name}`) : t('暂无任务', 'No tasks yet')}</h2>
              <p>{emptyType ? t(`为此空间创建一项「${emptyType.name}」。`, `Create a task of type ${emptyType.name} in this space.`) :
                t('在此空间跟踪需求、缺陷和日常工作，并分配给成员或 Agent。', 'Track work in this space and assign it to members or Agents.')}</p>
              <div className="project-first-task-actions">
                {writable && <Button ref={createShortcutButton} type="button" variant="primary" aria-keyshortcuts="C"
                  disabled={action.pending} onClick={() => newTask()}><Plus size={15} />{emptyType ? t('创建任务', 'Create task') : t('创建首个任务', 'Create first task')}<kbd aria-hidden="true">C</kbd></Button>}
                <Button ref={firstTaskHelp} type="button" variant="outline" onClick={() => setShowTaskHelp(true)}>{t('任务帮助', 'Task help')}</Button>
              </div>
            </div>
          </section> : <TaskPresentation tasks={tasks} groups={toolbarLayout === 'board' ? [] : displayGroups()}
            project={project} snapshot={snapshot} layout={toolbarLayout} display={activeDisplay} openTask={selectTask}
            selected={validSelection} choose={writable && !archived ? id => setSelected(previous => previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id]) : undefined}
            chooseGroup={writable && !archived ? ids => setSelected(previous => ids.every(id => previous.includes(id))
              ? previous.filter(id => !ids.includes(id)) : [...new Set([...previous, ...ids])]) : undefined}
            activeId={chosen?.id} collapsed={display.groupBy === 'status' ? effectiveCollapsed : otherCollapsed[display.groupBy] ?? []}
            toggleCollapse={toggleColumn} columnOptions={groupingOptions(display.groupBy)} rowOptions={groupingOptions(display.subgroupBy)}
            moveTask={writable && !archived && page !== 'triage' ? moveTask : undefined} busy={action.pending}
            taskActions={toolbarLayout === 'board' ? cardMenu : undefined}
            triageNow={page === 'triage' ? currentTime : undefined} collectFoldedStatuses={!space || (page === 'tasks' && !archived)} create={writable && !archived ? newTask : canCreateInPersonalColumn ? preset => newTask({ ...preset, assignee: personalAssignee }) : undefined}
            canCreateInColumn={canCreateInPersonalColumn ? status => creationSpaces({ status, assignee: personalAssignee }).length > 0 : undefined}
            onSort={tableSort} onDisplayChange={changeDisplay}
            emptyMessage={archived ? t('暂无符合条件的已归档任务', 'No archived tasks match') : page === 'triage' ? t('没有待分拣事项', 'No tasks to triage') : t('暂无符合条件的任务', 'No tasks match')} />}
        </>}
      </div>
      {writable && config && validSelection.length > 0 && <Popover open={!!bulkCalendar || bulkLabelsOpen} onOpenChange={open => {
        if (!open && (!bulkCalendar || !action.pending)) { setBulkCalendar(undefined); setBulkLabelIds(undefined) }
      }}>
        <PopoverAnchor asChild><div ref={bulkActions} className="project-bulk" role="group" aria-label={t('所选任务操作', 'Selected task actions')}>
          <strong>{t(`已选 ${validSelection.length} 项`, `${validSelection.length} selected`)}</strong>
          <Combobox label={t('批量操作', 'Bulk actions')} triggerLabel={t('操作', 'Action')} matchTriggerWidth={false} searchPlaceholder={t('搜索操作或名称', 'Search actions or names')} side="top" value={bulkCurrentChoice} disabled={action.pending}
            groups={bulkChoices} onOpenChange={openBulkActions} onValueChange={chooseBulkAction}
            onCloseAutoFocus={event => { if (bulkTransferFocus.current) { event.preventDefault(); bulkTransferFocus.current = false } }}
            footer={space?.role === 'admin' ? close => <Button type="button" variant="ghost" onClick={() => {
              returnBulkStatusFocus.current = true
              close()
              setBulkStatusManager(true)
            }}><Settings size={15} />{t('管理任务状态', 'Manage task statuses')}</Button> : undefined} />
          {multipleBulk && <Button type="button" variant="outline" size="sm" disabled={action.pending} onClick={() => setBulkAssignment({ mode: 'add', values: [], revisions: Object.fromEntries(selectedTasks.map(task => [task.id, task.updatedAt])) })}>{t('批量处理人', 'Bulk assignees')}</Button>}
          <Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t('清空选择', 'Clear selection')} title={t('清空选择', 'Clear selection')} disabled={action.pending}
            onClick={() => { setSelected([]); setBulkCalendar(undefined); setBulkLabelIds(undefined); setBulkError('') }}><X size={15} /></Button>
        </div></PopoverAnchor>
        {bulkLabelsOpen && <PopoverContent side="top" collisionPadding={10} className="project-bulk-label-popover" aria-label={t('更改或添加标签', 'Change or add labels')}
          onCloseAutoFocus={event => { event.preventDefault(); requestAnimationFrame(focusBulkActions) }}>
          <BulkTaskLabels config={config} tasks={selectedTasks} pending={action.pending} error={bulkError}
            canRemove={snapshot.workspace.supportsBulkLabelRemoval === true} canReplace={snapshot.workspace.supportsBulkLabelGroupReplacement === true} change={updateBulkLabel} />
        </PopoverContent>}
        {bulkCalendar && <PopoverContent side="top" collisionPadding={8} className="project-bulk-calendar" aria-label={t('批量截止日期', 'Bulk due date')}
          onOpenAutoFocus={event => event.preventDefault()} onCloseAutoFocus={event => {
            event.preventDefault()
            requestAnimationFrame(focusBulkActions)
          }}>
          <Calendar mode="single" locale={language === 'en' ? enUS : zhCN} month={bulkCalendar.month} selected={bulkCalendar.selection} autoFocus
            startMonth={bulkEarliestDate} disabled={action.pending ? true : bulkEarliestDate ? { before: bulkEarliestDate } : undefined}
            onMonthChange={month => setBulkCalendar(current => current && { ...current, month })}
            onSelect={date => { if (date) submitBulkDate(formatDateInput(date)) }} />
          <form className="project-bulk-calendar-input" aria-busy={action.pending} onSubmit={event => { event.preventDefault(); submitBulkDate(bulkCalendar.dateText.trim()) }}>
            <Input ref={bulkDateInput} type="text" maxLength={10} aria-label={t('直接输入截止日期', 'Enter due date')} placeholder="YYYY-MM-DD" value={bulkCalendar.dateText} disabled={action.pending}
              onChange={event => setBulkCalendar(current => current && { ...current, dateText: event.target.value, error: undefined })} />
            <Button type="submit" variant="outline" size="sm" disabled={action.pending || !bulkCalendar.dateText.trim()}>
              {action.pending ? t('正在保存…', 'Saving…') : t('设置日期', 'Set date')}
            </Button>
            {bulkCalendar.error && <p className="team-error" role="alert" data-feedback="error">{bulkCalendar.error}</p>}
          </form>
        </PopoverContent>}
      </Popover>}
      {bulkError && !bulkLabelsOpen && <p className="project-bulk-message team-error" role="alert" data-feedback="error">{bulkError}</p>}
      {bulkNotice && <div className="project-bulk-notice" role="status"><CheckCircle2 size={16} aria-hidden="true" /><span>{bulkNotice}</span><Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t('关闭批量操作提示', 'Dismiss bulk action notice')} onClick={() => setBulkNotice('')}><X size={14} /></Button></div>}
      </div>
      {page === 'triage' && triageEnabled && !chosen && <div className="project-triage-empty-detail"><h2>{tasks.length ? t('选择待分拣任务', 'Select a task to triage') : t('暂无待分拣任务', 'No tasks to triage')}</h2>
        <p>{tasks.length ? t('选择一项查看详情。', 'Select an item to view details.')
          : unfilteredTasks.length ? t('调整筛选条件以查看待分拣任务。', 'Adjust the filters to see tasks awaiting triage.')
          : writable && !triagePreset ? t('没有启用的任务类型支持待分拣状态。', 'No enabled task type supports triage.')
          : t('在这里审核任务、设置优先级，再决定接受、拒绝或稍后处理。', 'Review tasks, set their priority, and decide whether to accept, reject, or snooze them.')}</p>
        {canCreateTriage && <Button type="button" className="team-primary" aria-keyshortcuts="C" disabled={action.pending}
          onClick={() => newTask(triagePreset)}>{t('创建待分拣任务', 'Create task for triage')}<kbd aria-hidden="true">C</kbd></Button>}
      </div>}
      {chosen && <TaskDetails key={chosen.id} api={api} task={chosen} context={context} close={() => { setDetailExpanded(false); selectTask(null) }} openTask={selectTask} expanded={detailExpanded} toggleExpanded={() => setDetailExpanded(previous => !previous)}
        onDeleted={key => { setDeletedTaskKey(key); selectTask(null) }}
        openChat={openChat} newTaskChat={newTaskChat} runTask={runTask} openDocument={openDocument} sendKey={sendKey} openMove={openMove}
        initialCommentId={commentId} openTaskLink={openTaskLink} branchShortcut={branchShortcut} />}
    </div>
    {showViewHelp && viewDirectory && <Modal title={t('空间视图帮助', 'Space views help')} className="project-modal" onClose={() => {
      setShowViewHelp(false)
      requestAnimationFrame(() => viewHelpTrigger.current?.focus())
    }}>
      <div className="team-form">
        <p>{t('新建视图后，可以在下方筛选任务、切换看板或列表，保存后会记住这些设置。', 'In a new view, filter tasks and choose a layout. Saving the view keeps those settings.')}</p>
        <p>{t('「空间共享」视图可供这个空间里有访问权限的人使用，「仅我可见」视图只对你显示。', 'Anyone with access to the space can open shared views. Private views are visible to you.')}</p>
      </div>
    </Modal>}
    {showTaskHelp && showFirstTask && <Modal title={t('空间任务帮助', 'Space tasks help')} className="project-modal" onClose={() => {
      setShowTaskHelp(false)
      requestAnimationFrame(() => firstTaskHelp.current?.focus())
    }}>
      <div className="team-form">
        <p>创建任务时先选择类型，再填写标题。需要补充背景、验收条件或附件时，可以一并添加。</p>
        <p>通过状态、处理人和优先级安排工作。任务详情汇集评论、动态和已关联的 Agent 对话。</p>
        <p>看板、列表、表格和甘特视图都使用同一批空间任务。用筛选定位需要查看的工作。</p>
      </div>
    </Modal>}
    {guestSubmit && space && <Modal title={t('提交待分拣任务', 'Submit task for triage')} onClose={() => { if (!action.pending) setGuestSubmit(false) }}>
      <form className="team-form" onSubmit={event => { event.preventDefault(); if (!guestTitle.trim()) return; void action.run(async () => {
        await api.workspaceCommand({ type: 'task.submitForTriage', spaceId: space.id, title: guestTitle, description: guestDescription, typeId: triagePreset?.typeId })
        setGuestSubmit(false); setGuestTitle(''); setGuestDescription('')
      }) }}><label>{t('标题', 'Title')}<Input value={guestTitle} maxLength={200} required onChange={event => setGuestTitle(event.target.value)} /></label>
        <label>{t('描述', 'Description')}<Textarea value={guestDescription} maxLength={24000} onChange={event => setGuestDescription(event.target.value)} /></label>
        {action.error && <p role="alert" className="team-error" data-feedback="error">{action.error}</p>}
        <Button type="submit" variant="primary" disabled={action.pending || !guestTitle.trim()}>{t('提交任务', 'Submit task')}</Button>
      </form>
    </Modal>}
    {bulkStatusManager && space && space.role === 'admin' && <Modal title={t('管理任务状态', 'Manage task statuses')} className="project-modal task-status-management-modal" onClose={() => setBulkStatusManager(false)}><ProjectSettings context={context} space={space} initialCategory="statuses" fixedCategory /></Modal>}
    {bulkAssignment && space && <Modal title={t('批量处理人', 'Bulk assignees')} onClose={() => { if (!action.pending) setBulkAssignment(undefined) }}>
      <div className="team-form"><label>{t('操作方式', 'Action')}<Select aria-label={t('批量处理人操作', 'Bulk assignee action')} value={bulkAssignment.mode} onChange={event => setBulkAssignment({ ...bulkAssignment, mode: event.target.value as typeof bulkAssignment.mode })}>
        <option value="add">{t('添加处理人', 'Add assignees')}</option><option value="remove">{t('移除处理人', 'Remove assignees')}</option><option value="replace">{t('替换处理人', 'Replace assignees')}</option>
      </Select></label>
      <MultipleAssigneePicker label={t('选择批量处理人', 'Select assignees')} value={bulkAssignment.values} onChange={values => setBulkAssignment({ ...bulkAssignment, values })} disabled={action.pending}
        members={space.members ?? []} agents={bulkAssignment.mode === 'remove'
          ? snapshot.agents.filter(agent => agent.authorization.spaceId === space.id && !agent.authorization.archived)
          : taskAgentAssignees(snapshot, space.id)}
        crews={(snapshot.workspace.operations?.crews ?? []).filter(crew => crew.spaceId === space.id && !crew.archived && (bulkAssignment.mode === 'remove' || crew.canStart))} />
      {bulkAssignment.mode === 'replace' && selectedTasks.some(task => task.hasHiddenAssignees) && <p className="team-error" role="alert" data-feedback="error">{t('所选任务包含不可见处理人，无法替换；可以添加或移除可见处理人。', 'Selected tasks have hidden assignees. You can add or remove visible assignees, but cannot replace them.')}</p>}
      {action.error && <p className="team-error" role="alert" data-feedback="error">{action.error}</p>}
      <div className="team-actions"><Button type="button" variant="outline" onClick={() => setBulkAssignment(undefined)}>{t('取消', 'Cancel')}</Button><Button type="button" variant="primary" disabled={action.pending || (bulkAssignment.mode !== 'replace' && !bulkAssignment.values.length) || (bulkAssignment.mode === 'replace' && selectedTasks.some(task => task.hasHiddenAssignees))} onClick={() => {
        if (selectedTasks.length !== Object.keys(bulkAssignment.revisions).length || selectedTasks.some(task => bulkAssignment.revisions[task.id] !== task.updatedAt)) { setBulkError(t('所选任务已变更，请重新打开操作。', 'Selected tasks changed. Reopen the action.')); setBulkAssignment(undefined); return }
        const values = bulkAssignment.values.flatMap(value => { const [kind, id] = value.split(':'); return (kind === 'member' || kind === 'agent' || kind === 'crew') && id ? [{ kind, id } as TaskAssignee] : [] })
        const assignment = bulkAssignment.mode === 'replace' ? { mode: 'replace' as const, assignees: values } : { mode: 'modify' as const, ...(bulkAssignment.mode === 'add' ? { add: values } : { remove: values }) }
        const route = renderedViewRoute.current
        mutate({ type: 'task.bulkUpdate', ids: validSelection, patch: { assignment }, expectedUpdatedAt: bulkAssignment.revisions }, result => {
          if (renderedViewRoute.current !== route) return
          setBulkAssignment(undefined)
          setSelected([])
          showBulkResult(result.updated)
        })
      }}>{t('应用', 'Apply')}</Button></div></div>
    </Modal>}
    {bulkMove && canBulkMove && <BulkTaskMoveDialog api={api} snapshot={snapshot} ids={validSelection} close={() => setBulkMove(false)} moved={() => { setBulkMove(false); setSelected([]) }} />}
    {showTrash && canUseTrash && <TaskTrash api={api} spaces={spaces}
      tasks={(snapshot.workspace.trashedTasks ?? []).filter(task => !trashSpace || trashSpace.id === task.spaceId)}
      scopeName={trashSpace?.name} close={() => setShowTrash(false)} />}
    {creating && createTarget && (choosingCreateSpace
      ? <Modal title={t('选择任务空间', 'Select task space')} onClose={() => setCreating(null)} className="project-modal">
          <form className="team-form" onSubmit={event => {
            event.preventDefault()
            setCreateSpaceId(String(new FormData(event.currentTarget).get('space')))
            setChoosingCreateSpace(false)
          }}>
            <label>{t('空间', 'Space')}<Select name="space" defaultValue={createTarget.id}>{candidateSpaces.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></label>
            <div className="team-actions"><Button className="team-primary">{t('继续', 'Continue')}</Button></div>
          </form>
        </Modal>
      : <TaskForm key={createTarget.id} context={context} space={createTarget}
          dialogTitle={showFirstTask && emptyType && creating.typeId === emptyType.id ? t(`新建${emptyType.name}`, `New ${emptyType.name} task`) : undefined}
          preset={!space && creating.status ? { ...creating, typeId: statusType(createTarget.id, creating.status)?.id } : creating}
          close={() => { setCreating(null); setCreatingForEpic(false) }} saved={id => {
            if (creatingForEpic && createTarget.id !== space?.id && openEpicSpace) openEpicSpace(createTarget.id, id)
            else selectTask(id)
          }}
          spaceChoices={creatingForEpic && candidateSpaces.length > 1 ? candidateSpaces : undefined} onSpaceChange={(id, draft, hasSpaceChanges) => {
            if (id === createTarget.id) return
            if (hasSpaceChanges) setPendingCreateSpace({ id, draft })
            else switchEpicTaskSpace(id, draft)
          }}
          api={api} initialMode={createMode} onAgentDraft={draftTaskWithAgent && (page === 'tasks' || canCreateTriage) ? request => draftTaskWithAgent(createTarget.id, request) : undefined} />)}
    {creatingForEpic && creating && !createTarget && <Modal title={t('新建专项任务', 'New epic task')} className="project-modal" onClose={() => { setCreating(null); setCreatingForEpic(false); setPendingCreateSpace(undefined) }}>
      <p className="team-error" role="alert" data-feedback="error">当前空间已不属于此专项，或你已失去写入权限。关闭后可以重新选择空间。</p>
    </Modal>}
    {pendingCreateSpace && createTarget && <Modal title={t('切换任务空间', 'Change task space')} onClose={() => setPendingCreateSpace(undefined)} className="project-modal">
      <div className="team-form"><p>标题和描述将保留，任务属性与附件会按目标空间重新设置。</p><div className="team-actions">
        <Button type="button" variant="outline" onClick={() => setPendingCreateSpace(undefined)}>{t('取消', 'Cancel')}</Button>
        <Button type="button" variant="primary" disabled={!candidateSpaces.some(item => item.id === pendingCreateSpace.id)}
          onClick={() => switchEpicTaskSpace(pendingCreateSpace.id, pendingCreateSpace.draft)}>{t('切换空间', 'Change space')}</Button>
      </div></div>
    </Modal>}
    {defaultDialog && space && <Modal title={t('设为空间默认', 'Set as space default')} onClose={() => { if (!action.pending) setDefaultDialog(false) }} className="project-modal">
      <div className="team-form">
        <p>为「{space.name}」的普通任务页设置默认{taskLayouts[layout]}与显示选项。</p>
        <p className="team-muted">其他成员打开任务页时将看到这些设置。已保存视图保留各自的配置。</p>
        {flatListSaveUnavailable && <p className="team-muted">{flatListSaveMessage}</p>}
        {action.error && <p className="team-error" role="alert" data-feedback="error">{action.error}</p>}
        <div className="team-actions"><Button type="button" className="secondary-button" disabled={action.pending} onClick={() => setDefaultDialog(false)}>{t('取消', 'Cancel')}</Button>
          <Button type="button" className="team-primary" disabled={action.pending || flatListSaveUnavailable} onClick={persistDefault}>{t('保存空间默认', 'Save space defaults')}</Button></div>
      </div>
    </Modal>}
    {deletingView && space && <Modal title={t('删除已保存视图', 'Delete saved view')} onClose={() => { if (!action.pending) setDeletingView(undefined) }} className="project-modal">
      <form className="team-form" onSubmit={event => {
        event.preventDefault()
        if (!writable || !canManageTaskView(deletingView, actor, space.role)) return
        mutate({ type: 'taskView.delete', id: deletingView.id, ifRevision: deletingView.revision ?? 0 }, () => {
          setDeletingView(undefined)
          if (deletingView.id === viewId) selectView('')
        })
      }}>
        <p>删除「{deletingView.name}」视图会移除保存的筛选与显示配置。</p>
        {action.error && <p className="team-error" role="alert" data-feedback="error">{action.error}</p>}
        <div className="team-actions"><Button type="button" variant="outline" disabled={action.pending} onClick={() => setDeletingView(undefined)}>{t('取消', 'Cancel')}</Button>
          <Button type="submit" variant="destructive" disabled={action.pending}>{t('删除视图', 'Delete view')}</Button></div>
      </form>
    </Modal>}
  </section>
}

function SpaceFilter({ spaces, selected, select }: { spaces: Space[]; selected: string; select: (id: string) => void }) {
  const { t } = useUiLanguage()
  return <Select aria-label={t('空间筛选', 'Filter spaces')} value={selected} onChange={event => select(event.target.value)}>
    <option value="">{t('所有空间', 'All spaces')}</option>{spaces.map(space => <option key={space.id} value={space.id}>{space.name}</option>)}
  </Select>
}

function TaskPresentation({ layout, groups, onSort, onDisplayChange, ...props }: Parameters<typeof TaskBoard>[0] & {
  layout: TaskLayout
  groups: { id: string; label?: string; tasks: ProjectTask[]; groupId: string; preset: Partial<TaskInput> }[]
  onSort: (by: TaskSortBy) => void
  onDisplayChange: (display: TaskDisplaySettings) => void
}) {
  const { display, project, snapshot, selected, activeId, openTask, choose, chooseGroup, moveTask, busy } = props
  if (layout === 'gantt') return <TaskTimeline groups={groups} openTask={openTask} project={project}
    snapshot={snapshot} display={display} onDisplayChange={onDisplayChange} />
  if (layout === 'table') return <TaskTable groups={groups} properties={display.properties} project={project} snapshot={snapshot}
    openTask={openTask} choose={choose} chooseGroup={chooseGroup} selected={selected} activeId={activeId}
    sortBy={display.sortBy} sortDirection={display.sortDirection} onSort={onSort} busy={busy}
    onMove={moveTask ? (task, anchor, place) => moveTask(task, { anchor, place }) : undefined} />
  if (layout === 'board') return <TaskBoard {...props} />
  return <TaskList {...props} groups={groups} />
}

