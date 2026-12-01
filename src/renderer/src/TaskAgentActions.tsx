import { canQueueLocalRun } from '../../shared/application-api'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useRef, useState } from 'react'
import { Bot, ChevronRight, MessageSquare, Play, Settings2, UserRoundPlus } from './ui-kit/icons'
import type { ProjectTask } from '../../shared/project'
import { taskAssignees, taskHasAssignee } from '../../shared/project'
import { CreateAgentDialog } from './Agents'
import { canRunCrew } from './crew-ui'
import { Modal } from './Modal'
import { TaskQuickCommandsDialog, useTaskQuickCommands } from './TaskQuickCommands'
import { Button } from './ui-kit/Button'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { Select } from './ui-kit/Select'
import { formatError } from './workspace-ui'
import { taskAgentIdentity } from './project-ui'
import './task-agent-actions.css'

export type TaskRunTarget = { kind: 'agent' | 'crew'; id: string; remoteMachineId?: string }
export type TaskRunRequest =
  | { kind: 'execute'; target?: TaskRunTarget }
  | { kind: 'assign'; target: TaskRunTarget; prompt?: string }
  | { kind: 'command'; target?: TaskRunTarget; prompt: string }

export type RunTask = (task: ProjectTask, request: TaskRunRequest) => Promise<string>

type AgentAction = 'assign' | 'chat' | 'execute'
const actionLabels = { assign: '指派给 Agent 或小队并执行', chat: '选择 Agent 新开对话', execute: '运行 Agent 或小队' }
const targetKey = ({ kind, id }: TaskRunTarget) => `${kind}:${id}`
const assignmentRunLabels = { waiting: '等待任务进入可执行状态', queued: '等待本机启动', cancelled: '已取消', starting: '准备中', running: '运行中', stopping: '正在停止', completed: '已完成', stopped: '已停止', failed: '失败' } as const

