import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useUiLanguage } from './ui-language'
import { WorkspaceDrawer } from './WorkspaceDrawer'
import { useTaskStatusLanguage } from './task-status-language'
import { activeTaskFields, defaultTaskStatus, defaultTaskType, enabledTaskTypes, isClosedTaskStatusGroup, isSpaceModuleEnabled, taskStatusesForType, taskAssignees, taskAssigneeKey, taskRelationLabels } from '../../shared/project'
import { Select } from './ui-kit/Select'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui-kit/Collapsible'
import { Button } from './ui-kit/Button'
import { SegmentedToggle } from './ui-kit/SegmentedToggle'
import { Checkbox } from './ui-kit/Checkbox'
import { Input } from './ui-kit/Input'
import { Switch } from './ui-kit/Switch'
import { formatDateInput, parseDateInput } from '../../shared/local-date'
import { DateField } from './ui-kit/DateField'
import { Calendar } from './ui-kit/Calendar'
import { enUS, zhCN } from 'react-day-picker/locale'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Combobox } from './ui-kit/Combobox'
import { Textarea } from './ui-kit/Textarea'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { markdownTableComponents } from './ui-kit/MarkdownTable'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Archive, Bell, BellRing, Bot, CheckCircle2, ChevronDown, ChevronRight, Circle, CircleUserRound, Copy, ExternalLink, FileText, Forward, History, Link2, Maximize, MessageSquare, MessagesSquare, Minimize, MoreHorizontal, Pencil, Plus, Settings, Sparkles, Star, X } from './ui-kit/icons'
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { defaultRuntimeOptions } from '../../shared/assistant'
import type { Attachment, Conversation, RuntimeCatalog, RuntimeOptions } from '../../shared/assistant'
import { giteeUrl, gitCodeUrl, gongfengUrl } from '../../shared/gitlab'
import { estimateValues, maxTaskAttachments, taskPriorityLabel, taskPriorityOptions } from '../../shared/project'
import { iterationScheduleLabel, iterationStatusLabel } from './planning-language'
import type { ProjectCommand, ProjectTask, ProjectView, TaskAttachment, TaskAttachmentDraft, TaskComment, TaskField, TaskFieldValue, TaskInput, TaskAssignee, TaskPriority, TaskReferenceSource } from '../../shared/project'
import type { EstimateScheme } from '../../shared/project'
import type { Space } from '../../shared/workspace'
import { formatTaskDeepLink, parseTaskDeepLink } from '../../shared/task-deep-link'
import type { ForwardResource } from '../../shared/inbox'
import type { Chord, SendKey } from '../../shared/shortcuts'
import { Modal } from './Modal'
import { CreateAgentDialog } from './Agents'
import { AssigneePicker, MultipleAssigneePicker, taskAgentAssignees } from './AssigneePicker'
import { AgentIcon } from './AgentIdentity'
import { MarkdownEditor, remarkUnderline } from './MarkdownEditor'
import type { TaskReferenceCandidate } from './VisualMarkdownEditor'
import { ProjectSettings } from './ProjectPlanning'
import { ResourceForwardDialog } from './ResourceForwardDialog'
import { TaskAgentActions } from './TaskAgentActions'
import { TaskCodeLinks } from './TaskCodeLinks'
import { TaskComments } from './TaskComments'
import { TaskFieldInput } from './TaskFieldInput'
import { TaskDraftProperties } from './TaskDraftProperties'
import type { TaskDraftProperty } from './TaskDraftProperties'
import { TaskInlineField } from './TaskInlineField'
import { TaskStatusMark, TaskStatusPicker } from './TaskStatusPicker'
import { TaskLabelPicker } from './TaskLabelPicker'
import { TaskMoreMenu } from './TaskMoreMenu'
import { TaskRelationPicker } from './TaskRelationPicker'
import { TaskReferenceConfirmation, TaskRichTextField } from './TaskRichTextField'
import { TaskSnoozeMenu } from './TaskSnoozeMenu'
import { TaskTriageDuplicatePicker } from './TaskTriageDuplicatePicker'
import { TaskTypeIconMark } from './TaskTypeIconPicker'
import { TaskSubtasks } from './TaskSubtasks'
import { TaskAttachments } from './TaskAttachments'
import { LabelColor } from './TaskLabelSettings'
import { TaskTriageAcceptDialog } from './TaskTriageAcceptDialog'
import type { RunTask } from './TaskAgentActions'
import { assigneeName, configFor, groupOf, shortDateTime, spaceWritable, statusName, taskAgentIdentity, taskMemberFieldChoices } from './project-ui'
import type { ProjectMutation } from './project-ui'
import { useWorkspaceAction } from './workspace-ui'
import './project.css'
import './task-create.css'
import './task-detail-date.css'
import './task-detail-relations.css'

function TaskEstimateSelect({ label, value, scheme, disabled, onChange }: {
  label: string; value: string; scheme: EstimateScheme; disabled?: boolean; onChange: (value: string) => void
}) {
  const { t } = useUiLanguage()
  const allowed = estimateValues[scheme]
  const retained = value && !allowed.includes(Number(value))
  return <Select aria-label={label} value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
    <option value="">{t('未估点', 'Not estimated')}</option>
    {retained && <option value={value}>{t(`${value}（原刻度）`, `${value} (previous scale)`)}</option>}
    {allowed.map(option => <option key={option} value={option}>{option}</option>)}
  </Select>
}

function assigneeFromKey(key: string): TaskAssignee {
  const [kind, ...parts] = key.split(':')
  return { kind: kind as TaskAssignee['kind'], id: parts.join(':') }
}
function assigneeDelta(before: readonly TaskAssignee[], values: string[]) {
  const oldKeys = before.map(taskAssigneeKey)
  return { mode: 'modify' as const, add: values.filter(key => !oldKeys.includes(key)).map(assigneeFromKey), remove: before.filter(item => !values.includes(taskAssigneeKey(item))) }
}

type TaskContext = { snapshot: Snapshot; project: ProjectView; pending: boolean; error: string; mutate: ProjectMutation }

