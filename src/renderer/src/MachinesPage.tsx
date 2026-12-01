import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, Monitor, RefreshCw } from './ui-kit/icons'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Modal } from './Modal'
import { MachineRuns } from './MachineRuns'
import { MachineAgentTable } from './MachineAgentTable'
import { MachineInformation, machineVisibilityNames } from './MachineInformation'
import { useLocalMachineAlias } from './local-runtimes'
import { ConnectMachineAction, hasTeamMachineConnection, MachineDaemonActions, machineDaemonLabels, useMachineDaemon } from './MachineDaemonSettings'
import { currentPairedMachine, registeredMachineAgents } from './machine-agents'
import './local-machine.css'

const status = { online: '在线', offline: '离线', disconnected: '已断开' }

export function MachinesPage({ api, snapshot, selected, select, openAgent }: {
  api: AssistantApi; snapshot: Snapshot; selected?: string; select: (id?: string) => void; openAgent?: (spaceId: string, id: string) => void
}) {
  const [alias] = useLocalMachineAlias(snapshot)
  const teamConnection = hasTeamMachineConnection(snapshot)
  const daemonModel = useMachineDaemon(teamConnection)
  const { daemon, error: daemonError } = daemonModel
  const [refreshed, setRefreshed] = useState<Snapshot>()
  const current = refreshed && refreshed.revision > snapshot.revision && refreshed.account.current?.id === snapshot.account.current?.id &&
    refreshed.workspace.organizationId === snapshot.workspace.organizationId ? refreshed : snapshot
  const workspace = current.workspace
  const machines = workspace.machines ?? []
  const machine = machines.find(item => item.id === selected)
  const registered = currentPairedMachine(current, daemon?.machineId)
  const agents = machine ? registeredMachineAgents(current, machine) : []
  const agentList = useRef<HTMLElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)
  useEffect(() => { setName(machine?.name ?? '') }, [machine?.id, machine?.name])

  const refresh = useCallback(async (quiet = false) => {
    if (!quiet) { setBusy(true); setError('') }
    try { setRefreshed(await (api.refreshWorkspace ? api.refreshWorkspace() : api.snapshot())) }
    catch { if (!quiet) setError('无法刷新机器列表，请重试。') }
    finally { if (!quiet) setBusy(false) }
  }, [api])

  async function command(input: Parameters<AssistantApi['workspaceCommand']>[0]) {
    setBusy(true)
    setError('')
    try {
      await api.workspaceCommand(input)
      setRefreshed(await api.snapshot())
      return true
    } catch (failure) { setError(failure instanceof Error ? failure.message : '操作失败，请重试。'); return false }
    finally { setBusy(false) }
  }

  if (teamConnection && !daemonModel.ready) return <LoadingSkeleton variant="page" />
  if (machine) return <>
    <header className="team-page-heading">
      <div><p className="team-muted">{machineVisibilityNames[machine.visibility]} · {status[machine.status]}</p><h1>{machine.name}</h1></div>
      <Button className="secondary-button" onClick={() => select()}>返回机器列表</Button>
    </header>
    <section className="machine-overview" aria-label="机器详情">
      <div className="machine-heading"><span className="machine-icon"><Monitor size={19} /></span><div><h2>{machine.name}</h2><p>{status[machine.status]} · {machine.platform} · {machine.architecture}</p></div></div>
      <div className="machine-storage-actions"><span className="machine-note">机器 ID：{machine.id}</span><Button className="secondary-button" onClick={() => void api.copyText(machine.id)}>复制机器 ID</Button></div>
      <dl className="machine-facts">
        <div><dt>Codex CLI</dt><dd>{machine.codexVersion ? '已检测 Codex CLI ' + machine.codexVersion : '未报告版本'}</dd></div>
        <div><dt>最近连接</dt><dd>{machine.lastSeenAt ? new Date(machine.lastSeenAt).toLocaleString() : '未知'}</dd></div>
      </dl>
      {workspace.supportsAgentMachineTarget && <div className="machine-bound-summary">
        <span>绑定的 Agent <strong>{agents.length}</strong></span>
        <Button type="button" variant="ghost" size="sm" onClick={() => {
          agentList.current?.scrollIntoView({ block: 'start' })
          agentList.current?.focus({ preventScroll: true })
        }}>查看绑定的 Agent</Button>
      </div>}
      {machine.canManage && <>
        <div className="machine-edit">
          <label>机器名称<Input value={name} maxLength={48} onChange={event => setName(event.target.value)} /></label>
          <Button className="team-primary" disabled={busy || !name.trim() || name.trim() === machine.name}
            onClick={() => void command({ type: 'machine.update', id: machine.id, name: name.trim() })}>保存</Button>
        </div>
        <div className="machine-storage-actions">
          <Button className="secondary-button" disabled={busy || machine.status === 'disconnected'} onClick={() => setConfirmDisconnect(true)}>断开连接</Button>
        </div>
      </>}
      {error && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}
      {registered?.id === machine.id && daemonError && <p className="team-inline-error" role="alert" data-feedback="error">{daemonError}</p>}
    </section>
    {workspace.supportsAgentMachineTarget && <MachineAgentTable key={machine.id} api={api} snapshot={current} agents={agents} machine={machine}
      sectionRef={agentList} openAgent={openAgent} remote />}
    {machine.ownerId === current.account.current?.id && <MachineRuns api={api} snapshot={current} machine={machine} refresh={refresh} />}
    <MachineInformation key={machine.id} api={api} snapshot={current} machine={machine}
      connectAction={registered?.id === machine.id && <ConnectMachineAction model={daemonModel} snapshot={current} registered={machine.status !== 'disconnected'} />} />
    {confirmDisconnect && <Modal title="断开机器连接" onClose={() => setConfirmDisconnect(false)}>
      <p>确定断开 {machine.name} 的连接？之后可在该设备上重新连接。</p>
      <div className="team-actions">
        <Button className="secondary-button" onClick={() => setConfirmDisconnect(false)}>取消</Button>
        <Button className="team-primary" disabled={busy} onClick={() => {
          void command({ type: 'machine.disconnect', id: machine.id }).then(ok => { if (ok) setConfirmDisconnect(false) })
        }}>断开连接</Button>
      </div>
    </Modal>}
  </>

  return <>
    <header className="team-page-heading">
      <div><h1>机器</h1><p className="team-muted">管理本机和连接到团队的机器</p></div>
      <div className="machine-storage-actions">
        <Button className="secondary-button" disabled={busy} onClick={() => void refresh()}><RefreshCw size={14} />刷新</Button>
      </div>
    </header>
    {error && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}
    <section aria-label="本机机器">
      <h2 className="team-section-title">本机</h2>
      <div className="team-card machine-local-row">
        <Button className="team-row team-row-button" onClick={() => select('local')}>
          <span className="team-row-icon"><Monitor size={17} /></span>
          <div className="team-row-copy"><strong>{alias || snapshot.runtime.machine}</strong>
            <small>{teamConnection && daemon?.available ? '团队机器连接 · ' + machineDaemonLabels[daemon.status] : snapshot.codex.state === 'ready' ? 'Codex 可用' : '本机设备'}</small></div>
          <ArrowRight size={15} />
        </Button>
        {teamConnection && <div className="machine-local-actions">
          <ConnectMachineAction model={daemonModel} snapshot={current} registered={!!registered && registered.status !== 'disconnected'} />
          <MachineDaemonActions model={daemonModel} />
        </div>}
      </div>
      {teamConnection && daemonError && <p className="team-inline-error" role="alert" data-feedback="error">{daemonError}</p>}
    </section>
    {workspace.supportsTeamMachines && (['organization', 'space', 'private'] as const).map(kind => {
      const group = machines.filter(item => item.visibility === kind)
      if (!group.length && kind === 'space') return null
      const label = machineVisibilityNames[kind] + '机器'
      return <section className="machine-list-section" key={kind} aria-label={label}>
        <h2 className="team-section-title">{label}</h2>
        <div className="team-card">
          {group.map(item => <Button key={item.id} className="team-row team-row-button" onClick={() => select(item.id)}>
            <span className="team-row-icon"><Monitor size={17} /></span>
            <div className="team-row-copy"><strong>{item.name}</strong><small>{status[item.status]} · {item.platform} · {item.architecture}</small></div>
            <ArrowRight size={15} />
          </Button>)}
          {!group.length && <p className="machine-empty">暂无{label}</p>}
        </div>
      </section>
    })}
  </>
}
