import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { Button } from './ui-kit/Button'
import { useRef, useState } from 'react'
import { Cpu, Monitor } from './ui-kit/icons'
import type { AgentDuplicationReceipt } from '../../shared/workspace'
import { Input } from './ui-kit/Input'
import { LocalRuntimeInventory } from './LocalRuntimeInventory'
import { DevelopmentEnvironments } from './DevelopmentEnvironments'
import { MachineAgentTable } from './MachineAgentTable'
import { MachineAgentEditor } from './Agents'
import { ConnectMachineAction, hasTeamMachineConnection, LocalCoreSection, MachineDaemonActions, MachineDaemonSettingsSection, machineDaemonLabels, useMachineDaemon } from './MachineDaemonSettings'
import { MachineInformation, machineVisibilityNames } from './MachineInformation'
import { MachineProxySettingsSection } from './MachineProxySettings'
import { MachineRunSettings } from './MachineRunSettings'
import { MachineStorage } from './MachineStorage'
import { currentPairedMachine, thisComputerAgents } from './machine-agents'
import { localRuntime, localRuntimeIds, useLocalMachineAlias } from './local-runtimes'
import type { LocalRuntimeId } from './local-runtimes'
import { useMachineSettings } from './machine-settings-data'
import './local-machine.css'

const gib = (value: number) => `${(value / 1024 ** 3).toFixed(1)} GiB`
export function LocalMachineOverview({ api, snapshot, initialRuntime = 'codex', onAgentDuplicated, openConversation, openTask, openAutomation }: {
  api: AssistantApi; snapshot: Snapshot
  initialRuntime?: LocalRuntimeId
  onAgentDuplicated: (receipt: AgentDuplicationReceipt) => void
  openConversation: (id: string) => void
  openTask: (id: string, spaceId: string) => void
  openAutomation: (id: string, spaceId: string) => void
}) {
  const [alias, saveAlias] = useLocalMachineAlias(snapshot)
  const teamConnection = hasTeamMachineConnection(snapshot)
  const daemon = useMachineDaemon(teamConnection)
  const { data } = useMachineSettings()
  const info = data?.info
  const [executionSaving, setExecutionSaving] = useState(false)
  const [executionError, setExecutionError] = useState('')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(alias)
  const [agentId, setAgentId] = useState<string>()
  const agentList = useRef<HTMLElement>(null)
  const selectedAgent = snapshot.agents.find(agent => agent.id === agentId)
  const paired = teamConnection ? currentPairedMachine(snapshot, daemon.daemon?.machineId) : undefined
  const localAgents = thisComputerAgents(snapshot, paired)
  const readyRuntimes = localRuntimeIds.filter(id => localRuntime(snapshot, id).status?.state === 'ready').length
  if (!data || teamConnection && !daemon.ready) return <LoadingSkeleton variant="page" />
  return <section className="machine-overview" aria-label="本机概览">
    <div className="machine-heading"><span className="machine-icon"><Monitor size={19} /></span><div><h2>{alias || snapshot.runtime.machine}</h2>
      <p>{alias ? `${snapshot.runtime.machine} · 本机` : '本机设备'}{teamConnection && daemon.daemon?.available ? ` · 团队机器连接 · ${machineDaemonLabels[daemon.daemon.status]}` : ''}</p></div>
      {teamConnection && <MachineDaemonActions model={daemon} />}
      {!editing && <Button type="button" className="secondary-button" onClick={() => { setDraft(alias); setEditing(true) }}>设置别名</Button>}
    </div>
    {snapshot.localMachineId && <div className="machine-storage-actions"><span className="machine-note">机器 ID：{snapshot.localMachineId}</span><Button type="button" className="secondary-button" onClick={() => void api.copyText(snapshot.localMachineId!)}>复制机器 ID</Button></div>}
    {editing && <form className="machine-alias" onSubmit={event => { event.preventDefault(); saveAlias(draft); setEditing(false) }}>
      <label>本机别名<Input autoFocus maxLength={48} value={draft} onChange={event => setDraft(event.target.value)} placeholder={snapshot.runtime.machine} /></label>
      <Button type="button" className="secondary-button" onClick={() => setEditing(false)}>取消</Button><Button type="submit" className="team-primary">保存</Button>
      <small>仅保存在此电脑和当前账号；留空恢复设备名称。</small>
    </form>}
    <div className="machine-summary">
      <div><small>可用运行时</small><strong>{readyRuntimes} / {localRuntimeIds.length}</strong></div>
      <div><small>绑定的 Agent</small><strong>{localAgents.length}</strong><span>当前组织中可查看的 Agent</span>
        <Button type="button" variant="ghost" onClick={() => {
          agentList.current?.scrollIntoView({ block: 'start' })
          agentList.current?.focus({ preventScroll: true })
        }}>查看绑定的 Agent</Button></div>
      <div><small>本机执行槽</small><strong>{snapshot.localExecution.occupied} / {snapshot.localExecution.capacity}</strong><span>{snapshot.localExecution.enabled ? '接收新执行' : '已暂停接收新执行'}</span></div>
      <div><small>可见性</small><strong>{machineVisibilityNames[paired?.visibility ?? 'private']}</strong></div>
    </div>
    <MachineAgentTable api={api} snapshot={snapshot} agents={localAgents} machine={paired} sectionRef={agentList} openAgent={(_space, id) => setAgentId(id)} />
    {selectedAgent && <MachineAgentEditor key={selectedAgent.id} api={api} snapshot={snapshot} agent={selectedAgent} close={() => setAgentId(undefined)}
      onAgentDuplicated={onAgentDuplicated} openConversation={openConversation} openTask={openTask} openAutomation={openAutomation} />}
    <LocalCoreSection core={snapshot.localCore} />
    {teamConnection && <MachineDaemonSettingsSection model={daemon} supportsRegistration={snapshot.workspace.supportsMachineRegistration} />}
    <div className="machine-section-heading"><h3>本机执行设置</h3></div>
    <div className="machine-storage-actions"><Button type="button" className="secondary-button" disabled={executionSaving} onClick={() => {
      setExecutionSaving(true); setExecutionError('')
      void api.setLocalExecutionEnabled(!snapshot.localExecution.enabled).catch(() => setExecutionError('无法保存本机执行设置，请重试。')).finally(() => setExecutionSaving(false))
    }}>{snapshot.localExecution.enabled ? '暂停接收新执行' : '恢复接收新执行'}</Button></div>
    <p className="machine-note">暂停后不启动新的对话、压缩或自动化；已有执行可继续或停止。设置保存在本机，适用于所有账号。</p>
    {executionError && <p className="team-inline-error" role="alert" data-feedback="error">{executionError}</p>}
    <LocalRuntimeInventory api={api} snapshot={snapshot} agents={localAgents} initialRuntime={initialRuntime} />
    <div className="machine-section-heading"><h3><Cpu size={16} />本机系统</h3></div>
    <dl className="machine-facts">
      <div><dt>系统</dt><dd>{info ? `${info.platform} ${info.release} · ${info.architecture}` : '—'}</dd></div>
      <div><dt>可用逻辑处理器</dt><dd>{info?.logicalCores ?? '—'}</dd></div>
      <div><dt>内存</dt><dd>{info ? `${gib(info.freeMemory)} 可用 · 共 ${gib(info.totalMemory)}` : '—'}</dd></div>
    </dl>
    <DevelopmentEnvironments info={info} />
    <MachineRunSettings api={api} execution={snapshot.localExecution} />
    {teamConnection && <MachineProxySettingsSection api={api} />}
    <MachineStorage api={api} />
    <MachineInformation key={paired?.id} api={api} snapshot={snapshot} machine={paired}
      operatingSystem={info ? `${info.platform === 'win32' ? 'Windows' : info.platform} · ${info.release} · ${info.architecture}` : undefined}
      timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
      connectAction={teamConnection && <ConnectMachineAction model={daemon} snapshot={snapshot} registered={!!paired && paired.status !== 'disconnected'} />} />
  </section>
}





