import type { Snapshot } from '../../shared/application-api'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { activeTaskFields, isOpenIteration, taskPriorityOptions, taskStatusLabel, taskTriageAcceptStatuses, taskAssignees, taskAssigneeKey } from '../../shared/project'
import type { ProjectTask, ProjectView, TaskAssignee, TaskPriority, TaskTriageAcceptProperties } from '../../shared/project'
import type { Space } from '../../shared/workspace'
import { Modal } from './Modal'
import { MultipleAssigneePicker, taskAgentAssignees } from './AssigneePicker'
import { assigneeName, configFor } from './project-ui'
import type { ProjectMutation } from './project-ui'
import { TaskFieldInput } from './TaskFieldInput'
import { TaskLabelPicker } from './TaskLabelPicker'
import { useTaskStatusLanguage } from './task-status-language'
import { Button, ButtonArrow } from './ui-kit/Button'
import { Combobox } from './ui-kit/Combobox'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { Select } from './ui-kit/Select'
import { Textarea } from './ui-kit/Textarea'
import { Switch } from './ui-kit/Switch'
import './task-triage.css'

export function TaskTriageAcceptDialog({ task, space, snapshot, project, pending, error, mutate, close, accepted }: {
  task: ProjectTask; space: Space; snapshot: Snapshot; project: ProjectView; pending: boolean; error: string
  mutate: ProjectMutation; close: () => void; accepted: () => void
}) {
  const statusLocale = useTaskStatusLanguage()
  const config = configFor(project, space.id)
  const statuses = taskTriageAcceptStatuses(config, task.typeId)
  const defaultStatus = statuses.find(status => status.id === config.defaultStatusId)
    ?? statuses.find(status => status.group === 'backlog') ?? statuses[0]
  const [revision, setRevision] = useState(task.updatedAt)
  const [patch, setPatch] = useState<TaskTriageAcceptProperties>({})
  const [assignmentValues, setAssignmentValues] = useState(() => taskAssignees(task).map(taskAssigneeKey))
  const [comment, setComment] = useState('')
  const [subscribe, setSubscribe] = useState(true)
  const stale = task.updatedAt !== revision
  const statusId = patch.status ?? defaultStatus?.id ?? ''
  const statusAvailable = statuses.some(status => status.id === statusId)
  const assignee = patch.assignee === undefined ? task.assignee : patch.assignee
  const assignment = assignee ? `${assignee.kind}:${assignee.id}` : ''
  const members = space.members ?? []
  const agents = taskAgentAssignees(snapshot, space.id)
  const crews = (snapshot.workspace.operations?.crews ?? []).filter(crew => crew.spaceId === space.id && !crew.archived)
  const epics = project.epics.filter(item => item.spaceId === space.id || item.additionalSpaceIds.includes(space.id))
  const iterations = project.iterations.filter(item => item.spaceId === space.id && (isOpenIteration(item) || item.id === task.iterationId))
  const fields = activeTaskFields(config, task.typeId)
  const labelIds = patch.labels ?? task.labels
  const selectedLabels = config.labels.filter(label => labelIds.includes(label.id))
  const labelText = selectedLabels.length > 1 ? `${selectedLabels.length} 个标签` : selectedLabels[0]?.name ?? '无标签'

  function submit(event: FormEvent) {
    event.preventDefault()
    if (pending || stale || !statusAvailable) return
    mutate({ type: 'task.triage', id: task.id, action: 'accept', ifUpdatedAt: revision,
      accept: { ...patch, status: statusId }, comment: comment.trim() || undefined, ...(snapshot.workspace.supportsTaskSubscriptions ? { subscribe } : {}) }, accepted)
  }

  function setAssignee(value: string) {
    const [kind, id] = value.split(':')
    const next: TaskAssignee | null = kind === 'member' || kind === 'agent' || kind === 'crew' ? { kind, id } : null
    setPatch(previous => ({ ...previous, assignee: next }))
  }

  return <Modal title={`接受任务 · ${task.key}`} onClose={() => { if (!pending) close() }} className="task-triage-dialog">
    <form className="team-form" onSubmit={submit}>
      <div className="task-triage-body">
        <p className="task-triage-title">{task.title}</p>
        <label>评论（选填）<Textarea data-initial-focus aria-label="分拣评论" value={comment} onChange={event => setComment(event.target.value)}
          rows={3} maxLength={8000} placeholder="说明分拣决定，或记录下一步" disabled={pending} /></label>
        <fieldset className="task-triage-properties" disabled={pending}>
          <legend>任务属性</legend>
          <div><span>状态</span><Select aria-label="接受后状态" value={statusId} onChange={event => setPatch(previous => ({ ...previous, status: event.target.value }))} disabled={pending || !statuses.length}>
            {!statusAvailable && <option value={statusId}>{statuses.length ? '请选择状态' : '无可用状态'}</option>}
            {statuses.map(status => <option key={status.id} value={status.id}>{taskStatusLabel(status, statusLocale)}</option>)}
          </Select></div>
          <div><span>处理人</span>{snapshot.workspace.supportsMultipleTaskAssignees && config.allowMultipleAssignees ? <MultipleAssigneePicker label="接受后处理人" value={assignmentValues} hasHidden={task.hasHiddenAssignees} disabled={pending}
              members={members} agents={agents} crews={crews.filter(item => item.canStart)} agentSnapshots={task.agentSnapshots} onChange={values => {
              setAssignmentValues(values)
              const before = taskAssignees(task)
              const oldKeys = before.map(taskAssigneeKey)
              const add = values.filter(key => !oldKeys.includes(key)).map(key => { const [kind, ...id] = key.split(':'); return { kind: kind as TaskAssignee['kind'], id: id.join(':') } })
              setPatch(previous => ({ ...previous, assignment: { mode: 'modify', add, remove: before.filter(item => !values.includes(taskAssigneeKey(item))) } }))
            }} /> : <Combobox label="接受后处理人" value={assignment} onValueChange={setAssignee} disabled={pending}
            valueLabel={patch.assignee === undefined ? assigneeName(task, snapshot) : undefined} searchPlaceholder="搜索成员、Agent 或小队"
            groups={[
              { options: [{ value: '', label: '未指派' }] },
              { label: '成员', options: members.map(item => ({ value: `member:${item.id}`, label: item.name })) },
              { label: 'Agent', options: agents.map(item => ({ value: `agent:${item.id}`, label: item.name, description: item.description })) },
              { label: '小队', options: crews.filter(item => item.canStart).map(item => ({ value: `crew:${item.id}`, label: item.name })) },
            ].filter(group => group.options.length)} />}</div>
          <div><span>优先级</span><Select aria-label="接受后优先级" value={patch.priority ?? task.priority} disabled={pending} onChange={event => {
            const priority = event.target.value as TaskPriority
            setPatch(previous => ({ ...previous, priority }))
          }}>{taskPriorityOptions(snapshot.workspace.organizationTaskDefaults?.priorityLevels, task.priority).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select></div>
          <div><span>专项</span><Combobox label="接受后专项" value={(patch.epicId === undefined ? task.epicId : patch.epicId) ?? ''}
            onValueChange={value => setPatch(previous => ({ ...previous, epicId: value || null }))} disabled={pending} searchPlaceholder="搜索专项"
            groups={[{ options: [{ value: '', label: '无专项' }, ...epics.map(item => ({ value: item.id, label: item.name }))] }]} /></div>
          <div><span>迭代</span><Combobox label="接受后迭代" value={(patch.iterationId === undefined ? task.iterationId : patch.iterationId) ?? ''}
            onValueChange={value => setPatch(previous => ({ ...previous, iterationId: value || null }))} disabled={pending} searchPlaceholder="搜索迭代"
            groups={[{ options: [{ value: '', label: '无迭代' }, ...iterations.map(item => ({ value: item.id, label: item.name }))] }]} /></div>
          <div><span>标签</span><Popover>
            <PopoverTrigger asChild><Button type="button" className="reui-select-trigger" size="sm" variant="outline" mode="input" aria-label="接受后标签"
              disabled={pending || !config.labels.length}><span>{labelText}</span><ButtonArrow aria-hidden="true" /></Button></PopoverTrigger>
            <PopoverContent className="task-triage-labels" align="start" collisionPadding={8} aria-label="任务标签">
              <TaskLabelPicker config={config} value={labelIds} onChange={labels => setPatch(previous => ({ ...previous, labels }))} disabled={pending} />
            </PopoverContent>
          </Popover></div>
        </fieldset>
        {!!fields.length && <fieldset className="task-triage-properties" disabled={pending}>
          <legend>自定义字段</legend>
          {fields.map(field => <div key={field.id} className={field.kind === 'multiselect' || field.kind === 'richtext' ? 'task-triage-field-wide' : undefined}>
            <span>{field.name}</span><TaskFieldInput field={field} members={members} agents={agents} crews={crews}
              value={(patch.fields && Object.hasOwn(patch.fields, field.id) ? patch.fields[field.id] : task.fields[field.id]) ?? undefined}
              onChange={value => setPatch(previous => ({ ...previous, fields: { ...previous.fields, [field.id]: value ?? null } }))} />
          </div>)}
        </fieldset>}
      </div>
      {stale && <div className="task-triage-conflict" role="status" data-feedback="warning"><span>任务已有新修改。重新载入属性后可继续，评论草稿会保留。</span>
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => { setPatch({}); setAssignmentValues(taskAssignees(task).map(taskAssigneeKey)); setRevision(task.updatedAt) }}>重新载入属性</Button></div>}
      {!statuses.length && <p className="team-error" role="alert" data-feedback="error">此任务类型需要配置待规划、待开始或进行中的状态。</p>}
      {error && !stale && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="team-actions task-triage-footer">
        {snapshot.workspace.supportsTaskSubscriptions && <label className="task-triage-subscribe">
          <Switch size="sm" checked={subscribe} onCheckedChange={setSubscribe} disabled={pending} />订阅更新
        </label>}
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={close}>取消</Button>
        <Button type="submit" size="sm" variant="primary" disabled={pending || stale || !statusAvailable}>接受任务</Button></div>
    </form>
  </Modal>
}
