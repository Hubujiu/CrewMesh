import type { AssistantApi, SendInput, Snapshot } from '../../shared/application-api'
import { useState } from 'react'
import type { RuntimeId } from '../../shared/assistant'
import { localRuntime, type LocalRuntimeId } from './local-runtimes'
import { Button } from './ui-kit/Button'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { ChevronDown, ChevronRight, Ellipsis, Laptop, LoaderCircle, Monitor, TriangleAlert } from './ui-kit/icons'
import { useUiLanguage } from './ui-language'
import './runtime-machine-picker.css'

export type ConversationTarget = NonNullable<SendInput['conversationTarget']>
export type ExecutionMachineStatus = { state: 'connecting' | 'unavailable'; label: string }

export function ExecutionMachineIndicator({ status, visibleLabel }: { status: ExecutionMachineStatus; visibleLabel?: string }) {
  const Icon = status.state === 'connecting' ? LoaderCircle : TriangleAlert
  return <span className="execution-machine-indicator" data-state={status.state} role="status" title={status.label}>
    <Icon size={15} className={status.state === 'connecting' ? 'spin' : undefined} aria-hidden="true" />
    {visibleLabel && <span aria-hidden="true">{visibleLabel}</span>}
    <span className="sr-only">{status.label}</span>
  </span>
}

function CaretTriangle() {
  return (
    <svg className="runtime-machine-caret" width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true">
      <path d="M3.2 2.2L7.4 5L3.2 7.8V2.2Z" />
    </svg>
  )
}

export function PlatformIcon({ platform, size = 16 }: { platform?: string; size?: number }) {
  const lower = (platform ?? '').toLowerCase()
  if (lower.includes('win')) {
    return (
      <svg className="runtime-machine-os" width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <rect x="1.5" y="1.5" width="5.8" height="5.8" rx="1" />
        <rect x="8.7" y="1.5" width="5.8" height="5.8" rx="1" />
        <rect x="1.5" y="8.7" width="5.8" height="5.8" rx="1" />
        <rect x="8.7" y="8.7" width="5.8" height="5.8" rx="1" />
      </svg>
    )
  }
  if (lower.includes('darwin') || lower.includes('mac')) {
    return <Laptop size={size} className="runtime-machine-os" aria-hidden="true" />
  }
  return <Monitor size={size} className="runtime-machine-os" aria-hidden="true" />
}

export function WifiSignal({ online }: { online: boolean }) {
  if (online) {
    return (
      <svg className="runtime-signal-online" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M5 12.55a11 11 0 0 1 14.08 0" />
        <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
        <circle cx="12" cy="19.5" r="1.1" fill="currentColor" stroke="none" />
      </svg>
    )
  }
  return (
    <svg className="runtime-signal-offline" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 2l20 20" />
      <path d="M8.5 16.4a5 5 0 0 1 7 0" />
      <path d="M5 12.85a10 10 0 0 1 5.17-2.69" />
      <path d="M16.72 11.06a10 10 0 0 1 2.28 1.79" />
      <circle cx="12" cy="19.5" r="1" fill="currentColor" stroke="none" />
    </svg>
  )
}