export function TaskAgentActions({ api, snapshot, task, pending, runTask, openChat, newChat }: {
  api: AssistantApi; snapshot: Snapshot; task: ProjectTask; pending: boolean
  runTask: RunTask; openChat: (id: string) => void; newChat: (task: ProjectTask, agentId: string) => void
}) {
  const { commands, save } = useTaskQuickCommands(snapshot.account)
  const [menu, setMenu] = useState(false)
  const [mode, setMode] = useState<AgentAction>()
  const [quickCommand, setQuickCommand] = useState<{ name: string; prompt: string }>()
  const [manager, setManager] = useState(false)
  const [consentDialog, setConsentDialog] = useState(false)
  const [consentBusy, setConsentBusy] = useState(false)
  const [consentError, setConsentError] = useState('')
  const [cancelingAssignment, setCancelingAssignment] = useState<string>()
  const [assignmentError, setAssignmentError] = useState('')
  const [creating, setCreating] = useState(false)
  const [selected, setSelected] = useState('')
  const [selectedMachine, setSelectedMachine] = useState<string | undefined>()
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [runId, setRunId] = useState<string>()
  const transferFocus = useRef(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const agents = snapshot.agents.filter(agent => agent.authorization.spaceId === task.spaceId && !agent.authorization.archived && (agent.authorization.canStart ||
    (snapshot.workspace.supportsRemoteTaskRuns && agent.authorization.ownerId === snapshot.account.current?.id && !!agent.authorization.remoteMachine)))
  const crews = (snapshot.workspace.operations?.crews ?? []).filter(crew => crew.spaceId === task.spaceId && canRunCrew(snapshot, crew))
  const agentTargets = agents.map(agent => {
    const remote = agent.authorization.ownerId === snapshot.account.current?.id && snapshot.workspace.supportsRemoteTaskRuns ? agent.authorization.remoteMachine : undefined
    const machine = remote && snapshot.workspace.machines?.find(item => item.id === remote.id)
    const status = machine?.status === 'disconnected' ? '已断开' : machine?.status === 'offline' ? '离线' : remote && !remote.available ? '不可接收运行' : '可用'
    return { kind: 'agent' as const, id: agent.id, name: agent.name, remoteMachineId: remote?.id, available: remote ? remote.available : agent.authorization.canStart,
      assignable: agent.authorization.entryControls?.assignment !== false || taskHasAssignee(task, 'agent', agent.id),
      label: remote ? `${agent.name} · ${remote.name}（${status}）` : agent.name }
  })
  const crewTargets = crews.map(crew => ({ kind: 'crew' as const, id: crew.id, name: crew.name, label: crew.name, available: true, remoteMachineId: undefined }))
  const chatTargets = agentTargets
  const assignmentTargets = agentTargets.filter(agent => agent.assignable)
  const displayedAgentTargets = mode === 'assign' ? assignmentTargets : agentTargets
  const targets = mode === 'chat' ? chatTargets : [...crewTargets, ...displayedAgentTargets]
  const assignedRunners = taskAssignees(task).filter(assignee => assignee.kind !== 'member')
  const chooseRunner = assignedRunners.length > 1 || !!task.hasHiddenAssignees
  const assigned = chooseRunner ? undefined : [...crewTargets, ...agentTargets].find(target => taskHasAssignee(task, target.kind, target.id))
  const assignmentRuns = (snapshot.workspace.agentAssignmentRuns ?? []).filter(item => item.taskId === task.id).sort((a, b) => b.createdAt - a.createdAt)
    .filter((item, index, all) => all.findIndex(run => run.agentId === item.agentId) === index)
  const taskAssigneeUnavailable = !chooseRunner && assignedRunners.length === 1 && !assigned?.available
  const multiple = snapshot.workspace.supportsMultipleTaskAssignees && snapshot.workspace.project?.configs.find(config => config.spaceId === task.spaceId)?.allowMultipleAssignees
  const chosen = targets.find(target => targetKey(target) === selected)
  const selectionChanged = !!chosen && chosen.remoteMachineId !== selectedMachine
  const blockedFor = (target?: TaskRunTarget & { available?: boolean }) => pending || working ||
    (target?.remoteMachineId ? !target.available : !(target?.kind === 'crew' && crews.some(crew => crew.id === target.id && crew.pairedLead)) && !canQueueLocalRun(snapshot))
  const closeDialog = () => {
    setMode(undefined)
    requestAnimationFrame(() => trigger.current?.focus())
  }

  function openAction(action: AgentAction, command?: { name: string; prompt: string }) {
    transferFocus.current = true
    setMenu(false)
    setError('')
    const defaultTarget = action === 'chat' ? chatTargets.find(target => target.id === assigned?.id && assigned.kind === 'agent' && target.available) ?? chatTargets.find(target => target.available)
      : assigned ?? (action === 'assign' ? crewTargets[0] ?? assignmentTargets.find(target => target.available) : undefined)
    setSelected(defaultTarget ? targetKey(defaultTarget) : action === 'execute' && chooseRunner ? 'choose' : '')
    setSelectedMachine(defaultTarget?.remoteMachineId)
    setQuickCommand(command)
    setMode(action)
  }
  async function run(request: TaskRunRequest) {
    const requested = request.target && [...crewTargets, ...agentTargets].find(target => targetKey(target) === targetKey(request.target!))
    if (blockedFor(requested)) return
    setWorking(true)
    setError('')
    try {
      setRunId(await runTask(task, request))
      if (mode) closeDialog()
    } catch (failure) { setError(formatError(failure)) }
    finally { setWorking(false) }
  }

  async function changeConsent(destination?: 'remote') {
    const enabled = destination ? snapshot.workspace.remoteAgentAssignmentConsent : snapshot.workspace.agentAssignmentConsent
    setConsentBusy(true)
    setConsentError('')
    try {
      await api.workspaceCommand({ type: 'agent.assignmentConsent', destination, enabled: !enabled })
      setConsentDialog(false)
      requestAnimationFrame(() => trigger.current?.focus())
    } catch (reason) { setConsentError(formatError(reason)) }
    finally { setConsentBusy(false) }
  }

  async function cancelAssignment(id: string) {
    setCancelingAssignment(id)
    setAssignmentError('')
    try { await api.workspaceCommand({ type: 'agent.assignmentCancel', id }) }
    catch (reason) { setAssignmentError(formatError(reason)) }
    finally { setCancelingAssignment(undefined) }
  }

  return <>
    <Popover open={menu} onOpenChange={setMenu}>
      <PopoverTrigger asChild><Button ref={trigger} type="button" className="secondary-button"><Bot size={16} />召唤 Agent<ChevronRight size={13} /></Button></PopoverTrigger>
      <PopoverContent aria-label="召唤 Agent" className="task-agent-menu" align="end" collisionPadding={8}
        onCloseAutoFocus={event => { if (transferFocus.current) event.preventDefault(); transferFocus.current = false }}>
        <Button type="button" variant="ghost" onClick={() => openAction('assign')}><UserRoundPlus size={16} />{actionLabels.assign}<ChevronRight size={13} /></Button>
        <Button type="button" variant="ghost" onClick={() => openAction('chat')}><MessageSquare size={16} />{actionLabels.chat}<ChevronRight size={13} /></Button>
        <Button type="button" variant="ghost" onClick={() => openAction('execute')}><Play size={16} />执行当前任务<ChevronRight size={13} /></Button>
        {snapshot.workspace.supportsAgentAssignmentRuns && <Button type="button" variant="ghost" onClick={() => { transferFocus.current = true; setMenu(false); setConsentError(''); setConsentDialog(true) }}><Settings2 size={16} />自动指派运行授权</Button>}
        <section aria-label="快捷指令">
          <h3>快捷指令</h3>
          {!commands.length && <p className="team-muted">没有可用的快捷指令</p>}
          {commands.length > 0 && taskAssigneeUnavailable && <p className="team-muted" data-feedback="warning">当前处理人不可运行，请先更换处理人。</p>}
          {commands.map(command => <Button key={command.id} type="button" variant="ghost" disabled={chooseRunner ? pending || working : blockedFor(assigned) || taskAssigneeUnavailable} aria-label={`运行 ${command.name}`}
            onClick={() => { if (chooseRunner) openAction('execute', command); else { setMenu(false); void run({ kind: 'command', target: assigned, prompt: command.prompt }) } }}>
            <Play size={15} /><span title={command.name}>{command.name}</span>
          </Button>)}
          <Button type="button" variant="ghost" onClick={() => { transferFocus.current = true; setMenu(false); setManager(true) }}><Settings2 size={16} />管理快捷指令</Button>
        </section>
      </PopoverContent>
    </Popover>
    {assignmentRuns.map(run => {
      const machine = run.remoteMachineId && snapshot.workspace.machines?.find(item => item.id === run.remoteMachineId)
      const agentName = taskAgentIdentity(task, snapshot, run.agentId)?.name ?? 'Agent'
      const label = run.state === 'queued' && run.remoteMachineId ? '等待配对机器领取' : assignmentRunLabels[run.state]
      const remoteQueueDetail = machine && machine.status === 'offline' ? '设备离线，上线后可继续领取。' :
        machine && !machine.acceptsRuns ? '设备尚未启用运行服务。' : '设备允许自动运行后可领取。'
      const detail = run.state === 'waiting' ? '任务进入「待开始」或「进行中」后会自动排队。' :
        run.state === 'queued' && (run.remoteMachineId ? remoteQueueDetail : !snapshot.localExecution.enabled ? '本机运行已暂停' :
        snapshot.localExecution.policy?.allowWorkflows === false ? '本机尚未允许自动运行' : snapshot.assignmentRunErrors?.[run.id])
      const canCancel = run.remoteMachineId && ['waiting', 'queued', 'starting', 'running'].includes(run.state)
      return <div key={run.id} className="task-assignment-run"><span role="status">指派自动运行：{label} · {agentName}{run.remoteMachineId && ` · ${machine ? machine.name : '配对机器'}`}</span>
        {detail && <small>{detail}</small>}
        {run.conversationId && <Button type="button" className="project-text-button" onClick={() => openChat(run.conversationId!)}>查看自动运行</Button>}
        {canCancel && <Button type="button" size="sm" variant="ghost" aria-label={`取消自动运行 ${agentName}`} disabled={!!cancelingAssignment}
          onClick={() => void cancelAssignment(run.id)}>{cancelingAssignment === run.id ? '正在取消…' : '取消自动运行'}</Button>}</div>
    })}
    {assignmentError && <span className="team-error task-agent-feedback" role="alert" data-feedback="error">{assignmentError}</span>}
    {consentDialog && <Modal title="自动指派运行授权" onClose={() => { if (!consentBusy) { setConsentDialog(false); requestAnimationFrame(() => trigger.current?.focus()) } }}>
      <div className="team-form"><p>你新指派给 Agent 的任务进入「待开始」或「进行中」后，可按授权以只读权限运行。Agent 需要启用自动启动。授权适用于之后的新指派。</p>
        {consentError && <p className="team-error" role="alert" data-feedback="error">{consentError}</p>}
        <div className="task-assignment-consent-row"><span><strong>本机</strong><small>{snapshot.workspace.agentAssignmentConsent ? '已授权' : '未授权'}</small></span>
          <Button type="button" variant="outline" disabled={consentBusy} onClick={() => void changeConsent()}>{snapshot.workspace.agentAssignmentConsent ? '撤销授权' : '授权自动运行'}</Button></div>
        {snapshot.workspace.supportsRemoteAgentAssignmentRuns && <div className="task-assignment-consent-row"><span><strong>配对机器</strong>
          <small>{snapshot.workspace.remoteAgentAssignmentConsent ? '已授权' : '未授权'} · 适用于你拥有的 Agent 和它绑定的机器。</small></span>
          <Button type="button" variant="outline" disabled={consentBusy} onClick={() => void changeConsent('remote')}>
            {snapshot.workspace.remoteAgentAssignmentConsent ? '撤销配对机器授权' : '授权配对机器运行'}</Button></div>}
        <div className="team-actions"><Button type="button" variant="outline" disabled={consentBusy} onClick={() => { setConsentDialog(false); requestAnimationFrame(() => trigger.current?.focus()) }}>关闭</Button></div></div>
    </Modal>}
    {working && !mode && <span className="team-muted task-agent-feedback" role="status" data-feedback="info">正在启动…</span>}
    {error && !mode && <span className="team-error task-agent-feedback" role="alert" data-feedback="error">{error}</span>}
    {runId && !mode && !working && <Button type="button" className="project-text-button" onClick={() => openChat(runId)}>查看执行会话</Button>}
    {manager && <TaskQuickCommandsDialog commands={commands} save={save} close={() => {
      setManager(false)
      requestAnimationFrame(() => trigger.current?.focus())
    }} />}
    {creating && <CreateAgentDialog api={api} snapshot={snapshot} selectedSpace={task.spaceId} fixedSpace
      close={() => setCreating(false)} created={agent => { setSelected(targetKey({ kind: 'agent', id: agent.id })); setCreating(false) }} />}
    {mode && !creating && <Modal title={quickCommand?.name ?? actionLabels[mode]} className="project-modal" onClose={() => { if (!working) closeDialog() }}>
      <form className="team-form" onSubmit={event => {
        event.preventDefault()
        if (mode === 'chat' && chosen?.available && !selectionChanged) { closeDialog(); newChat(task, chosen.id) }
        else if (mode === 'assign' && chosen && !selectionChanged) void run({ kind: 'assign', target: { ...chosen, remoteMachineId: selectedMachine } })
        else if (mode === 'execute' && !selectionChanged && selected !== 'choose') {
          const target = chosen ? { ...chosen, remoteMachineId: selectedMachine } : undefined
          void run(quickCommand ? { kind: 'command', target, prompt: quickCommand.prompt } : { kind: 'execute', target })
        }
      }}>
        {mode !== 'execute' && !targets.length ? <div className="task-agent-empty">
          <p className="team-muted">{mode === 'chat' ? '此空间没有可用的 Agent。' : '此空间没有可用的 Agent 或小队。'}</p>
          <Button type="button" variant="outline" onClick={() => setCreating(true)}>新建 Agent</Button>
        </div> : <>
          <p className="team-muted">{mode === 'assign' ? (multiple ? '保留现有处理人并加入所选执行者。选中小队时由队长接手。' : '更新处理人并发送任务内容。选中小队时由队长接手。')
            : mode === 'chat' ? '打开任务旁的新会话。发送第一条消息后，会话将关联到此任务。'
              : '执行记录保存在此任务下。选中小队时由队长接手。'}</p>
          <label>{mode === 'chat' ? '执行 Agent' : '执行者'}<Select value={selected} disabled={working} onChange={event => { const value = event.target.value; setSelected(value); setSelectedMachine(targets.find(target => targetKey(target) === value)?.remoteMachineId) }}>
            {mode === 'execute' ? <>{chooseRunner && <option value="choose" disabled>选择执行者</option>}<option value="">本机 Codex</option></> : <option value="" disabled>选择执行者</option>}
            {mode !== 'chat' && crewTargets.length > 0 && <optgroup label="小队">{crewTargets.map(crew => <option key={crew.id} value={targetKey(crew)}>{crew.name}</option>)}</optgroup>}
            {displayedAgentTargets.length > 0 && <optgroup label="Agents">{displayedAgentTargets.map(agent => <option key={agent.id} value={targetKey(agent)} disabled={!agent.available}>{agent.label}</option>)}</optgroup>}
          </Select></label>
          {selectionChanged && <div className="team-inline" role="status"><span>Agent 的执行机器已更改。</span>
            {chosen?.available && <Button type="button" variant="outline" onClick={() => setSelectedMachine(chosen.remoteMachineId)}>确认新的执行机器</Button>}</div>}
          {mode !== 'chat' && chosen?.remoteMachineId && <p className="team-muted">将在 {chosen.label} 上以只读权限执行任务。</p>}
          {agentTargets.some(agent => agent.remoteMachineId && !agent.available) && <p className="team-muted" data-feedback="warning">离线或未启用远程运行的机器暂不可选。</p>}
        </>}
        {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
        <div className="team-actions"><Button type="button" variant="outline" disabled={working} onClick={closeDialog}>取消</Button>
          {(mode === 'execute' || !!targets.length) && <Button type="submit" variant="primary"
            disabled={selectionChanged || selected === 'choose' || (mode === 'chat' ? !chosen || !chosen.available : blockedFor(chosen) || (mode === 'assign' && !chosen))}>
            {working ? '正在启动…' : mode === 'chat' ? '新开对话' : mode === 'assign' ? '指派并执行' : '开始运行'}
          </Button>}</div>
      </form>
    </Modal>}
  </>
}

