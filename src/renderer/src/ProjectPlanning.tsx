import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import './iteration-settings.css'
import './estimate-settings.css'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui-kit/Table'
import { Switch } from './ui-kit/Switch'
import { Select } from './ui-kit/Select'
import { Button } from './ui-kit/Button'
import { SegmentedToggle } from './ui-kit/SegmentedToggle'
import { Combobox } from './ui-kit/Combobox'
import { Input } from './ui-kit/Input'
import { Checkbox } from './ui-kit/Checkbox'
import { RadioGroup, RadioGroupItem } from './ui-kit/RadioGroup'
import { Textarea } from './ui-kit/Textarea'
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from './ui-kit/Accordion'
import { useTaskStatusLanguage } from './task-status-language'
import { useUiLanguage } from './ui-language'
import { iterationScheduleLabel, iterationStatusLabel, planningPriorityLabel } from './planning-language'
import { DateField } from './ui-kit/DateField'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { Sortable, SortableItem, SortableItemHandle } from './ui-kit/Sortable'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Box, Boxes, ArrowDown, ArrowUp, CalendarCheck, CalendarRange, Circle, CircleCheck, CircleDashed, CircleDot, CircleHelp, CircleX, Globe2, Link2, Lock, Maximize2, Minimize2, MoreHorizontal, Pencil, Plus, Star, Trash2 } from './ui-kit/icons'
import { defaultTaskStatus, defaultTaskStatuses, enabledTaskTypes, estimateSchemeLabel, estimateSchemes, isIterationEnabled, isOpenIteration, iterationAutomationOptions, iterationScheduleFrom, isClosedTaskStatusGroup, taskFieldKinds, taskPriorityOptions, taskStatusDefinitionKey, taskStatusGroups, taskStatusLabel, taskStatusesForType, taskAssignees, taskAssigneeKey } from '../../shared/project'
import type { EstimateScheme, Epic, Iteration, ProjectCommand, ProjectTask, ProjectView, TaskInput, TaskPriority, TaskStatusGroup } from '../../shared/project'
import { LabelColor, TaskLabelScope, TaskLabelSettings } from './TaskLabelSettings'
import { TaskLabelPicker } from './TaskLabelPicker'
import { TaskRelationSettings } from './TaskRelationSettings'
import { TaskTypeSettings } from './TaskTypeSettings'
import type { TaskTypeTab } from './TaskTypeSettings'
import { TaskFieldSettingsDialog } from './TaskFieldSettingsDialog'
import type { Space } from '../../shared/workspace'
import { Modal } from './Modal'
import { IterationProgressChart } from './IterationProgressChart'
import { IterationEndDateDialog } from './IterationEndDateDialog'
import { IterationStartDialog } from './IterationStartDialog'
import { IterationTaskControls } from './IterationTaskControls'
import { IterationWorkspace } from './IterationWorkspace'
import { defaultIterationFilter, IterationFilter, matchIteration } from './IterationFilter'
import { EpicTaskLinkDialog } from './EpicTaskLinkDialog'
import { IterationScheduleMenu, iterationTaskCounts } from './IterationIndex'
import type { IterationAction } from './IterationIndex'
import { EpicTasks } from './EpicTasks'
import { useFavorites } from './favorites'
import { useWorkspaceAction } from './workspace-ui'
import { organizationStatusUsage } from './organization-status-usage'
import { formatEpicDeepLink, formatIterationDeepLink } from '../../shared/task-deep-link'
import { localDate } from '../../shared/local-date'
import { assigneeDisplayName, configFor, groupOf, spaceWritable } from './project-ui'
import type { ProjectMutation } from './project-ui'
import type { IterationView, PlanningTab, PlanningFilter } from './workspace-navigation'
import { Progress } from './ui-kit/Progress'
import './epic-overview.css'

type PlanningContext = {
  project: ProjectView; snapshot: Snapshot; pending: boolean; error: string; mutate: ProjectMutation
}
const epicPhaseNames = {
  backlog: ['待整理', 'Backlog'],
  planned: ['计划中', 'Planned'],
  active: ['进行中', 'In progress'],
  completed: ['已完成', 'Completed'],
  canceled: ['已取消', 'Canceled'],
} as const satisfies Record<Epic['status'], readonly [string, string]>
const epicStatusIcons = { backlog: CircleDashed, planned: Circle, active: CircleDot, completed: CircleCheck, canceled: CircleX }
const progressGroups = {
  assignee: ['处理人', 'Assignee'],
  label: ['标签', 'Labels'],
  iteration: ['迭代', 'Iteration'],
  priority: ['优先级', 'Priority'],
  epic: ['专项', 'Epic'],
  space: ['空间', 'Space'],
} as const
type ProgressGroup = keyof typeof progressGroups

function EpicStatusIcon({ status }: { status: Epic['status'] }) {
  const Icon = epicStatusIcons[status]
  return <Icon size={15} className="epic-status-icon" data-status={status} aria-hidden="true" />
}

