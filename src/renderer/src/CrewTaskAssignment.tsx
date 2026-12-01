import { canQueueLocalRun } from '../../shared/application-api'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useTaskStatusLanguage } from './task-status-language'
import { useState } from 'react'
import { ListTodo, Plus, Search } from './ui-kit/icons'
import type { Crew } from '../../shared/operations'
import { addTaskAssignee, emptyProject } from '../../shared/project'
import type { ProjectTask } from '../../shared/project'
import { taskLinkId } from './ConversationPickers'
import { Modal } from './Modal'
import { TaskForm } from './TaskDetails'
import { canRunCrew } from './crew-ui'
import type { RunTask } from './TaskAgentActions'
import { statusName, spaceWritable } from './project-ui'
import { formatError } from './workspace-ui'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { RadioGroup, RadioGroupItem } from './ui-kit/RadioGroup'
import './crew-task-assignment.css'

export function CrewTaskAssignmentDialog({ api, snapshot, crew, runTask, close, onRun, openTask }: {
  api: AssistantApi; snapshot: Snapshot; crew: Crew; runTask: RunTask; close: () => void
  onRun: (task: ProjectTask, id: string) => void; openTask: (id: string, spaceId: string) => void
}) {
  const statusLocale = useTaskStatusLanguage()
  const [query, setQuery] = useState('')
  const [selection, setSelection] = useState<{ id: string; revision: number }>()
  const selected = selection?.id ?? ''
  const [creating, setCreating] = useState<'task' | 'run'>()
  const [createdId, setCreatedId] = useState<string>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const project = snapshot.workspace.project ?? emptyProject()
  const space = snapshot.workspace.spaces.find(item => item.id === crew.spaceId)
  const search = query.trim().toLocaleLowerCase()
  const link = taskLinkId(query, snapshot.workspace.organizationId)
  const matches = project.tasks.filter(task => task.spaceId === crew.spaceId && !task.archived && task.deletedAt === undefined &&
    (!search || task.id === link || `${task.key} ${task.title}`.toLocaleLowerCase().includes(search)))
    .sort((a, b) => b.updatedAt - a.updatedAt)
  const task = matches.find(item => item.id === selected)
  const canAssign = spaceWritable(space) && !crew.archived
  const stale = !!selection && (!task || task.updatedAt !== selection.revision)
  const canRun = canRunCrew(snapshot, crew) && (crew.pairedLead || !!canQueueLocalRun(snapshot))
  function chooseTask(id: string) {
    const chosen = matches.find(item => item.id === id)
    setSelection(chosen ? { id: chosen.id, revision: chosen.updatedAt } : undefined)
    setError('')
  }
  async function assignOnly() {
    if (!task || !selection || stale || pending || !canAssign) return
    setPending(true)
    setError('')
    try {
      const multiple = snapshot.workspace.supportsMultipleTaskAssignees && project.configs.find(config => config.spaceId === crew.spaceId)?.allowMultipleAssignees
      await api.workspaceCommand({ type: 'task.update', id: task.id, ifUpdatedAt: selection.revision,
        patch: addTaskAssignee(multiple, { kind: 'crew', id: crew.id }) })
      close()
      openTask(task.id, crew.spaceId)
    } catch (reason) {
      setSelection(undefined)
      setError(`${formatError(reason)} 请重新选择任务。`)
      void api.refreshWorkspace?.().catch(() => undefined)
    } finally { setPending(false) }
  }
  async function confirm() {
    if (!task || stale || pending || !canAssign || !canRun) return
    setPending(true); setError('')
    try { const id = await runTask(task, { kind: 'assign', target: { kind: 'crew', id: crew.id } }); onRun(task, id) }
    catch (reason) { setError(formatError(reason)) }
    finally { setPending(false) }
  }
  async function afterCreate(id: string, launch: boolean) {
    if (!launch) { close(); openTask(id, crew.spaceId); return }
    setQuery('')
    setSelection(undefined)
    setCreatedId(id)
    setPending(true)
    setError('')
    try {
      const latest = await api.snapshot()
      const created = latest.workspace.project?.tasks.find(item => item.id === id && item.spaceId === crew.spaceId)
      if (!created) throw new Error('暂时无法读取新任务。')
      setSelection({ id: created.id, revision: created.updatedAt })
      const conversationId = await runTask(created, { kind: 'assign', target: { kind: 'crew', id: crew.id } })
      onRun(created, conversationId)
    } catch (reason) { setError(`任务已创建，未能启动执行。${formatError(reason)}`) }
    finally { setPending(false) }
  }
  if (creating && space) return <TaskForm api={api} context={{ snapshot, project, pending: false, error: '', mutate: () => undefined }}
    space={space} preset={{ assignee: { kind: 'crew', id: crew.id } }} dialogTitle="新建任务"
    notice={creating === 'run' ? `创建后由 ${crew.name} 的队长开始执行。` : `创建后任务将指派给 ${crew.name}。`}
    submitLabel={creating === 'run' ? '创建并执行' : undefined}
    close={() => setCreating(undefined)} saved={id => void afterCreate(id, creating === 'run')}
    allowAttachmentDraft onSubmitTask={async (input, attachmentDraft) => {
      const assignees = input.assignment?.mode === 'replace' ? input.assignment.assignees : input.assignee ? [input.assignee] : []
      if (!assignees.some(assignee => assignee.kind === 'crew' && assignee.id === crew.id)) throw new Error('请选择当前小队作为处理人。')
      const result = await api.workspaceCommand({ type: 'task.create', spaceId: crew.spaceId, input, attachmentDraft })
      if (!result.id) throw new Error('任务已提交，但未返回任务编号。请检查任务列表。')
      return result.id
    }} />
  return <Modal title="指派任务" className="crew-task-assignment" onClose={() => { if (!pending) close() }}>
    <div className="crew-task-assignment-body">
      <div className="crew-task-create">
        <Button type="button" variant="primary" disabled={pending || !canAssign} onClick={() => setCreating('task')}><Plus size={15} />新建任务</Button>
        <Button type="button" variant="outline" disabled={pending || !canAssign || !canRun} onClick={() => setCreating('run')}>新建并执行</Button>
      </div>
      <div className="crew-task-section-title">指派已有任务</div>
      <label className="crew-task-search"><Search size={16} aria-hidden="true" /><Input data-initial-focus type="search" aria-label="搜索任务" placeholder="搜索任务标题、编号或粘贴任务链接" value={query} disabled={pending}
        onChange={event => { setQuery(event.target.value); setSelection(undefined); setError('') }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || !matches.length) return
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault(); const index = matches.findIndex(item => item.id === selected)
            chooseTask(matches[Math.max(0, Math.min(matches.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))].id)
          }
        }} /></label>
      <div className="crew-task-result-heading">{search ? '搜索结果' : '最近任务'}</div>
      {matches.length ? <RadioGroup className="crew-task-results" aria-label="选择任务" value={selected} disabled={pending} onValueChange={chooseTask}>
        {matches.map(item => <label key={item.id} className="crew-task-result" data-selected={selected === item.id || undefined}>
          <RadioGroupItem value={item.id} aria-label={`${item.key} ${item.title}`} />
          <ListTodo size={16} aria-hidden="true" /><span><strong>{item.key}</strong> {item.title}</span><small>{statusName(item, project, statusLocale)}</small>
        </label>)}
      </RadioGroup> : <p className="crew-task-results crew-task-empty">没有找到匹配的任务。</p>}
      {stale && <p className="team-error" role="alert" data-feedback="error">任务已变更或不可用，请重新选择。<Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => setSelection(undefined)}>重新选择</Button></p>}
      {!canRun && !pending && <p className="team-muted" role="status" data-feedback="warning">{canAssign ? '小队当前不可运行，仍可只指派任务。' : '小队当前不可用或你没有任务编辑权限。'}</p>}
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="crew-task-footer">
        {createdId && !pending && <Button type="button" mode="link" onClick={() => { close(); openTask(createdId, crew.spaceId) }}>查看已创建任务</Button>}
        <div><Button type="button" variant="outline" disabled={pending} onClick={close}>取消</Button><Button type="button" variant="outline" disabled={!task || stale || pending || !canAssign} onClick={() => void assignOnly()}>只指派</Button><Button type="button" variant="primary" disabled={!task || stale || pending || !canAssign || !canRun} onClick={() => void confirm()}>{pending ? '正在指派…' : '指派并执行'}</Button></div>
      </div>
    </div>
  </Modal>
}

