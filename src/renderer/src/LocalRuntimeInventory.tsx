import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import type { AssistantApi, LocalMachineInfo, Snapshot } from '../../shared/application-api'
import { useEffect, useRef, useState } from 'react'
import { Copy, Ellipsis, Maximize2, Minimize2, Pencil, Play, RefreshCw, Square, X } from './ui-kit/icons'
import { AdditionalRuntimeSettings } from './AdditionalRuntimeSettings'
import { CodexMachineSettings } from './CodexMachineSettings'
import { DevelopmentEnvironments } from './DevelopmentEnvironments'
import { MachineAgentTable } from './MachineAgentTable'
import { ConnectMachineAction, hasTeamMachineConnection, LocalCoreSection, MachineDaemonActions, MachineDaemonSettingsSection, useMachineDaemon } from './MachineDaemonSettings'
import { MachineInformation, machineVisibilityNames } from './MachineInformation'
import { MachineProxySettingsSection } from './MachineProxySettings'
import { MachineRunSettings } from './MachineRunSettings'
import { MachineRuntimeProfiles } from './MachineRuntimeProfiles'
import { MachineStorage } from './MachineStorage'
import { PlatformIcon, RuntimeBrandIcon } from './RuntimeMachinePicker'
import { WorkspaceDrawer } from './WorkspaceDrawer'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui-kit/Accordion'
import { Button } from './ui-kit/Button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Input } from './ui-kit/Input'
import { localRuntime, useLocalMachineAlias } from './local-runtimes'
import type { LocalRuntimeId } from './local-runtimes'
import { currentPairedMachine, thisComputerAgents } from './machine-agents'
import { useMachineSettings } from './machine-settings-data'
import './local-runtime-inventory.css'

const orderedRuntimeIds: readonly LocalRuntimeId[] = ['codex', 'pi', 'antigravity', 'copilot']
const gib = (value: number) => `${(value / 1024 ** 3).toFixed(1)} GiB`

function formatPlatformLabel(info?: LocalMachineInfo) {
  if (!info) return '本机设备'
  const platform = info.platform === 'win32' ? 'Windows' : info.platform === 'darwin' ? 'macOS' : info.platform === 'linux' ? 'Linux' : info.platform
  const arch = info.architecture === 'x64' ? 'x86_64' : info.architecture
  return `${platform} (${arch})`
}

function runtimePillInfo(id: LocalRuntimeId, entry: ReturnType<typeof localRuntime>) {
  const state = entry.status?.state ?? 'unknown'
  if (state === 'ready') return { label: '可用', tone: 'ready' as const, needsSetup: false }
  if (id === 'antigravity' && entry.status?.executable && state !== 'checking') {
    return { label: '已安装', tone: 'ready' as const, needsSetup: false }
  }
  if (state === 'signed-out') return { label: '待配置凭据', tone: 'warn' as const, needsSetup: true }
  if (state === 'checking') return { label: '检测中', tone: 'muted' as const, needsSetup: false }
  return { label: state === 'unavailable' ? '未检测到' : '待检测', tone: 'muted' as const, needsSetup: true }
}

export function LocalRuntimeInventory({ api, snapshot, agents, initialRuntime = '' }: {
  api: AssistantApi; snapshot: Snapshot; agents: Snapshot['agents']; initialRuntime?: LocalRuntimeId | ''
}) {
  const [expanded, setExpanded] = useState<string>(initialRuntime)
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)
  const inventory = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (expanded === 'copilot') void api.checkCopilot().catch(() => {})
    if (expanded === 'pi' || expanded === 'antigravity') void api.checkAdditionalRuntime(expanded).catch(() => {})
  }, [api, expanded])

  async function refresh() {
    setError(''); setChecking(true)
    const results = await Promise.allSettled([api.checkCodex(), api.checkCopilot(), api.checkAdditionalRuntime('pi'), api.checkAdditionalRuntime('antigravity')])
    setChecking(false)
    if (results.some(result => result.status === 'rejected')) setError('有运行时未能重新检测，请重试。')
  }

  function openRuntime(runtime: LocalRuntimeId) {
    setExpanded(runtime)
    requestAnimationFrame(() => inventory.current?.querySelector(`[data-runtime-entry="${runtime}"]`)?.scrollIntoView({ block: 'nearest' }))
  }

  return <div ref={inventory} className="local-runtime-inventory">
    <header className="local-runtime-inventory-heading">
      <h3>RUNTIMES</h3>
      <Button type="button" size="xs" variant="ghost" className="local-runtime-refresh" disabled={checking} onClick={() => void refresh()}>
        <RefreshCw size={13} aria-hidden="true" />{checking ? '正在检测…' : '重新检测'}
      </Button>
    </header>
    {error && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}
    <Accordion type="single" collapsible value={expanded} onValueChange={setExpanded} className="machine-runtime-accordion" aria-label="本机运行时">
      {orderedRuntimeIds.map(id => {
        const entry = localRuntime(snapshot, id)
        const pill = runtimePillInfo(id, entry)
        const count = agents.filter(agent => agent.runtime.runtimeId === id).length
        return <AccordionItem data-runtime-entry={id} key={id} value={id} className="machine-runtime-item">
          <AccordionTrigger className="machine-runtime-trigger">
            <span className="machine-runtime-heading">
              <span className="machine-runtime-brand"><RuntimeBrandIcon id={id} size={20} /></span>
              <strong className="machine-runtime-name">{entry.name}</strong>
              <span className={`machine-runtime-pill machine-runtime-pill-${pill.tone}`}>{pill.label}</span>
              {count > 0 && <span className="machine-runtime-count">{count} 个 Agent</span>}
            </span>
            {pill.needsSetup && <span className="machine-runtime-setup-hint">安装或配置</span>}
          </AccordionTrigger>
          {id === 'codex'
            ? <AccordionContent forceMount hidden={expanded !== id} className="machine-runtime-content"><CodexMachineSettings api={api} snapshot={snapshot} /></AccordionContent>
            : expanded === id && <AccordionContent className="machine-runtime-content">
              {id === 'copilot' ? <CodexMachineSettings api={api} snapshot={snapshot} copilot />
                : <AdditionalRuntimeSettings api={api} snapshot={snapshot} runtimeId={id} />}
            </AccordionContent>}
        </AccordionItem>
      })}
    </Accordion>
    <MachineRuntimeProfiles api={api} snapshot={snapshot} openRuntime={openRuntime} />
  </div>
}