export function ProjectPlanning({ api, mode, context, space, openTask, newTask, iterationId, onSelectIteration, iterationView, onIterationViewChange, iterationStatus, epicId, onSelectEpic, newEpicTask, openEpicSpace, planningTab, planningFilter, onPlanningTabChange, consumeEpicCreate }: {
  api: AssistantApi; mode: 'iterations' | 'epics'; context: PlanningContext; space: Space; openTask: (id: string) => void; newTask: (preset: Partial<TaskInput>) => void
  iterationId?: string; onSelectIteration?: (id: string | undefined, tab?: PlanningTab) => void
  iterationView?: IterationView; onIterationViewChange?: (view: IterationView) => void
  iterationStatus?: Iteration['status']
  consumeEpicCreate?: () => void
  epicId?: string; onSelectEpic?: (id: string | undefined) => void
  planningTab?: PlanningTab; planningFilter?: PlanningFilter; onPlanningTabChange?: (tab: PlanningTab, filter?: PlanningFilter) => void
  newEpicTask?: (epic: Epic) => void; openEpicSpace?: (spaceId: string) => void
}) {
  const { project, snapshot, mutate, pending, error } = context
  const { language, t } = useUiLanguage()
  const isIteration = mode === 'iterations'
  const isWritable = spaceWritable(space)
  const iterations = project.iterations.filter(item => item.spaceId === space.id)
  const iterationCounts = useMemo(() => isIteration ? iterationTaskCounts(project, space.id) : undefined, [isIteration, project, space.id])
  const epics = project.epics.filter(item => item.spaceId === space.id || item.additionalSpaceIds.includes(space.id))
  const items = isIteration ? iterations : epics
  const [focused, setFocused] = useState('')
  const [localIterationView, setLocalIterationView] = useState<IterationView>('list')
  const selectedId = isIteration && onSelectIteration ? iterationId : !isIteration && onSelectEpic ? epicId : focused
  const [detail, setDetail] = useState<{ id?: string; tab: 'summary' | 'tasks' | 'planning' }>({ tab: 'summary' })
  const requestedTab = onPlanningTabChange ? planningTab ?? 'summary' : detail.id === selectedId ? detail.tab : 'summary'
  function setTab(tab: PlanningTab, filter?: PlanningFilter) {
    if (onPlanningTabChange) onPlanningTabChange(tab, filter)
    else {
      setDetail({ id: selectedId, tab })
      setDistributionFilter(filter)
    }
  }
  const [phase, setPhase] = useState('')
  const [directoryFilter, setDirectoryFilter] = useState(() => defaultIterationFilter(iterationStatus))
  const [sidebarFilter, setSidebarFilter] = useState(() => defaultIterationFilter())
  const [iterationDialogId, setIterationDialogId] = useState<string>()
  const [group, setGroup] = useState<ProgressGroup>('assignee')
  const [filter, setDistributionFilter] = useState<{ id: string; group: ProgressGroup; key: string; name: string }>()
  const selectedFilter = onPlanningTabChange ? planningFilter : filter
  const distributionFilter = selectedFilter?.id === selectedId ? selectedFilter : undefined
  const [dialog, setDialog] = useState<Exclude<IterationAction, 'copy'> | 'create' | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [ownerId, setOwnerId] = useState('')
  const [spaces, setSpaces] = useState<string[]>([])
  const [addSpaceOpen, setAddSpaceOpen] = useState(false)
  const [epicLabelsOpen, setEpicLabelsOpen] = useState(false)
  const [epicFormSpaceQuery, setEpicFormSpaceQuery] = useState('')
  const [epicFormExpanded, setEpicFormExpanded] = useState(false)
  const [epicState, setEpicState] = useState<Epic['status']>('planned')
  const [epicBeingEdited, setEpicBeingEdited] = useState<Epic>()
  const [priority, setPriority] = useState<TaskPriority>('none')
  const [destination, setDestination] = useState('')
  const [nextName, setNextName] = useState('')
  const [nextDescription, setNextDescription] = useState('')
  const [nextStart, setNextStart] = useState('')
  const [nextEnd, setNextEnd] = useState('')
  const [taskToAdd, setTaskToAdd] = useState('')
  const [draggedTask, setDraggedTask] = useState('')
  const [favorites, toggleFavorite] = useFavorites(snapshot, 'iterations')
  const [epicFavorites, toggleEpicFavorite] = useFavorites(snapshot, 'epics')
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const copy = useWorkspaceAction()
  const [copiedIteration, setCopiedIteration] = useState('')
  const [iterationNotice, setIterationNotice] = useState<{ spaceId: string; name: string; action: 'start' | 'finish' | 'cancel'; showBacklog?: boolean }>()
  const [copiedEpic, setCopiedEpic] = useState('')
  const [linkEpicId, setLinkEpicId] = useState<string>()
  const [linkNotice, setLinkNotice] = useState<{ epicId: string; count: number }>()
  const [epicHelpOpen, setEpicHelpOpen] = useState(false)
  const linkTrigger = useRef<HTMLButtonElement>(null)
  const epicHelpTrigger = useRef<HTMLButtonElement>(null)
  const [deleteEpic, setDeleteEpic] = useState<{ id: string; name: string; revision: number }>()
  const epicListHeading = useRef<HTMLHeadingElement>(null)
  const menuTrigger = useRef<HTMLButtonElement>(null)
  const restoreMenuFocus = useRef(false)
  const iterationRowTrigger = useRef<HTMLButtonElement | null>(null)
  const epicRowTriggers = useRef(new Map<string, HTMLButtonElement>())
  const restoreEpicRow = useRef('')
  const item = items.find(item => item.id === selectedId)
  const iteration = isIteration ? iterations.find(candidate => candidate.id === selectedId) : undefined
  const dialogIteration = iterationDialogId ? iterations.find(candidate => candidate.id === iterationDialogId) : iteration
  const activeIteration = iterations.find(candidate => candidate.status === 'active' && candidate.id !== dialogIteration?.id)
  const epic = item && 'additionalSpaceIds' in item ? item : undefined
  const epicSpaceOptions = epic ? snapshot.workspace.spaces.filter(candidate => candidate.id !== epic.spaceId &&
    spaceWritable(candidate) && !epic.additionalSpaceIds.includes(candidate.id)) : []
  const tab = requestedTab === 'planning' && (!isWritable || !!iteration && !isOpenIteration(iteration)) ? 'summary' : requestedTab
  const EpicSurface = epic ? 'div' : Fragment
  const epicWritable = epic?.spaceId === space.id && isWritable
  const epicConfig = epic ? project.configs.find(config => config.spaceId === epic.spaceId) : undefined
  const iterationManagement = snapshot.workspace.supportsIterationManagement === true
  const supportsCancellation = snapshot.workspace.supportsIterationCancellation === true
  const supportsHistoryEditing = snapshot.workspace.supportsCompletedIterationMetadata === true
  const supportsPlannedReschedule = snapshot.workspace.supportsPlannedIterationReschedule === true
  const actorId = snapshot.account.current?.id
  const supportsUnscheduled = snapshot.workspace.supportsUnscheduledIterations === true
  const spaceConfig = configFor(project, space.id)
  const iterationDurationWeeks = spaceConfig.iterationDurationWeeks ?? 2
  const closedTaskPreset = iteration?.status === 'completed'
    ? enabledTaskTypes(spaceConfig).flatMap(type => {
      const status = taskStatusesForType(spaceConfig, type.id).find(status => status.group === 'done')
      return status ? [{ typeId: type.id, status: status.id }] : []
    })[0] : undefined
  const owner = space.members?.find(member => member.id === iteration?.ownerId)
  const activeDateMenu = iterationManagement && iteration?.status === 'active'
  const editingIteration = dialog === 'edit' ? dialogIteration : undefined
  const showScheduleFields = isIteration && (dialog === 'create' || dialog === 'schedule' ||
    editingIteration?.status === 'planned' && !supportsPlannedReschedule || editingIteration?.status === 'active' && !iterationManagement)
  const optionalDates = supportsUnscheduled && (dialog === 'create' || dialogIteration?.status === 'planned' && !dialogIteration.automatic)
  const optionalDateHint = t('日期可留空。排期时请填写完整的日期范围。', 'Leave both dates blank or provide a complete date range.')
  const writableSpaces = snapshot.workspace.spaces.filter(candidate => spaceWritable(candidate) && candidate.id !== space.id)
  const backlog = project.tasks.filter(task => !task.archived && task.deletedAt === undefined && task.spaceId === space.id && !task.iterationId)
  const planningTasks = backlog.filter(task => !isClosedTaskStatusGroup(groupOf(task, project)))
  const tasks = item ? project.tasks.filter(task => !task.archived && task.deletedAt === undefined &&
    (isIteration ? task.iterationId === item.id : task.epicId === item.id)) : planningTasks
  const done = tasks.filter(task => groupOf(task, project) === 'done').length
  const started = tasks.filter(task => ['doing', 'done'].includes(groupOf(task, project))).length
  const dialogTasks = dialogIteration?.id === iteration?.id ? tasks : project.tasks.filter(task => !task.archived && task.deletedAt === undefined &&
    task.iterationId === dialogIteration?.id && task.spaceId === space.id)
  const unfinished = dialogTasks.filter(task => !isClosedTaskStatusGroup(groupOf(task, project))).length
  const startScope = iteration?.startScope
  const scopeDelta = startScope !== undefined && Number.isSafeInteger(startScope) && startScope >= 0
    ? tasks.length - startScope : undefined
  const epicTaskSpaces = epic ? snapshot.workspace.spaces.filter(candidate => spaceWritable(candidate) &&
    (candidate.id === epic.spaceId || epic.additionalSpaceIds.includes(candidate.id))) : []
  const epicTaskSpaceIds = new Set(epicTaskSpaces.map(candidate => candidate.id))
  const epicCandidates = epic && linkEpicId === epic.id ? project.tasks.filter(task => !task.archived && task.deletedAt === undefined &&
    !task.epicId && epicTaskSpaceIds.has(task.spaceId)) : []
  const epicForm = !isIteration && (dialog === 'create' || dialog === 'edit')
  const epicFormSpaceMatches = epicForm ? writableSpaces.filter(space => `${space.name} ${space.key}`.toLocaleLowerCase()
    .includes(epicFormSpaceQuery.trim().toLocaleLowerCase())) : []
  const dismiss = () => {
    setDialog(null)
    setIterationDialogId(undefined)
    setDeleteEpic(undefined)
    setEpicBeingEdited(undefined)
    if (iterationRowTrigger.current) {
      const trigger = iterationRowTrigger.current
      iterationRowTrigger.current = null
      requestAnimationFrame(() => (trigger.isConnected ? trigger : menuTrigger.current)?.focus())
    }
    if (restoreEpicRow.current) { const id = restoreEpicRow.current; restoreEpicRow.current = ''; requestAnimationFrame(() => epicRowTriggers.current.get(id)?.focus()) }
    if (restoreMenuFocus.current) {
      restoreMenuFocus.current = false
      requestAnimationFrame(() => menuTrigger.current?.focus())
    }
  }
  const Icon = isIteration ? CalendarRange : Box
  const newItem = isIteration ? t('新建迭代', 'New iteration') : t('新建专项', 'New epic')
  const startIteration = t('启动迭代', 'Start iteration')
  const completeIteration = t('完成迭代', 'Complete iteration')
  const deleteItem = isIteration ? t('删除迭代', 'Delete iteration') : t('删除专项', 'Delete epic')
  const dateRange = (candidate: Iteration) => iterationScheduleLabel(candidate, language)
  const taskCount = (count: number) => t(`${count} 项任务`, `${count} ${count === 1 ? 'task' : 'tasks'}`)
  const epicStatusLabel = (status: Epic['status']) => t(epicPhaseNames[status][0], epicPhaseNames[status][1])
  const epicOptions = (Object.keys(epicPhaseNames) as Epic['status'][]).filter(id => snapshot.workspace.supportsEpicInlineStatus || !['backlog', 'canceled'].includes(id) || epic?.status === id)
  const epicOwnerName = (value: Epic) => value.ownerId
    ? snapshot.workspace.spaces.find(candidate => candidate.id === value.spaceId)?.members?.find(member => member.id === value.ownerId)?.name ?? t('成员不可见', 'Member unavailable')
    : t('未指定或不可见', 'Unassigned or unavailable')
  function visibleEpicSpaces(value: Epic) {
    return [value.spaceId, ...value.additionalSpaceIds].flatMap(id => {
      const target = snapshot.workspace.spaces.find(item => item.id === id && item.role)
      return target ? [target] : []
    })
  }
  const groupLabel = (id: ProgressGroup) => t(progressGroups[id][0], progressGroups[id][1])
  const filterLabel = distributionFilter && groupLabel(distributionFilter.group)
  const dialogHeading = dialog === 'finish' ? completeIteration : dialog === 'cancel' ? t('取消迭代', 'Cancel iteration') :
    dialog === 'delete' ? deleteItem : dialog === 'create' ? newItem : dialog === 'schedule' ? t('设置迭代起止日期', 'Set iteration date range') :
    isIteration ? t('编辑迭代', 'Edit iteration') : t('编辑专项', 'Edit epic')

  function switchItem(id: string, tab?: PlanningTab) {
    if (isIteration && onSelectIteration) onSelectIteration(id || undefined, tab)
    else if (!isIteration && onSelectEpic) onSelectEpic(id || undefined)
    else setFocused(id)
    setDetail({ id: id || undefined, tab: tab ?? 'summary' }); setTaskToAdd(''); setDistributionFilter(undefined); setAddSpaceOpen(false); setEpicLabelsOpen(false)
    setLinkEpicId(undefined)
    setLinkNotice(undefined)
  }

  function openEpicLinks(trigger: HTMLButtonElement) {
    if (!epic || !isWritable || pending) return
    linkTrigger.current = trigger
    setLinkNotice(undefined)
    setLinkEpicId(epic.id)
  }

  function closeEpicLinks() {
    setLinkEpicId(undefined)
    requestAnimationFrame(() => linkTrigger.current?.focus())
  }

  function createEpicTask() {
    if (!epic) return
    if (newEpicTask) newEpicTask(epic)
    else newTask({ epicId: epic.id })
  }

  function switchIterationWorkspace(view: IterationView) {
    if (onIterationViewChange) onIterationViewChange(view)
    else {
      setLocalIterationView(view)
      if (selectedId) switchItem('')
    }
  }

  function edit(existing: boolean, target = iteration) {
    setEpicBeingEdited(existing ? epic : undefined)
    const value = isIteration ? target : epic
    setName(existing ? value?.name ?? '' : '')
    setDescription(existing ? value?.description ?? '' : '')
    if (isIteration) {
      const schedule = existing && target ? target : supportsUnscheduled ? undefined : iterationScheduleFrom(localDate(Date.now()), iterationDurationWeeks)
      setStartDate(schedule?.startDate ?? '')
      setEndDate(schedule?.endDate ?? '')
    }
    setOwnerId(existing ? value?.ownerId ?? '' : space.members?.find(member => member.id === snapshot.account.current?.id)?.id ?? '')
    setPriority(existing && epic ? epic.priority : 'none')
    setEpicState(existing && epic ? epic.status : 'planned')
    setSpaces(existing && epic ? epic.additionalSpaceIds : [])
    setEpicFormExpanded(false)
    setEpicFormSpaceQuery('')
    setDialog(existing ? 'edit' : 'create')
  }

  useEffect(() => {
    if (!consumeEpicCreate || isIteration || !isWritable) return
    edit(false)
    consumeEpicCreate()
  }, [consumeEpicCreate, isIteration, isWritable])

  function finishIteration(target = iteration) {
    if (!target) return
    let schedule
    if (!supportsUnscheduled) {
      const start = new Date(`${target.endDate}T12:00:00`)
      start.setDate(start.getDate() + 1)
      schedule = iterationScheduleFrom(localDate(start.getTime()), iterationDurationWeeks)
    }
    setNextName('')
    setNextDescription('')
    setNextStart(schedule?.startDate ?? '')
    setNextEnd(schedule?.endDate ?? '')
    setDestination('__unplanned')
    setDialog('finish')
  }

  function openFromMenu(action: () => void) {
    restoreMenuFocus.current = true
    action()
  }

  function copyIteration(id = iteration?.id) {
    const organizationId = snapshot.workspace.organizationId
    if (!id || !organizationId || copy.pending) return
    setCopiedIteration('')
    void copy.run(async () => {
      await api.copyText(formatIterationDeepLink({ iterationId: id, organizationId }))
      setCopiedIteration(id)
    })
  }

  function copyEpic(value: Epic) {
    const organizationId = snapshot.workspace.organizationId
    if (!organizationId) return
    setCopiedEpic('')
    void copy.run(async () => { await api.copyText(formatEpicDeepLink({ epicId: value.id, organizationId })); setCopiedEpic(value.id) })
  }

  function openSchedule(target: Iteration) {
    setStartDate(target.startDate)
    setEndDate(target.endDate)
    setDialog('schedule')
  }

  function runIterationAction(id: string, action: IterationAction, trigger: HTMLButtonElement | null) {
    if (action === 'copy') { copyIteration(id); return }
    const target = iterations.find(value => value.id === id)
    if (!target) return
    iterationRowTrigger.current = trigger
    setIterationDialogId(id)
    if (action === 'edit') edit(true, target)
    else if (action === 'schedule') openSchedule(target)
    else if (action === 'finish') finishIteration(target)
    else setDialog(action)
  }

  useEffect(() => {
    if (iterationStatus) setDirectoryFilter(current => ({ ...current, statuses: [iterationStatus] }))
  }, [iterationStatus])

  const validDates = (start: string, end: string, optional: boolean) => {
    if (!start && !end) return optional
    return !!start && !!end && start <= end
  }
  const finishUnavailable = dialogIteration?.status !== 'active' || unfinished > 0 && (!destination || destination === '__new' &&
    (!nextName.trim() || !validDates(nextStart, nextEnd, supportsUnscheduled)))
  const saveUnavailable = !name.trim() || showScheduleFields && !validDates(startDate, endDate, optionalDates)
  const actionUnavailable = dialog === 'finish' ? finishUnavailable :
    dialog === 'delete' ? false : dialog === 'cancel' ? !dialogIteration || !isOpenIteration(dialogIteration) :
      dialog === 'schedule' ? dialogIteration?.status !== 'planned' || !validDates(startDate, endDate, optionalDates) : saveUnavailable

  function submit(event: FormEvent) {
    event.preventDefault()
    const iteration = dialogIteration
    if (dialog === 'schedule') {
      if (!iteration || actionUnavailable) return
      mutate({ type: 'iteration.reschedule', id: iteration.id, startDate, endDate }, dismiss)
      return
    }
    if (dialog === 'delete' && deleteEpic) {
      mutate({ type: 'epic.delete', id: deleteEpic.id, ifRevision: deleteEpic.revision }, () => {
        dismiss()
        if (epicFavorites.includes(deleteEpic.id)) toggleEpicFavorite(deleteEpic.id)
        if (selectedId === deleteEpic.id) switchItem('')
        requestAnimationFrame(() => epicListHeading.current?.focus())
      })
      return
    }
    if (dialog === 'delete' && iteration) {
      mutate({ type: 'iteration.delete', id: iteration.id }, () => { dismiss(); if (selectedId === iteration.id) switchItem('') })
      return
    }
    if (dialog === 'cancel' && iteration && !actionUnavailable) {
      mutate({ type: 'iteration.cancel', id: iteration.id }, () => {
        setIterationNotice({ spaceId: space.id, name: iteration.name, action: 'cancel', showBacklog: unfinished > 0 })
        dismiss()
      })
      return
    }
    if (dialog === 'finish') {
      if (!iteration || finishUnavailable) return
      mutate({ type: 'iteration.complete', id: iteration.id,
        ...(destination === '__new' && snapshot.workspace.supportsIterationCompleteCreate ? {newIteration: {name:nextName.trim(),description:nextDescription,startDate:nextStart,endDate:nextEnd}} :
          destination && destination !== '__unplanned' ? {moveTo:destination} : {}) }, () => {
        setIterationNotice({ spaceId: space.id, name: iteration.name, action: 'finish', showBacklog: unfinished > 0 && destination === '__unplanned' })
        dismiss()
      })
      return
    }
    if (saveUnavailable || dialog === 'edit' && !(isIteration ? editingIteration : epicBeingEdited)) return
    const base = { spaceId: space.id, name, description }
    const command: ProjectCommand = isIteration ? { type: 'iteration.save', ...base,
      ...(showScheduleFields || !supportsUnscheduled && editingIteration?.status !== 'completed' ? { startDate, endDate } : {}),
      id: editingIteration?.id,
      ownerId: iterationManagement && editingIteration?.status !== 'completed' && (!editingIteration || ownerId !== (editingIteration.ownerId ?? '')) ? ownerId || null : undefined } : {
      type: 'epic.save', ...base, id: epicBeingEdited?.id, status: epicState, priority,
      ownerId: snapshot.workspace.supportsEpicSaveOwner && (!epicBeingEdited || ownerId !== (epicBeingEdited.ownerId ?? '')) ? ownerId || null : undefined,
      ifRevision: epicBeingEdited && snapshot.workspace.supportsEpicInlineStatus ? epicBeingEdited.revision ?? 0 : undefined,
      additionalSpaceIds: epicBeingEdited && spaces.length === epicBeingEdited.additionalSpaceIds.length && spaces.every(id => epicBeingEdited.additionalSpaceIds.includes(id)) ? undefined : spaces,
    }
    mutate(command, result => {
      dismiss()
      if (result.id && (!isIteration || (dialog === 'create' && item))) switchItem(result.id, isIteration ? 'tasks' : undefined)
    })
  }

  function assignItem() {
    if (!iteration || !taskToAdd) return
    mutate({ type: 'task.update', id: taskToAdd, patch: { iterationId: iteration.id } }, () => setTaskToAdd(''))
  }

  function taskGroups(task: ProjectTask, selectedGroup: ProgressGroup): { key: string; name: string }[] {
    const taskSpace = snapshot.workspace.spaces.find(value => value.id === task.spaceId)
    const spaceName = taskSpace?.name ?? t('空间', 'Space')
    const spaceSuffix = epic?.additionalSpaceIds.length ? ` · ${spaceName}` : ''
    if (selectedGroup === 'label') {
      if (!task.labels.length) return [{ key: 'none', name: t('无标签', 'No labels') }]
      const labels = configFor(project, task.spaceId).labels
      return [...new Set(task.labels)].map(id => ({ key: `${task.spaceId}:${id}`, name: `${labels.find(label => label.id === id)?.name ?? t('未知标签', 'Unknown label')}${spaceSuffix}` }))
    }
    if (selectedGroup === 'iteration') {
      if (!task.iterationId) return [{ key: 'none', name: t('无迭代', 'No iteration') }]
      const iteration = project.iterations.find(value => value.id === task.iterationId)
      return [{ key: task.iterationId, name: `${iteration?.name ?? t('未知迭代', 'Unknown iteration')}${spaceSuffix}` }]
    }
    if (selectedGroup === 'assignee') {
      const assigned = taskAssignees(task)
      if (assigned.length) return assigned.map(assignee => ({ key: taskAssigneeKey(assignee), name: assigneeDisplayName(assignee, snapshot, language, task) }))
      return [{ key: task.hasHiddenAssignees ? 'hidden' : 'none', name: task.hasHiddenAssignees ? t('其他处理人', 'Other assignees') : t('未指派', 'Unassigned') }]
    }
    if (selectedGroup === 'space') return [{ key: task.spaceId, name: spaceName }]
    if (selectedGroup === 'epic') return [{ key: task.epicId ?? 'none', name: project.epics.find(value => value.id === task.epicId)?.name ?? t('无专项', 'No epic') }]
    return [{ key: task.priority, name: planningPriorityLabel(task.priority, language) }]
  }
  const progress = new Map<string, { name: string; tasks: ProjectTask[]; done: number }>()
  for (const task of tasks) for (const entry of taskGroups(task, group)) {
    const previous = progress.get(entry.key) ?? { name: entry.name, tasks: [], done: 0 }
    previous.tasks.push(task)
    if (groupOf(task, project) === 'done') previous.done++
    progress.set(entry.key, previous)
  }
  const visibleEpics = epics.filter(value => !phase || value.status === phase)
  const sidebarIterations = iterations.filter(value => matchIteration(value, sidebarFilter, actorId) && (!favoritesOnly || favorites.includes(value.id)))
  const visibleTasks = distributionFilter ? tasks.filter(task => taskGroups(task, distributionFilter.group).some(entry => entry.key === distributionFilter.key)) : tasks
  const filterName = distributionFilter && (visibleTasks[0] && taskGroups(visibleTasks[0], distributionFilter.group)
    .find(entry => entry.key === distributionFilter.key)?.name || distributionFilter.name)

  const currentIterationView = onIterationViewChange ? iterationView ?? 'list' : localIterationView
  const showBacklog = isIteration && !item && currentIterationView === 'backlog'
  const iterationWorkspace = isIteration && !item && !showBacklog
  const iterationFeedback = iterationNotice?.spaceId === space.id ? (
    iterationNotice.action === 'start'
      ? t(`已启动迭代「${iterationNotice.name}」`, `Started “${iterationNotice.name}”`)
      : iterationNotice.action === 'cancel' ? t(`已取消迭代「${iterationNotice.name}」`, `Canceled “${iterationNotice.name}”`)
        : t(`已完成迭代「${iterationNotice.name}」`, `Completed “${iterationNotice.name}”`)
  ) : ''
  return <div className={`project-planning${iterationWorkspace ? ' project-planning--workspace' : ''}${isIteration && !iterationWorkspace ? ' project-planning--iteration-detail' : ''}${isIteration ? '' : ' project-planning--epics'}`}>
    {iterationWorkspace ? <IterationWorkspace key={space.id} api={api} filter={directoryFilter} changeFilter={setDirectoryFilter}
      view={currentIterationView === 'planning' ? 'planning' : 'list'} setView={switchIterationWorkspace}
      iterations={iterations} tasks={planningTasks} project={project} snapshot={snapshot} space={space} favorites={favorites} toggleFavorite={toggleFavorite}
      error={error || copy.error} notice={iterations.some(value => value.id === copiedIteration) ? t('已复制迭代链接', 'Iteration link copied') : iterationFeedback} writable={isWritable} pending={pending} bulkSupported={snapshot.workspace.supportsBulkTaskIteration === true}
      viewUnplanned={iterationNotice?.spaceId === space.id && iterationNotice.showBacklog ? () => switchIterationWorkspace('backlog') : undefined}
      actionIteration={runIterationAction} management={iterationManagement}
      mutate={mutate} openTask={openTask} openIteration={switchItem} createIteration={() => edit(false)} createTask={id => newTask(id ? { iterationId: id } : {})} /> : <>
    {isIteration && <div className="project-planning-index">
      <div className="project-planning-controls">
        {isWritable && <Button type="button" className="team-primary" onClick={() => edit(false)}><Plus size={15} />{newItem}</Button>}
        <div className="team-inline iteration-sidebar-actions">
          <Button type="button" variant="outline" className="icon-button" aria-label={t('只看收藏', 'Show favorites only')} title={t('只看收藏', 'Show favorites only')} aria-pressed={favoritesOnly}
            onClick={() => setFavoritesOnly(previous => !previous)}><Star size={15} fill={favoritesOnly ? 'currentColor' : 'none'} /></Button>
          <IterationFilter value={sidebarFilter} change={setSidebarFilter} actorId={actorId} supportsCancellation={supportsCancellation} search />
        </div>
      </div>
      <Button type="button" className="project-plan-item" aria-current={showBacklog ? 'true' : undefined} aria-label={t('待规划任务', 'Unplanned tasks')}
        onDragOver={event => { if (draggedTask && isWritable) event.preventDefault() }} onDrop={event => { event.preventDefault(); if (draggedTask && isWritable) mutate({ type: 'task.update', id: draggedTask, patch: { iterationId: null } }); setDraggedTask('') }} onClick={() => switchIterationWorkspace('backlog')}>
        <span><CalendarRange size={16} /><strong>{t('待规划任务', 'Unplanned tasks')}</strong></span><small>{t(`${backlog.length} 项`, taskCount(backlog.length))}</small></Button>
      {sidebarIterations.map(candidate => {
        const count = iterationCounts?.get(candidate.id) ?? { done: 0, total: 0 }
        const responsible = space.members?.find(member => member.id === candidate.ownerId)
        return <Button type="button" className="project-plan-item iteration-sidebar-item" aria-current={item?.id === candidate.id ? 'true' : undefined}
          key={candidate.id} onDragOver={event => { if (draggedTask && isWritable && isOpenIteration(candidate)) event.preventDefault() }}
          onDrop={event => { event.preventDefault(); if (draggedTask && isWritable && isOpenIteration(candidate)) mutate({ type: 'task.update', id: draggedTask, patch: { iterationId: candidate.id } }); setDraggedTask('') }} onClick={() => switchItem(candidate.id, 'tasks')}>
          <span className="iteration-sidebar-title"><Icon size={15} aria-hidden="true" /><strong>{candidate.name}</strong>{favorites.includes(candidate.id) && <Star size={12} fill="currentColor" aria-label={t('已收藏', 'Favorited')} />}
            <small>{iterationStatusLabel(candidate.status, language)}</small></span>
          <span className="iteration-sidebar-metadata"><small>{dateRange(candidate)}</small>{responsible && <small title={responsible.name}>{responsible.name}</small>}</span>
          <span className="iteration-sidebar-progress" aria-hidden="true"><small>{count.total ? Math.round(count.done / count.total * 100) : 0}%</small>
            <Progress value={count.done} max={Math.max(count.total, 1)} /><small>{count.done}/{count.total}</small></span>
          <span className="project-accessible">{t(`已完成 ${count.done} 项，共 ${count.total} 项`, `${count.done} of ${count.total} tasks complete`)}</span>
        </Button>
      })}
      {!sidebarIterations.length && <p className="team-muted" role="status">{t('没有符合筛选条件的迭代。', 'No iterations match these filters.')}</p>}
    </div>}
    <div className="project-planning-detail">
      {error && !dialog && !addSpaceOpen && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      {isIteration && iterationFeedback && <div className="project-iteration-feedback"><span role="status"><CircleCheck size={15} aria-hidden="true" />{iterationFeedback}</span>
        {iterationNotice?.showBacklog && !showBacklog && <Button type="button" variant="outline" size="sm" onClick={() => switchIterationWorkspace('backlog')}>{t('查看待规划任务', 'View unplanned tasks')}</Button>}</div>}
      {showBacklog ? <section className="iteration-backlog" aria-label={t('待规划任务列表', 'Unplanned task list')}>
        <div className="project-heading-row"><div><h2>{t('待规划任务', 'Unplanned tasks')}</h2>
          <p className="team-muted">{t('尚未加入迭代的空间任务。', 'Space tasks without an iteration.')}</p></div>
          <div className="team-inline">
            <Button type="button" variant="outline" onClick={() => switchIterationWorkspace('list')}>{t('全部迭代', 'All iterations')}</Button>
            <Button type="button" variant="primary" onClick={() => switchIterationWorkspace('planning')}>{t('规划迭代', 'Plan iterations')}</Button>
          </div>
        </div>
        <IterationTaskControls key="backlog" tasks={backlog} contextTasks={backlog} project={project} snapshot={snapshot} spaceId={space.id}
          open={openTask} create={isWritable ? preset => newTask(preset) : undefined} unplanned />
      </section> : item ? <>
        <div className="project-heading-row project-planning-heading"><div><h2>{item.name}</h2>
          {iteration && <p className="team-muted">{iterationStatusLabel(iteration.status, language)} · {dateRange(iteration)}
            {iterationManagement && ` · ${t('负责人', 'Owner')} ${owner?.name ?? t('未指定', 'Unassigned')}`}</p>}</div>
          <div className="team-inline project-planning-actions">
            {iteration && <Button type="button" variant="outline" onClick={() => switchIterationWorkspace(currentIterationView)}>
              {currentIterationView === 'planning' ? t('返回迭代规划', 'Back to iteration planning') : currentIterationView === 'backlog'
                ? t('返回待规划任务', 'Back to unplanned tasks') : t('全部迭代', 'All iterations')}</Button>}
            {iteration && currentIterationView !== 'planning' && <Button type="button" variant="outline" onClick={() => switchIterationWorkspace('planning')}>
              {t('规划迭代', 'Plan iterations')}</Button>}
            {epic && <Button type="button" variant="outline" onClick={() => switchItem('')}>{t('全部专项', 'All epics')}</Button>}
            {epicWritable &&
              <Button type="button" className="secondary-button" onClick={() => edit(true)}>{t('编辑', 'Edit')}</Button>}
            {isWritable && iteration?.status === 'planned' && <Button type="button" className="team-primary" onClick={event => {
              iterationRowTrigger.current = event.currentTarget
              setDialog('start')
            }}>{startIteration}</Button>}
            {isWritable && iteration?.status === 'active' && <Button type="button" className="team-primary" onClick={() => finishIteration()}>{completeIteration}</Button>}
            {epic && <Button type="button" variant="outline" className="icon-button" aria-label={t('收藏专项', 'Favorite epic')} aria-pressed={epicFavorites.includes(epic.id)}
              onClick={() => toggleEpicFavorite(epic.id)}><Star size={16} fill={epicFavorites.includes(epic.id) ? 'currentColor' : 'none'} /></Button>}
            {epic && <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild><Button ref={menuTrigger} type="button" className="icon-button" variant="outline" aria-label={t('专项更多操作', 'More epic actions')}><MoreHorizontal size={17} /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" aria-label={t('专项更多操作', 'More epic actions')} onCloseAutoFocus={event => { if (restoreMenuFocus.current) event.preventDefault() }}>
                <DropdownMenuItem disabled={!snapshot.workspace.organizationId || copy.pending} onSelect={() => copyEpic(epic)}><Link2 size={15} />{t('复制链接', 'Copy link')}</DropdownMenuItem>
                {epicWritable && snapshot.workspace.supportsEpicDelete && <DropdownMenuItem disabled={pending} className="task-menu-danger" onSelect={() => openFromMenu(() => { setDeleteEpic({ id: epic.id, name: epic.name, revision: epic.revision ?? 0 }); setDialog('delete') })}><Trash2 size={15} />{deleteItem}</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>}
            {iteration && <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild><Button ref={menuTrigger} type="button" className="icon-button" variant="outline" aria-label={t('迭代更多操作', 'More iteration actions')} title={t('迭代更多操作', 'More iteration actions')}><MoreHorizontal size={17} /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" aria-label={t('迭代更多操作', 'More iteration actions')} className="iteration-action-menu" onCloseAutoFocus={event => { if (restoreMenuFocus.current) event.preventDefault() }}>
                {isWritable && (isOpenIteration(iteration) || iteration.status === 'completed' && supportsHistoryEditing) &&
                  <DropdownMenuItem disabled={pending} onSelect={() => openFromMenu(() => edit(true))}><Pencil size={15} />{t('编辑迭代名称和说明', 'Edit iteration name and description')}</DropdownMenuItem>}
                {isWritable && (activeDateMenu || iteration.status === 'planned' && supportsPlannedReschedule) &&
                  <IterationScheduleMenu active={activeDateMenu} pending={pending} open={() => openFromMenu(() => {
                    if (activeDateMenu) setDialog('endDate')
                    else openSchedule(iteration)
                  })} />}
                {isWritable && isOpenIteration(iteration) && <>
                  {iteration.status === 'active' && <DropdownMenuItem disabled={pending} onSelect={() => openFromMenu(finishIteration)}><CalendarCheck size={15} />{completeIteration}</DropdownMenuItem>}
                  {supportsCancellation && <DropdownMenuItem disabled={pending} onSelect={() => openFromMenu(() => setDialog('cancel'))}>{t('取消迭代', 'Cancel iteration')}</DropdownMenuItem>}
                  <DropdownMenuSeparator />
                </>}
                <DropdownMenuItem onSelect={() => toggleFavorite(iteration.id)}><Star size={15} fill={favorites.includes(iteration.id) ? 'currentColor' : 'none'} />{favorites.includes(iteration.id) ? t('取消收藏', 'Remove from favorites') : t('收藏', 'Add to favorites')}</DropdownMenuItem>
                <DropdownMenuItem disabled={!snapshot.workspace.organizationId || copy.pending} onSelect={() => copyIteration()}><Link2 size={15} />{t('复制链接', 'Copy link')}</DropdownMenuItem>
                {isWritable && iterationManagement && <><DropdownMenuSeparator /><DropdownMenuItem disabled={pending} className="task-menu-danger" onSelect={() => openFromMenu(() => setDialog('delete'))}><Trash2 size={15} />{deleteItem}</DropdownMenuItem></>}
              </DropdownMenuContent>
            </DropdownMenu>}
          </div>
        </div>
        {epic?.id === copiedEpic && <FeedbackNotice tone="success" message={t('已复制专项链接', 'Epic link copied')} />}
        {epic && copy.error && <p className="team-error" role="alert" data-feedback="error">{copy.error}</p>}
        {iteration?.id === copiedIteration && <FeedbackNotice tone="success" message={t('已复制迭代链接', 'Iteration link copied')} />}
        {iteration && copy.error && <p className="team-error" role="alert" data-feedback="error">{copy.error}</p>}
        <EpicSurface {...(epic ? { className: 'epic-view-toolbar' } : {})}>
          <SegmentedToggle
            size="sm"
            ariaLabel={isIteration ? t('迭代详情', 'Iteration details') : t('专项详情', 'Epic details')}
            value={tab}
            onValueChange={setTab}
            options={[
              { value: 'summary', label: t('概览', 'Overview') },
              { value: 'tasks', label: t('任务', 'Tasks'), badge: tasks.length },
              ...(isWritable && (epic || iteration && isOpenIteration(iteration))
                ? [{ value: 'planning' as const, label: t('规划', 'Planning') }]
                : []),
            ]}
          />
          {epic && isWritable && <div className="team-inline epic-task-shortcuts">
            <Button type="button" variant="outline" disabled={pending} onClick={event => openEpicLinks(event.currentTarget)}><Link2 size={14} aria-hidden="true" />{t('关联已有任务', 'Link existing tasks')}</Button>
            <Button type="button" variant="outline" onClick={createEpicTask}><Plus size={14} aria-hidden="true" />{t('新建任务', 'New task')}</Button>
          </div>}
        </EpicSurface>
        {epic && linkNotice?.epicId === epic.id && <FeedbackNotice tone="success" message={t(`已关联 ${linkNotice.count} 项任务`, `Linked ${taskCount(linkNotice.count)}`)} />}
        {tab === 'summary' ? <EpicSurface {...(epic ? { className: 'epic-overview-body' } : {})}>
          {epic && <div className="epic-metadata-controls">
            <label>{t('状态', 'Status')}<Select aria-label={t('专项状态', 'Epic status')} value={epic.status} disabled={!epicWritable || !snapshot.workspace.supportsEpicInlineStatus || pending}
              onChange={event => mutate({ type: 'epic.status', id: epic.id, status: event.target.value as Epic['status'], ifRevision: epic.revision ?? 0 })}>
              {epicOptions.map(id => <option key={id} value={id}><EpicStatusIcon status={id} />{epicStatusLabel(id)}</option>)}
            </Select></label>
            <label>{t('优先级', 'Priority')}<Select aria-label={t('专项优先级', 'Epic priority')} value={epic.priority} disabled={!epicWritable || !snapshot.workspace.supportsEpicPriority || pending}
              onChange={event => mutate({ type: 'epic.priority', id: epic.id, priority: event.target.value as TaskPriority, ifRevision: epic.revision ?? 0 })}>
              {taskPriorityOptions(snapshot.workspace.organizationTaskDefaults?.priorityLevels, epic.priority).map(([id]) => <option key={id} value={id}>{planningPriorityLabel(id, language)}</option>)}
            </Select></label>
            <label>{t('负责人', 'Owner')}<Select aria-label={t('专项负责人', 'Epic owner')} value={epic.ownerId ?? ''} disabled={!epicWritable || !snapshot.workspace.supportsEpicMetadata || pending} onChange={event => mutate({ type: 'epic.owner', id: epic.id, ownerId: event.target.value || null, ifRevision: epic.revision ?? 0 })}>
              <option value="">{t('未指定', 'Unassigned')}</option>{epic.ownerId && !space.members?.some(member => member.id === epic.ownerId) && <option value={epic.ownerId} disabled>{t('成员不可见', 'Member unavailable')}</option>}
              {space.members?.map(member => <option key={member.id} value={member.id}>{member.name}</option>)}
            </Select></label>
            <div><span>{t('创建时间', 'Created')}</span><strong>{epic.createdAt ? new Date(epic.createdAt).toLocaleString(language === 'en' ? 'en-US' : 'zh-CN') : t('未记录', 'Unrecorded')}</strong></div>
          </div>}
          {epic && <section className="epic-labels" aria-label={t('专项标签', 'Epic labels')}><span>{t('专项标签', 'Epic labels')}</span><div className="epic-label-items">
            {(epic.labelIds ?? []).map(id => { const label = epicConfig?.labels.find(value => value.id === id); return <span className="epic-label-chip" key={id}>{label?.color && <LabelColor color={label.color} />}{label?.name ?? t('标签不可见', 'Label unavailable')}</span> })}
            {epicWritable && snapshot.workspace.supportsEpicLabels && epicConfig && <Popover open={epicLabelsOpen} onOpenChange={setEpicLabelsOpen}>
              <PopoverTrigger asChild><Button type="button" variant="outline" size="sm" disabled={pending}><Plus size={14} />{t('添加标签', 'Add labels')}</Button></PopoverTrigger>
              <PopoverContent align="start" collisionPadding={10} aria-label={t('选择专项标签', 'Choose epic labels')} className="epic-label-popover"><TaskLabelPicker key={epic.id} menu config={epicConfig} value={epic.labelIds ?? []} disabled={pending} onChange={labelIds => mutate({ type: 'epic.labels', id: epic.id, labelIds, ifRevision: epic.revision ?? 0 })} /></PopoverContent>
            </Popover>}
            {!epic.labelIds?.length && !(epicWritable && snapshot.workspace.supportsEpicLabels && epicConfig) && <span className="team-muted">{t('无可见标签', 'No visible labels')}</span>}
          </div></section>}
          {iteration?.description && <p className="project-plan-description">{iteration.description}</p>}
          {epic && <div className="epic-overview-spaces" role="group" aria-label={t('参与空间', 'Participating spaces')}><span className="team-muted">{t('空间', 'Spaces')}</span>{visibleEpicSpaces(epic).map(target => {
            const Icon = target.visibility === 'private' ? Lock : Globe2
            return <Button type="button" variant="outline" size="sm" key={target.id} disabled={!openEpicSpace} onClick={() => openEpicSpace?.(target.id)}>
              <Icon size={14} aria-hidden="true" /><span title={target.name}>{target.name}</span><small>{target.key}</small>
            </Button>
          })}
            {epicWritable && <Combobox className="epic-add-space" label={t('添加专项空间', 'Add a space to this epic')} value="" open={addSpaceOpen}
              triggerVariant="ghost" triggerLabel={t('添加空间', 'Add space')} valueLeading={<Plus size={14} aria-hidden="true" />}
              searchPlaceholder={t('搜索空间名称或标识', 'Search by space name or identifier')}
              emptyText={epicSpaceOptions.length ? t('没有匹配的空间', 'No matching spaces') : t('没有可添加的空间', 'No spaces available to add')}
              onOpenChange={setAddSpaceOpen} closeOnSelect={false} optionsDisabled={pending}
              groups={[{ options: epicSpaceOptions.map(candidate => ({ value: candidate.id, label: candidate.name, description: candidate.key })) }]}
              onValueChange={spaceId => mutate({ type: 'epic.addSpace', id: epic.id, spaceId }, () => setAddSpaceOpen(false))}
              footer={error ? () => <p className="team-error epic-add-space-error" role="alert" data-feedback="error">{error}</p> : undefined} />}
          </div>}
          {iteration && <div className="project-metrics">
            <div><span>{t('任务范围', 'Scope')}</span><strong>{tasks.length}{!!scopeDelta && <small> · {t('启动后', 'Since start')} {scopeDelta > 0 ? '+' : ''}{scopeDelta}{t(' 项', '')}</small>}</strong></div>
            <div><span>{t('已开始', 'Started')}</span><strong>{started} <small>· {tasks.length ? Math.round(started / tasks.length * 100) : 0}%</small></strong></div>
            <div><span>{t('已完成', 'Completed')}</span><strong>{done} <small>· {tasks.length ? Math.round(done / tasks.length * 100) : 0}%</small></strong></div>
          </div>}
          {epic && <div className="team-inline epic-task-shortcuts epic-summary-tasks" aria-label={t('专项任务', 'Epic tasks')}>
            <span className="team-muted">{t('任务', 'Tasks')}</span><strong>{t(`${tasks.length} 项`, String(tasks.length))}</strong>
            {isWritable && <>
              <Button type="button" size="sm" variant="ghost" onClick={createEpicTask}><Plus size={14} aria-hidden="true" />{t('新建任务', 'New task')}</Button>
              <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={event => openEpicLinks(event.currentTarget)}><Link2 size={14} aria-hidden="true" />{t('关联已有任务', 'Link existing tasks')}</Button>
            </>}
          </div>}
          {epic ? <div className="epic-progress">
            <div><strong>{t('任务进度', 'Task progress')}</strong><span className="team-muted">{t(`已开始 ${started} 项`, `${taskCount(started)} started`)}</span></div>
            <progress aria-label={t('专项任务完成进度', 'Epic task completion')} max={Math.max(tasks.length, 1)} value={done} />
            <span>{done}/{tasks.length}</span>
          </div> : <div className="project-planning-progress">
            <span>{t('整体进度', 'Overall progress')}</span><Progress aria-label={t('整体进度', 'Overall progress')} max={Math.max(tasks.length, 1)} value={done} />
            <strong>{tasks.length ? Math.round(done / tasks.length * 100) : 0}%</strong>
          </div>}
          {iteration && <IterationProgressChart iteration={iteration} supported={snapshot.workspace.supportsIterationProgressHistory === true} />}
          <div className="project-heading-row"><h3>{t('任务分布', 'Task distribution')}</h3>
            <SegmentedToggle
              size="sm"
              ariaLabel={t('进度分组', 'Group progress by')}
              value={group}
              onValueChange={setGroup}
              options={(Object.keys(progressGroups) as ProgressGroup[])
                .filter(id => !iteration || id !== 'iteration')
                .map(id => ({ value: id, label: groupLabel(id) }))}
            />
          </div>
          {progress.size ? [...progress].map(([key, count]) => <Button type="button" key={key} className="project-breakdown-row project-distribution-button"
            aria-label={t(`查看${count.name}的 ${count.tasks.length} 项任务`, `View ${taskCount(count.tasks.length)} in ${count.name}`)} onClick={() => setTab('tasks', { id: item.id, group, key, name: count.name })}>
            <span>{count.name}</span><progress max={count.tasks.length} value={count.done} /><strong>{count.done}/{count.tasks.length}</strong></Button>) : <p className="team-muted">{t('暂无任务', 'No tasks yet')}</p>}
          {group === 'label' && <p className="team-muted">{t('一项任务可属于多个标签分组。', 'A task can appear in more than one label group.')}</p>}
          {epic && <section className="epic-description" aria-label={t('专项说明', 'Epic description')}>
            <h3>{t('说明', 'Description')}</h3>
            {epic.description ? <p className="project-plan-description">{epic.description}</p>
              : epicWritable ? <Button type="button" variant="ghost" onClick={() => edit(true)}>{t('添加说明', 'Add description')}</Button> : <p className="team-muted">{t('暂无说明', 'No description')}</p>}
          </section>}
        </EpicSurface> : tab === 'tasks' ? <>
          {distributionFilter && <div className="team-inline"><span>{t(`分组：${filterLabel} · ${filterName}（${visibleTasks.length}）`, `${filterLabel} · ${filterName} (${taskCount(visibleTasks.length)})`)}</span><Button type="button" className="secondary-button" onClick={() => setTab('tasks')}>{t('显示全部任务', 'Show all tasks')}</Button></div>}
          {iteration ? <IterationTaskControls key={iteration.id} tasks={visibleTasks} contextTasks={tasks} project={project} snapshot={snapshot} spaceId={space.id} open={openTask}
            onDrag={isWritable && isOpenIteration(iteration) ? setDraggedTask : undefined}
            create={isWritable && (isOpenIteration(iteration) || closedTaskPreset) ? preset => newTask({ ...preset, ...closedTaskPreset, iterationId: iteration.id }) : undefined} />
            : epic && <EpicTasks key={epic.id} api={api} tasks={visibleTasks} epic={epic} project={project} snapshot={snapshot} space={space} openTask={openTask}
              create={isWritable ? preset => newTask({ ...preset, epicId: epic.id }) : undefined} />}
        </> : <div className="project-planning-assign">
          {epic ? <Button type="button" variant="outline" disabled={pending} onClick={event => openEpicLinks(event.currentTarget)}>
            <Link2 size={15} aria-hidden="true" />{t('选择要关联的任务', 'Choose tasks to link')}
          </Button> : planningTasks.length ? <div className="team-inline">
            <Select aria-label={t('待加入任务', 'Task to add')} value={taskToAdd} onChange={event => setTaskToAdd(event.target.value)}><option value="">{t('选择已有任务', 'Choose an existing task')}</option>
              {planningTasks.map(task => <option key={task.id} value={task.id}>{task.key} · {task.title}</option>)}</Select>
            <Button type="button" className="team-primary" disabled={!taskToAdd || pending} onClick={assignItem}>{t('加入迭代', 'Add to iteration')}</Button>
          </div> : <p className="team-muted">{t('当前没有可加入的任务。', 'No tasks available to add.')}</p>}
          {iteration && <Button type="button" className="secondary-button" onClick={() => newTask({ iterationId: iteration.id })}><Plus size={15} />{t('新建任务', 'New task')}</Button>}
        </div>}
      </> : <section className="epic-index" aria-label={t('专项列表', 'Epic list')}>
            {!epics.length ? <div className="epic-empty-state">
              <div><span className="epic-empty-icon"><Boxes size={26} aria-hidden="true" /></span>
                <h2 ref={epicListHeading} tabIndex={-1}>{t('暂无专项', 'No epics yet')}</h2>
                <p className="team-muted">{t('把相关任务集中到一个专项，在概览查看整体进度和各组任务。', 'Group related tasks in an epic to track overall progress and task groups.')}</p>
                <div className="team-inline">
                  {isWritable && <Button type="button" variant="primary" onClick={() => edit(false)}><Plus size={15} aria-hidden="true" />{newItem}</Button>}
                  <Button ref={epicHelpTrigger} type="button" variant="outline" onClick={() => setEpicHelpOpen(true)}>{t('专项帮助', 'Epic help')}</Button>
                </div>
              </div>
            </div> : <>
            <div className="project-heading-row">
              <h2 ref={epicListHeading} tabIndex={-1}>{t(`共 ${epics.length} 项`, `${epics.length} ${epics.length === 1 ? 'epic' : 'epics'}`)}</h2>
              <div className="team-inline">
                <Select aria-label={t('专项状态筛选', 'Filter epics by status')} value={phase} onChange={event => setPhase(event.target.value)}>
                  <option value="">{t('所有状态', 'All statuses')}</option>
                  {epicOptions.map(id => <option key={id} value={id}>{epicStatusLabel(id)}</option>)}
                </Select>
                {isWritable && <Button type="button" className="team-primary" onClick={() => edit(false)}><Plus size={15} />{newItem}</Button>}
              </div>
            </div>
            {visibleEpics.length ? <Table aria-label={t('专项列表', 'Epic list')} wrapperProps={{ className: 'epic-table-wrap', tabIndex: 0, role: 'region', 'aria-label': t('专项表格区域', 'Scrollable epic list') }}>
              <TableHeader><TableRow>
                <TableHead>{t('名称', 'Name')}</TableHead><TableHead>{t('状态', 'Status')}</TableHead><TableHead>{t('优先级', 'Priority')}</TableHead><TableHead>{t('进度', 'Progress')}</TableHead>
                <TableHead>{t('负责人', 'Owner')}</TableHead><TableHead>{t('创建时间', 'Created')}</TableHead><TableHead><span className="epic-sr-only">{t('操作', 'Actions')}</span></TableHead>
              </TableRow></TableHeader>
              <TableBody>{visibleEpics.map(value => {
                const related = project.tasks.filter(task => !task.archived && task.deletedAt === undefined && task.epicId === value.id)
                const completed = related.filter(task => groupOf(task, project) === 'done').length
                const canManage = value.spaceId === space.id && isWritable
                return <TableRow key={value.id}>
                  <TableCell><div className="epic-table-identity"><Button type="button" variant="ghost" className="epic-table-name" onClick={() => switchItem(value.id)}>
                    <Box size={15} />{value.name}{epicFavorites.includes(value.id) && <Star size={13} fill="currentColor" aria-label={t('已收藏', 'Favorited')} />}
                  </Button>
                    <span className="epic-table-spaces" role="group" aria-label={t('参与空间', 'Participating spaces')}>
                      {visibleEpicSpaces(value).map(target => <small key={target.id} title={target.name}>{target.key}</small>)}
                    </span>
                  </div></TableCell>
                  <TableCell><span className="epic-table-state"><EpicStatusIcon status={value.status} />{epicStatusLabel(value.status)}</span></TableCell>
                  <TableCell>{planningPriorityLabel(value.priority, language)}</TableCell>
                  <TableCell>{completed}/{related.length}</TableCell>
                  <TableCell>{epicOwnerName(value)}</TableCell>
                  <TableCell>{value.createdAt ? <time dateTime={new Date(value.createdAt).toISOString()}>{language === 'en' ? new Date(value.createdAt).toLocaleDateString('en-US') : localDate(value.createdAt)}</time> : t('未记录', 'Unrecorded')}</TableCell>
                  <TableCell><DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild><Button ref={node => {
                      if (node) epicRowTriggers.current.set(value.id, node)
                      else epicRowTriggers.current.delete(value.id)
                    }} type="button" variant="ghost" size="sm" mode="icon" aria-label={t(`${value.name}的操作`, `Actions for ${value.name}`)}><MoreHorizontal size={16} /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end" onCloseAutoFocus={event => { if (restoreEpicRow.current) event.preventDefault() }}>
                      <DropdownMenuItem onSelect={() => switchItem(value.id)}>{t('查看专项', 'Open epic')}</DropdownMenuItem>
                      <DropdownMenuItem disabled={!snapshot.workspace.organizationId || copy.pending} onSelect={() => copyEpic(value)}>{t('复制链接', 'Copy link')}</DropdownMenuItem>
                      {canManage && snapshot.workspace.supportsEpicDelete && <DropdownMenuItem disabled={pending} className="task-menu-danger" onSelect={() => {
                        restoreEpicRow.current = value.id
                        setDeleteEpic({ id: value.id, name: value.name, revision: value.revision ?? 0 })
                        setDialog('delete')
                      }}>{deleteItem}</DropdownMenuItem>}
                    </DropdownMenuContent>
                  </DropdownMenu></TableCell>
                </TableRow>
              })}</TableBody>
            </Table> : <p className="project-empty">{t('没有符合状态筛选的专项。', 'No epics match this status.')}</p>}
            </>}
            {copiedEpic && <FeedbackNotice tone="success" message={t('已复制专项链接', 'Epic link copied')} />}{copy.error && <p className="team-error" role="alert" data-feedback="error">{copy.error}</p>}
          </section>}
    </div>
    </>}
    {epic && linkEpicId === epic.id && isWritable && <EpicTaskLinkDialog key={epic.id} api={api} epic={epic} project={project}
      candidates={epicCandidates} spaces={epicTaskSpaces} close={closeEpicLinks} linked={count => {
        setLinkNotice({ epicId: epic.id, count })
        closeEpicLinks()
      }} />}
    {epicHelpOpen && <Modal title={t('专项帮助', 'Epic help')} onClose={() => {
      setEpicHelpOpen(false)
      requestAnimationFrame(() => epicHelpTrigger.current?.focus())
    }}>
      <div className="team-form epic-help-content">
        <p>{t('专项用来组织共同目标下的任务，比如一次发布或跨团队改版。', 'Use an epic to organize tasks for a shared goal, such as a release or a redesign across teams.')}</p>
        <ul>
          <li>{t('新建专项时，可填写说明和优先级，并选择参与空间。', 'When creating an epic, add a description, set its priority, and choose the spaces involved.')}</li>
          <li>{t('从专项的「关联已有任务」中搜索并勾选任务，也可以直接新建任务。', 'Choose Link existing tasks to search for tasks or create a task directly from the epic.')}</li>
          <li>{t('在概览查看完成进度，点击处理人、标签或迭代分布可查看对应任务。', 'Check completion in Overview. Select an assignee, label, or iteration group to see its tasks.')}</li>
        </ul>
      </div>
    </Modal>}
    {dialog === 'endDate' && dialogIteration && <IterationEndDateDialog iteration={dialogIteration} iterations={iterations} today={new Date().toISOString().slice(0, 10)} pending={pending} error={error}
      close={dismiss} apply={endDate => mutate({ type: 'iteration.reschedule', id: dialogIteration.id, endDate }, dismiss)} />}
    {dialog === 'start' && <IterationStartDialog key={iterationDialogId ?? selectedId} api={api} iteration={dialogIteration}
      activeIteration={activeIteration} durationWeeks={iterationDurationWeeks} writable={isWritable} pending={pending} close={dismiss}
      started={started => { setIterationNotice({ spaceId: space.id, name: started.name, action: 'start' }); dismiss() }} />}
    {dialog && dialog !== 'endDate' && dialog !== 'start' && <Modal title={dialogHeading}
      onClose={dismiss} className={`team-dialog-wide project-modal${epicForm ? ' epic-edit-dialog' : ''}${epicForm && epicFormExpanded ? ' epic-edit-expanded' : ''}`}
      headingActions={epicForm && <Button type="button" mode="icon" size="sm" variant="ghost" aria-label={epicFormExpanded ? t('恢复专项编辑窗口', 'Restore epic editor size') : t('展开专项编辑窗口', 'Expand epic editor')}
        aria-pressed={epicFormExpanded} onClick={() => setEpicFormExpanded(previous => !previous)}>
        {epicFormExpanded ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
      </Button>}>
      <form className="team-form" onSubmit={submit}>
        {dialog === 'delete' ? <p>{t(`删除「${deleteEpic?.name ?? dialogIteration?.name ?? item?.name ?? ''}」后，相关任务将解除关联并保留原有状态。`, `Deleting “${deleteEpic?.name ?? dialogIteration?.name ?? item?.name ?? ''}” unlinks its tasks and preserves their statuses.`)}</p> :
          dialog === 'cancel' ? <><p>{t(`将「${dialogIteration?.name ?? ''}」标为已取消。已关闭任务保留在迭代里，未完成任务回到待规划列表。`,
            `Mark “${dialogIteration?.name ?? ''}” canceled. Closed tasks stay in the iteration and unfinished tasks return to the backlog.`)}</p>
            {configFor(project, space.id).iterationAutomation && <small>{t('本空间的自动加入规则会继续处理符合条件的待规划任务。', 'The space’s automation can still assign eligible backlog tasks.')}</small>}
          </> :
          dialog === 'finish' ? <>
          {unfinished === 0 && <p>{t('完成此迭代后，已关闭的任务会保留在其中。', 'Closed tasks will stay in this iteration after completion.')}</p>}
          <p className="iteration-start-summary"><strong>{dialogIteration?.name}</strong>{dialogIteration?.sequence !== undefined && ` (#${dialogIteration.sequence})`} · {taskCount(dialogTasks.length)}{dialogIteration && ` · ${dateRange(dialogIteration)}`}</p>
          {unfinished > 0 && <><p>{t(`完成前请选择 ${unfinished} 项未完成任务的去向。已归档和已关闭任务不会移动。`, `Choose where to move ${taskCount(unfinished)} that remain open and unarchived.`)}</p>
            <label>{t('未完成任务去向', 'Move unfinished tasks to')}<Select data-initial-focus aria-label={t('未完成任务去向', 'Move unfinished tasks to')} value={destination} onChange={event => setDestination(event.target.value)}><option value="">{t('选择去向', 'Choose a destination')}</option><option value="__unplanned">{t('待规划任务 / 无迭代', 'Unplanned tasks')}</option>
              {iterations.filter(item => item.status === 'planned' && item.id !== dialogIteration?.id).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              {snapshot.workspace.supportsIterationCompleteCreate && <option value="__new">{t('新建迭代', 'New iteration')}</option>}</Select></label>
            {destination === '__new' && <div className="team-form"><label>{t('新迭代名称', 'New iteration name')}<Input value={nextName} required maxLength={100} onChange={event => setNextName(event.target.value)} /></label>
              <label>{t('新迭代说明', 'New iteration description')}<Textarea value={nextDescription} maxLength={8000} rows={3} onChange={event => setNextDescription(event.target.value)} /></label>
              <div className="project-form-grid">
                <label>{t('开始日期', 'Start date')}<DateField aria-label={t('新迭代开始日期', 'New iteration start date')} required={!supportsUnscheduled} value={nextStart} max={nextEnd || undefined} onChange={event => setNextStart(event.target.value)} /></label>
                <label>{t('结束日期', 'End date')}<DateField aria-label={t('新迭代结束日期', 'New iteration end date')} required={!supportsUnscheduled} value={nextEnd} min={nextStart || undefined} onChange={event => setNextEnd(event.target.value)} /></label>
              </div>{supportsUnscheduled && <small>{optionalDateHint}</small>}</div>}
          </>}
        </> : <>
          {epicForm && <p className="epic-edit-space"><Box size={15} aria-hidden="true" /><span>{space.name}</span><small>{space.key}</small></p>}
          {dialog === 'schedule' ? <p className="iteration-start-summary"><strong>{dialogIteration?.name}</strong></p> :
            <label>{isIteration ? t('迭代名称', 'Iteration name') : t('专项名称', 'Epic name')}<Input data-initial-focus maxLength={100} required value={name} onChange={event => setName(event.target.value)} /></label>}
          {showScheduleFields && <><div className="project-form-grid">
            <label>{t('开始日期', 'Start date')}<DateField aria-label={t('迭代开始日期', 'Iteration start date')} required={!optionalDates} value={startDate} max={endDate || undefined} onChange={event => setStartDate(event.target.value)} /></label>
            <label>{t('结束日期', 'End date')}<DateField aria-label={t('迭代结束日期', 'Iteration end date')} required={!optionalDates} value={endDate} min={startDate || undefined} onChange={event => setEndDate(event.target.value)} /></label>
          </div>{optionalDates && <small>{optionalDateHint}</small>}</>}
          {isIteration && iterationManagement && dialog !== 'schedule' && editingIteration?.status !== 'completed' && <label>{t('负责人', 'Owner')}<Select aria-label={t('负责人', 'Owner')} value={ownerId} onChange={event => setOwnerId(event.target.value)}>
            <option value="">{t('未指定', 'Unassigned')}</option>
            {ownerId && !space.members?.some(member => member.id === ownerId) && <option value={ownerId}>{t('已离开空间的成员', 'Former space member')}</option>}
            {space.members?.map(member => <option key={member.id} value={member.id}>{member.name}</option>)}
          </Select></label>}
          {dialog !== 'schedule' && <label>{t('说明', 'Description')}<Textarea rows={4} maxLength={8000} value={description} onChange={event => setDescription(event.target.value)} /></label>}
          {epicForm && <div className="epic-edit-properties">
              <label>{t('状态', 'Status')}<Select aria-label={t('专项状态', 'Epic status')} value={epicState} onChange={event => setEpicState(event.target.value as Epic['status'])}>
                {epicOptions.map(id => <option key={id} value={id}>{epicStatusLabel(id)}</option>)}</Select></label>
              <label>{t('优先级', 'Priority')}<Select aria-label={t('专项优先级', 'Epic priority')} value={priority} onChange={event => setPriority(event.target.value as TaskPriority)}>
                {taskPriorityOptions(snapshot.workspace.organizationTaskDefaults?.priorityLevels, epic?.priority).map(([id]) => <option key={id} value={id}>{planningPriorityLabel(id, language)}</option>)}</Select></label>
              {snapshot.workspace.supportsEpicSaveOwner && <label>{t('负责人', 'Owner')}<Select aria-label={t('专项负责人', 'Epic owner')} value={ownerId} onChange={event => setOwnerId(event.target.value)}>
                <option value="">{t('未指定', 'Unassigned')}</option>
                {ownerId && !space.members?.some(member => member.id === ownerId) && <option value={ownerId} disabled>{t('成员不可见', 'Member unavailable')}</option>}
                {space.members?.map(member => <option key={member.id} value={member.id}>{member.name}</option>)}
              </Select></label>}
          </div>}
          {epicForm && (writableSpaces.length > 0 || spaces.length > 0) && <div className="epic-edit-spaces">
            <span className="team-muted">{t('其他空间', 'Additional spaces')}</span>
            {spaces.map(id => <span className="epic-label-chip" key={id}>{snapshot.workspace.spaces.find(candidate => candidate.id === id)?.name ?? t('空间不可见', 'Space unavailable')}</span>)}
            {writableSpaces.length > 0 && <Popover onOpenChange={open => { if (!open) setEpicFormSpaceQuery('') }}>
              <PopoverTrigger asChild><Button type="button" variant="outline" size="sm"><Plus size={14} aria-hidden="true" />{t('选择空间', 'Choose spaces')}</Button></PopoverTrigger>
              <PopoverContent align="start" aria-label={t('选择专项空间', 'Choose epic spaces')} className="epic-edit-space-picker">
                <Input type="search" aria-label={t('搜索空间', 'Search spaces')} placeholder={t('搜索空间名称或标识', 'Search by space name or identifier')} value={epicFormSpaceQuery}
                  onChange={event => setEpicFormSpaceQuery(event.target.value)} />
                {epicFormSpaceMatches.map(candidate => <label className="team-checkbox" key={candidate.id}>
                  <Checkbox size="sm" checked={spaces.includes(candidate.id)} onCheckedChange={checked =>
                    setSpaces(previous => checked === true ? [...previous, candidate.id] : previous.filter(id => id !== candidate.id))} />
                  <span>{candidate.name} <small>{candidate.key}</small></span>
                </label>)}
                {!epicFormSpaceMatches.length && <p className="team-muted">{t('没有匹配的空间。', 'No spaces match your search.')}</p>}
              </PopoverContent>
            </Popover>}
          </div>}
        </>}
        {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
        <div className="team-actions"><Button type="button" className="secondary-button" onClick={dismiss}>{t('取消', 'Cancel')}</Button>
          <Button type="submit" variant={dialog === 'delete' || dialog === 'cancel' ? 'destructive' : 'primary'} disabled={pending || actionUnavailable}>
            {dialog === 'cancel' ? t('确认取消', 'Confirm cancellation') : dialog === 'finish' || dialog === 'delete' ? dialogHeading : t('保存', 'Save')}</Button></div>
      </form>
    </Modal>}
  </div>
}

const configLabels = { statuses: '状态', types: '任务类型', fields: '自定义字段', labels: '标签', relationTypes: '关系类型' }

export function IterationSettings({ context, space }: { context: PlanningContext; space: Space }) {
  const { project, pending, error, mutate } = context
  const { language, t } = useUiLanguage()
  const config = configFor(project, space.id)
  const enabled = isIterationEnabled(project, space.id)
  const durationWeeks = config.iterationDurationWeeks ?? 2
  const writable = spaceWritable(space) && space.role === 'admin'
  const auto = config.iterationAutomation
  const today = localDate(Date.now())
  const nextCycleDate = auto && project.iterations.filter(item => item.spaceId === space.id && item.automatic && item.status === 'planned' && item.startDate > today)
    .map(item => item.startDate).sort()[0]
  const [enableMode, setEnableMode] = useState<'manual' | 'automatic'>()
  const [confirmMode, setConfirmMode] = useState<'manual' | 'automatic'>()
  const [showIterationHelp, setShowIterationHelp] = useState(false)
  const manualMode = t('手动模式', 'Manual')
  const automaticMode = t('自动周期模式', 'Automatic cycles')
  const manualDescription = t('由空间成员创建、启动和完成迭代。', 'Space members create, start, and complete iterations.')
  const enableLabel = t('启用迭代', 'Enable iterations')
  const modeLabel = t('迭代模式', 'Iteration mode')
  const helpTitle = t('迭代使用说明', 'Iteration help')
  const weekday = new Intl.DateTimeFormat(language, { weekday: 'short', timeZone: 'UTC' })
  const weekLabel = (weeks: number) => t(`${weeks} 周`, `${weeks} ${weeks === 1 ? 'week' : 'weeks'}`)
  const save = (nextEnabled: boolean, nextDuration: number, changes?: Partial<NonNullable<Extract<ProjectCommand, { type: 'project.iterationSettings' }>['automation']>>, saved?: () => void) => mutate({
    type: 'project.iterationSettings', spaceId: space.id, enabled: nextEnabled, durationWeeks: nextDuration,
    automation: changes ? { ...iterationAutomationOptions(config), enabled: !!auto, ...changes } : undefined,
  }, saved)
  return <div className="project-pad project-configuration iteration-settings-panel">
    {error && !enableMode && !confirmMode && <p className="project-error" role="alert" data-feedback="error">{error}</p>}
    <div className="team-card team-row"><div><strong>{enableLabel}</strong><small>{t('为此空间按时间分组规划任务。关闭后保留已有迭代。', 'Plan tasks in time periods. Disabling iterations preserves existing iterations.')}</small><Button type="button" variant="ghost" size="sm" className="iteration-settings-help" onClick={() => setShowIterationHelp(true)}><CircleHelp size={14} aria-hidden="true" />{helpTitle}</Button></div>
      <Switch aria-label={enableLabel} checked={enabled} disabled={!writable || pending} onCheckedChange={next => {
        if (next) setEnableMode(auto ? 'automatic' : 'manual')
        else save(false, durationWeeks)
      }} />
    </div>
    {enabled && <div className="team-form">
      <section className="iteration-settings-mode team-card" aria-label={t('迭代模式设置', 'Iteration mode settings')}>
        <strong>{modeLabel}</strong><p className="team-muted">{t('选择此空间如何规划和维护迭代。', 'Choose how this space plans and maintains iterations.')}</p>
        <RadioGroup aria-label={modeLabel} value={auto ? 'automatic' : 'manual'} disabled={!writable || pending} onValueChange={value => {
          const next = value === 'automatic' ? 'automatic' : 'manual'
          if ((auto ? 'automatic' : 'manual') !== next) setConfirmMode(next)
        }}>
          <label className="team-row team-card iteration-mode-choice"><RadioGroupItem value="manual" aria-label={manualMode} />
            <span><strong>{manualMode}</strong><small>{manualDescription}</small></span></label>
          <label className="team-row team-card iteration-mode-choice"><RadioGroupItem value="automatic" aria-label={automaticMode} />
            <span><strong>{automaticMode}</strong><small>{t('按计划创建和维护周期，并结转未完成任务。', 'Create iterations on a schedule and carry over unfinished tasks.')}</small></span></label>
        </RadioGroup>
      </section>
      <section className="team-card iteration-settings-cadence" aria-label={t('迭代周期设置', 'Iteration schedule')}>
        <label className="iteration-settings-row"><span>{t('默认迭代时长', 'Default iteration length')}</span><Select aria-label={t('默认迭代时长', 'Default iteration length')} value={durationWeeks} disabled={!writable || pending} onChange={event => save(enabled, Number(event.target.value), auto ? {} : undefined)}>
          {[1, 2, 3, 4, 5, 6, 7, 8].map(weeks => <option key={weeks} value={weeks}>{weekLabel(weeks)}</option>)}</Select></label>
        {auto ? <>
          <label className="iteration-settings-row"><span>{t('冷却时长', 'Time between iterations')}</span><Select aria-label={t('冷却时长', 'Time between iterations')} disabled={!writable || pending} value={auto.cooldownWeeks} onChange={event => save(enabled, durationWeeks, { cooldownWeeks: Number(event.target.value) })}>
            {[0,1,2,3,4,5,6,7,8].map(weeks => <option key={weeks} value={weeks}>{weekLabel(weeks)}</option>)}</Select></label>
          <label className="iteration-settings-row"><span>{t('迭代起始日', 'Start day')}{nextCycleDate && <small>{t(`下一次迭代开始于 ${nextCycleDate}`, `Next iteration starts ${nextCycleDate}`)}</small>}</span><Select aria-label={t('迭代起始日', 'Start day')} disabled={!writable || pending} value={auto.startWeekday} onChange={event => save(enabled, durationWeeks, { startWeekday: Number(event.target.value) })}>
            {[0,1,2,3,4,5,6].map(value => <option key={value} value={value}>{weekday.format(Date.UTC(2024, 0, 7 + value))}</option>)}</Select></label>
          <label className="iteration-settings-row"><span>{t('提前创建', 'Create in advance')}</span><Select aria-label={t('提前创建', 'Create in advance')} disabled={!writable || pending} value={auto.futureCount} onChange={event => save(enabled, durationWeeks, { futureCount: Number(event.target.value) })}>
            {[1,2,3,4,5,6,7,8].map(count => <option key={count} value={count}>{t(`${count} 个迭代`, `${count} ${count === 1 ? 'iteration' : 'iterations'}`)}</option>)}</Select></label>
        </> : <div className="iteration-settings-row"><span><strong>{t('手动迭代规划', 'Manual planning')}</strong><small>{manualDescription}{config.savedIterationAutomation ? t('已保存的自动周期设置会在下次开启时继续使用。', ' Saved cycle settings apply again when automatic cycles are enabled.') : t('自动周期当前不生效。', ' Automatic cycles are off.')}</small></span></div>}
      </section>
      {auto && <section className="iteration-automation-section" aria-label={t('迭代自动化', 'Iteration automation')}>
        <h3>{t('迭代自动化', 'Iteration automation')}</h3><p className="team-muted">{t('将符合条件且尚未加入迭代的任务自动加入当前迭代；没有进行中的迭代时加入下一个周期。', 'Add matching unscheduled tasks to the current iteration or the next one when no iteration is active.')}</p>
        <div className="team-card iteration-settings-rules">
          {([
            ['activeTasks', ['活跃任务与截止日期', 'Active tasks with a due date'], ['自动加入有截止日期的待开始或进行中任务', 'Add open tasks with a due date'], ['匹配有截止日期且处于待开始或进行中的任务。', 'Matches tasks that are ready to start or in progress and have a due date.']],
            ['doingTasks', ['进行中任务', 'In-progress tasks'], ['自动加入进行中任务', 'Add in-progress tasks'], ['匹配处于进行中的任务。', 'Matches tasks in progress.']],
            ['doneTasks', ['已完成任务', 'Completed tasks'], ['自动加入已完成任务', 'Add completed tasks'], ['匹配处于已完成状态的任务。', 'Matches completed tasks.']],
          ] as const).map(([key, title, label, description]) => <label className="iteration-settings-row" key={key}>
            <span><strong>{t(title[0], title[1])}</strong><small>{t(description[0], description[1])}</small></span>
            <Switch aria-label={t(label[0], label[1])} disabled={!writable || pending} checked={auto[key]} onCheckedChange={checked => save(enabled, durationWeeks, { [key]: checked })} />
          </label>)}
        </div>
        <p className="team-muted">{!context.snapshot.account.server ? t('CrewMesh 运行期间会在后台维护自动周期。', 'CrewMesh maintains cycles while it is running.')
          : context.snapshot.workspace.supportsSpaceCreateIterationMode ? t('团队服务运行时会在后台维护自动周期。', 'The team service maintains cycles while it is running.') : t('自动周期在空间数据刷新时维护。', 'Cycles update when the space refreshes.')}</p>
      </section>}
    </div>}
    {showIterationHelp && <Modal title={helpTitle} onClose={() => setShowIterationHelp(false)}>
      <div className="team-form">
        <p>{t('手动模式下，由空间成员创建、启动和完成迭代，按需要安排任务。', 'In Manual mode, space members create, start, and complete iterations and schedule tasks as needed.')}</p>
        <p>{t('自动周期模式按设置的时长和起始日创建迭代；冷却时长是周期之间的间隔。结束周期时，未完成任务会结转。', 'Automatic cycles follow the configured start day and length, with an optional gap between cycles. Unfinished tasks carry over when a cycle ends.')}</p>
        <p>{t('开启任务规则后，符合条件且尚未加入迭代的任务会加入当前迭代；没有进行中的迭代时加入下一个周期。', 'Rules can add matching unscheduled tasks to the active iteration or to the next scheduled iteration.')}</p>
        <p>{t('切换模式或关闭迭代会保留已有迭代和任务；切换回自动模式时会恢复已保存的自动周期设置。', 'Changing modes or turning off iterations preserves existing iterations and tasks. Automatic cycles reuse saved settings when re-enabled.')}</p>
        <div className="team-actions"><Button type="button" data-initial-focus onClick={() => setShowIterationHelp(false)}>{t('关闭', 'Close')}</Button></div>
      </div>
    </Modal>}
    {enableMode && <Modal title={t('选择迭代模式', 'Choose an iteration mode')} onClose={() => { if (!pending) setEnableMode(undefined) }}>
      <div className="team-form">
        <RadioGroup aria-label={modeLabel} value={enableMode} disabled={pending} onValueChange={value => setEnableMode(value as typeof enableMode)}>
          <label className="team-row team-card iteration-mode-choice"><RadioGroupItem value="manual" aria-label={manualMode} {...(enableMode === 'manual' ? { 'data-initial-focus': true } : {})} />
            <span><strong>{manualMode}</strong><small>{manualDescription}</small></span></label>
          <label className="team-row team-card iteration-mode-choice"><RadioGroupItem value="automatic" aria-label={automaticMode} {...(enableMode === 'automatic' ? { 'data-initial-focus': true } : {})} />
            <span><strong>{automaticMode}</strong><small>{t('按配置准备后续迭代，并在周期结束时结转未完成任务。', 'Schedule upcoming iterations and carry over unfinished tasks when a cycle ends.')}</small></span></label>
        </RadioGroup>
        {error && <p className="project-error" role="alert" data-feedback="error">{error}</p>}
        <div className="team-actions">
          <Button type="button" variant="outline" disabled={pending} onClick={() => setEnableMode(undefined)}>{t('取消', 'Cancel')}</Button>
          <Button type="button" variant="primary" disabled={!writable || pending} onClick={() =>
            save(true, durationWeeks, { enabled: enableMode === 'automatic' }, () => setEnableMode(undefined))}>{enableLabel}</Button>
        </div>
      </div>
    </Modal>}
    {confirmMode && <Modal title={confirmMode === 'manual' ? t('切换到手动模式？', 'Switch to Manual?') : t('切换到自动周期模式？', 'Switch to Automatic cycles?')} onClose={() => { if (!pending) setConfirmMode(undefined) }}>
      <div className="team-form">
        <p>{confirmMode === 'automatic' ? t('启用自动周期后，系统会按配置创建后续迭代，并在周期结束时结转未完成任务。', 'Future iterations will follow the schedule and carry over unfinished tasks.')
          : t('切回手动后，系统会停止维护周期。现有迭代和任务会保留。', 'Space members will manage cycles manually. Existing iterations and tasks are preserved.')}</p>
        {error && <p className="project-error" role="alert" data-feedback="error">{error}</p>}
        <div className="team-actions">
          <Button type="button" className="secondary-button" data-initial-focus disabled={pending} onClick={() => setConfirmMode(undefined)}>{t('取消', 'Cancel')}</Button>
          <Button type="button" className="team-primary" disabled={pending || !writable} onClick={() => {
            save(enabled, durationWeeks, { enabled: confirmMode === 'automatic' }, () => setConfirmMode(undefined))
          }}>{t('切换模式', 'Switch mode')}</Button>
        </div>
      </div>
    </Modal>}
  </div>
}
export function EstimateSettings({ context, space }: { context: PlanningContext; space: Space }) {
  const { project, pending, error, mutate } = context
  const { language, t } = useUiLanguage()
  const scheme = configFor(project, space.id).estimateScheme ?? 'off'
  const writable = spaceWritable(space) && space.role === 'admin'
  return <div className="project-pad project-configuration">
    <p className="team-muted">{t('更改或关闭刻度后，已有估点仍可查看。', 'Existing estimates stay visible when you change or turn off the scale.')}</p>
    {error && <p className="project-error" role="alert" data-feedback="error">{error}</p>}
    <div className="team-card estimate-settings-card"><div><strong>{t('估点刻度', 'Estimation scale')}</strong><p className="team-muted">{t('为此空间的新估点选择可用数值。', 'Sets the values available for new estimates in this space.')}</p></div>
      <Select aria-label={t('估点刻度', 'Estimation scale')} value={scheme} disabled={!writable || pending} onChange={event => mutate({ type: 'project.estimateSettings', spaceId: space.id, scheme: event.target.value as EstimateScheme })}>
        {(Object.keys(estimateSchemes) as EstimateScheme[]).map(id => <option key={id} value={id}>{estimateSchemeLabel(id, language)}</option>)}</Select></div>
  </div>
}

export type ConfigCategory = keyof typeof configLabels

const statusGroupDescriptions: Record<TaskStatusGroup, string> = {
  triage: '等待审核并确定后续处理方式。', backlog: '计划稍后处理的工作。', todo: '已准备好开始的工作。', doing: '团队正在推进的工作。',
  done: '已交付的工作。', canceled: '已停止的工作。', duplicate: '与已有任务重复的工作。',
}

export function ProjectSettings({ context, space, initialCategory, fixedCategory, organizationDefaults, initialTypeId, initialTypeTab, attachStatus, deleteStatus, openStatusUsage, chooseLabelScope }: {
  context: PlanningContext; space: Space; initialCategory?: ConfigCategory; fixedCategory?: boolean; organizationDefaults?: boolean; initialTypeId?: string; initialTypeTab?: TaskTypeTab; attachStatus?: (id: string, created: boolean, mode?: 'attach'|'detach'|'sync') => void; deleteStatus?: (id: string) => void; openStatusUsage?: (id: string) => void; chooseLabelScope?: (spaceId: string | null) => void
}) {
  const { project, snapshot, pending, error, mutate } = context
  const config = configFor(project, space.id)
  const [category, setCategory] = useState<ConfigCategory>(initialCategory ?? 'statuses')
  const [editing, setEditing] = useState<string | null>()
  const [statusTypeTarget, setStatusTypeTarget] = useState<string>()
  const statusCreated = useRef<((id: string) => void) | undefined>(undefined)
  const [fieldDialog, setFieldDialog] = useState<{ fieldId?: string; attachToTypeId?: string }>()
  const [name, setName] = useState('')
  const [statusEn, setStatusEn] = useState('')
  const [statusZh, setStatusZh] = useState('')
  const [statusDescription, setStatusDescription] = useState('')
  const [statusColor, setStatusColor] = useState('')
  const [statusCollapsed, setStatusCollapsed] = useState(false)
  const [statusBaseline, setStatusBaseline] = useState<{ key: string; revision: number }>()
  const transferStatusFocus = useRef(false)
  const locale = useTaskStatusLanguage()
  const [group, setGroup] = useState<TaskStatusGroup>('todo')
  const writable = spaceWritable(space) && space.role === 'admin'
  const supportsTypeManagement = snapshot.workspace.supportsTaskTypeManagement === true
  const supportsTypeWorkflow = snapshot.workspace.supportsTaskTypeFieldControls === true
  const supportsStatusDetails = snapshot.workspace.supportsTaskStatusDetails === true
  const supportsStatusOrdering = snapshot.workspace.supportsTaskStatusOrdering === true
  const automaticDefaultIds = new Set(config.types.map(type => defaultTaskStatus(config, type.id)?.id).filter((id): id is string => !!id))
  const statusGroups = (Object.entries(taskStatusGroups) as [TaskStatusGroup, string][]).filter(([id]) => supportsStatusDetails || String(id) !== 'duplicate')
  const currentStatus = config.statuses.find(value => value.id === editing)
  const statusStale = !!editing && (!currentStatus || !statusBaseline || statusBaseline.revision !== (currentStatus.revision ?? 0) || statusBaseline.key !== taskStatusDefinitionKey(currentStatus))
  function open(id: string | null, initialGroup?: TaskStatusGroup, attachToTypeId?: string) {
    const status = config.statuses.find(value => value.id === id)
    setEditing(id)
    setStatusBaseline(status && { key: taskStatusDefinitionKey(status), revision: status.revision ?? 0 })
    setStatusTypeTarget(attachToTypeId)
    setName(status?.name ?? '')
    setStatusEn(status?.translations?.en ?? '')
    setStatusZh(status?.translations?.['zh-CN'] ?? '')
    setStatusDescription(status?.description ?? '')
    setStatusColor(status?.color ?? '')
    setStatusCollapsed(status?.collapsedByDefault === true)
    setGroup(status?.group ?? initialGroup ?? 'todo')
  }

  function reorderStatus(group: TaskStatusGroup, expectedIds: string[], fromId: string, targetIndex: number) {
    const from = expectedIds.indexOf(fromId)
    if (!supportsStatusOrdering || !writable || pending || from < 0 || targetIndex < 0 || targetIndex >= expectedIds.length || from === targetIndex) return
    const orderedIds = [...expectedIds]
    orderedIds.splice(from, 1)
    orderedIds.splice(targetIndex, 0, fromId)
    mutate({ type: 'project.statusReorder', spaceId: space.id, group, expectedIds, orderedIds })
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if ((category !== 'statuses' && !statusTypeTarget) || pending || !writable || statusStale) return
    mutate({ type: 'project.status', spaceId: space.id, id: editing ?? undefined, name, group, attachToTypeId: statusTypeTarget,
      ...(editing && snapshot.workspace.supportsOrganizationStatusAttach ? { ifRevision: statusBaseline?.revision } : {}),
      ...(organizationDefaults && !editing && snapshot.workspace.supportsOrganizationStatusAttach ? { requiresTypeBinding: true as const } : {}),
      ...(snapshot.workspace.supportsTaskStatusCollapseDefaults ? { collapsedByDefault: statusCollapsed } : {}),
      ...(supportsStatusDetails ? { translations: { en: statusEn.trim(), 'zh-CN': statusZh.trim() }, description: statusDescription.trim(), color: statusColor.trim() } : {}),
    }, result => { if (result.id) { statusCreated.current?.(result.id); if (organizationDefaults && !editing) attachStatus?.(result.id, true) } closeStatus() })
  }

  function closeStatus() {
    setEditing(undefined)
    setStatusTypeTarget(undefined)
    statusCreated.current = undefined
  }

  return <div className="project-pad project-configuration">
    {!fixedCategory && (
      <SegmentedToggle
        size="sm"
        ariaLabel="任务设置分类"
        value={category}
        onValueChange={setCategory}
        options={(Object.entries(configLabels) as [ConfigCategory, string][]).map(([id, label]) => ({ value: id, label }))}
      />
    )}
    {category === 'fields' && writable && <div className="project-heading-row"><Button type="button" className="team-primary" onClick={() => setFieldDialog({})}><Plus size={15} />新增自定义字段</Button></div>}
    {category === 'statuses' && !supportsStatusOrdering && <p className="team-muted" data-feedback="warning">升级团队服务后可设置默认状态和调整组内顺序。</p>}
    {category === 'labels' ? <TaskLabelSettings config={config} project={project} writable={writable} pending={pending} error={error} mutate={mutate}
      supportsGroups={snapshot.workspace.supportsTaskLabelGroups === true} scopeControl={chooseLabelScope && <TaskLabelScope spaces={snapshot.workspace.spaces} selected={space.id} choose={chooseLabelScope} disabled={pending} />} /> : category === 'relationTypes' ? <TaskRelationSettings config={config}
      writable={writable} pending={pending} error={error} mutate={mutate} supportsManagement={snapshot.workspace.supportsTaskRelationManagement === true} />
      : category === 'statuses' ? <div className="project-status-groups">{statusGroups.map(([id, label]) => {
      const statuses = config.statuses.filter(status => status.group === id)
      const ids = statuses.map(item => item.id)
      return <section className="project-status-group" key={id} aria-label={`${label}状态`}>
        <div className="project-status-group-heading"><div><h3>{label}</h3>{organizationDefaults && <p>{statusGroupDescriptions[id]}</p>}</div>{writable && <Button type="button" className="secondary-button" onClick={() => open(null, id)}><Plus size={14} />添加状态</Button>}</div>
        {statuses.length ? <Sortable ids={ids} move={(from, to) => reorderStatus(id, ids, from, ids.indexOf(to))}>
          <ul className="project-config-list project-status-list">{statuses.map((status, index) => {
          const effectiveDefault = supportsStatusOrdering && (config.defaultStatusId === status.id || (!config.defaultStatusId && automaticDefaultIds.size === 1 && automaticDefaultIds.has(status.id)))
          const canMakeDefault = config.types.some(type => type.enabled !== false && taskStatusesForType(config, type.id).some(candidate => candidate.id === status.id))
          const custom = status.id !== 'duplicate' && !defaultTaskStatuses.some(item => item.id === status.id)
          const uses = organizationDefaults ? organizationStatusUsage(project, snapshot.workspace.spaces, status.id)
            : [{ space, types: config.types.filter(type => type.enabled !== false && taskStatusesForType(config, type.id).some(candidate => candidate.id === status.id)) }]
          const usedSpaces = new Set(uses.map(item => item.space.id))
          const typeCount = uses.reduce((total, item) => total + item.types.length, 0)
          const taskCount = project.tasks.filter(task => usedSpaces.has(task.spaceId) && task.status === status.id && !task.archived).length
          const statusName = taskStatusLabel(status, locale)
          return <SortableItem key={status.id} id={status.id} asChild disabled={!writable || !supportsStatusOrdering || pending || statuses.length < 2}><li>
            {writable && supportsStatusOrdering && <SortableItemHandle label={`调整状态顺序 ${statusName}`} />}
            <div className="project-status-info"><strong><span className="project-status-color" data-group={status.group} style={{ backgroundColor: status.color || 'var(--status-tone, #787d85)' }} aria-hidden="true" />{statusName}{effectiveDefault && <small className="project-status-default" title="默认状态仅对允许它的任务类型生效">默认{config.defaultStatusId ? '' : ' · 自动'}</small>}</strong>{status.description && <small>{status.description}</small>}
              <small className="project-status-usage">{taskCount} 个任务 <span aria-hidden="true">·</span> {openStatusUsage ? <Button type="button" mode="link" className="project-status-usage-link" aria-label={`查看使用${statusName}的任务类型（${typeCount}）`} onClick={() => openStatusUsage(status.id)}>{typeCount} 个任务类型</Button> : `${typeCount} 个任务类型`}</small>
            </div>
            {writable && (supportsStatusOrdering ? <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild><Button type="button" className="icon-button" aria-label={`${statusName}的操作`} disabled={pending}><MoreHorizontal size={17} /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" onCloseAutoFocus={event => { if (transferStatusFocus.current) event.preventDefault(); transferStatusFocus.current = false }}>
                <DropdownMenuItem onSelect={() => { transferStatusFocus.current = true; open(status.id) }}><Pencil size={14} />编辑</DropdownMenuItem>
                {organizationDefaults && custom && attachStatus && <>
                  <DropdownMenuItem onSelect={() => { transferStatusFocus.current = true; attachStatus(status.id, false) }}>添加到任务类型</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => { transferStatusFocus.current = true; attachStatus(status.id, false, 'detach') }}>移除类型绑定</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => { transferStatusFocus.current = true; attachStatus(status.id, false, 'sync') }}>同步到空间</DropdownMenuItem>
                </>}
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={pending || !canMakeDefault || config.defaultStatusId === status.id} onSelect={() => mutate({ type: 'project.statusDefault', spaceId: space.id, statusId: status.id })}>设为默认状态</DropdownMenuItem>
                {config.defaultStatusId === status.id && <DropdownMenuItem disabled={pending} onSelect={() => mutate({ type: 'project.statusDefault', spaceId: space.id, statusId: null })}>恢复自动选择</DropdownMenuItem>}
                <DropdownMenuItem disabled={pending || index === 0} onSelect={() => reorderStatus(id, ids, status.id, index - 1)}><ArrowUp size={14} />上移</DropdownMenuItem>
                <DropdownMenuItem disabled={pending || index === statuses.length - 1} onSelect={() => reorderStatus(id, ids, status.id, index + 1)}><ArrowDown size={14} />下移</DropdownMenuItem>
                {organizationDefaults && custom && deleteStatus && <><DropdownMenuSeparator /><DropdownMenuItem onSelect={() => { transferStatusFocus.current = true; deleteStatus(status.id) }}><Trash2 size={14} />移除状态</DropdownMenuItem></>}
              </DropdownMenuContent></DropdownMenu> : <Button type="button" className="secondary-button" onClick={() => open(status.id)}>编辑</Button>)}
          </li></SortableItem>
        })}</ul></Sortable> : <p className="project-status-empty">暂无状态</p>}
      </section>
    })}</div> : category === 'types' ? <TaskTypeSettings config={config} project={project} spaceId={space.id} writable={writable}
      pending={pending} error={error} mutate={mutate} supportsManagement={supportsTypeManagement} supportsWorkflow={supportsTypeWorkflow} supportsStatusOrdering={supportsStatusOrdering}
      initialTypeId={initialTypeId} initialTab={initialTypeTab}
      createField={supportsTypeManagement ? attachToTypeId => setFieldDialog({ attachToTypeId }) : undefined}
      openField={fieldId => { if (config.fields.some(field => field.id === fieldId && (!field.shared || organizationDefaults))) setFieldDialog({ fieldId }) }}
      createStatus={supportsTypeWorkflow ? (typeId, added) => { statusCreated.current = added; open(null, 'doing', typeId) } : undefined} />
    : <><ul className="project-config-list">{config.fields.map(item => <li key={item.id}>
      <div><strong>{item.name}</strong><small>{taskFieldKinds[item.kind]}{item.shared ? ' · 组织共享' : ''}</small>{item.description && <small>{item.description}</small>}</div>
      {writable && (!item.shared || organizationDefaults) && <Button type="button" className="secondary-button" onClick={() => setFieldDialog({ fieldId: item.id })}>编辑</Button>}
    </li>)}</ul>{!config.fields.length && <p className="project-empty">暂无自定义字段</p>}</>}
    {fieldDialog && <TaskFieldSettingsDialog field={config.fields.find(field => field.id === fieldDialog.fieldId)} attachToTypeId={fieldDialog.attachToTypeId}
      space={space} snapshot={snapshot} pending={pending} error={error} mutate={mutate} enhanced={supportsTypeManagement}
      sharedDefaults={organizationDefaults} close={() => setFieldDialog(undefined)} />}
    {editing !== undefined && (category === 'statuses' || statusTypeTarget) && <Modal title={`${editing ? '编辑' : '新增'}状态`} onClose={() => { if (!pending) closeStatus() }} className="team-dialog-wide project-modal project-status-dialog">
      <form className="team-form" onSubmit={submit}>
        <div className="project-status-form-fields">
          <label>默认名称<Input data-initial-focus maxLength={80} required value={name} onChange={event => setName(event.target.value)} /></label>
          {supportsStatusDetails ? <><Accordion type="single" collapsible className="project-status-languages"><AccordionItem value="languages"><AccordionTrigger><span><strong>多语言名称</strong><small>未设置的语言显示默认名称。</small></span></AccordionTrigger><AccordionContent><div className="project-status-language-fields"><label>English<Input maxLength={80} value={statusEn} onChange={event => setStatusEn(event.target.value)} placeholder="跟随默认名称" /></label><label>简体中文<Input maxLength={80} value={statusZh} onChange={event => setStatusZh(event.target.value)} placeholder="跟随默认名称" /></label></div></AccordionContent></AccordionItem></Accordion>
          <label>描述<Textarea maxLength={1000} rows={3} value={statusDescription} onChange={event => setStatusDescription(event.target.value)} placeholder="可选" /></label>
          <label>状态颜色<div className="project-status-color-field"><span className="project-status-color" data-group={group} style={{ backgroundColor: /^#[0-9a-fA-F]{6}$/.test(statusColor) ? statusColor : 'var(--status-tone, #787d85)' }} aria-hidden="true" /><Input aria-label="状态颜色" maxLength={7} value={statusColor} onChange={event => setStatusColor(event.target.value)} placeholder="#4cb782（可留空）" /></div></label>
          {statusColor && !/^#[0-9a-fA-F]{6}$/.test(statusColor) && <p className="team-error" role="alert" data-feedback="error">请输入 # 后跟 6 位十六进制颜色，或留空。</p>}</> : <p className="team-muted">升级团队服务后可设置多语言名称、描述和颜色。</p>}
          {snapshot.workspace.supportsTaskStatusCollapseDefaults && <label className="team-checkbox"><Switch size="sm" aria-label="列表默认折叠" checked={statusCollapsed} disabled={pending} onCheckedChange={setStatusCollapsed} />列表默认折叠</label>}
          <label>状态组<Select aria-label="状态组" value={group} onChange={event => setGroup(event.target.value as TaskStatusGroup)}>{statusGroups.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select></label>
        </div>
        {statusStale && <p className="team-error" role="alert" data-feedback="error">状态已更新，当前草稿未保存。重新载入会丢弃草稿。</p>}
        {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
        <div className="team-actions">{statusStale && editing && config.statuses.some(status => status.id === editing) && <Button type="button" variant="outline" disabled={pending} onClick={() => open(editing)}>重新载入</Button>}<Button type="button" className="secondary-button" disabled={pending} onClick={closeStatus}>取消</Button>
          <Button className="team-primary" disabled={pending || statusStale || !name.trim() || (supportsStatusDetails && !!statusColor && !/^#[0-9a-fA-F]{6}$/.test(statusColor))}>保存</Button></div>
      </form>
    </Modal>}
  </div>
}