export function TaskForm({ context, space, task, preset, close, saved, api, initialMode = 'manual', onAgentDraft, onSubmitTask, allowAttachmentDraft = false, allowCreateAnother = !onSubmitTask, sourceDocumentTitle, dialogTitle, notice, submitLabel, relatedFrom, spaceChoices, onSpaceChange }: {
  context: TaskContext; space: Space; task?: ProjectTask; preset?: Partial<TaskInput>; close: () => void; saved: (id: string) => void
  spaceChoices?: Space[]; onSpaceChange?: (id: string, draft: Pick<TaskInput, 'title' | 'description'>, hasSpaceChanges: boolean) => void
  api?: AssistantApi; initialMode?: 'manual' | 'agent'
  onAgentDraft?: (request: { requirement: string; input: TaskInput; agentId?: string; runtime?: RuntimeOptions; autoCreate: boolean; attachmentIds: string[] }) => Promise<void>
  onSubmitTask?: (input: TaskInput, attachmentDraft?: TaskAttachmentDraft) => Promise<string>
  allowAttachmentDraft?: boolean
  allowCreateAnother?: boolean
  sourceDocumentTitle?: string; dialogTitle?: string; notice?: string; submitLabel?: string
  relatedFrom?: ProjectTask
}) {
  const { t, language } = useUiLanguage()
  const { snapshot, project, pending, error, mutate } = context
  const config = configFor(project, space.id)
  const [relationChoice, setRelationChoice] = useState(() => {
    const type = config.relationTypes.find(item => item.id === 'related') ?? config.relationTypes[0]
    return type ? `outgoing:${type.id}` : 'child'
  })
  const [relationVersion] = useState(relatedFrom?.updatedAt)
  const relationRequest = useRef<string | undefined>(undefined)
  const [title, setTitle] = useState(task?.title ?? preset?.title ?? '')
  const [description, setDescription] = useState(task?.description ?? preset?.description ?? '')
  const [expanded, setExpanded] = useState(false)
  const [initialProperties] = useState(() => [
    ...(task?.startDate || preset?.startDate ? ['startDate'] : []), ...(task?.dueDate || preset?.dueDate ? ['dueDate'] : []),
    ...(task?.estimate !== undefined || preset?.estimate != null ? ['estimate'] : []),
    ...Object.keys(task?.fields ?? preset?.fields ?? {}).map(id => `field:${id}`), ...(preset?.clearFieldIds ?? []).map(id => `field:${id}`),
  ])
  const [mode, setMode] = useState<'manual' | 'agent'>(() => !task && onAgentDraft && initialMode === 'agent' ? 'agent' : 'manual')
  const [requirement, setRequirement] = useState('')
  const agentPreferenceKey = snapshot.account.current?.id && snapshot.workspace.organizationId
    ? `crewmesh.taskDraftAgent.v1.${JSON.stringify([snapshot.account.server ?? '', snapshot.account.current.id, snapshot.workspace.organizationId, space.id])}`
    : undefined
  const [draftAgent, setDraftAgent] = useState(() => {
    try {
      const stored = agentPreferenceKey ? localStorage.getItem(agentPreferenceKey) : null
      return stored && snapshot.agents.some(agent => agent.id === stored && agent.authorization.spaceId === space.id && agent.authorization.canStart) ? stored : ''
    } catch { return '' }
  })
  const previousAgentPreferenceKey = useRef(agentPreferenceKey)
  const [modelId, setModelId] = useState('')
  const [catalog, setCatalog] = useState<RuntimeCatalog>()
  const [catalogError, setCatalogError] = useState('')
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [taskFiles, setTaskFiles] = useState<TaskAttachment[]>([])
  const [attachmentBusy, setAttachmentBusy] = useState(false)
  const [attachmentError, setAttachmentError] = useState('')
  const attachmentDraft = useRef({ id: crypto.randomUUID(), ids: [] as string[] })
  const attachmentMounted = useRef(true)
  const canAttachDraft = !!api && snapshot.workspace.supportsTaskAttachments === true && !task && (!onSubmitTask || allowAttachmentDraft)
  useEffect(() => {
    attachmentMounted.current = true
    return () => {
      attachmentMounted.current = false
      const { id, ids } = attachmentDraft.current
      if (api && ids.length) void api.workspaceCommand({ type: 'task.discardDraftAttachments', spaceId: space.id, draftId: id, ids }).catch(() => {})
    }
  }, [api, space.id])
  async function chooseDraftAttachments() {
    if (!api || attachmentBusy || pending || taskFiles.length >= maxTaskAttachments) return
    setAttachmentBusy(true); setAttachmentError('')
    try {
      const draftId = attachmentDraft.current.id
      const result = await api.chooseTaskAttachments({ kind: 'draft', spaceId: space.id, draftId }, maxTaskAttachments - taskFiles.length)
      if (!attachmentMounted.current) { if (result.attachments.length) await api.workspaceCommand({ type: 'task.discardDraftAttachments', spaceId: space.id, draftId, ids: result.attachments.map(file => file.id) }); return }
      attachmentDraft.current.ids.push(...result.attachments.map(file => file.id))
      setTaskFiles(previous => [...previous, ...result.attachments])
      if (result.errors.length) setAttachmentError(`部分附件未添加：${result.errors.join('；')}。请重试。`)
    } catch (reason) { setAttachmentError(`添加附件失败：${reason instanceof Error ? reason.message : String(reason)}。请重试。`) }
    finally { setAttachmentBusy(false) }
  }
  async function discardDraftFile(file: TaskAttachment) {
    if (!api || attachmentBusy || pending) return
    setAttachmentBusy(true); setAttachmentError('')
    try {
      await api.workspaceCommand({ type: 'task.discardDraftAttachments', spaceId: space.id, draftId: attachmentDraft.current.id, ids: [file.id] })
      attachmentDraft.current.ids = attachmentDraft.current.ids.filter(id => id !== file.id)
      setTaskFiles(previous => previous.filter(item => item.id !== file.id))
    } catch (reason) { setAttachmentError(`移除附件失败：${reason instanceof Error ? reason.message : String(reason)}。请重试。`) }
    finally { setAttachmentBusy(false) }
  }
  const [autoCreate, setAutoCreate] = useState(false)
  const [createAnother, setCreateAnother] = useState(false)
  const [createdAnother, setCreatedAnother] = useState('')
  const [iterationNotice, setIterationNotice] = useState('')
  const titleInput = useRef<HTMLInputElement>(null)
  const [localPending, setLocalPending] = useState(false)
  const focusNextTitle = useRef(false)
  const [localError, setLocalError] = useState('')
  const [propertyDialog, setPropertyDialog] = useState<'types' | 'agent'>()
  const [status, setStatus] = useState(task?.status ?? preset?.status)
  const suggestedType = defaultTaskType(config, preset?.status) ?? defaultTaskType(config)
  const [typeId, setTypeId] = useState(task?.typeId ?? preset?.typeId ?? suggestedType?.id ?? 'task')
  const [priority, setPriority] = useState<TaskPriority>(task?.priority ?? preset?.priority ?? snapshot.workspace.organizationTaskDefaults?.defaultPriority ?? 'none')
  const [estimate, setEstimate] = useState(task?.estimate === undefined && preset?.estimate == null ? '' : String(task?.estimate ?? preset?.estimate))
  const initialAssignee = task?.assignee ? `${task.assignee.kind}:${task.assignee.id}` : ''
  const [assignment, setAssignment] = useState(() => preset?.assignee && !task ? `${preset.assignee.kind}:${preset.assignee.id}` : initialAssignee)
  const multipleAssignments = snapshot.workspace.supportsMultipleTaskAssignees === true && config.allowMultipleAssignees === true
  const [assignmentValues, setAssignmentValues] = useState(() => task ? taskAssignees(task).map(taskAssigneeKey) : preset?.assignee ? [taskAssigneeKey(preset.assignee)] : [])
  const [startDate, setStartDate] = useState(task?.startDate ?? preset?.startDate ?? '')
  const [dueDate, setDueDate] = useState(task?.dueDate ?? preset?.dueDate ?? '')
  const [iterationId, setIterationId] = useState(task?.iterationId ?? preset?.iterationId ?? '')
  const [epicId, setEpicId] = useState(task?.epicId ?? preset?.epicId ?? '')
  const [labels, setLabels] = useState(task?.labels ?? (preset?.labels ?? []))
  const [fields, setFields] = useState<Record<string, TaskFieldValue | undefined>>(() => task?.fields ?? {
    ...preset?.fields, ...Object.fromEntries((preset?.clearFieldIds ?? []).map(id => [id, undefined])),
  })
  const [fieldsEdited, setFieldsEdited] = useState(!!preset?.fields)
  const [savedVersion, setSavedVersion] = useState(task?.updatedAt)
  useEffect(() => {
    if (!pending && !localPending && focusNextTitle.current) {
      focusNextTitle.current = false
      titleInput.current?.focus()
    }
  }, [pending, localPending, createdAnother])
  const [selectionTitle, setSelectionTitle] = useState<string>()
  const [selectedReference, setSelectedReference] = useState<{ source: TaskReferenceSource; candidate: TaskReferenceCandidate }>()
  const [createdSubtask, setCreatedSubtask] = useState('')
  const selectableTypes = enabledTaskTypes(config).filter(item => taskStatusesForType(config, item.id).length > 0)
  const type = config.types.find(item => item.id === typeId && (item.id === task?.typeId || selectableTypes.includes(item))) ?? suggestedType ?? config.types[0]
  const statuses = taskStatusesForType(config, type.id)
  const selectedStatus = statuses.find(item => item.id === status)
  const currentStatus = selectedStatus ?? defaultTaskStatus(config, type.id)
  const allowPast = !!currentStatus && isClosedTaskStatusGroup(currentStatus.group)
  const visibleFields = activeTaskFields(config, type.id)
  const activeFieldIds = new Set(visibleFields.map(field => field.id))
  const originalActiveFields = new Set(task && activeTaskFields(config, task.typeId).map(field => field.id))
  const referenceSupported = !!task && snapshot.workspace.supportsTaskSelectionSubtask === true
  const supportsCreateFieldClear = snapshot.workspace.supportsTaskTypeFieldControls === true
  const activeAgents = snapshot.agents.filter(agent => agent.authorization.spaceId === space.id && agent.authorization.canStart)
  const assignableAgents = taskAgentAssignees(snapshot, space.id, mode !== 'agent')
  const assignableCrews = (snapshot.workspace.operations?.crews ?? []).filter(crew => crew.spaceId === space.id && !crew.archived && crew.canStart)
  const fieldChoices = taskMemberFieldChoices(snapshot, space.id)
  const iterationsEnabled = isSpaceModuleEnabled(project, space.id, 'iterations')
  const epicsEnabled = isSpaceModuleEnabled(project, space.id, 'epics')
  const iterations = project.iterations.filter(iteration => iteration.spaceId === space.id &&
    (iterationsEnabled || iteration.id === (task?.iterationId ?? preset?.iterationId)) &&
    (iteration.id === task?.iterationId || (iteration.status !== 'canceled' && (allowPast || iteration.status !== 'completed'))))
  const invalidIteration = iterationId !== '' && iterationId !== task?.iterationId && !iterations.some(iteration => iteration.id === iterationId)
  const completedDraftIteration = invalidIteration && project.iterations.some(iteration => iteration.id === iterationId && iteration.status === 'completed')
  const selectedIterationId = invalidIteration ? '' : iterationId
  useEffect(() => {
    if (!invalidIteration) return
    setIterationId('')
    setIterationNotice(completedDraftIteration ? '已清除已完成迭代，请根据需要重新选择。' : '已清除不可用的迭代，请根据需要重新选择。')
  }, [invalidIteration, completedDraftIteration])
  const epics = project.epics.filter(epic => (epic.spaceId === space.id || epic.additionalSpaceIds.includes(space.id))
    && (epicsEnabled || epic.id === (task?.epicId ?? preset?.epicId)))
  const parent = preset?.parentId && project.tasks.find(item => item.id === preset.parentId)
  const agentRuntime = activeAgents.find(agent => agent.id === draftAgent)?.runtime
  useEffect(() => {
    if (previousAgentPreferenceKey.current !== agentPreferenceKey) {
      previousAgentPreferenceKey.current = agentPreferenceKey
      let stored: string | null = null
      try { stored = agentPreferenceKey ? localStorage.getItem(agentPreferenceKey) : null } catch { /* Storage is optional. */ }
      setDraftAgent(stored && activeAgents.some(agent => agent.id === stored) ? stored : '')
      setModelId('')
      return
    }
    if (draftAgent && !activeAgents.some(agent => agent.id === draftAgent)) {
      setDraftAgent('')
      setModelId('')
      try { if (agentPreferenceKey) localStorage.removeItem(agentPreferenceKey) } catch { /* Storage is optional. */ }
    }
  }, [draftAgent, activeAgents, agentPreferenceKey])
  function chooseDraftAgent(value: string) {
    setDraftAgent(value)
    setModelId('')
    try {
      if (agentPreferenceKey) {
        if (value) localStorage.setItem(agentPreferenceKey, value)
        else localStorage.removeItem(agentPreferenceKey)
      }
    } catch { /* Storage is optional. */ }
  }
  useEffect(() => {
    if (!api || mode !== 'agent') return
    let active = true
    setCatalog(undefined); setCatalogError('')
    void api.runtimeCatalog({ workspaceMode: 'temporary' }).then(result => {
      if (active) { setCatalog(result); if (result.modelError) setCatalogError(result.modelError) }
    }).catch(reason => { if (active) setCatalogError(reason instanceof Error ? reason.message : String(reason)) })
    return () => { active = false }
  }, [api, mode])
  const createSubtask = task ? (text: string) => {
    setSelectedReference(undefined)
    setSelectionTitle(text.trim().slice(0, 200))
    setCreatedSubtask('')
    setLocalError('')
  } : undefined

  function selectReference(source: TaskReferenceSource, candidate: TaskReferenceCandidate) {
    setSelectedReference({ source, candidate })
    setSelectionTitle(candidate.text.trim().slice(0, 200))
    setCreatedSubtask('')
    setLocalError('')
  }

  function saveSelectedSubtask() {
    if (pending || !task || !selectionTitle?.trim()) return
    const title = selectionTitle.trim()
    if (selectedReference && savedVersion !== undefined) {
      const { source, candidate } = selectedReference
      const current = source.kind === 'description' ? description : String(fields[source.fieldId] ?? '')
      if (current !== candidate.original) {
        setLocalError('文本已有更改，请重新选择文字。')
        return
      }
      mutate({ type: 'task.createFromSelection', id: task.id, ifUpdatedAt: savedVersion, source, content: candidate.content, title, requestId: candidate.requestId },
        ({ taskReference }) => {
          if (!taskReference) return
          if (source.kind === 'description') setDescription(taskReference.content)
          else {
            setFields(previous => ({ ...previous, [source.fieldId]: taskReference.content }))
            setFieldsEdited(true)
          }
          setSavedVersion(taskReference.parentUpdatedAt)
          setCreatedSubtask(`已创建子任务「${title}」并保存引用。`)
          setSelectionTitle(undefined)
          setSelectedReference(undefined)
        })
      return
    }
    mutate({ type: 'task.create', spaceId: space.id, input: {
      title, description: '', parentId: task.id, epicId: task.epicId, iterationId: task.iterationId,
    } }, () => { setCreatedSubtask(`已创建子任务「${title}」。`); setSelectionTitle(undefined) })
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (pending || localPending || attachmentBusy || !currentStatus) return
    setLocalError('')
    const [kind, id] = assignment.split(':')
    const stagedAttachments = canAttachDraft && taskFiles.length ? { draftId: attachmentDraft.current.id, ids: taskFiles.map(file => file.id) } : undefined
    const fieldEntries = Object.entries(fields).filter(([id]) => activeFieldIds.has(id))
    const clearFieldIds = !task && supportsCreateFieldClear ? fieldEntries.filter(([, value]) => value === undefined || Array.isArray(value) && !value.length).map(([id]) => id) : []
    const changedAssignments = task ? assigneeDelta(taskAssignees(task), assignmentValues) : undefined
    const input: TaskInput = {
      title, description, status: mode === 'agent' ? currentStatus.id : selectedStatus?.id, typeId: type.id, priority, labels,
      estimate: estimate === (task?.estimate === undefined ? '' : String(task.estimate)) ? undefined : estimate === '' ? null : Number(estimate),
      ...(multipleAssignments ? { assignment: task ? (changedAssignments && (changedAssignments.add.length || changedAssignments.remove.length) ? changedAssignments : undefined) : { mode: 'replace' as const, assignees: assignmentValues.map(assigneeFromKey) } }
        : { assignee: assignment === initialAssignee ? undefined : kind === 'member' || kind === 'agent' || kind === 'crew' ? { kind, id } : null }),
      startDate: startDate || null, dueDate: dueDate || null,
      iterationId: task && selectedIterationId === (task.iterationId ?? '') ? undefined : selectedIterationId || null,
      epicId: task && epicId === (task.epicId ?? '') ? undefined : epicId || null,
      parentId: preset?.parentId,
      fields: fieldsEdited ? Object.fromEntries(fieldEntries.filter((entry): entry is [string, TaskFieldValue] => entry[1] !== undefined && !clearFieldIds.includes(entry[0]))) : undefined,
      ...(clearFieldIds.length ? { clearFieldIds } : {}),
    }
    if (mode === 'agent' && onAgentDraft && !task) {
      if (!requirement.trim()) return
      if (draftAgent && !activeAgents.some(agent => agent.id === draftAgent)) { setLocalError('所选 Agent 已不可用，请重新选择。'); return }
      const runtime: RuntimeOptions = { ...(agentRuntime ?? defaultRuntimeOptions), access: 'read-only', workspaceMode: 'temporary', workspaceOverride: undefined, ...(modelId ? { modelId } : {}) }
      setLocalPending(true)
      try { await onAgentDraft({ requirement: requirement.trim(), input, agentId: draftAgent || undefined, runtime, autoCreate, attachmentIds: attachments.map(item => item.id) }) }
      catch (reason) { setLocalError(reason instanceof Error ? reason.message : String(reason)) }
      finally { setLocalPending(false) }
      return
    }
    if (onSubmitTask && !task) {
      setLocalPending(true)
      try { finishCreation(await onSubmitTask(input, stagedAttachments)) }
      catch (reason) { setLocalError(reason instanceof Error ? reason.message : String(reason)) }
      finally { setLocalPending(false) }
      return
    }
    let command: ProjectCommand
    if (task) command = { type: 'task.update', id: task.id, patch: input, ifUpdatedAt: savedVersion }
    else if (relatedFrom) {
      if (relationVersion === undefined) return
      const [kind, typeId] = relationChoice.split(':')
      let relation: Extract<ProjectCommand, { type: 'task.createRelated' }>['relation']
      if (kind === 'child' || kind === 'parent') relation = { kind }
      else if (kind === 'outgoing' || kind === 'incoming') relation = { kind, typeId }
      else return
      relationRequest.current ??= crypto.randomUUID()
      command = { type: 'task.createRelated', id: relatedFrom.id, ifUpdatedAt: relationVersion, input, relation,
        requestId: relationRequest.current, ...(stagedAttachments ? { attachmentDraft: stagedAttachments } : {}) }
    } else command = { type: 'task.create', spaceId: space.id, input, ...(stagedAttachments ? { attachmentDraft: stagedAttachments } : {}) }
    mutate(command, result => finishCreation(result.id))
  }

  function finishCreation(id?: string) {
    attachmentDraft.current = { id: crypto.randomUUID(), ids: [] }
    setTaskFiles([]); setAttachmentError('')
    if (!task && !relatedFrom && allowCreateAnother && createAnother && mode === 'manual') {
      focusNextTitle.current = true
      setCreatedAnother(title.trim()); setTitle(''); setDescription('')
    } else { close(); if (id) saved(id) }
  }

  function editDraftField(field: TaskField, value: TaskFieldValue | undefined) {
    if (!task && !supportsCreateFieldClear && field.defaultValue !== undefined && value === undefined) {
      setLocalError('当前团队服务会应用字段默认值，升级后可以在创建时清除。')
      return
    }
    setLocalError('')
    setFieldsEdited(true)
    setFields(previous => ({ ...previous, [field.id]: value }))
  }

  function chooseType(nextTypeId: string) {
    const nextStatuses = taskStatusesForType(config, nextTypeId)
    const nextStatus = nextStatuses.find(item => item.id === currentStatus?.id) ?? defaultTaskStatus(config, nextTypeId)
    setTypeId(nextTypeId)
    setStatus(nextStatus?.id)
  }

  const typePicker = <Combobox label={t('任务类型', 'Task type')} value={type.id} onValueChange={chooseType} searchPlaceholder={t('搜索任务类型', 'Search task types')}
    valueLabel={type.enabled === false ? `${type.name}（已停用）` : type.name} valueLeading={<TaskTypeIconMark {...type} />}
    groups={[{ options: selectableTypes.map(item => ({ value: item.id, label: item.name, description: item.description || undefined,
      leading: <TaskTypeIconMark {...item} /> })) }]}
    footer={space.role === 'admin' && spaceWritable(space) ? closeMenu => <Button type="button" className="secondary-button" onClick={() => {
      closeMenu(); setPropertyDialog('types')
    }}><Settings size={14} />{t('管理任务类型', 'Manage task types')}</Button> : undefined} />

  const properties: TaskDraftProperty[] = [
    { id: 'startDate', label: t('开始日期', 'Start date'), kind: 'date', control: <DateField aria-label={t('开始日期', 'Start date')} type="date" value={startDate} onChange={event => setStartDate(event.target.value)} max={dueDate || undefined} /> },
    { id: 'dueDate', label: t('截止日期', 'Due date'), kind: 'date', control: <DateField aria-label={t('截止日期', 'Due date')} type="date" value={dueDate} onChange={event => setDueDate(event.target.value)} min={startDate || undefined} /> },
  ]
  if (config.estimateScheme && config.estimateScheme !== 'off') properties.push({ id: 'estimate', label: t('估点', 'Estimate'), kind: 'estimate',
    control: <TaskEstimateSelect label={t('估点', 'Estimate')} value={estimate} scheme={config.estimateScheme} onChange={setEstimate} /> })
  for (const field of visibleFields) properties.push({ id: `field:${field.id}`, label: field.name, kind: 'field', control: <TaskFieldInput field={field}
    members={space.members ?? []} {...fieldChoices}
    onCreateSubtask={referenceSupported && originalActiveFields.has(field.id) ? undefined : createSubtask}
    onCreateTaskReference={referenceSupported && originalActiveFields.has(field.id) ? candidate => selectReference({ kind: 'richtext', fieldId: field.id }, candidate) : undefined}
    value={Object.hasOwn(fields, field.id) ? fields[field.id] : task ? undefined : field.defaultValue}
    onChange={value => editDraftField(field, value)} /> })

  const resizeLabel = expanded ? t('恢复编辑窗口', 'Restore editor') : t('扩大编辑窗口', 'Expand editor')
  const sourceDocument = sourceDocumentTitle && <p className="task-document-source" title={sourceDocumentTitle}><FileText size={15} aria-hidden="true" /><span>{t('来源文档', 'Source document')} <strong>{sourceDocumentTitle}</strong></span></p>
  const manualContent = mode === 'manual' && <>
    <div className="task-create-description">{t('描述', 'Description')}<MarkdownEditor
      onCreateSubtask={referenceSupported ? undefined : createSubtask}
      onCreateTaskReference={referenceSupported ? candidate => selectReference({ kind: 'description' }, candidate) : undefined}
      label={t('描述', 'Description')} rows={task ? 4 : 2} value={description} onChange={setDescription}
      maxLength={24000} placeholder={t('填写任务目标、背景或验收条件', 'Add the task goal, context or acceptance criteria')} /></div>
    {canAttachDraft && <div className="task-create-file-field"><span>{t('附件', 'Attachments')} <small>{t(`最多 ${maxTaskAttachments} 个，每个不超过 5 MiB`, `Up to ${maxTaskAttachments} files, 5 MiB each`)}</small></span>
      <TaskAttachments files={taskFiles} busy={attachmentBusy} canAdd={taskFiles.length < maxTaskAttachments} add={() => void chooseDraftAttachments()} remove={file => void discardDraftFile(file)} />
      {attachmentError && <p className="team-error" role="alert" data-feedback="error">{attachmentError}</p>}
    </div>}
  </>
  return <><Modal title={dialogTitle ?? (task ? t(`编辑 ${task.key}`, `Edit ${task.key}`) : parent ? t('新建子任务', 'New subtask') : t('新建任务', 'New task'))}
    onClose={() => { if (!localPending && !pending && !attachmentBusy) close() }}
    className={`team-dialog-wide project-modal task-create-modal${sourceDocumentTitle ? ' task-create-document' : ''}${expanded ? ' task-create-expanded' : ''}`}
    headingActions={<Button type="button" className="icon-button" aria-label={resizeLabel} title={resizeLabel} onClick={() => setExpanded(!expanded)}>
      {expanded ? <Minimize size={16} aria-hidden="true" /> : <Maximize size={16} aria-hidden="true" />}
    </Button>}>
    <form className="team-form project-form" onSubmit={submit}>
      {!task && onAgentDraft && (
        <SegmentedToggle
          size="sm"
          className="task-create-modes"
          ariaLabel={t('创建方式', 'Creation method')}
          value={mode}
          disabled={localPending}
          onValueChange={next => { setLocalError(''); setMode(next) }}
          options={[
            { value: 'manual', label: t('手动创建', 'Create manually'), icon: <Pencil size={15} /> },
            { value: 'agent', label: t('用 Agent 创建', 'Create with Agent'), icon: <Sparkles size={15} /> },
          ]}
        />
      )}
      <div className="task-create-body" inert={pending || localPending || attachmentBusy}>
      {!task && !(spaceChoices && onSpaceChange) && <p className="task-create-space">{t('空间', 'Space')} <strong>{space.name}</strong></p>}
      {spaceChoices && onSpaceChange && <label>{t('任务空间', 'Task space')}<Select aria-label={t('任务空间', 'Task space')} value={space.id} onChange={event => onSpaceChange(event.target.value, { title, description },
        typeId !== (suggestedType?.id ?? 'task') || status !== undefined || priority !== (snapshot.workspace.organizationTaskDefaults?.defaultPriority ?? 'none') ||
        !!(estimate || assignment || assignmentValues.length || startDate || dueDate || iterationId || labels.length || fieldsEdited || taskFiles.length) || epicId !== (preset?.epicId ?? ''))}>
        {spaceChoices.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </Select></label>}
      {notice && <FeedbackNotice message={notice} />}
      {parent && <p className="team-muted">{parent.key} · {parent.title}</p>}
      {createdAnother && <FeedbackNotice tone="success" message={parent
        ? t(`已创建子任务「${createdAnother}」，可以继续创建。`, `Subtask “${createdAnother}” created. You can add another.`)
        : t(`已创建任务「${createdAnother}」，可以继续创建。`, `Task “${createdAnother}” created. You can add another.`)} />}
      {mode === 'manual' ? <>
        <div className="task-create-title-row"><label>{t('任务类型', 'Task type')}{typePicker}</label>
          <label>{t('任务标题', 'Task title')}<Input ref={titleInput} data-initial-focus value={title} onChange={event => setTitle(event.target.value)} required maxLength={200} /></label></div>
        {sourceDocument}
        {relatedFrom && <div className="task-create-relation">
          <label>{t('关联方式', 'Relationship')}<Select aria-label={t('关联方式', 'Relationship')} value={relationChoice} onChange={event => setRelationChoice(event.target.value)}>
            <optgroup label={t('父子任务', 'Parent and subtask')}><option value="child">{t('新任务作为子任务', 'New task as subtask')}</option><option value="parent">{t('新任务作为父任务', 'New task as parent')}</option></optgroup>
            {config.relationTypes.length > 0 && <optgroup label={t('链出关系', 'Outgoing relations')}>{config.relationTypes.map(type =>
              <option key={type.id} value={`outgoing:${type.id}`}>{taskRelationLabels(type, language).outgoing}</option>)}</optgroup>}
            {config.relationTypes.some(type => !type.symmetric) && <optgroup label={t('链入关系', 'Incoming relations')}>{config.relationTypes.filter(type => !type.symmetric).map(type =>
              <option key={type.id} value={`incoming:${type.id}`}>{taskRelationLabels(type, language).incoming}</option>)}</optgroup>}
          </Select></label>
          <p className="team-muted">{t('来源任务', 'Source task')} {relatedFrom.key} · {relatedFrom.title}</p>
          {relationChoice === 'parent' && relatedFrom.parentId && <p className="team-muted">{t('将更换当前父任务。', 'This will replace the current parent task.')}</p>}
        </div>}
        {task && manualContent}
      </> : <section className="task-create-agent">
        {sourceDocument}
        <label>{t('任务需求', 'Task requirements')}<Textarea className="task-create-requirements" data-initial-focus rows={3} value={requirement} maxLength={24000} required onChange={event => setRequirement(event.target.value)} placeholder={t('描述要创建的任务、目标和验收条件', 'Describe the task, goals and acceptance criteria')} /></label>
        <div className="task-create-agent-runtime">
          <label>{t('生成 Agent', 'Drafting agent')}<Select aria-label={t('生成 Agent', 'Drafting agent')} value={draftAgent} onChange={event => chooseDraftAgent(event.target.value)}>
            <option value="">{t('本机 Codex', 'Local Codex')}</option>{activeAgents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
          </Select></label>
          <label>{t('模型', 'Model')}<Select aria-label={t('模型', 'Model')} value={modelId} onChange={event => setModelId(event.target.value)}>
            <option value="">{t('默认', 'Default')}{agentRuntime?.modelId ? ` · ${agentRuntime.modelId}` : catalog?.settings.model ? ` · ${catalog.settings.model}` : ''}</option>
            {catalog?.models.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
          </Select></label>
        </div>
        {catalogError && <p className="team-muted" role="status" data-feedback="warning">{t('模型列表暂不可用，将使用默认模型。', 'The model list is unavailable. The default model will be used.')}</p>}
      </section>}
      <div className="project-form-grid task-create-properties">
        {mode === 'agent' && <label>{t('任务类型', 'Task type')}{typePicker}</label>}
        <label>{t('状态', 'Status')}<TaskStatusPicker value={currentStatus?.id ?? ''} statuses={statuses} current={currentStatus} choose={setStatus} /></label>
        <label>{t('优先级', 'Priority')}<Select value={priority} onChange={event => setPriority(event.target.value as TaskPriority)}>{taskPriorityOptions(snapshot.workspace.organizationTaskDefaults?.priorityLevels, task?.priority, language).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</Select></label>
        <label>{t('处理人', 'Assignee')}{multipleAssignments ? <MultipleAssigneePicker label={t('处理人', 'Assignee')} value={assignmentValues} onChange={setAssignmentValues} disabled={pending} hasHidden={task?.hasHiddenAssignees}
          members={space.members ?? []} agents={assignableAgents} crews={assignableCrews} agentSnapshots={task?.agentSnapshots} /> : <Combobox label={t('处理人', 'Assignee')} value={assignment} onValueChange={setAssignment} searchPlaceholder={t('搜索成员、Agent 或小队', 'Search members, Agents or crews')}
          valueLabel={task ? assigneeName(task, snapshot, language) : t('原处理人已不可用', 'Previous assignee unavailable')} groups={[
            { options: [{ value: '', label: t('未指派', 'Unassigned') }] },
            { label: t('成员', 'Members'), options: (space.members ?? []).map(member => ({ value: `member:${member.id}`, label: member.name })) },
            { label: 'Agent', options: assignableAgents.map(agent => ({ value: `agent:${agent.id}`, label: agent.name, description: agent.description })) },
            { label: t('小队', 'Crews'), options: assignableCrews.map(crew => ({ value: `crew:${crew.id}`, label: crew.name })) },
          ]} footer={api && spaceWritable(space) && !assignableAgents.length ? closeMenu => <Button type="button" className="secondary-button" onClick={() => {
            closeMenu(); setPropertyDialog('agent')
          }}><Plus size={14} />{t('新建 Agent', 'New Agent')}</Button> : undefined} />}</label>
        {(iterationsEnabled || task?.iterationId || preset?.iterationId) && <label>{t('迭代', 'Iteration')}<Combobox label={t('迭代', 'Iteration')} value={selectedIterationId} onValueChange={value => { setIterationId(value); setIterationNotice('') }} searchPlaceholder={t('搜索迭代', 'Search iterations')} groups={[{ options: [
          { value: '', label: t('无迭代', 'No iteration') }, ...iterations.map(item => ({ value: item.id, label: item.name, description: iterationScheduleLabel(item, language) })),
        ] }]} /></label>}
        {(epicsEnabled || task?.epicId || preset?.epicId) && <label>{t('专项', 'Epic')}<Combobox label={t('专项', 'Epic')} value={epicId} onValueChange={setEpicId} searchPlaceholder={t('搜索专项', 'Search epics')} groups={[{ options: [
          { value: '', label: t('无专项', 'No epic') }, ...epics.map(item => ({ value: item.id, label: item.name })),
        ] }]} /></label>}
      </div>
      {iterationNotice && <FeedbackNotice message={iterationNotice} />}
      {!task && manualContent}
      {mode === 'agent' && <div className="task-create-agent-options">
        <Collapsible className="task-create-runtime-details">
          <CollapsibleTrigger>{t('本机 Codex · 只读', 'Local Codex · Read-only')}</CollapsibleTrigger>
          <CollapsibleContent><dl><div><dt>{t('机器', 'Machine')}</dt><dd>{snapshot.runtime.machine}</dd></div><div><dt>{t('工作目录', 'Working directory')}</dt><dd>{t('任务草稿临时目录', 'Temporary task draft directory')}</dd></div></dl></CollapsibleContent>
        </Collapsible>
        {api && <div className="task-create-attachments"><Button type="button" className="secondary-button" disabled={localPending} onClick={() => {
          setLocalError(''); void api.chooseImages().then(result => { if (result) setAttachments(result) }).catch(reason => setLocalError(reason instanceof Error ? reason.message : String(reason)))
        }}>{t('添加图片', 'Add image')}</Button>{attachments.map(item => <span key={item.id} title={item.name}><span>{item.name}</span><Button type="button" aria-label={t(`移除 ${item.name}`, `Remove ${item.name}`)} onClick={() => setAttachments(current => current.filter(value => value.id !== item.id))}><X size={13} /></Button></span>)}</div>}
        <label className="team-checkbox"><Checkbox checked={autoCreate} onCheckedChange={checked => setAutoCreate(checked === true)} />{t('生成后直接创建', 'Create immediately after generation')}</label>
      </div>}
      {config.labels.length > 0 && <fieldset><legend>{t('标签', 'Labels')}</legend><TaskLabelPicker config={config} value={labels} onChange={setLabels} disabled={pending} /></fieldset>}
      <TaskDraftProperties properties={properties} initialVisible={initialProperties} disabled={pending} />
      {selectionTitle !== undefined && <TaskReferenceConfirmation title={selectionTitle} pending={pending} attach={!!selectedReference}
        onChange={setSelectionTitle} confirm={saveSelectedSubtask} cancel={() => { setSelectionTitle(undefined); setSelectedReference(undefined) }} />}
      {createdSubtask && <p role="status" className="team-muted">{createdSubtask}</p>}
      {(localError || error) && <p role="alert" className="team-error" data-feedback="error">{localError || error}</p>}
      </div>
      <div className="team-actions task-create-footer">
        {!task && !relatedFrom && allowCreateAnother && mode === 'manual' && <label className="task-create-another">
          <Switch size="sm" aria-label={t('再创建一个', 'Create another')} checked={createAnother} disabled={pending || localPending} onCheckedChange={setCreateAnother} />
          {t('再创建一个', 'Create another')}
        </label>}
        <Button type="button" className="secondary-button" disabled={localPending || pending || attachmentBusy} onClick={close}>{t('取消', 'Cancel')}</Button>
        <Button className="team-primary" disabled={pending || localPending || attachmentBusy || !currentStatus || (mode === 'agent' ? !requirement.trim() : !title.trim())}>{localPending ? t('处理中…', 'Processing…') : mode === 'agent' ? t('生成任务', 'Generate task') : task ? t('保存任务', 'Save task') : submitLabel ?? t('创建任务', 'Create task')}</Button></div>
    </form>
  </Modal>
  {propertyDialog === 'types' && <Modal title={t('管理任务类型', 'Manage task types')} className="team-dialog-wide project-modal" onClose={() => setPropertyDialog(undefined)}>
    <ProjectSettings context={context} space={space} initialCategory="types" fixedCategory />
  </Modal>}
  {propertyDialog === 'agent' && api && <CreateAgentDialog api={api} snapshot={snapshot} selectedSpace={space.id} fixedSpace
    close={() => setPropertyDialog(undefined)} created={(agent, createdSpaceId) => {
      if (space.id === createdSpaceId) setAssignment(`agent:${agent.id}`)
      setPropertyDialog(undefined)
    }} />}
  </>
}

type TaskDialog = 'edit' | 'child' | 'relation' | 'create-related' | 'assignee' | 'link' | 'archive' | 'delete' | 'accept' | 'reject' | 'duplicate' | 'statuses'

export function TaskDetailDrawer(props: Omit<Parameters<typeof TaskDetails>[0], 'expanded' | 'toggleExpanded'>) {
  const { t } = useUiLanguage()
  return <WorkspaceDrawer title={t(`任务 ${props.task.key}`, `Task ${props.task.key}`)} onClose={props.close} frameless>
    {controls => <TaskDetails key={props.task.id} {...props} {...controls} />}
  </WorkspaceDrawer>
}

function TaskDetails({ api, task, context, close, onDeleted, openTask, openChat, newTaskChat, runTask, openDocument, sendKey = 'enter', branchShortcut, openMove, initialCommentId, openTaskLink, expanded, toggleExpanded }: {
  api: AssistantApi; task: ProjectTask; context: TaskContext; close: () => void; openTask: (id: string) => void;
  onDeleted: (key: string) => void
  expanded?: boolean; toggleExpanded?: () => void
  openChat?: (id: string) => void; newTaskChat?: (task: ProjectTask, agentId: string) => void; runTask?: RunTask; openDocument?: (id: string) => void
  sendKey?: SendKey; branchShortcut?: Chord; openMove?: (id: string) => void; initialCommentId?: string; openTaskLink?: (link: string) => void
}) {
  const statusLocale = useTaskStatusLanguage()
  const { t, language } = useUiLanguage()
  const { snapshot, project, pending, error, mutate } = context
  const space = snapshot.workspace.spaces.find(item => item.id === task.spaceId)
  const documents = snapshot.workspace.documents?.filter(document => document.taskIds.includes(task.id)) ?? []
  const sources = documents.filter(document => document.createdTaskIds?.includes(task.id))
  const otherDocuments = documents.filter(document => !document.createdTaskIds?.includes(task.id))
  const sourceAgent = task.origin?.agentId ? taskAgentIdentity(task, snapshot, task.origin.agentId) : undefined
  const writable = spaceWritable(space) && !task.archived
  const canDelete = snapshot.workspace.supportsTaskTrash === true && spaceWritable(space)
  const active = !!space?.role && !space.archived && !task.archived
  const favorite = !!snapshot.workspace.favoriteTaskIds?.includes(task.id)
  const toggleFavorite = snapshot.workspace.supportsTaskFavorites && active ? () =>
    mutate({ type: 'task.favorite', id: task.id, favorite: !favorite }) : undefined
  const organizationId = snapshot.workspace.organizationId
  const [dialog, setDialog] = useState<TaskDialog | null>(null)
  const [deleteRevision, setDeleteRevision] = useState(task.updatedAt)
  const [commentTask, setCommentTask] = useState<{ comment: TaskComment; asChild: boolean }>()
  const [forwarding, setForwarding] = useState<ForwardResource>()
  const [forwarded, setForwarded] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)
  const [taskAttachmentBusy, setTaskAttachmentBusy] = useState(false)
  const [taskAttachmentError, setTaskAttachmentError] = useState('')
  const [taskAttachmentNotice, setTaskAttachmentNotice] = useState('')
  useEffect(() => { setTaskAttachmentError(''); setTaskAttachmentNotice('') }, [task.id])
  const [copiedTaskKey, setCopiedTaskKey] = useState('')
  const [tab, setTab] = useState<'comments' | 'activity' | 'chats'>(task.origin?.type === 'agent-draft' || sources.length ? 'activity' : 'comments')
  const [reasonFocus, setReasonFocus] = useState<{ id: string }>()
  const [relationNotice, setRelationNotice] = useState('')
  const [relationsOpen, setRelationsOpen] = useState(true)
  const relationsId = useId()
  const [otherId, setOtherId] = useState('')
  const [linkTitle, setLinkTitle] = useState('')
  const [linkUrl, setLinkUrl] = useState('')
  const [reason, setReason] = useState('')
  const [triageRevision, setTriageRevision] = useState(task.updatedAt)
  const [subscribeOnReject, setSubscribeOnReject] = useState(true)
  const [dateEdit, setDateEdit] = useState<{ taskId: string; start: string; due: string; revision: number; showStart: boolean }>()
  const [shownFields, setShownFields] = useState<string[]>([])
  const propertyRegion = useRef<HTMLElement>(null)
  const bodyRegion = useRef<HTMLElement>(null)
  const openNewProperty = useRef(false)
  const openBodyDialog = useRef(false)
  const bodyMenuTrigger = useRef<HTMLButtonElement>(null)
  const relationTrigger = useRef<HTMLButtonElement | null>(null)
  const restoreRelationFocus = useRef(false)
  const relationSection = useRef<HTMLElement>(null)
  const addRelationTrigger = useRef<HTMLButtonElement>(null)
  const removedRelationTrigger = useRef<HTMLButtonElement | null>(null)
  const startDateInput = useRef<HTMLInputElement>(null)
  const dueDateInput = useRef<HTMLInputElement>(null)
  const datePopover = useRef<HTMLDivElement>(null)
  const startDateTrigger = useRef<HTMLButtonElement>(null)
  const morePropertiesTrigger = useRef<HTMLButtonElement>(null)
  const dateFocusStart = useRef(false)
  const run = useWorkspaceAction()
  const config = configFor(project, task.spaceId)
  const detailedAcceptance = snapshot.workspace.supportsTaskTriageAcceptDetails === true && !!space
  const rejectSubscription = snapshot.workspace.supportsTaskTriageRejectSubscription === true
  const triageStale = (dialog === 'accept' || dialog === 'reject' || dialog === 'duplicate') && task.updatedAt !== triageRevision
  const assignableAgents = taskAgentAssignees(snapshot, task.spaceId)
  const assignableCrews = (snapshot.workspace.operations?.crews ?? []).filter(crew => crew.spaceId === task.spaceId && !crew.archived && crew.canStart)
  const fieldChoices = taskMemberFieldChoices(snapshot, task.spaceId)
  const options = project.tasks.filter(item => item.id !== task.id && !item.archived)
  const duplicateOf = options.find(item => item.id === task.triage?.duplicateId)
  const validDuplicateTarget = options.some(item => item.id === otherId)
  const visibleCreatorName = snapshot.workspace.members.find(member => member.id === task.creatorId)?.name
  const recordedCreatorName = task.activity.find(event => event.authorId === task.creatorId &&
    (event.detail === '创建了任务' || /^从 .+ 导入了任务$/.test(event.detail)))?.authorName
  const creatorName = [visibleCreatorName, recordedCreatorName].find(name =>
    typeof name === 'string' && !!name.trim() && !name.includes('@'))?.trim() ?? t('未知成员', 'Unknown member')
  const createdTime = Number.isFinite(task.createdAt) && task.createdAt > 0 && Number.isFinite(new Date(task.createdAt).getTime())
    ? shortDateTime.format(task.createdAt) : t('未知时间', 'Unknown time')
  const commentCount = task.comments.filter(comment => comment.deletedAt === undefined).length
  const reasonComment = task.triage?.outcome === 'rejected' && task.comments.find(comment =>
    comment.id === (task.triage?.reasonCommentId ?? reasonFocus?.id) && comment.deletedAt === undefined)
  const children = project.tasks.filter(item => item.parentId === task.id && !item.archived)
  const hasChildren = children.length > 0 || project.tasks.some(item => item.parentId === task.id && item.archived)
  const parent = task.parentId && project.tasks.find(item => item.id === task.parentId && item.spaceId === task.spaceId)
  const parentType = parent ? config.types.find(item => item.id === parent.typeId) : undefined
  const parentStatus = parent ? config.statuses.find(item => item.id === parent.status) : undefined
  const parentState = parent ? statusName(parent, project, statusLocale) : undefined
  const siblings = parent ? project.tasks.filter(item => item.parentId === parent.id && !item.archived) : []
  const finishedSiblings = siblings.filter(item => groupOf(item, project) === 'done').length
  const linkedChats = snapshot.conversations.filter(chat => chat.sharing.taskId === task.id)
  const draftSource = linkedChats.find(chat => chat.sharing.draftTurnId || chat.taskDraft?.createdTaskId === task.id)
  const sourceTurnId = draftSource?.sharing.draftTurnId ?? draftSource?.taskDraft?.turnId
  const chats = linkedChats.filter(chat => chat.id !== draftSource?.id || chat.turns.some(turn => turn.id !== sourceTurnId))
    .sort((first, second) => second.updatedAt - first.updatedAt)
  const activityRows = tab === 'activity' ? [
    ...[...task.activity].reverse().map(event => ({ time: event.createdAt, event })),
    ...chats.map(chat => ({ time: chat.updatedAt, chat })),
  ].sort((first, second) => second.time - first.time) : []
  const related = task.relations.flatMap(relation => {
    const candidate = project.tasks.find(item => item.id === relation.taskId)
    const type = config.relationTypes.find(item => item.id === relation.typeId)
    return candidate && type ? [{ task: candidate, label: taskRelationLabels(type, language).outgoing, typeId: type.id, outgoing: true }] : []
  })
  for (const candidate of project.tasks) {
    for (const relation of candidate.relations.filter(relation => relation.taskId === task.id)) {
      const type = configFor(project, candidate.spaceId).relationTypes.find(item => item.id === relation.typeId)
      if (type) related.push({ task: candidate, label: taskRelationLabels(type, language).incoming, typeId: type.id, outgoing: false })
    }
  }
  const status = config.statuses.find(status => status.id === task.status)
  const type = config.types.find(item => item.id === task.typeId)
  const assignedFields = activeTaskFields(config, task.typeId)
  const scalarFields = assignedFields.filter(field => field.kind !== 'richtext')
  function hasFieldValue(field: TaskField) {
    if (field.kind !== 'richtext') return Object.hasOwn(task.fields, field.id)
    const value = task.fields[field.id]
    return typeof value === 'string' && value.trim().length > 0
  }
  const hiddenFields = assignedFields.filter(field => !hasFieldValue(field) && !shownFields.includes(field.id))
  const statuses = type ? taskStatusesForType(config, type.id) : []
  function dismiss() {
    if (dialog === 'relation') restoreRelationFocus.current = true
    setDialog(null)
  }
  useLayoutEffect(() => {
    if (dialog || !restoreRelationFocus.current) return
    restoreRelationFocus.current = false
    relationTrigger.current?.focus({ preventScroll: true })
  }, [dialog])
  useLayoutEffect(() => {
    const trigger = removedRelationTrigger.current
    if (pending || !trigger) return
    removedRelationTrigger.current = null
    if (document.activeElement === document.body || document.activeElement === trigger) {
      (addRelationTrigger.current ?? relationSection.current)?.focus({ preventScroll: true })
    }
  }, [pending, relationNotice])
  const inTriage = groupOf(task, project) === 'triage'
  const currentAssignment = task.assignee ? `${task.assignee.kind}:${task.assignee.id}` : ''
  const iterationsEnabled = isSpaceModuleEnabled(project, task.spaceId, 'iterations')
  const epicsEnabled = isSpaceModuleEnabled(project, task.spaceId, 'epics')
  const iterations = project.iterations.filter(item => item.spaceId === task.spaceId && (item.id === task.iterationId
    || iterationsEnabled && item.status !== 'canceled' && (item.status !== 'completed' || isClosedTaskStatusGroup(groupOf(task, project)))))
  const epics = project.epics.filter(item => (item.spaceId === task.spaceId || item.additionalSpaceIds.includes(task.spaceId))
    && (epicsEnabled || item.id === task.epicId))
  useEffect(() => { if (initialCommentId) setTab('comments') }, [initialCommentId])

  function editDates(focusStart = false) {
    dateFocusStart.current = focusStart
    setDateEdit(current => current?.taskId === task.id ? { ...current, showStart: current.showStart || focusStart } : { taskId: task.id, start: task.startDate ?? '', due: task.dueDate ?? '', revision: task.updatedAt, showStart: !!task.startDate || focusStart })
  }

  function openRelatedTask(relatedTask: ProjectTask) {
    if (organizationId && openTaskLink && !relatedTask.archived && relatedTask.spaceId !== task.spaceId) {
      openTaskLink(formatTaskDeepLink({ taskId: relatedTask.id, organizationId }))
    } else openTask(relatedTask.id)
  }

  async function addTaskAttachments() {
    if (!writable || pending || taskAttachmentBusy) return
    setTaskAttachmentBusy(true); setTaskAttachmentError(''); setTaskAttachmentNotice('')
    try {
      const result = await api.chooseTaskAttachments({ kind: 'task', taskId: task.id }, maxTaskAttachments - (task.attachments?.length ?? 0))
      if (result.attachments.length) setTaskAttachmentNotice(`已添加 ${result.attachments.length} 个附件。`)
      if (result.errors.length) setTaskAttachmentError(`部分附件未添加：${result.errors.join('；')}。请重试。`)
    } catch (reason) { setTaskAttachmentError(`添加附件失败：${reason instanceof Error ? reason.message : String(reason)}。请重试。`) }
    finally { setTaskAttachmentBusy(false) }
  }
  async function downloadTaskFile(file: TaskAttachment) {
    setTaskAttachmentError('')
    try { await api.downloadTaskAttachment(task.id, file.id) }
    catch (reason) { setTaskAttachmentError(`下载 ${file.name} 失败：${reason instanceof Error ? reason.message : String(reason)}。请重试。`) }
  }
  function openWebLink(url: string) {
    void run.run(() => api.openLink(url))
  }

  function renderTaskReference(url: string, label: ReactNode) {
    const link = parseTaskDeepLink(url)
    const target = link && link.organizationId === organizationId
      ? project.tasks.find(item => item.id === link.taskId && !item.archived) : undefined
    if (!target) return <span className="task-reference-unavailable" title={t('任务不可访问', 'Task unavailable')}>{label}</span>
    const completed = groupOf(target, project) === 'done'
    const state = statusName(target, project, statusLocale)
    const showKey = typeof label === 'string' && /^[A-Za-z0-9-]+-\d+$/.test(label)
    const accessibleLabel = link?.commentId
      ? t(`打开任务 ${target.key} 的来源评论，${target.title}`, `Open source comment in ${target.key}, ${target.title}`)
      : t(`打开任务 ${target.key}，${target.title}，${state}`, `Open task ${target.key}, ${target.title}, ${state}`)
    return <Button type="button" variant="outline" mode="link" size="content" className="task-reference-chip"
      aria-label={accessibleLabel} title={`${target.title} · ${state}`} data-completed={completed}
      onClick={() => {
        if (link?.commentId && openTaskLink) openTaskLink(url)
        else openRelatedTask(target)
      }}>
      {completed ? <CheckCircle2 size={12} aria-hidden="true" /> : <Circle size={12} aria-hidden="true" />}
      {showKey ? target.key : label}
    </Button>
  }

  function forward(resource: ForwardResource) {
    setForwarded(false)
    setForwarding(resource)
  }

  function updateProperty(patch: Partial<TaskInput>, revision = task.updatedAt, done?: () => void) {
    mutate({ type: 'task.update', id: task.id, patch, ifUpdatedAt: revision }, done)
  }

  function updateField(id: string, value: TaskFieldValue | undefined, revision: number, done: () => void) {
    const fields = Object.fromEntries(assignedFields.flatMap(field => Object.hasOwn(task.fields, field.id) ? [[field.id, task.fields[field.id]]] : []))
    if (value === undefined) {
      delete fields[id]
      setShownFields(current => current.includes(id) ? current : [...current, id])
    } else fields[id] = value
    updateProperty({ fields }, revision, done)
  }

  function show(next: TaskDialog) {
    if (next === 'relation') setRelationNotice('')
    if (next === 'delete') setDeleteRevision(task.updatedAt)
    if (next === 'accept' || next === 'reject' || next === 'duplicate') setTriageRevision(task.updatedAt)
    if (next === 'reject') setSubscribeOnReject(true)
    setReason('')
    setOtherId('')
    setLinkTitle('')
    setLinkUrl('')
    setDialog(next)
  }

  function showRelation(trigger: HTMLButtonElement | null) {
    relationTrigger.current = trigger
    show('relation')
  }

  function removeRelation(sourceId: string, targetId: string, relationType: string, trigger: HTMLButtonElement) {
    const restoreFocus = document.activeElement === trigger
    setRelationNotice('')
    mutate({ type: 'task.relate', id: sourceId, taskId: targetId, relationType, remove: true }, () => {
      if (restoreFocus) removedRelationTrigger.current = trigger
      setRelationNotice(t('已移除关联', 'Relation removed'))
    })
  }

  function submitDialog(event: FormEvent) {
    event.preventDefault()
    if (dialog === 'link') {
      mutate({ type: 'task.link', id: task.id, title: linkTitle, url: linkUrl }, dismiss)
    } else if (dialog === 'archive') {
      mutate({ type: 'task.archive', id: task.id, archived: !task.archived }, dismiss)
    } else if (dialog === 'delete' && canDelete && !hasChildren) {
      mutate({ type: 'task.delete', id: task.id, ifUpdatedAt: deleteRevision }, () => onDeleted(task.key))
    } else if (dialog === 'accept' || dialog === 'reject' || dialog === 'duplicate') {
      if (pending || triageStale || (dialog === 'duplicate' && !validDuplicateTarget)) return
      mutate({
        type: 'task.triage', id: task.id, action: dialog, reason: reason.trim() || undefined, ifUpdatedAt: triageRevision,
        duplicateId: dialog === 'duplicate' ? otherId : undefined,
        ...(dialog === 'reject' && rejectSubscription ? { subscribe: subscribeOnReject } : {}),
      }, result => {
        setTab('activity')
        if (dialog === 'reject' && result.id) setReasonFocus({ id: result.id })
        dismiss()
      })
    }
  }

  const dialogTitle = dialog && dialog !== 'edit' && dialog !== 'child' && dialog !== 'relation' && dialog !== 'create-related' && dialog !== 'assignee' && dialog !== 'statuses' && !(dialog === 'accept' && detailedAcceptance) ? {
    link: t('添加外部链接', 'Add external link'), archive: task.archived ? t('恢复任务', 'Restore task') : t('归档任务', 'Archive task'), delete: t('删除任务', 'Delete task'),
    accept: t('接受任务', 'Accept task'), reject: t('拒绝任务', 'Reject task'), duplicate: t('标记为重复', 'Mark as duplicate'),
  }[dialog] : ''

  return <section className="project-detail" aria-label={t(`任务 ${task.key}`, `Task ${task.key}`)}>
    <div className="project-detail-toolbar">
      <Button type="button" className="icon-button" aria-label={t('关闭任务', 'Close task')} onClick={close}><X size={17} /></Button>
      {toggleExpanded && <Button type="button" variant="ghost" size="sm" mode="icon" className="task-detail-expand" aria-label={expanded ? t('收起任务详情', 'Collapse task details') : t('展开任务详情', 'Expand task details')} aria-pressed={!!expanded} onClick={toggleExpanded}>{expanded ? <Minimize size={16} /> : <Maximize size={16} />}</Button>}
      {parent && <><Button type="button" variant="ghost" size="sm" className="task-parent-breadcrumb"
        aria-label={t(`返回父任务 ${parent.key} ${parent.title}`, `Back to parent task ${parent.key}, ${parent.title}`)}
        title={`${parent.key} · ${parent.title}`} onClick={() => openTask(parent.id)}><span>{parent.key} · {parent.title}</span></Button>
        <ChevronRight className="task-parent-breadcrumb-separator" size={14} aria-hidden="true" /></>}
      <Button type="button" className="project-key" aria-label={t(`复制任务编号 ${task.key}`, `Copy task number ${task.key}`)} title={t('复制任务编号', 'Copy task number')}
        disabled={run.pending} onClick={() => void run.run(async () => {
          await api.copyText(task.key)
          setCopiedTaskKey(task.key)
        })}>
        {task.key}{copiedTaskKey === task.key ? <CheckCircle2 size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
      </Button>
      <FeedbackNotice tone="success" message={copiedTaskKey === task.key ? t(`已复制任务编号 ${task.key}`, `Task number ${task.key} copied`) : ''} />
      <span className="team-muted project-detail-space" title={space?.name}>{space?.name}</span>
      <div className="project-detail-actions">
        {inTriage && writable && <div className="project-triage-actions" aria-label={t('分拣任务操作', 'Triage actions')}>
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => show('accept')}>{t('接受', 'Accept')}</Button>
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => show('reject')}>{t('拒绝', 'Reject')}</Button>
          <Button type="button" variant="outline" size="sm" disabled={pending || !options.length} onClick={() => show('duplicate')}>{t('标记重复', 'Mark duplicate')}</Button>
          <TaskSnoozeMenu key={task.id} until={task.triage?.snoozedUntil} revision={task.updatedAt} pending={pending} error={error}
            refreshTask={async () => {
              if (!api.refreshWorkspace) throw new Error(t('当前客户端无法刷新任务。', 'This client cannot refresh the task.'))
              const next = (await api.refreshWorkspace(true)).workspace.project
              const latest = next?.tasks.find(item => item.id === task.id && item.deletedAt === undefined && !item.archived)
              return next && latest && groupOf(latest, next) === 'triage' ? latest.updatedAt : undefined
            }}
            change={(until, revision, done) => mutate({ type: 'task.triage', id: task.id, action: until === null ? 'unsnooze' : 'snooze',
              until: until ?? undefined, ifUpdatedAt: revision }, done)} />
        </div>}
        {writable && <Button type="button" className="secondary-button" onClick={() => show('edit')}>{t('编辑任务', 'Edit task')}</Button>}
        {snapshot.workspace.supportsTaskSubscriptions && active &&
          <Button type="button" className="icon-button" disabled={pending} aria-label={t('关注任务', 'Follow task')} aria-pressed={!!task.subscribed}
            title={task.subscribed ? t('取消关注', 'Unfollow') : t('关注任务', 'Follow task')}
            onClick={() => mutate({ type: 'task.subscribe', id: task.id, subscribed: !task.subscribed })}>
            {task.subscribed ? <BellRing size={16} aria-hidden="true" /> : <Bell size={16} aria-hidden="true" />}
          </Button>}
        {toggleFavorite && <Button type="button" className="icon-button" aria-label={t('收藏任务', 'Favorite task')} aria-pressed={favorite}
          title={favorite ? t('取消收藏', 'Remove from favorites') : t('添加到收藏', 'Add to favorites')} disabled={pending} onClick={toggleFavorite}>
          <Star size={16} fill={favorite ? 'currentColor' : 'none'} aria-hidden="true" />
        </Button>}
        {active && <Button type="button" className="icon-button" aria-label={t('转发', 'Forward')} title={t('转发', 'Forward')} onClick={() => forward({ kind: 'task', id: task.id })}><Forward size={16} aria-hidden="true" /></Button>}
        <Button type="button" className="icon-button" aria-label={t('复制链接', 'Copy link')} title={copiedLink ? t('已复制链接', 'Link copied') : t('复制链接', 'Copy link')} disabled={!organizationId || run.pending} onClick={() => {
          setCopiedLink(false)
          if (!organizationId) return
          void run.run(async () => { await api.copyText(formatTaskDeepLink({ taskId: task.id, organizationId })); setCopiedLink(true) })
        }}>{copiedLink ? <CheckCircle2 size={16} aria-hidden="true" /> : <Link2 size={16} aria-hidden="true" />}</Button>
        <FeedbackNotice tone="success" message={copiedLink ? t('已复制链接', 'Link copied') : ''} />
        {writable && openChat && runTask && newTaskChat && <TaskAgentActions api={api} snapshot={snapshot} task={task}
          pending={pending} runTask={runTask} newChat={newTaskChat} openChat={openChat} />}
        <TaskMoreMenu api={api} task={task} snapshot={snapshot} project={project} pending={pending} writable={writable} branchShortcut={branchShortcut}
          canArchive={spaceWritable(space)} change={patch => updateProperty(patch)}
          favorite={toggleFavorite}
          addLink={() => show('link')} link={() => showRelation(null)}
          createRelated={snapshot.workspace.supportsTaskRelatedCreate ? () => show('create-related') : undefined}
          assign={() => show('assignee')} archive={() => show('archive')}
          remove={canDelete ? () => show('delete') : undefined}
          move={writable && space?.role === 'admin' && openMove ? () => openMove(task.id) : undefined} />
      </div>
    </div>
    <div className="project-detail-scroll">
      <div className="task-detail-header">
        {forwarded && <FeedbackNotice tone="success" message={t('已转发到对方的收件箱。', 'Forwarded to their inbox.')} />}
        {parent && <div className="project-relation">
          <Button type="button" className="project-backlink project-parent-link" onClick={() => openTask(parent.id)} title={parent.title}
            aria-label={t(`打开父任务 ${parent.key}，${parent.title}，${parentState}，已完成 ${finishedSiblings}/${siblings.length} 子任务`,
              `Open parent task ${parent.key}, ${parent.title}, ${parentState}, ${finishedSiblings} of ${siblings.length} subtasks completed`)}>
            {parentType && <TaskTypeIconMark {...parentType} compact />}
            <span className="project-parent-title">{parent.key} · {parent.title}</span>
            <span className="task-parent-status">{parentStatus && <TaskStatusMark status={parentStatus} />}{parentState}</span>
            <small className="team-muted" aria-hidden="true">{finishedSiblings}/{siblings.length}</small>
            <ChevronRight size={13} aria-hidden="true" />
          </Button>
          {writable && <Button type="button" className="icon-button" aria-label={t('解除父任务', 'Remove parent task')} disabled={pending}
            onClick={() => updateProperty({ parentId: null })}><X size={14} /></Button>}
        </div>}
        <h2>{task.title}</h2>
        {sources.map(document => <Button key={document.id} type="button" variant="ghost" size="sm" className="task-document-source"
          disabled={!openDocument} onClick={() => openDocument?.(document.id)} title={document.title}>
          <FileText size={15} aria-hidden="true" /><span>{document.title}</span>
        </Button>)}
        {task.origin?.type === 'agent-draft' && <div className="task-draft-origin">
          <span><Bot size={14} aria-hidden="true" />由 {sourceAgent?.name ?? draftSource?.agent?.name ?? 'Agent'} 起草</span>
          {draftSource && openChat && <Button type="button" variant="ghost" size="sm" onClick={() => openChat(draftSource.id)}>{t('查看起草记录', 'View draft history')}<ChevronRight size={13} aria-hidden="true" /></Button>}
        </div>}
        <div className="project-tag-row">
          <span className="team-tag task-type-detail-tag">{type && <TaskTypeIconMark {...type} />}{type?.name ?? '任务'}</span>
          {task.archived && <span className="team-tag">{t('已归档', 'Archived')}</span>}
          <span className="task-detail-labels">
            {task.labels.map(id => config.labels.find(label => label.id === id)).map(label => label && <span className="team-tag" key={label.id}>{label.color && <LabelColor color={label.color} />}{label.name}</span>)}
            {writable && !!config.labels.length && <Popover>
              <PopoverTrigger asChild><Button type="button" variant="outline" size="xs" aria-label={t('调整任务标签', 'Edit task labels')} disabled={pending}><Plus size={13} />{t('标签', 'Labels')}</Button></PopoverTrigger>
              <PopoverContent align="start" className="task-label-picker-popover" aria-label={t('任务标签', 'Task labels')}>
                <TaskLabelPicker menu config={config} value={task.labels} onChange={labels => updateProperty({ labels })} disabled={pending} />
              </PopoverContent>
            </Popover>}
          </span>
        </div>
        {task.triage?.outcome && <div className="project-triage-note project-triage-result">
          <span role="status"><CheckCircle2 size={15} aria-hidden="true" /><span>{{
            accepted: t('已接受', 'Accepted'), rejected: t('已拒绝', 'Rejected'), duplicate: t('已标记为重复', 'Marked as duplicate'),
          }[task.triage.outcome]}{task.triage.reason && ` · ${task.triage.reason}`}</span></span>
          {reasonComment && <Button type="button" size="sm" variant="outline" onClick={() => {
            setTab('activity')
            setReasonFocus({ id: reasonComment.id })
          }}>{t('查看拒绝原因评论', 'Open rejection comment')}</Button>}
        </div>}
        {task.triage?.snoozedUntil && task.triage.snoozedUntil > Date.now()
          ? <p className="project-triage-note">{t('稍后处理', 'Snoozed')} · {new Date(task.triage.snoozedUntil).toLocaleString(language)}</p> : null}
        <div className="task-detail-jumps"><Button type="button" variant="ghost" size="sm" onClick={() => propertyRegion.current?.focus()}>{t('跳至任务属性', 'Skip to task properties')}</Button><Button type="button" variant="ghost" size="sm" onClick={() => bodyRegion.current?.focus()}>{t('跳至任务正文', 'Skip to task content')}</Button></div>
      </div>
      <div className="task-detail-columns">
        <aside ref={propertyRegion} tabIndex={-1} className="task-detail-properties" aria-label={t('任务属性', 'Task properties')}>
          <div className="project-property-grid">
            <h3 className="task-detail-properties-title">{t('属性', 'Properties')}</h3>
            <div><span>{t('状态', 'Status')}</span>{writable
              ? <TaskStatusPicker value={task.status} statuses={statuses} current={status} disabled={pending} choose={id => { if (task.status !== id) updateProperty({ status: id }) }}
                manage={space?.role === 'admin' ? () => setDialog('statuses') : undefined} />
              : <strong className="task-inline-status-value">{status && <TaskStatusMark status={status} />}{statusName(task, project, statusLocale)}</strong>}
              {duplicateOf && <Button type="button" className="project-text-button project-duplicate-target" onClick={() => openTask(duplicateOf.id)}>
                <Link2 size={13} aria-hidden="true" />{duplicateOf.key} · {duplicateOf.title}
              </Button>}
            </div>
            <div><span>{t('处理人', 'Assignee')}</span>{writable && snapshot.workspace.supportsMultipleTaskAssignees && config.allowMultipleAssignees ? <MultipleAssigneePicker value={taskAssignees(task).map(taskAssigneeKey)} hasHidden={task.hasHiddenAssignees} disabled={pending}
              members={space?.members ?? []} agents={assignableAgents} crews={assignableCrews} agentSnapshots={task.agentSnapshots} onChange={values => updateProperty({ assignment: assigneeDelta(taskAssignees(task), values) })} /> : writable ? <AssigneePicker value={currentAssignment} currentName={assigneeName(task, snapshot, language)} disabled={pending}
              members={(space?.members ?? []).map(member => ({ id: member.id, name: member.name }))} agents={assignableAgents} crews={assignableCrews}
              onChange={value => { const [kind, id] = value.split(':'); updateProperty({ assignee: kind === 'member' || kind === 'agent' || kind === 'crew' ? { kind, id } : null }) }} />
              : <strong>{assigneeName(task, snapshot, language)}</strong>}</div>
            <div><span>{t('优先级', 'Priority')}</span>{writable ? <Select aria-label={t('任务优先级', 'Task priority')} value={task.priority} disabled={pending} onChange={event => updateProperty({ priority: event.target.value as TaskPriority })}>
              {taskPriorityOptions(snapshot.workspace.organizationTaskDefaults?.priorityLevels, task.priority, language).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </Select> : <strong>{taskPriorityLabel(task.priority, language)}</strong>}</div>
            {((config.estimateScheme ?? 'off') !== 'off' || task.estimate !== undefined) && <div><span>{t('估点', 'Estimate')}</span>{writable && config.estimateScheme && config.estimateScheme !== 'off'
              ? <TaskEstimateSelect label={t('任务估点', 'Task estimate')} value={task.estimate === undefined ? '' : String(task.estimate)} scheme={config.estimateScheme} disabled={pending} onChange={value => {
                const estimate = value === '' ? null : Number(value)
                if (estimate !== (task.estimate ?? null)) updateProperty({ estimate })
              }} /> : <strong>{task.estimate ?? t('未估点', 'Not estimated')}</strong>}</div>}
            <div><span>{t('截止日期', 'Due date')}</span>{writable ? <Popover open={dateEdit?.taskId === task.id} onOpenChange={open => { if (open) editDates(); else if (!pending) setDateEdit(undefined) }}>
              <PopoverTrigger asChild><Button type="button" className="project-property-edit" disabled={pending}
                aria-label={task.dueDate ? t(`编辑截止日期 ${task.dueDate}`, `Edit due date, ${task.dueDate}`) : t('设置截止日期', 'Set due date')}>{task.dueDate || t('未设置', 'Not set')}</Button></PopoverTrigger>
              <PopoverContent ref={datePopover} className="task-detail-date-popover" align="start" collisionPadding={12} aria-label={t('设置任务日期', 'Set task dates')} onOpenAutoFocus={event => {
                event.preventDefault()
                const target = dateFocusStart.current ? startDateInput.current : datePopover.current?.querySelector<HTMLButtonElement>('.reui-calendar-nav-button:not(:disabled)')
                target?.focus({ preventScroll: true })
              }} onCloseAutoFocus={event => {
                const target = dateFocusStart.current && (startDateTrigger.current ?? morePropertiesTrigger.current)
                if (target) { event.preventDefault(); target.focus({ preventScroll: true }) }
              }}>
                {dateEdit?.taskId === task.id && <form className="project-inline-date" onSubmit={event => {
                  event.preventDefault()
                  updateProperty({ startDate: dateEdit.start || null, dueDate: dateEdit.due || null }, dateEdit.revision, () => setDateEdit(undefined))
                }}>
                  <div className="task-detail-date-body"><Calendar key={task.id} mode="single" locale={language === 'en' ? enUS : zhCN} defaultMonth={parseDateInput(dateEdit.due) ?? parseDateInput(dateEdit.start) ?? new Date()} selected={parseDateInput(dateEdit.due)}
                    disabled={dateEdit.start ? [{ before: parseDateInput(dateEdit.start)! }] : undefined}
                    onSelect={date => { if (date) setDateEdit(current => current && { ...current, due: formatDateInput(date) }) }} />
                  {dateEdit.showStart && <label>{t('开始', 'Start')}<DateField ref={startDateInput} aria-label={t('任务开始日期', 'Task start date')} type="date" value={dateEdit.start} max={dateEdit.due || undefined} onChange={event => setDateEdit({ ...dateEdit, start: event.target.value })} /></label>}
                  <label>{t('截止', 'Due')}<DateField showCalendar={false} ref={dueDateInput} aria-label={t('任务截止日期', 'Task due date')} type="date" value={dateEdit.due} min={dateEdit.start || undefined} onChange={event => setDateEdit({ ...dateEdit, due: event.target.value })} /></label></div>
                  <div className="team-inline task-detail-date-footer"><Button type="button" className="secondary-button" disabled={pending || !dateEdit.due}
                    aria-label={t('清空截止日期', 'Clear due date')} onClick={() => setDateEdit({ ...dateEdit, due: '' })}>{t('清空', 'Clear due date')}</Button>
                    <Button type="submit" className="secondary-button" disabled={pending}>{t('保存日期', 'Save dates')}</Button>
                    <Button type="button" className="secondary-button" disabled={pending} onClick={() => setDateEdit(undefined)}>{t('取消', 'Cancel')}</Button></div>
                </form>}
              </PopoverContent>
            </Popover> : <strong>{task.dueDate || t('未设置', 'Not set')}</strong>}</div>
            {task.startDate && dateEdit?.taskId !== task.id && <div><span>{t('开始日期', 'Start date')}</span>{writable ? <Button ref={startDateTrigger} type="button" className="project-property-edit" disabled={pending} onClick={() => editDates(true)} aria-label={t(`编辑开始日期 ${task.startDate}`, `Edit start date, ${task.startDate}`)}>{task.startDate}</Button> : <strong>{task.startDate}</strong>}</div>}
            {(writable && iterationsEnabled || task.iterationId) && <div><span>{t('迭代', 'Iteration')}</span>{writable ? <Combobox label={t('任务迭代', 'Task iteration')} value={task.iterationId ?? ''} disabled={pending} searchPlaceholder={t('搜索迭代', 'Search iterations')} onValueChange={value => { if (value !== (task.iterationId ?? '')) updateProperty({ iterationId: value || null }) }} groups={[{ options: [
              { value: '', label: t('无迭代', 'No iteration') }, ...(task.iterationId && !iterations.some(item => item.id === task.iterationId) ? [{ value: task.iterationId, label: t('当前迭代不可用', 'Current iteration unavailable'), disabled: true }] : []),
              ...iterations.map(item => ({ value: item.id, label: item.name, description: `${iterationScheduleLabel(item, language)} · ${iterationStatusLabel(item.status, language)}` })),
            ] }]} /> : <strong>{project.iterations.find(item => item.id === task.iterationId)?.name}</strong>}</div>}
            {(writable && epicsEnabled || task.epicId) && <div><span>{t('专项', 'Epic')}</span>{writable ? <Select aria-label={t('任务专项', 'Task epic')} value={task.epicId ?? ''} disabled={pending} onChange={event => updateProperty({ epicId: event.target.value || null })}>
              <option value="">{t('无专项', 'No epic')}</option>{task.epicId && !epics.some(item => item.id === task.epicId) && <option value={task.epicId}>{t('当前专项不可用', 'Current epic unavailable')}</option>}{epics.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select> : <strong>{project.epics.find(item => item.id === task.epicId)?.name}</strong>}</div>}
            {scalarFields.filter(field => !hiddenFields.includes(field)).map(field => <TaskInlineField key={field.id} field={field} value={task.fields[field.id]}
              openInitially={shownFields.includes(field.id) && !Object.hasOwn(task.fields, field.id)}
              revision={task.updatedAt} pending={pending} error={error} openLink={openWebLink}
              members={space?.members ?? []} {...fieldChoices}
              save={writable ? (value, revision, done) => updateField(field.id, value, revision, done) : undefined} />)}
            {writable && (hiddenFields.length > 0 || !task.startDate && !(dateEdit?.taskId === task.id && dateEdit.showStart)) && <div>
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild><Button ref={morePropertiesTrigger} type="button" size="sm" variant="outline" disabled={pending}>{t('更多属性', 'More properties')}<ChevronDown size={14} /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="start" aria-label={t('更多任务属性', 'More task properties')} onCloseAutoFocus={event => {
                  if (openNewProperty.current) { event.preventDefault(); openNewProperty.current = false }
                }}>
                  {!task.startDate && !(dateEdit?.taskId === task.id && dateEdit.showStart) && <DropdownMenuItem onSelect={() => { openNewProperty.current = true; editDates(true) }}>{t('开始日期', 'Start date')}</DropdownMenuItem>}
                  {hiddenFields.map(field => <DropdownMenuItem key={field.id} onSelect={() => {
                    openNewProperty.current = true
                    setShownFields(current => [...current, field.id])
                  }}>{field.name}</DropdownMenuItem>)}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>}
          </div>
          {parent && <section className="task-parent-card" aria-label={t('父任务', 'Parent task')}>
            <h3>{t('父任务', 'Parent task')}</h3>
            <Button type="button" variant="ghost" className="project-detail-row task-parent-card-link"
              aria-label={t(`在属性中打开父任务 ${parent.key}，${parent.title}，${parentState}`, `Open parent task ${parent.key}, ${parent.title}, ${parentState}`)} title={parent.title}
              onClick={() => openTask(parent.id)}>
              {parentType && <TaskTypeIconMark {...parentType} compact />}
              <span className="task-parent-card-identity"><small>{parent.key}</small><strong>{parent.title}</strong></span>
              <span className="task-parent-status">{parentStatus && <TaskStatusMark status={parentStatus} />}{parentState}</span>
            </Button>
          </section>}
          <dl className="task-creation-metadata" aria-label={t('创建信息', 'Creation details')}>
            <div><dt>{t('创建人', 'Created by')}</dt><dd>{creatorName}</dd></div>
            <div><dt>{t('创建时间', 'Created')}</dt><dd>{createdTime}</dd></div>
          </dl>
        </aside>
        <section ref={bodyRegion} tabIndex={-1} className="task-detail-body" aria-label={t('任务正文与动态', 'Task content and activity')}>
          {error && !dialog && !commentTask && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
          <div className="project-description">
            {task.description ? <ReactMarkdown skipHtml remarkPlugins={[remarkGfm, remarkUnderline]}
              urlTransform={url => parseTaskDeepLink(url) ? url : defaultUrlTransform(url)} components={{
              ...markdownTableComponents,
              a: ({ href, children }) => href && parseTaskDeepLink(href) ? renderTaskReference(href, children)
                : <Button type="button" className="project-text-button" disabled={!href} onClick={() => href && openWebLink(href)}>{children}</Button>,
              img: ({ alt }) => <span>{alt}</span>,
            }}>{task.description}</ReactMarkdown> : <p className="team-muted">{t('暂无描述', 'No description')}</p>}
          </div>
          <div className="project-inline-actions">
            {writable && <>
              <Button type="button" variant="ghost" size="sm" aria-label={t('从正文创建子任务', 'Create subtask from task content')} disabled={pending} onClick={() => show('child')}><Plus size={14} aria-hidden="true" />{t('子任务', 'Subtasks')}</Button>
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild><Button ref={bodyMenuTrigger} type="button" variant="ghost" size="sm" mode="icon" aria-label={t('任务正文更多操作', 'More task content actions')} disabled={pending}><MoreHorizontal size={16} /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="start" aria-label="任务正文操作" onCloseAutoFocus={event => { if (openBodyDialog.current) { event.preventDefault(); openBodyDialog.current = false } }}>
                  <DropdownMenuItem onSelect={() => { openBodyDialog.current = true; show('link') }}><Link2 size={14} />{t('添加链接', 'Add link')}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => { openBodyDialog.current = true; showRelation(bodyMenuTrigger.current) }}><Link2 size={14} />{t('添加关联任务', 'Link existing task')}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button type="button" className="secondary-button" disabled={pending} onClick={() => mutate({ type: 'task.duplicate', id: task.id }, result => result.id && openTask(result.id))}><Copy size={14} />复制任务</Button>
            </>}
            {spaceWritable(space) && <Button type="button" className="secondary-button" onClick={() => show('archive')}><Archive size={14} />{task.archived ? t('恢复', 'Restore') : t('归档', 'Archive')}</Button>}
          </div>
          {assignedFields.filter(field => field.kind === 'richtext' && (hasFieldValue(field) || writable && shownFields.includes(field.id))).map(field =>
            <TaskRichTextField key={field.id} api={api} task={task} field={field} canEdit={writable} pending={pending}
              canCreateReference={snapshot.workspace.supportsTaskSelectionSubtask === true} openInitially={shownFields.includes(field.id) && !hasFieldValue(field)} openWebLink={openWebLink} taskReference={renderTaskReference} />)}
          {snapshot.workspace.supportsTaskAttachments && (writable || !!task.attachments?.length) && <section className="task-attachment-section" aria-label="任务附件">
            <h3>{t('附件', 'Attachments')}</h3><TaskAttachments files={task.attachments ?? []} busy={pending || taskAttachmentBusy} canAdd={(task.attachments?.length ?? 0) < maxTaskAttachments}
              add={writable ? () => void addTaskAttachments() : undefined}
              download={!task.archived && !space?.archived ? file => void downloadTaskFile(file) : undefined}
              remove={writable ? file => mutate({ type: 'task.removeAttachment', id: task.id, attachmentId: file.id, ifUpdatedAt: task.updatedAt }) : undefined}
              unavailable={!!task.archived || !!space?.archived} />
            {taskAttachmentNotice && <FeedbackNotice message={taskAttachmentNotice} />}{taskAttachmentError && <p className="team-error" role="alert" data-feedback="error">{taskAttachmentError}</p>}
          </section>}
          {(writable || children.length > 0) && <TaskSubtasks tasks={children} config={config} snapshot={snapshot}
            canCreate={writable} writable={spaceWritable(space)} pending={pending} mutate={mutate} open={openTask} create={() => show('child')} />}
          {(writable || related.length > 0 || relationNotice) && <section ref={relationSection} className="project-detail-section"
            aria-label={t('关联任务', 'Related tasks')} tabIndex={-1}>
            <div className="project-relation-heading">
              <h3>{related.length ? <Button type="button" className="project-section-toggle" aria-expanded={relationsOpen} aria-controls={relationsId} onClick={() => setRelationsOpen(!relationsOpen)}>
                <ChevronDown size={14} aria-hidden="true" />{t('关联任务', 'Related tasks')}
              </Button> : t('关联任务', 'Related tasks')}</h3>
              {writable && <Button ref={addRelationTrigger} type="button" variant="outline" size="xs" aria-label={t('添加关联任务', 'Add task relation')} disabled={pending} onClick={event => showRelation(event.currentTarget)}>
                <Link2 size={13} aria-hidden="true" />{t('添加关联', 'Add relation')}</Button>}
            </div>
            {relationNotice && <FeedbackNotice message={relationNotice} />}
            <div id={relationsId} hidden={!relationsOpen || !related.length} className="project-relation-list">{related.map(item => {
              const [source, target] = item.outgoing ? [task, item.task] : [item.task, task]
              const canRemove = !source.archived && spaceWritable(snapshot.workspace.spaces.find(space => space.id === source.spaceId))
              const relatedConfig = configFor(project, item.task.spaceId)
              const relatedType = relatedConfig.types.find(type => type.id === item.task.typeId)
              const relatedStatus = relatedConfig.statuses.find(status => status.id === item.task.status)
              const assignees = assigneeName(item.task, snapshot, language)
              return <div className="task-relation-item" key={`${item.task.id}-${item.typeId}-${item.outgoing}`}>
                <small className="task-relation-kind">{item.label}</small>
                <div className="project-relation task-relation-card">
                  <Button type="button" className="project-detail-row task-relation-open" onClick={() => openRelatedTask(item.task)} aria-label={t(
                    `打开关联任务 ${item.task.key}，${item.task.title}，${statusName(item.task, project, statusLocale)}，处理人 ${assignees}`,
                    `Open related task ${item.task.key}, ${item.task.title}, ${statusName(item.task, project, statusLocale)}, assignee ${assignees}`,
                  )}>
                    {relatedType && <TaskTypeIconMark {...relatedType} compact />}
                    <span className="task-relation-key">{item.task.key}</span><strong>{item.task.title}</strong>
                    <small className="project-relation-status task-relation-meta">{relatedStatus && <TaskStatusMark status={relatedStatus} />}{statusName(item.task, project, statusLocale)}</small>
                    <span className="task-relation-meta" title={t(`处理人：${assignees}`, `Assignee: ${assignees}`)}><CircleUserRound size={14} aria-hidden="true" /><span>{assignees}</span></span>
                  </Button>
                  {canRemove && <Button type="button" className="icon-button" aria-label={t(`移除与 ${item.task.key} 的关联`, `Remove relation to ${item.task.key}`)} disabled={pending}
                    onClick={event => removeRelation(source.id, target.id, item.typeId, event.currentTarget)}><X size={14} /></Button>}
                </div>
              </div>
            })}</div>
          </section>}
          {otherDocuments.length > 0 && <section className="project-detail-section"><h3>关联文档</h3>{otherDocuments.map(document =>
            <Button type="button" className="project-detail-row" key={document.id} disabled={!openDocument} onClick={() => openDocument?.(document.id)}><strong>{document.title}</strong><ChevronRight size={15} /></Button>)}</section>}
          {!!task.githubLinks?.length && <TaskCodeLinks links={task.githubLinks} open={url => void run.run(() => api.openLink(url))} />}
          {!!task.azureLinks?.length && <TaskCodeLinks provider="Azure Repos" links={task.azureLinks} open={url => void run.run(() => api.openLink(url))} />}
          {task.gitlabLinks && <>
            <TaskCodeLinks provider="GitLab" links={task.gitlabLinks.filter(link => link.source !== giteeUrl && link.source !== gitCodeUrl && link.source !== gongfengUrl)} open={url => void run.run(() => api.openLink(url))} />
            <TaskCodeLinks provider="Gitee" links={task.gitlabLinks.filter(link => link.source === giteeUrl)} open={url => void run.run(() => api.openLink(url))} />
            <TaskCodeLinks provider="GitCode" links={task.gitlabLinks.filter(link => link.source === gitCodeUrl)} open={url => void run.run(() => api.openLink(url))} />
            <TaskCodeLinks provider="腾讯工蜂" links={task.gitlabLinks.filter(link => link.source === gongfengUrl)} open={url => void run.run(() => api.openLink(url))} />
          </>}
          {(task.external || task.links.length > 0) && <section className="project-detail-section"><h3>外部引用</h3>
            {task.external && <Button type="button" className="project-detail-row" disabled={!task.external.url} onClick={() => {
              const url = task.external?.url
              if (url) void run.run(() => api.openLink(url))
            }}><strong>{task.external.provider} · {task.external.id}</strong>{task.external.url && <ExternalLink size={14} />}</Button>}
            {task.links.map(link => <div className="project-relation" key={link.id}>
              <Button type="button" className="project-detail-row" title={link.url} onClick={() => void run.run(() => api.openLink(link.url))}><strong>{link.title}</strong><ExternalLink size={14} /></Button>
              {writable && <Button type="button" className="icon-button" aria-label={`移除链接 ${link.title}`} disabled={pending}
                onClick={() => mutate({ type: 'task.unlink', id: task.id, linkId: link.id })}><X size={14} /></Button>}
            </div>)}
          </section>}
          <section className="project-detail-section">
            <SegmentedToggle
              size="sm"
              ariaLabel={t('任务动态', 'Task discussion and activity')}
              value={tab}
              onValueChange={setTab}
              options={[
                { value: 'comments', label: t('评论', 'Comments'), icon: <MessageSquare size={15} />, badge: commentCount },
                { value: 'activity', label: t('动态', 'Activity'), icon: <History size={15} />, badge: task.activity.length },
                { value: 'chats', label: t('对话记录', 'Conversations'), icon: <MessagesSquare size={15} />, badge: chats.length },
              ]}
            />
            {tab === 'activity' && !!task.agentSnapshots?.length && <ul className="task-agent-snapshots" aria-label={t('已删除 Agent 的历史快照', 'Deleted agent snapshots')}>
              {task.agentSnapshots.map(agent => <li key={agent.id}>
                <AgentIcon agent={agent} size={16} />
                <div><strong>{agent.name}</strong>{agent.roleTitle && agent.roleTitle !== agent.name && <span> · {agent.roleTitle}</span>}
                  <small>{t('已删除 Agent', 'Deleted agent')}</small>
                  {agent.description && <p>{agent.description}</p>}
                </div>
              </li>)}
            </ul>}
            {tab === 'activity' && <ol className="project-activity">{activityRows.map(row => 'chat' in row
              ? <li key={`chat:${row.chat.id}`}><TaskConversationCard chat={row.chat} open={openChat} /></li>
              : <li key={row.event.id}><strong>{row.event.authorName}</strong> {row.event.detail}<time dateTime={new Date(row.time).toISOString()}>{shortDateTime.format(row.time)}</time></li>)}</ol>}
            {tab === 'chats' && (chats.length ? chats.map(chat => <TaskConversationCard key={chat.id} chat={chat} open={openChat} />)
              : <div className="task-chat-empty"><MessageSquare size={18} aria-hidden="true" /><p>{t('暂无可访问的任务对话', 'No task conversations available')}</p></div>)}
            {tab !== 'chats' && <TaskComments api={api} task={task} account={snapshot.account} snapshot={snapshot} openChat={openChat} actorId={snapshot.account.current?.id}
              writable={writable} canModerate={space?.role === 'admin'} supportsCommentActions={snapshot.workspace.supportsTaskCommentActions === true}
              supportsReactions={snapshot.workspace.supportsTaskCommentReactions === true} supportsAttachments={snapshot.workspace.supportsTaskCommentAttachments === true} canDownloadAttachments={!task.archived && !space?.archived}
              pending={pending} mutate={mutate} error={error} initialCommentId={initialCommentId} focusComment={reasonFocus} sendKey={sendKey}
              onShare={comment => forward({ kind: 'task-comment', id: task.id, commentId: comment.id })}
              onCreate={(comment, asChild) => setCommentTask({ comment, asChild })} />}
          </section>
          {run.error && !dialog && <p className="team-error" role="alert" data-feedback="error">{run.error}</p>}
        </section>
      </div>
    </div>
    {forwarding && <ResourceForwardDialog api={api} snapshot={snapshot} resource={forwarding}
      close={() => setForwarding(undefined)} sent={() => setForwarded(true)} />}
    {space && writable && commentTask && <TaskForm api={api} context={context} space={space}
      dialogTitle={commentTask.asChild ? t('从评论创建子任务', 'Create subtask from comment') : t('从评论创建任务', 'Create task from comment')} preset={{
        title: (commentTask.comment.body.split(/\r?\n/).find(line => line.trim())?.trim() ?? commentTask.comment.attachments?.[0]?.name)?.slice(0, 200),
        description: [commentTask.comment.body, organizationId && `[${t('查看来源评论', 'View source comment')}](${formatTaskDeepLink({ taskId: task.id, organizationId, commentId: commentTask.comment.id })})`].filter(Boolean).join('\n\n'),
        ...(commentTask.asChild ? { parentId: task.id, epicId: task.epicId, iterationId: task.iterationId } : {}),
      }} close={() => setCommentTask(undefined)} saved={openTask} />}
    {space && (dialog === 'edit' || dialog === 'child') && <TaskForm api={api} key={dialog} context={context} space={space} task={dialog === 'edit' ? task : undefined}
      preset={dialog === 'child' ? { parentId: task.id, epicId: task.epicId, iterationId: task.iterationId } : undefined} close={dismiss} saved={openTask} />}
    {space?.role === 'admin' && dialog === 'statuses' && <Modal title="管理任务状态" className="team-dialog-wide project-modal task-status-management-modal" onClose={() => { if (!pending) dismiss() }}>
      <ProjectSettings context={context} space={space} initialCategory="statuses" fixedCategory />
    </Modal>}
    {space && writable && dialog === 'create-related' && <TaskForm api={api} context={context} space={space} relatedFrom={task}
      dialogTitle={t('创建关联任务', 'Create related task')} submitLabel={t('创建并关联', 'Create and link')} close={dismiss} saved={openTask} />}
    {space && writable && dialog === 'assignee' && <Modal title={t('更改处理人', 'Change assignee')} onClose={dismiss} className="project-modal">
      <div className="team-form">
        {snapshot.workspace.supportsMultipleTaskAssignees && config.allowMultipleAssignees ? <MultipleAssigneePicker value={taskAssignees(task).map(taskAssigneeKey)} hasHidden={task.hasHiddenAssignees} disabled={pending}
          members={space.members ?? []} agents={assignableAgents} crews={assignableCrews} agentSnapshots={task.agentSnapshots} onChange={values => updateProperty({ assignment: assigneeDelta(taskAssignees(task), values) })} /> : <AssigneePicker value={currentAssignment} currentName={assigneeName(task, snapshot, language)} disabled={pending}
          members={(space.members ?? []).map(member => ({ id: member.id, name: member.name }))}
          agents={assignableAgents} crews={assignableCrews}
          onChange={value => {
            const [kind, id] = value.split(':')
            updateProperty({ assignee: kind === 'member' || kind === 'agent' || kind === 'crew' ? { kind, id } : null }, task.updatedAt, dismiss)
          }} />}
        {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
        <div className="team-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={dismiss}>{t('取消', 'Cancel')}</Button></div>
      </div>
    </Modal>}
    {dialog === 'accept' && detailedAcceptance && space && <TaskTriageAcceptDialog task={task} space={space} snapshot={snapshot} project={project}
      pending={pending} error={error} mutate={mutate} close={dismiss} accepted={() => { setTab('activity'); dismiss() }} />}
    {dialog === 'relation' && writable && <TaskRelationPicker api={api} task={task} project={project} snapshot={snapshot}
      pending={pending} close={dismiss} saved={() => {
        setRelationNotice(t('已保存关联', 'Relation saved'))
        setRelationsOpen(true)
        dismiss()
      }} />}
    {dialogTitle && <Modal title={dialog === 'reject' ? `${dialogTitle} · ${task.key}` : dialogTitle} onClose={() => { if (!pending) dismiss() }}
      className={dialog === 'reject' || dialog === 'duplicate' ? 'task-triage-dialog' : 'project-modal'}>
      <form className="team-form" onSubmit={submitDialog}>
        {dialog === 'duplicate' && <TaskTriageDuplicatePicker options={options} selected={otherId} choose={setOtherId} pending={pending}
          statusLabel={item => statusName(item, project, statusLocale)} />}
        {dialog === 'link' && <>
          <label>{t('标题', 'Title')}<Input data-initial-focus value={linkTitle} onChange={event => setLinkTitle(event.target.value)} maxLength={160} required /></label>
          <label>{t('网页地址', 'Web address')}<Input type="url" value={linkUrl} onChange={event => setLinkUrl(event.target.value)} maxLength={2048} required placeholder="https://" /></label>
        </>}
        {dialog === 'archive' && <p className="team-muted">{task.archived ? t('恢复后，任务会重新出现在日常工作视图中。', 'Restoring the task returns it to regular work views.')
          : t('归档后可在任务的「已归档」筛选中查看或恢复。', 'Use the archived task filter to find or restore this task.')}</p>}
        {dialog === 'delete' && <>
          <p>{t(`将「${task.key} · ${task.title}」移入任务回收站？`, `Move “${task.key} · ${task.title}” to task trash?`)}</p>
          <p className="team-muted">{t('删除后会从任务列表和关联中隐藏。空间成员可以在任务回收站恢复。', 'The task will be hidden from task lists and relations. Space members can restore it from task trash.')}</p>
          {hasChildren && <p className="team-error" data-feedback="error">{t('请先移出或删除现有子任务，包括已归档的子任务。', 'Move or delete existing subtasks first, including archived subtasks.')}</p>}
        </>}
        {dialog === 'reject' && <div className="task-triage-body"><p className="task-triage-title">{task.title}</p>
          <label>{t('拒绝原因（选填）', 'Rejection reason (optional)')}<Textarea data-initial-focus rows={3} value={reason} onChange={event => setReason(event.target.value)} maxLength={4000} disabled={pending}
            aria-describedby={snapshot.workspace.supportsTaskTriageRejectReasonComment ? 'triage-reject-reason-info' : undefined} /></label>
          {snapshot.workspace.supportsTaskTriageRejectReasonComment && <p id="triage-reject-reason-info" className="team-muted">{t('填写的原因会作为可回复的任务评论发布。', 'The reason will be posted as a comment that people can reply to.')}</p>}
        </div>}
        {(dialog === 'accept' || dialog === 'duplicate') && <label>分拣说明<Textarea rows={3} value={reason} onChange={event => setReason(event.target.value)} maxLength={4000} /></label>}
        {triageStale && <div className="task-triage-conflict" role="status" data-feedback="warning"><span>任务已有修改。重新载入状态后可继续，草稿会保留。</span>
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => setTriageRevision(task.updatedAt)}>重新载入状态</Button></div>}
        {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
        <div className={`team-actions${dialog === 'reject' ? ' task-triage-footer' : ''}`}>
          {dialog === 'reject' && rejectSubscription && <label className="task-triage-subscribe"><Switch size="sm" checked={subscribeOnReject} onCheckedChange={setSubscribeOnReject} disabled={pending} />{t('订阅更新', 'Subscribe to updates')}</label>}
          <Button type="button" className="secondary-button" data-initial-focus={dialog === 'delete' ? '' : undefined} disabled={pending} onClick={dismiss}>{t('取消', 'Cancel')}</Button>
          <Button className={dialog === 'delete' ? undefined : 'team-primary'} variant={dialog === 'delete' ? 'destructive' : undefined}
            disabled={pending || run.pending || triageStale || dialog === 'duplicate' && !validDuplicateTarget || dialog === 'delete' && (!canDelete || hasChildren)}>{dialogTitle}</Button></div>
      </form>
    </Modal>}
  </section>
}

const turnStates: Record<string, string> = { starting: '准备中', running: '执行中', stopping: '停止中', completed: '已完成', failed: '执行失败', stopped: '已停止' }

function TaskConversationCard({ chat, open }: { chat: Conversation; open?: (id: string) => void }) {
  const turn = chat.turns.at(-1)
  const agent = chat.agent?.name ?? '小助手'
  return <Button type="button" className="project-detail-row task-chat-history-row" disabled={!open} onClick={() => open?.(chat.id)}>
    <span className="task-chat-history-heading">
      <MessageSquare size={15} aria-hidden="true" />
      <strong>{chat.title}</strong>
      <small>{turnStates[turn?.state ?? ''] ?? '等待执行'}</small>
      <time dateTime={new Date(chat.updatedAt).toISOString()}>{shortDateTime.format(chat.updatedAt)}</time>
      <ChevronRight size={14} aria-hidden="true" />
    </span>
    {turn && <span className="task-chat-history-excerpt">
      {turn.prompt && <span><b>{turn.authorName ?? '用户'}</b> {turn.prompt}</span>}
      {turn.reply && <span><b>{agent}</b> {turn.reply}</span>}
    </span>}
  </Button>
}