export function LocalRuntimeInventoryDialog({ api, snapshot, close, initialRuntime, openAgent }: {
  api: AssistantApi
  snapshot: Snapshot
  close: () => void
  initialRuntime?: LocalRuntimeId
  openAgent?: (spaceId: string, id: string) => void
}) {
  const [alias, saveAlias] = useLocalMachineAlias(snapshot)
  const teamConnection = hasTeamMachineConnection(snapshot)
  const daemon = useMachineDaemon(teamConnection)
  const { data, update } = useMachineSettings()
  const info = data?.info
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(alias)
  const [loadingInfo, setLoadingInfo] = useState(false)
  const [infoError, setInfoError] = useState('')
  const [executionSaving, setExecutionSaving] = useState(false)
  const [executionError, setExecutionError] = useState('')
  const [copiedId, setCopiedId] = useState(false)
  const agentList = useRef<HTMLElement>(null)

  async function refreshInfo() {
    setLoadingInfo(true)
    setInfoError('')
    try { update({ info: await api.localMachineInfo(true) }) }
    catch { setInfoError('无法读取本机系统信息，请重试。') }
    finally { setLoadingInfo(false) }
  }

  const paired = teamConnection ? currentPairedMachine(snapshot, daemon.daemon?.machineId) : undefined
  const agents = thisComputerAgents(snapshot, paired)
  const ready = orderedRuntimeIds.filter(id => runtimePillInfo(id, localRuntime(snapshot, id)).tone === 'ready').length
  const visibility = machineVisibilityNames[paired?.visibility ?? 'private']
  const displayName = alias || snapshot.runtime.machine
  const maxConcurrent = snapshot.localExecution.policy?.maxConcurrent ?? snapshot.localExecution.capacity
  const timezone = (() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || '本地时区' }
    catch { return '本地时区' }
  })()

  async function toggleExecution() {
    if (executionSaving) return
    setExecutionSaving(true)
    setExecutionError('')
    try { await api.setLocalExecutionEnabled(!snapshot.localExecution.enabled) }
    catch { setExecutionError('无法保存本机执行状态，请重试。') }
    finally { setExecutionSaving(false) }
  }

  function copyMachineId() {
    const id = (teamConnection ? daemon.daemon?.machineId : undefined) || snapshot.localMachineId
    if (!id) return
    void api.copyText(id).then(() => {
      setCopiedId(true)
      window.setTimeout(() => setCopiedId(false), 1800)
    })
  }

  if (!data || teamConnection && !daemon.ready) return <WorkspaceDrawer title={displayName} onClose={close}><LoadingSkeleton variant="page" /></WorkspaceDrawer>
  return <WorkspaceDrawer title={`${displayName} · 本机与 Runtime`} onClose={close} frameless panelClassName="machine-drawer-panel">
    {({ close: requestClose, expanded, toggleExpanded }) => (
      <div className="machine-drawer">
        <div className="machine-drawer-topbar">
          <Button type="button" className="icon-button" aria-label="关闭" onClick={requestClose}>
            <X size={17} aria-hidden="true" />
          </Button>
          <Button type="button" className="icon-button" aria-label={expanded ? '恢复默认宽度' : '扩大面板'} title={expanded ? '恢复默认宽度' : '扩大面板'} onClick={toggleExpanded}>
            {expanded ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
          </Button>
        </div>

        <div className="machine-drawer-scroll">
          <div className="machine-drawer-inner">
            <header className="machine-drawer-header">
              <div className="machine-drawer-identity">
                <span className="machine-drawer-platform" aria-hidden="true">
                  <PlatformIcon platform={info?.platform ?? 'win32'} size={24} />
                </span>
                <div className="machine-drawer-title-group">
                  <div className="machine-drawer-title-row">
                    <h2>{displayName}</h2>
                    {!editing && (
                      <Button type="button" variant="ghost" size="xs" mode="icon" className="machine-drawer-edit-btn" aria-label="编辑本机别名" onClick={() => { setDraft(alias); setEditing(true) }}>
                        <Pencil size={14} aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                  <div className="machine-drawer-meta">
                    <span className={`machine-drawer-status ${snapshot.localExecution.enabled ? 'is-ready' : 'is-paused'}`}>
                      <i aria-hidden="true" />{snapshot.localExecution.enabled ? '可用' : '已暂停'}
                    </span>
                    <span className="machine-drawer-os">{formatPlatformLabel(info)}</span>
                    {alias && <span className="machine-drawer-host">{snapshot.runtime.machine}</span>}
                  </div>
                </div>
              </div>

              <div className="machine-drawer-header-actions">
                {teamConnection && <MachineDaemonActions model={daemon} />}
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <Button type="button" variant="outline" size="sm" mode="icon" aria-label="更多机器操作">
                      <Ellipsis size={16} aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => { setDraft(alias); setEditing(true) }}>
                      <Pencil size={14} aria-hidden="true" />编辑本机别名
                    </DropdownMenuItem>
                    {((teamConnection && daemon.daemon?.machineId) || snapshot.localMachineId) && (
                      <DropdownMenuItem onSelect={copyMachineId}>
                        <Copy size={14} aria-hidden="true" />{copiedId ? '已复制机器 ID' : '复制机器 ID'}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem disabled={loadingInfo} onSelect={() => void refreshInfo()}>
                      <RefreshCw size={14} aria-hidden="true" />刷新本机环境信息
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem disabled={executionSaving} onSelect={() => void toggleExecution()}>
                      {snapshot.localExecution.enabled ? <Square size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
                      {snapshot.localExecution.enabled ? '暂停接收新执行' : '恢复接收新执行'}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </header>

            {editing && (
              <form className="machine-drawer-alias-form" onSubmit={event => { event.preventDefault(); saveAlias(draft); setEditing(false) }}>
                <Input autoFocus maxLength={48} value={draft} onChange={event => setDraft(event.target.value)} placeholder={snapshot.runtime.machine} aria-label="本机别名" />
                <Button type="button" variant="outline" size="sm" onClick={() => setEditing(false)}>取消</Button>
                <Button type="submit" variant="primary" size="sm">保存</Button>
                <small>仅保存在此电脑和当前账号；留空恢复设备名称。</small>
              </form>
            )}

            {teamConnection && daemon.error && <p className="team-inline-error" role="alert" data-feedback="error">{daemon.error}</p>}
            {executionError && <p className="team-inline-error" role="alert" data-feedback="error">{executionError}</p>}
            {infoError && <p className="team-inline-error" role="alert" data-feedback="error">{infoError}</p>}

            <section className="machine-drawer-section" aria-label="概览">
              <div className="machine-section-heading"><h3>概览</h3></div>
              <dl className="machine-drawer-overview">
                <div>
                  <dt>Runtimes</dt>
                  <dd>可用 {ready} / {orderedRuntimeIds.length}</dd>
                </div>
                <div>
                  <dt>Agents</dt>
                  <dd>
                    <Button type="button" variant="ghost" size="xs" className="machine-drawer-stat-link" onClick={() => {
                      agentList.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    }}>
                      {agents.length}
                    </Button>
                  </dd>
                </div>
                <div>
                  <dt>并发运行任务数</dt>
                  <dd>{maxConcurrent}</dd>
                </div>
                <div>
                  <dt>可见性</dt>
                  <dd>{visibility}</dd>
                </div>
              </dl>
            </section>

            <LocalRuntimeInventory api={api} snapshot={snapshot} agents={agents} initialRuntime={initialRuntime} />

            <DevelopmentEnvironments info={info} defaultOpen={false} />

            <MachineAgentTable api={api} snapshot={snapshot} agents={agents} machine={paired} sectionRef={agentList} openAgent={openAgent} />

            <LocalCoreSection core={snapshot.localCore} />
            {teamConnection && <MachineDaemonSettingsSection model={daemon} supportsRegistration={snapshot.workspace.supportsMachineRegistration} />}

            <MachineRunSettings api={api} execution={snapshot.localExecution} />

            {teamConnection && <MachineProxySettingsSection api={api} />}

            <MachineStorage api={api} />

            <MachineInformation key={paired?.id} api={api} snapshot={snapshot} machine={paired}
              operatingSystem={info ? `${formatPlatformLabel(info)} · ${info.release}` : '读取中…'} timeZone={timezone}
              hardware={info ? `${info.logicalCores} 核 · ${gib(info.freeMemory)} 可用 / 共 ${gib(info.totalMemory)}` : undefined}
              connectAction={teamConnection && <ConnectMachineAction model={daemon} snapshot={snapshot} registered={!!paired && paired.status !== 'disconnected'} />} />
          </div>
        </div>
      </div>
    )}
  </WorkspaceDrawer>
}
