import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Play, RotateCw, Square } from './ui-kit/icons'
import type { DaemonStartup, MachineDaemonAction, MachineDaemonSettings, MachineDaemonSnapshot } from '../../shared/machine-daemon'
import { daemonIsRunning } from '../../shared/machine-daemon'
import { Button } from './ui-kit/Button'
import { Select } from './ui-kit/Select'
import { Switch } from './ui-kit/Switch'
import { Modal } from './Modal'

export const machineDaemonLabels: Record<MachineDaemonSnapshot['status'], string> = {
  unpaired: '未连接', stopped: '已停止', starting: '正在启动', online: '在线', retrying: '正在重试', revoked: '连接已撤销',
}

export function hasTeamMachineConnection(snapshot: Snapshot) {
  return snapshot.account.mode === 'server' && snapshot.workspace.supportsTeamMachines === true
}

export function useMachineDaemonState(api?: AssistantApi) {
  const [daemon, setDaemon] = useState<MachineDaemonSnapshot>()
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [statusError, setStatusError] = useState('')
  const [busy, setBusy] = useState(false)
  const [action, setAction] = useState<MachineDaemonAction>()
  const [logs, setLogs] = useState<string>()
  const [logsOpen, setLogsOpen] = useState(false)
  const working = useRef(false)
  const pending = useRef(false)
  const request = useRef(0)
  const refresh = useCallback(async () => {
    if (!api?.machineDaemonStatus || working.current || pending.current) return
    pending.current = true
    const id = ++request.current
    try {
      const value = await api.machineDaemonStatus()
      if (id === request.current) { setDaemon(value); setStatusError('') }
    } catch (failure) {
      if (id === request.current) setStatusError(failure instanceof Error ? failure.message : '无法读取连接服务状态。')
    } finally {
      pending.current = false
      setReady(true)
    }
  }, [api])
  async function perform(operation: () => Promise<MachineDaemonSnapshot>, command?: MachineDaemonAction) {
    if (working.current) return
    working.current = true
    request.current++
    setBusy(true)
    setAction(command)
    setError('')
    try { setDaemon(await operation()); setStatusError('') }
    catch (failure) { setError(failure instanceof Error ? failure.message : '操作失败，请重试。') }
    finally { working.current = false; setBusy(false); setAction(undefined) }
  }
  function save(settings: MachineDaemonSettings) { if (api?.setMachineDaemonSettings) void perform(() => api.setMachineDaemonSettings!(settings)) }
  function control(action: MachineDaemonAction) { if (api?.controlMachineDaemon) void perform(() => api.controlMachineDaemon!(action), action) }
  function connect() { if (api?.connectLocalMachine) void perform(() => api.connectLocalMachine!()) }
  function setRunner(enabled: boolean) { if (api?.setMachineRunnerEnabled) void perform(() => api.setMachineRunnerEnabled!(enabled)) }
  async function showLogs() {
    setLogsOpen(true); setLogs(undefined); setError('')
    try { setLogs(await api?.machineDaemonLogs?.()) } catch (e) { setLogs(e instanceof Error ? e.message : '无法读取运行日志。') }
  }
  return { api, daemon, ready: ready || !api?.machineDaemonStatus, refresh, error: error || statusError, busy, action, logs, logsOpen, setLogsOpen, save, control, connect, setRunner, showLogs }
}

type DaemonModel = ReturnType<typeof useMachineDaemonState>
export const MachineDaemonContext = createContext<DaemonModel | null>(null)

export function useMachineDaemon(watch = false) {
  const model = useContext(MachineDaemonContext)
  if (!model) throw new Error('Machine daemon context is missing.')
  const { refresh, daemon } = model
  useEffect(() => {
    if (!watch || !daemon?.available) return
    const timer = window.setInterval(() => void refresh(), 5000)
    return () => window.clearInterval(timer)
  }, [watch, daemon?.available, refresh])
  return model
}

export function ConnectMachineAction({ model, snapshot, registered }: { model: DaemonModel; snapshot: Snapshot; registered: boolean }) {
  const organization = snapshot.workspace.organizations.find(item => item.id === snapshot.workspace.organizationId)
  const { api, daemon, busy, connect } = model
  if (!api?.connectLocalMachine || !snapshot.workspace.supportsMachineRegistration || !organization || organization.role === 'guest' || !daemon?.available) return null
  const canConnect = !daemonIsRunning(daemon.status) && (!registered || daemon.status === 'revoked')
  return <Button type="button" variant="outline" size="sm" className="machine-connect-action"
    data-unavailable={!canConnect || undefined} aria-hidden={!canConnect || undefined} disabled={busy || !canConnect} onClick={connect}>
    {busy ? '正在连接…' : daemon.status === 'revoked' ? '重新连接本机' : '连接本机'}
  </Button>
}

