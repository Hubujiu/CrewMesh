import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useState } from 'react'
import type { Ref } from 'react'
import { Archive, MoreHorizontal, Settings, Unlink } from './ui-kit/icons'
import type { TeamMachine } from '../../shared/machines'
import type { AgentMachineBindingExpectation } from '../../shared/workspace'
import { AgentIcon } from './AgentIdentity'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { formatError, visibilityLabels } from './workspace-ui'
import { localRuntime } from './local-runtimes'
import './machine-agent-table.css'

type Agent = Snapshot['agents'][number]
type Confirmation = { kind: 'unbind'; bindings: AgentMachineBindingExpectation[]; name?: string } |
  { kind: 'archive'; id: string; name: string }
export function MachineAgentTable({ api, snapshot, agents, openAgent, machine, remote = false, sectionRef }: {
  api: AssistantApi; snapshot: Snapshot; agents: Agent[]; openAgent?: (spaceId: string, id: string) => void
  machine?: TeamMachine; remote?: boolean; sectionRef?: Ref<HTMLElement>
}) {
  const [confirm, setConfirm] = useState<Confirmation>()
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [menu, setMenu] = useState('')
  const manageable = (agent: Agent) => agent.authorization.permission === 'manage' && !agent.authorization.archived && !!snapshot.workspace.spaces.find(space => space.id === agent.authorization.spaceId && !space.archived)
  const bindingSupported = (agent: Agent) => agent.authorization.machineBinding === 'remote'
    ? !!machine && agent.authorization.remoteMachine?.id === machine.id && agent.authorization.ownerId === snapshot.account.current?.id
    : agent.authorization.machineBinding !== undefined
  const eligible = agents.filter(agent => manageable(agent) && bindingSupported(agent))
  const activeIds = new Set((snapshot.activeOperations ?? (snapshot.busy && snapshot.activeId ? [{ conversationId: snapshot.activeId }] : [])).map(operation => operation.conversationId))
  const activeAgents = new Set(snapshot.conversations.filter(chat => activeIds.has(chat.id) && chat.agent).map(chat => chat.agent!.id))
  function confirmUnbind(selected: Agent[], name?: string) {
    setError('')
    setConfirm({ kind: 'unbind', bindings: selected.map(agent => ({ agentId: agent.id,
      machineId: agent.authorization.remoteMachine?.id ?? null })), name })
  }
  async function execute() {
    if (!confirm) return
    setPending(true); setError(''); setMessage('')
    try {
      if (confirm.kind === 'archive') await api.workspaceCommand({ type: 'agent.archive', id: confirm.id, archived: true })
      else await api.workspaceCommand({ type: 'agent.machineBinding', ids: confirm.bindings.map(item => item.agentId), binding: 'unbound', ifBindings: confirm.bindings })
      setMessage(confirm.kind === 'archive' ? 'Agent 已归档。' : `已从${remote ? '当前机器' : '本机'}解绑 ${confirm.bindings.length} 个 Agent。`)
      setConfirm(undefined)
    } catch (cause) { setError(formatError(cause)) } finally { setPending(false) }
  }
  return <section ref={sectionRef} tabIndex={sectionRef ? -1 : undefined} className="machine-agents" aria-label={remote ? '机器 Agent' : '本机 Agent'}>
    <div className="machine-section-heading"><h3>绑定的 Agent</h3>{eligible.length > 0 && <Button type="button" className="secondary-button" disabled={pending} onClick={() => confirmUnbind(eligible)}><Unlink size={15} />{eligible.length === agents.length ? '解绑全部' : '解绑可管理的 Agent'}</Button>}</div>
    {message && <FeedbackNotice message={message} />}{error && !confirm && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}
    {agents.length ? <ul className="machine-agent-list" aria-label={remote ? '机器 Agent 列表' : '本机 Agent 列表'}>{agents.map(agent => {
      const canManage = manageable(agent)
      const owner = snapshot.workspace.members.find(member => member.id === agent.authorization.ownerId)?.name ?? (agent.authorization.ownerId === snapshot.account.current?.id ? snapshot.accountName : '未显示')
      const paired = agent.authorization.machineBinding === 'remote'
      const pairedRuns = paired ? snapshot.conversations.filter(chat => chat.agent?.id === agent.id && chat.sharing.remoteRun) : []
      const running = paired ? pairedRuns.some(chat => chat.sharing.remoteRun?.state === 'running') : activeAgents.has(agent.id)
      const queued = pairedRuns.some(chat => chat.sharing.remoteRun?.state === 'queued')
      const ready = paired ? machine?.status === 'online' && machine.acceptsRuns === true :
        snapshot.localExecution.enabled && agent.authorization.canStart && localRuntime(snapshot, agent.runtime.runtimeId).status?.state === 'ready'
      const availability = running ? '运行中' : queued ? '等待领取' : ready ? paired && !machine?.canManage ? '设备可用' : '可用' :
        paired && machine?.status === 'offline' ? '设备离线' : paired && machine?.status === 'disconnected' ? '已断开' : '不可用'
      return <li key={agent.id} className="machine-agent-item">
        <Button type="button" variant="ghost" className="machine-agent-name" disabled={!openAgent} onClick={() => openAgent?.(agent.authorization.spaceId, agent.id)}>
          <AgentIcon agent={agent} size={18} />
          <span className="machine-agent-copy"><strong>{agent.name}</strong>
            <small>{localRuntime(snapshot, agent.runtime.runtimeId).name} · {visibilityLabels[agent.authorization.visibility]} · {owner}{!remote && paired ? ' · 配对服务' : ''}</small></span>
        </Button>
        <span className={`machine-agent-status ${running || queued ? 'running' : ready ? 'ready' : ''}`}><i />{availability}</span>
        <span className="machine-agent-actions">{canManage && <Popover open={menu === agent.id} onOpenChange={open => setMenu(open ? agent.id : '')}>
          <PopoverTrigger asChild><Button type="button" className="icon-button" aria-label={`${agent.name}的操作`}><MoreHorizontal size={17} /></Button></PopoverTrigger>
          <PopoverContent align="end" className="machine-agent-menu">
            {openAgent && <Button type="button" variant="ghost" onClick={() => { setMenu(''); openAgent(agent.authorization.spaceId, agent.id) }}><Settings size={15} />设置</Button>}
            <Button type="button" variant="ghost" onClick={() => { setMenu(''); setError(''); setConfirm({ kind: 'archive', id: agent.id, name: agent.name }) }}><Archive size={15} />归档</Button>
            {bindingSupported(agent) && <Button type="button" variant="ghost" onClick={() => { setMenu(''); confirmUnbind([agent], agent.name) }}><Unlink size={15} />移出当前机器</Button>}
          </PopoverContent>
        </Popover>}</span>
      </li>
    })}</ul> : <p className="machine-note">{remote ? "暂无绑定的 Agent" : "暂无本机 Agent"}</p>}
    {confirm && <Modal title={confirm.kind === 'archive' ? '归档 Agent' : remote ? '从机器解绑 Agent' : '从本机解绑 Agent'} onClose={() => { if (!pending) setConfirm(undefined) }}><div className="machine-agent-confirm"><p>{confirm.kind === 'archive' ? `确定归档「${confirm.name}」吗？` : confirm.name ? `确定将「${confirm.name}」移出当前机器吗？` : `确定从${remote ? '当前机器' : '本机'}解绑 ${confirm.bindings.length} 个 Agent 吗？`}</p>{confirm.kind === 'unbind' && <p>解绑会停止相关运行。可在 Agent 设置中重新选择执行机器。</p>}{error && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}<div><Button type="button" className="secondary-button" disabled={pending} onClick={() => setConfirm(undefined)}>取消</Button><Button type="button" variant="destructive" disabled={pending} onClick={() => void execute()}>{pending ? '处理中…' : '确认'}</Button></div></div></Modal>}
  </section>
}