function SelectedCheck() {
  return (
    <svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <circle cx="9" cy="9" r="8" fill="#16a34a" />
      <path d="M5.6 9.15L7.9 11.45L12.5 6.7" stroke="#ffffff" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function RuntimeBrandIcon({ id, size = 19 }: { id: LocalRuntimeId; size?: number }) {
  if (id === 'codex') {
    return (
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <rect x="2" y="2.5" width="16" height="15" rx="4.5" fill="#4f6ef7" />
        <path d="M6.5 7.7L9.3 10L6.5 12.3" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M10.8 12.4H13.6" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    )
  }
  if (id === 'copilot') {
    return (
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <rect x="3" y="5.5" width="14" height="10" rx="4.5" stroke="currentColor" strokeWidth="1.6" />
        <path d="M6.8 5.5V4.4C6.8 3.6 7.5 3 8.3 3H11.7C12.5 3 13.2 3.6 13.2 4.4V5.5" stroke="currentColor" strokeWidth="1.4" />
        <circle cx="7.7" cy="10.4" r="1.2" fill="currentColor" />
        <circle cx="12.3" cy="10.4" r="1.2" fill="currentColor" />
      </svg>
    )
  }
  if (id === 'pi') {
    return (
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <rect x="3" y="3" width="6.5" height="6.5" rx="1.4" fill="#e56455" />
        <rect x="9.5" y="3" width="4.5" height="4.5" rx="1.1" fill="#f3a658" />
        <rect x="3" y="9.5" width="4.5" height="7.5" rx="1.2" fill="#4895d9" />
        <rect x="11.5" y="9.5" width="5.5" height="7.5" rx="1.2" fill="#63b58c" />
      </svg>
    )
  }
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="bui-ag-grad" x1="3" y1="17" x2="17" y2="3" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3b82f6" />
          <stop offset="50%" stopColor="#10b981" />
          <stop offset="100%" stopColor="#f59e0b" />
        </linearGradient>
      </defs>
      <path d="M4.5 16C6.4 10.6 8.3 4.2 10 4.2C11.7 4.2 13.6 10.6 15.5 16" stroke="url(#bui-ag-grad)" strokeWidth="2.3" strokeLinecap="round" />
      <path d="M7.2 12.2C8.9 11.1 11.1 11.1 12.8 12.2" stroke="url(#bui-ag-grad)" strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  )
}

export function RuntimeMachinePicker({
  api,
  snapshot,
  selectedRuntimeId,
  selectedMachineId,
  machineLabel,
  runtimeLabel,
  executionStatus,
  locked,
  selectableTarget = false,
  disabled,
  onSelectLocalRuntime,
  onSelectRemoteRuntime,
  onOpenDirectory,
}: {
  api: AssistantApi
  snapshot: Snapshot
  selectedRuntimeId: RuntimeId
  selectedMachineId?: string
  machineLabel: string
  runtimeLabel: string
  executionStatus?: ExecutionMachineStatus
  locked: boolean
  selectableTarget?: boolean
  disabled: boolean
  onSelectLocalRuntime: (id: RuntimeId) => void
  onSelectRemoteRuntime?: (machineId: string, id: RuntimeId) => void
  onOpenDirectory: (id?: LocalRuntimeId) => void
}) {
  const { t } = useUiLanguage()
  const [open, setOpen] = useState(false)
  const [expandedMachines, setExpandedMachines] = useState<Record<string, boolean>>({ local: true })

  const currentUserId = snapshot.account.current?.id
  const allTeamMachines = snapshot.workspace.machines ?? []
  const ownMachines = allTeamMachines.filter(machine => machine.ownerId === currentUserId && !machine.outsideAllowedOrganization)
  const sharedMachines = snapshot.workspace.supportsTeamMachines
    ? allTeamMachines.filter(machine => machine.visibility !== 'private' && machine.ownerId !== currentUserId)
    : []

  const localOnline = snapshot.codex.state === 'ready' || snapshot.copilot?.state === 'ready' || snapshot.additionalRuntimes?.pi?.state === 'ready'

  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (!next) return
    if (!snapshot.copilot) void api.checkCopilot().catch(() => {})
    if (!snapshot.additionalRuntimes?.pi) void api.checkAdditionalRuntime?.('pi').catch(() => {})
    if (!snapshot.additionalRuntimes?.antigravity) void api.checkAdditionalRuntime?.('antigravity').catch(() => {})
  }

  function toggleMachine(key: string) {
    setExpandedMachines(current => ({ ...current, [key]: !current[key] }))
  }

  function renderLocalRuntimeStatus(id: LocalRuntimeId) {
    const info = localRuntime(snapshot, id)
    const state = info.status?.state ?? 'unknown'
    if (state === 'checking') {
      return <span className="runtime-option-status"><LoaderCircle size={13} className="spin" aria-hidden="true" /></span>
    }
    const online = state === 'ready' || (id === 'antigravity' && Boolean(info.status?.executable))
    if (online) {
      return <span className="runtime-option-status"><WifiSignal online /></span>
    }
    const text = state === 'signed-out'
      ? t('待配置凭据', 'Sign in required')
      : state === 'unavailable'
        ? t('无法检测 Runtime', 'Runtime unavailable')
        : t('待检测', 'Not checked')
    return (
      <ExecutionMachineIndicator status={{ state: 'unavailable', label: text }} />
    )
  }

  function renderRemoteMachineNode(machine: (typeof allTeamMachines)[number]) {
    const key = `remote:${machine.id}`
    const expanded = expandedMachines[key] ?? selectedMachineId === machine.id
    const online = machine.status === 'online'
    const selectedStatus = selectedMachineId === machine.id ? executionStatus : undefined
    const machineStatus = selectedStatus?.state === 'connecting' ? selectedStatus : machine.runtimeProbing
      ? { state: 'connecting' as const, label: t('正在连接执行机器', 'Connecting to the execution machine') }
      : undefined
    const statusText = online
      ? (machine.acceptsRuns ? t('在线', 'Online') : t('未启用远程运行', 'Runs paused'))
      : machine.status === 'disconnected'
        ? t('已断开', 'Disconnected')
        : t('离线', 'Offline')
    const runtimes = machine.runtimes?.slice() ?? []
    if (selectedMachineId === machine.id && !runtimes.includes(selectedRuntimeId)) runtimes.push(selectedRuntimeId)
    const canSelectMachine = Boolean(selectableTarget && onSelectRemoteRuntime && machine.canManage && machine.conversationRuns && machine.runtimes?.length)

    return (
      <div key={key} className="runtime-machine-node">
        <Button
          type="button"
          variant="ghost"
          className="runtime-machine-row"
          aria-expanded={expanded}
          onClick={() => toggleMachine(key)}
        >
          <CaretTriangle />
          <PlatformIcon platform={machine.platform} />
          <span className="runtime-machine-name">
            <strong title={machine.name}>{machine.name}</strong>
          </span>
          {machineStatus ? <ExecutionMachineIndicator status={machineStatus} visibleLabel={machineStatus.label} /> :
            online && machine.acceptsRuns ? <WifiSignal online /> :
              <ExecutionMachineIndicator status={{ state: 'unavailable', label: statusText }} />}
        </Button>
        <div className="runtime-machine-children" data-open={expanded ? 'true' : 'false'}>
          <div className="runtime-machine-children-inner">
            <div className="runtime-machine-list">
              {runtimes.map(id => {
                const info = localRuntime(snapshot, id)
                const selected = selectedMachineId === machine.id && selectedRuntimeId === id
                const rowStatus = (selected ? selectedStatus : undefined) ?? machineStatus ??
                  (!machine.acceptsRuns ? { state: 'unavailable' as const, label: statusText } : undefined)
                const rowDisabled = disabled || !canSelectMachine || !!rowStatus
                return (
                  <Button
                    key={id}
                    type="button"
                    variant="ghost"
                    className="runtime-option-row"
                    data-selected={selected ? 'true' : undefined}
                    aria-pressed={selected}
                    disabled={rowDisabled}
                    title={rowStatus?.label ?? (!canSelectMachine
                      ? t('该机器未开启会话运行或当前会话不支持切换远程机器', 'This machine does not support conversation runs or switching is unavailable here')
                      : undefined)}
                    onClick={() => {
                      if (!rowDisabled && onSelectRemoteRuntime) onSelectRemoteRuntime(machine.id, id)
                      setOpen(false)
                    }}
                  >
                    <span className="runtime-option-check">{selected && <SelectedCheck />}</span>
                    <span className="runtime-option-icon"><RuntimeBrandIcon id={id} /></span>
                    <span className="runtime-option-label">{info.name}</span>
                    {rowStatus ? <ExecutionMachineIndicator status={rowStatus} visibleLabel={
                      rowStatus.state === 'unavailable' ? t('不可用', 'Unavailable') : undefined
                    } /> : <span className="runtime-option-status"><span>{statusText}</span><WifiSignal online /></span>}
                  </Button>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    )
  }

  const localExpanded = expandedMachines.local !== false

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button type="button" className="machine runtime-anchor" data-execution-state={executionStatus?.state}
          aria-label={[t('选择 Runtime', 'Choose runtime'), executionStatus?.label].filter(Boolean).join(' · ')}
          title={executionStatus?.label ?? `${machineLabel} · ${runtimeLabel}`}>
          <RuntimeBrandIcon id={selectedRuntimeId} size={16} />
          {executionStatus?.state !== 'connecting' && machineLabel}
          {executionStatus && <ExecutionMachineIndicator status={executionStatus} visibleLabel={executionStatus.state === 'connecting' ? executionStatus.label : undefined} />}
          <ChevronDown size={12} className="composer-trigger-chevron" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={6}
        collisionPadding={10}
        className="runtime-machine-popover"
        aria-label={t('选择 Runtime', 'Choose runtime')}
      >
        <h3 className="runtime-picker-header">{t('选择 Runtime', 'Select Runtime')}</h3>

        <div className="runtime-picker-body">
          <section className="runtime-machine-group" aria-label={t('我的机器', 'My machines')}>
            <div className="runtime-machine-group-label">{t('我的', 'Mine')}</div>

            {!(selectableTarget && snapshot.workspace.requiresPairedConversationRuns) && <div className="runtime-machine-node">
              <Button
                type="button"
                variant="ghost"
                className="runtime-machine-row"
                aria-expanded={localExpanded}
                onClick={() => toggleMachine('local')}
              >
                <CaretTriangle />
                <PlatformIcon platform={typeof navigator !== 'undefined' ? navigator.userAgent : 'win32'} />
                <span className="runtime-machine-name">
                  <strong title={snapshot.runtime.machine}>{snapshot.runtime.machine}</strong>
                  <small>{t('（本机）', '(local)')}</small>
                </span>
                <WifiSignal online={localOnline} />
              </Button>

              <div className="runtime-machine-children" data-open={localExpanded ? 'true' : 'false'}>
                <div className="runtime-machine-children-inner">
                  <div className="runtime-machine-list">
                    {(['codex', 'copilot', 'pi'] as const).map(id => {
                      const info = localRuntime(snapshot, id)
                      const selected = !selectedMachineId && selectedRuntimeId === id
                      const rowDisabled = disabled || (locked && !selectableTarget && !selected)
                      return (
                        <Button
                          key={id}
                          type="button"
                          variant="ghost"
                          className="runtime-option-row"
                          data-selected={selected ? 'true' : undefined}
                          aria-pressed={selected}
                          disabled={rowDisabled}
                          onClick={() => {
                            if (!rowDisabled && (selectedMachineId || id !== selectedRuntimeId)) onSelectLocalRuntime(id)
                            setOpen(false)
                          }}
                        >
                          <span className="runtime-option-check">{selected && <SelectedCheck />}</span>
                          <span className="runtime-option-icon"><RuntimeBrandIcon id={id} /></span>
                          <span className="runtime-option-label">{info.name}</span>
                          {renderLocalRuntimeStatus(id)}
                        </Button>
                      )
                    })}

                    <Button
                      type="button"
                      variant="ghost"
                      className="runtime-option-row"
                      onClick={() => { setOpen(false); onOpenDirectory('antigravity') }}
                    >
                      <span className="runtime-option-check" aria-hidden="true" />
                      <span className="runtime-option-icon"><RuntimeBrandIcon id="antigravity" /></span>
                      <span className="runtime-option-label">Antigravity</span>
                      {renderLocalRuntimeStatus('antigravity')}
                    </Button>
                  </div>
                </div>
              </div>
            </div>}
            {executionStatus && !allTeamMachines.some(machine => machine.id === selectedMachineId) &&
              <ExecutionMachineIndicator status={executionStatus} visibleLabel={executionStatus.label} />}

            {ownMachines.map(renderRemoteMachineNode)}
          </section>

          {sharedMachines.length > 0 && (
            <section className="runtime-machine-group" aria-label={t('共享机器', 'Shared machines')}>
              <div className="runtime-machine-group-label">{t('共享', 'Shared')}</div>
              {sharedMachines.map(renderRemoteMachineNode)}
            </section>
          )}
        </div>
        <Button
          type="button"
          variant="ghost"
          className="runtime-option-row runtime-more-row"
          onClick={() => { setOpen(false); onOpenDirectory() }}
        >
          <span className="runtime-option-check" aria-hidden="true" />
          <span className="runtime-option-icon">
            <span className="runtime-more-badge"><Ellipsis size={12} aria-hidden="true" /></span>
          </span>
          <span className="runtime-option-label">{t('更多 Runtime', 'More Runtimes')}</span>
          <ChevronRight size={14} aria-hidden="true" />
        </Button>
      </PopoverContent>
    </Popover>
  )
}