export function MachineDaemonActions({ model }: { model: DaemonModel }) {
  const { api, daemon, busy, action, control } = model
  if (!api?.controlMachineDaemon || !daemon?.available) return null
  const running = daemonIsRunning(daemon.status)
  const primaryAction = running ? 'restart' : 'start'
  return <div className="machine-storage-actions machine-daemon-actions" aria-label="连接服务操作">
    <Button type="button" variant="outline" size="sm" disabled={busy || !(running || daemon.status === 'stopped')} onClick={() => control(primaryAction)}>
      {running ? <RotateCw size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
      {action === 'restart' ? '正在重启…' : action === 'start' ? '正在启动…' : running ? '重启服务' : '启动服务'}
    </Button>
    <Button type="button" variant="outline" size="sm" className="machine-daemon-stop" disabled={busy || !running} onClick={() => control('stop')}>
      <Square size={13} aria-hidden="true" />{action === 'stop' ? '正在停止…' : '停止服务'}
    </Button>
  </div>
}

export function MachineDaemonSettingsSection({ model, supportsRegistration }: { model: DaemonModel; supportsRegistration?: boolean }) {
  const { api, daemon, error, busy, logs, logsOpen, setLogsOpen, save, setRunner, showLogs } = model
  return <section className="machine-daemon" aria-label="团队机器连接">
    <div className="machine-section-heading"><h3>团队机器连接</h3></div>
    {!api?.machineDaemonStatus || daemon?.available === false ? <p className="machine-note" data-feedback="warning">此处的团队连接服务需要 Windows 便携版。</p> : !daemon ? <div className="machine-daemon-card"><div>
      {!model.ready && <LoadingSkeleton variant="inline" label="正在读取连接服务状态…" />}<span>连接服务状态</span><Button type="button" variant="outline" onClick={() => void model.refresh()}>重新读取</Button>
    </div></div> : <>
      <div className="machine-daemon-card">
        <div><span>连接服务状态</span><strong role="status">{machineDaemonLabels[daemon.status]}</strong></div>
        <div><span>当前版本</span><span>{daemon.runningVersion ?? (daemonIsRunning(daemon.status) ? '旧版未报告版本' : daemon.version || '—')}</span></div>
        <div><span>连接服务升级<span role="status" data-feedback="info">{daemon.upgradeVersion
          ? `当前任务结束后切换到 ${daemon.upgradeVersion}`
          : daemonIsRunning(daemon.status) && !daemon.runningVersion && daemon.runnerEnabled
            ? '请在旧版任务完成后重启服务。' : `便携版附带版本 ${daemon.version || '—'}`}</span></span>
          <Button type="button" variant="outline" size="sm" disabled={busy || !daemon.canUpgrade || !!daemon.upgradeVersion}
            onClick={() => model.control('upgrade')}>空闲时升级服务</Button></div>
        <div><span>机器 ID</span><span className="machine-profile-path">{daemon.machineId ?? '—'}</span></div>
        <div><label htmlFor="daemon-startup">启动方式</label><Select id="daemon-startup" value={daemon.settings.startup} disabled={busy || !api.setMachineDaemonSettings} onChange={event => save({ ...daemon.settings, startup: event.target.value as DaemonStartup })}><option value="application">打开客户端时启动</option><option value="login">打开客户端或登录 Windows 时启动</option></Select></div>
        <div><span>关闭客户端后保持连接服务运行<small>客户端退出后继续保持机器连接。</small></span><Switch aria-label="关闭客户端后保持连接服务运行" checked={daemon.settings.keepRunning} disabled={busy || !api.setMachineDaemonSettings} onCheckedChange={checked => save({ ...daemon.settings, keepRunning: checked })} /></div>
        <div><span>接收远程 Agent 运行<small>使用此机器已配置的 Runtime、账号和获授权的工具。</small></span><Switch aria-label="接收远程 Agent 运行" checked={daemon.runnerEnabled ?? false}
          disabled={busy || !!daemon.upgradeVersion || !api.setMachineRunnerEnabled || daemon.runnerEnabled === undefined || daemon.status === 'unpaired' || daemon.status === 'revoked'} onCheckedChange={setRunner} /></div>
        <div><span>启动时间</span><span>{daemon.startedAt ? new Date(daemon.startedAt).toLocaleString() : '—'}</span></div>
        <div><span>运行日志</span><span className="machine-daemon-log-action">{daemon.logPath && <span className="machine-profile-path">{daemon.logPath}</span>}<Button className="secondary-button" disabled={!api.machineDaemonLogs} onClick={() => void showLogs()}>查看</Button></span></div>
      </div>
      {daemon.settings.startup === 'login' && daemon.loginItemActive === false && <div className="machine-storage-actions"><span className="machine-note">登录启动已被 Windows 禁用或便携版路径发生变化。</span><Button className="secondary-button" disabled={busy || !api.setMachineDaemonSettings} onClick={() => save(daemon.settings)}>重新设置登录启动</Button></div>}

      {daemon.status === 'unpaired' && <p className="machine-note">{supportsRegistration ? '团队账号登录后会自动登记本机。' : '更新团队服务后即可使用本机登记。'}</p>}
      {daemon.lastError && <p className="team-inline-error" role="alert" data-feedback="error">{daemon.lastError}</p>}
    </>}
    {error && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}
    {logsOpen && <Modal title="连接服务运行日志" onClose={() => setLogsOpen(false)}><p className="machine-note">显示最近的运行日志。</p>{logs === undefined ? <LoadingSkeleton label="正在读取日志…" /> : <pre className="machine-daemon-log">{logs || '暂无日志'}</pre>}<div className="team-actions"><Button className="secondary-button" onClick={() => setLogsOpen(false)}>关闭</Button></div></Modal>}
  </section>
}

export function LocalCoreSection({ core }: { core: Snapshot['localCore'] }) {
  if (!core) return null
  return <section className="machine-daemon" aria-label="CrewMesh CLI">
    <div className="machine-section-heading"><h3>CrewMesh CLI</h3></div>
    <div className="machine-daemon-card">
      <div><span>本机核心</span><strong>运行中</strong></div>
      <div><span>当前版本</span><span>{core.version}</span></div>
    </div>
  </section>
}





