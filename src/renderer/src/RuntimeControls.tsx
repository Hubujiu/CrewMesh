import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import { activeLocalKind } from '../../shared/application-api'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useUiLanguage } from './ui-language'
import { copilotAccessModes } from '../../shared/assistant'
import { pairedAccessModes } from '../../shared/conversation-execution'
import type { PairedConversationOptions } from '../../shared/conversation-execution'
import type { TeamMachine } from '../../shared/machines'
import { activeMachineRuntime } from '../../shared/machine-runtime-profiles'
import { Button } from './ui-kit/Button'
import { Combobox } from './ui-kit/Combobox'
import { Input } from './ui-kit/Input'
import { Modal } from './Modal'
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { Slider, SliderRange, SliderThumb, SliderTrack } from './ui-kit/Slider'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentProps } from 'react'
import { ChartPie, Check, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Eye, Folder, KeyRound, LoaderCircle, RefreshCw, RotateCcw, Shield, Sparkles, Zap } from './ui-kit/icons'
import type {
  AccessMode, Conversation, RuntimeCatalog, RuntimeId, RuntimeOptions, RuntimeSettings,
} from '../../shared/assistant'
import { localRuntime, switchRuntime } from './local-runtimes'
import type { LocalRuntimeId } from './local-runtimes'
import { RuntimeMachinePicker } from './RuntimeMachinePicker'
import { useMachineDaemon } from './MachineDaemonSettings'
import type { ConversationTarget, ExecutionMachineStatus } from './RuntimeMachinePicker'
import { animateSharedContainerResize } from './popup-motion'

export function useRuntimeAccessOptions(workspace: Snapshot['workspace'], runtimeId: RuntimeId, settings?: RuntimeSettings) {
  const { t } = useUiLanguage()
  const sandboxLabels: Record<string, string> = {
    'read-only': t('只读', 'Read only'),
    'workspace-write': t('工作区访问', 'Workspace access'),
    'danger-full-access': t('完全访问', 'Full access'),
  }
  const approvalLabels: Record<string, string> = {
    never: t('无需交互审批', 'No interactive approval'),
    'on-request': t('按需审批', 'Approval on request'),
    'on-failure': t('失败后请求批准', 'Approval on failure'),
    untrusted: t('不受信任的命令需审批', 'Approval for untrusted commands'),
  }
  const configuredScope = settings?.permissionsProfile || (settings?.sandbox && (sandboxLabels[settings.sandbox] ?? settings.sandbox))
  const configuredApproval = settings?.approval && (approvalLabels[settings.approval] ?? t('按本机策略审批', 'Uses the local approval policy'))
  const configuredAccess = [configuredScope, configuredApproval].filter(Boolean).join(' · ')
  const codexDefault = configuredAccess || t('使用本机 Codex 的权限配置。', 'Use the local Codex permissions.')
  const modes: { id: AccessMode; label: string; detail: string }[] = [
    { id: 'runtime', label: t('跟随 Runtime', 'Use Runtime settings'), detail: runtimeId === 'copilot'
      ? t('使用 Copilot 的交互审批。', 'Use Copilot’s interactive approval.') : codexDefault },
    { id: 'request-approval', label: t('请求批准', 'Request approval'), detail: t('需要额外权限时，向你请求批准。', 'Ask you when additional permissions are needed.') },
    { id: 'workspace-write', label: sandboxLabels['workspace-write'], detail: t('允许在工作区中修改文件。超出沙箱权限的操作会被阻止。', 'Allow changes to workspace files. The sandbox blocks actions outside its permissions.') },
    { id: 'auto-review', label: t('替我批准', 'Auto-approve'), detail: t('额外权限请求由 Codex 自动审核。', 'Codex reviews requests for additional permissions.') },
    { id: 'full-access', label: sandboxLabels['danger-full-access'], detail: t('允许访问本机文件和网络，发送前需要确认。', 'Allow local file and network access, with confirmation before sending.') },
    { id: 'read-only', label: sandboxLabels['read-only'], detail: t('可读取文件和分析代码。', 'Read files and analyze code.') },
  ]
  if (runtimeId === 'pi') return [{ id: 'read-only' as const, label: t('文本对话', 'Text chat'), detail: t('使用模型回复文本。', 'Use the model for text replies.') }]
  if (runtimeId === 'copilot') return modes.filter(({ id }) => copilotAccessModes.includes(id))
  return modes.filter(({ id }) => id === 'auto-review' ? workspace.supportsCodexApproval && workspace.supportsCodexAutoReview :
    (id !== 'request-approval' && id !== 'full-access') || workspace.supportsCodexApproval)
}

function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
}

const formatTokens = new Intl.NumberFormat('zh-CN')

function ContextControl({ api, chat, running, compacting, disabled, compact }: {
  api: AssistantApi; chat: Conversation; running: boolean; compacting: boolean; disabled: boolean; compact: () => void
}) {
  const { t } = useUiLanguage()
  const { id, context } = chat
  const usedTokens = context?.usedTokens
  const windowTokens = context?.windowTokens
  const [opening, setOpening] = useState<symbol | null>(null)
  const [checkedOpening, setCheckedOpening] = useState<symbol | null>(null)
  const restoring = !!opening && opening !== checkedOpening && chat.canCompact && !context && !running
  useEffect(() => {
    if (!restoring) return
    let listening = true
    void api.restoreConversationContext(id).catch(() => undefined).finally(() => {
      if (listening) setCheckedOpening(opening)
    })
    return () => { listening = false }
  }, [api, id, opening, restoring])

  const percent = usedTokens !== undefined && windowTokens ? Math.round(usedTokens / windowTokens * 100) : undefined
  const input = context?.inputTokens
  const cached = context?.cachedInputTokens
  const hitRate = input && cached !== undefined ? Math.round(cached / input * 100) : undefined
  const fields = [
    { label: t('缓存读取', 'Cache read'), value: cached },
    { label: cached === undefined ? t('输入', 'Input') : t('未缓存输入', 'Uncached input'), value: input === undefined ? undefined : input - (cached ?? 0) },
    { label: t('输出', 'Output'), value: context?.outputTokens },
    { label: t('窗口余量', 'Window remaining'), value: usedTokens !== undefined && windowTokens ? Math.max(0, windowTokens - usedTokens) : undefined },
  ]
  const compacted = context?.source === 'compaction'
  const missingContextText = compacted ? 'Codex 将在下一条消息后更新用量。'
    : restoring ? '正在读取 Codex 的会话用量…'
    : running ? '等待 Codex 回报上下文用量。'
    : '暂未读取到 Codex 的上下文用量。'

  return <Popover open={!!opening} onOpenChange={open => setOpening(open ? Symbol() : null)}><PopoverTrigger asChild>
    <Button type="button" className="access-button context-anchor" aria-label={t('上下文信息', 'Context information')}
      title={percent === undefined ? '上下文信息' : `上下文使用 ${percent}%` }>
      <ChartPie size={16} />{percent !== undefined && <span>{percent}%</span>}
    </Button></PopoverTrigger>
    <PopoverContent side="top" align="end" collisionPadding={10} className="composer-menu context-menu" style={{ background: 'var(--surface)', color: 'var(--ink)' }} aria-label={t('上下文用量', 'Context usage')}>
      <div className="context-heading">
        <h3>上下文{percent !== undefined && ` ${percent}%`}</h3>
        {usedTokens !== undefined && <span>{formatTokens.format(usedTokens)}{windowTokens && ` / ${formatTokens.format(windowTokens)}`} Token</span>}
      </div>
      {usedTokens !== undefined ? <>
        {windowTokens && <progress aria-label={t('上下文窗口使用量', 'Context window usage')} max={windowTokens} value={usedTokens} />}
        <dl className="context-breakdown">
          {fields.map(({ label, value }) => value !== undefined && <div key={label}>
            <dt>{label}</dt><dd>{formatTokens.format(value)}</dd>
          </div>)}
        </dl>
        {hitRate !== undefined && <p className="context-cache">缓存命中率 <strong>{hitRate}%</strong></p>}
      </> : <p className="composer-menu-detail" role="status">{missingContextText}</p>}
      <footer>
        <div className="context-auto-compact">
          {compacting && <span role="status" data-feedback="info">{t('正在压缩上下文…', 'Compacting context…')}</span>}
          {compacted && !compacting && <small>{usedTokens === undefined ? t('压缩完成', 'Compaction complete') : t('压缩后 · Codex 估算', 'After compaction · Codex estimate')}</small>}
        </div>
        <Button type="button" className="context-compact-button" disabled={disabled} onClick={compact}>
          {compacting ? <><LoaderCircle className="spin" size={13} />{t('压缩中', 'Compacting')}</> : t('立即压缩', 'Compact now')}
        </Button>
      </footer>
    </PopoverContent>
  </Popover>
}

const runtimeCatalogMemory = new Map<string, RuntimeCatalog>()
const defaultEffortOrder = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const

function effortDisplayLabel(effort: string | undefined, t: (zh: string, en: string) => string): string {
  switch (effort) {
    case 'none': return t('无', 'None')
    case 'minimal': return t('极低', 'Minimal')
    case 'low': return t('低', 'Low')
    case 'medium': return t('中', 'Medium')
    case 'high': return t('高', 'High')
    case 'xhigh': return t('极高', 'Extra high')
    case 'max': return t('超高', 'Max')
    case 'ultra': return t('最高', 'Ultra')
    default: return effort ?? t('默认', 'Default')
  }
}

type CodexModelPatch = { modelId?: string | null; reasoningEffort?: string | null; serviceTier?: string | null }

function CodexModelControl({
  modelLabel, settings, chat, catalog, loading = false, error, disabled, loadCatalog, update, paired,
}: {
  modelLabel: string
  settings?: RuntimeOptions
  chat?: Conversation
  catalog?: RuntimeCatalog
  loading?: boolean
  error?: string
  disabled: boolean
  loadCatalog?: (force?: boolean) => void
  update: (patch: CodexModelPatch) => void
  paired?: { modelId: string | null | undefined; followAgent: () => void; tuning: boolean }
}) {
  const { t } = useUiLanguage()
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<'effort' | 'models'>('effort')
  const [modelSearch, setModelSearch] = useState('')
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const pendingViewRect = useRef<{ width: number; height: number } | null>(null)
  const defaultModel = catalog?.settings.model ?? catalog?.models.find(item => item.default)?.id
  const resolvedId = settings?.modelId ?? chat?.model ?? defaultModel
  const activeModel = catalog?.models.find(item => item.id === resolvedId) ?? catalog?.models.find(item => item.default)
  const efforts = activeModel?.efforts?.length ? activeModel.efforts : [...defaultEffortOrder]
  const activeEffort = settings?.reasoningEffort ?? catalog?.settings.effort ?? activeModel?.defaultEffort ?? efforts[0]
  const rawIndex = efforts.indexOf(activeEffort)
  const effortIndex = rawIndex >= 0 ? rawIndex : 0
  const currentEffort = efforts[effortIndex] ?? activeEffort
  const currentEffortText = effortDisplayLabel(currentEffort, t)
  const fastTier = activeModel?.fastTier ?? 'fast'
  const effectiveServiceTier = settings?.serviceTier ?? catalog?.settings.serviceTier
  const fastEnabled = !!effectiveServiceTier && effectiveServiceTier !== 'default'
  const triggerEffortLabel = settings?.reasoningEffort ? ` · ${effortDisplayLabel(settings.reasoningEffort, t)}` : ''
  const fillPercent = efforts.length > 1 ? effortIndex / (efforts.length - 1) : 1
  const showModels = view === 'models'
  const tuningDisabled = disabled || paired?.tuning === false
  const chooseModelLabel = t('选择模型', 'Choose model')
  const search = modelSearch.trim().toLowerCase()
  const shownModels = (catalog?.models ?? []).filter(model => !search ||
    model.label.toLowerCase().includes(search) || model.id.toLowerCase().includes(search))

  function switchView(next: 'effort' | 'models') {
    if (next === view) return
    if (popoverRef.current) {
      const rect = popoverRef.current.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) pendingViewRect.current = { width: rect.width, height: rect.height }
    }
    setView(next)
  }

  useLayoutEffect(() => {
    const prev = pendingViewRect.current
    pendingViewRect.current = null
    if (open && prev && popoverRef.current) {
      animateSharedContainerResize(popoverRef.current, prev)
    }
  }, [open, view])

  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (next) {
      pendingViewRect.current = null
      setView('effort')
      setModelSearch('')
      loadCatalog?.()
    }
  }

  function toggleFast() {
    if (fastEnabled) {
      update({ serviceTier: paired || catalog?.settings.serviceTier && catalog.settings.serviceTier !== 'default' ? 'default' : null })
    } else {
      update({ serviceTier: fastTier })
    }
  }

  function handleReset() {
    update({ modelId: null, reasoningEffort: null, serviceTier: null })
    loadCatalog?.(true)
  }

  function chooseModel(nextModelId: string | null) {
    const target = nextModelId ? catalog?.models.find(item => item.id === nextModelId) : catalog?.models.find(item => item.default)
    const nextEfforts = target?.efforts
    const keepEffort = !settings?.reasoningEffort || !nextEfforts?.length || nextEfforts.includes(settings.reasoningEffort)
    update({ modelId: nextModelId, ...(keepEffort ? {} : { reasoningEffort: null }) })
    switchView('effort')
  }

  return <Popover open={open} onOpenChange={handleOpenChange}>
    <PopoverTrigger asChild>
      <Button type="button" className="access-button model-label model-anchor" aria-label={t('选择模型与思考模式', 'Choose model and reasoning effort')}
        title={`${modelLabel} · ${currentEffortText}${fastEnabled ? ` · ${t('快速模式', 'Fast mode')}` : ''}`} disabled={disabled}>
        {fastEnabled && <Zap size={13} className="model-fast-badge" aria-hidden="true" />}
        <span>{modelLabel}{triggerEffortLabel}</span>
        <ChevronDown size={12} className="composer-trigger-chevron" aria-hidden="true" />
      </Button>
    </PopoverTrigger>
    <PopoverContent ref={popoverRef} side="top" align="end" sideOffset={6} collisionPadding={10}
      className={showModels ? 'model-popover model-popover-list' : 'model-popover'}
      style={{ background: 'var(--surface)', color: 'var(--ink)' }}
      aria-label={showModels ? chooseModelLabel : t('思考模式与模型', 'Reasoning effort and model')}>
      {!showModels ? <div key="effort" className="shared-view-content">
        <div className="model-effort-header">
          <Button type="button" className={`icon-button model-header-action${fastEnabled ? ' active' : ''}`}
            aria-label={t('切换快速模式', 'Toggle fast mode')} aria-pressed={fastEnabled}
            title={fastEnabled ? t('快速模式：已开启', 'Fast mode: On') : t('快速模式：已关闭', 'Fast mode: Off')}
            disabled={tuningDisabled} onClick={toggleFast}>
            <Zap size={16} />
          </Button>
          <Button type="button" className="model-effort-pill" disabled={disabled}
            aria-label={t(`切换模型，当前 ${modelLabel}`, `Switch model, current ${modelLabel}`)}
            onClick={() => switchView('models')}>
            <strong className="model-effort-title">{currentEffortText}</strong>
            <span className="model-effort-subtitle"><span>{modelLabel}</span><ChevronRight size={12} aria-hidden="true" /></span>
          </Button>
          <Button type="button" className="icon-button model-header-action"
            aria-label={t('重置模型与思考模式', 'Reset model and reasoning effort')}
            title={t('重置为默认并刷新模型列表', 'Reset to defaults and refresh models')}
            disabled={disabled || loading} onClick={handleReset}>
            <RotateCcw size={15} className={loading ? 'spin' : undefined} />
          </Button>
        </div>
        <div className="model-effort-slider-wrap">
          <Slider className="model-effort-slider" min={0} max={Math.max(0, efforts.length - 1)} step={1}
            value={[effortIndex]} disabled={tuningDisabled || efforts.length <= 1}
            aria-label={t('思考强度', 'Reasoning effort')}
            onValueChange={([index]) => {
              const nextEffort = efforts[index]
              if (nextEffort && nextEffort !== currentEffort) update({ reasoningEffort: nextEffort })
            }}>
            <SliderTrack className="model-effort-track">
              <SliderRange className="model-effort-range" style={{ width: `calc(24px + (100% - 24px) * ${fillPercent})` }} />
              <div className="model-effort-dots" aria-hidden="true">
                {efforts.map((effort, index) => (
                  <span key={effort} className={`model-effort-dot${index < effortIndex ? ' filled' : ''}${index === effortIndex ? ' active' : ''}`}
                    style={{ left: efforts.length > 1 ? `calc(12px + (100% - 24px) * ${index / (efforts.length - 1)})` : '50%' }} />
                ))}
              </div>
            </SliderTrack>
            <SliderThumb className="model-effort-thumb" aria-valuetext={currentEffortText} />
          </Slider>
        </div>
      </div> : <div key="models" className="shared-view-content model-list-view">
        <div className="model-list-header">
          <Button type="button" className="model-list-back" onClick={() => switchView('effort')}>
            <ChevronLeft size={14} aria-hidden="true" />
            <span>{chooseModelLabel}</span>
          </Button>
          {loadCatalog && <Button type="button" className="icon-button model-list-refresh"
            aria-label={t('刷新模型列表', 'Refresh model list')} title={t('刷新模型列表', 'Refresh model list')}
            disabled={loading} onClick={() => loadCatalog(true)}>
            <RefreshCw size={13} className={loading ? 'spin' : undefined} />
          </Button>}
        </div>
        <div className="model-list-body">
          {paired && <Input variant="sm" aria-label={t('筛选模型', 'Filter models')} placeholder={t('筛选模型', 'Filter models')}
            value={modelSearch} onChange={event => setModelSearch(event.target.value)} />}
          {paired && <CodexModelItem label={t('跟随 Agent', 'Use Agent default')} selected={paired.modelId === undefined} defaultOption
            onSelect={() => { paired.followAgent(); switchView('effort') }} />}
          <CodexModelItem label={paired ? t('使用目标机默认模型', 'Use target Runtime default') : t('默认', 'Default')}
            detail={paired ? catalog?.models.find(item => item.id === defaultModel)?.label : defaultModel
              ? `${t('推荐模型集', 'Recommended')} · ${catalog?.models.find(item => item.id === defaultModel)?.label ?? defaultModel}`
              : t('推荐模型集', 'Recommended models')}
            selected={paired ? paired.modelId === null : !settings?.modelId} defaultOption onSelect={() => chooseModel(null)} />
          {loading && !catalog?.models.length && <LoadingSkeleton label={t('正在读取本机模型…', 'Loading local models…')} />}
          {error && <p className="composer-menu-detail error" role="alert" data-feedback="error">{error}</p>}
          {shownModels.map(model => {
            const selected = (paired ? paired.modelId : settings?.modelId) === model.id
            return <CodexModelItem key={model.id} title={model.id} label={model.label} selected={selected} onSelect={() => chooseModel(model.id)} />
          })}
          {!loading && !error && catalog && !catalog.models.length && <p className="composer-menu-detail">{paired
            ? t('目标机器尚未返回可用模型。', 'The target machine has not reported available models.')
            : t('Codex CLI 未返回模型列表', 'Codex CLI returned no models')}</p>}
          {search && !!catalog?.models.length && !shownModels.length && <p className="composer-menu-detail">{t('没有匹配的模型', 'No matching models')}</p>}
        </div>
      </div>}
    </PopoverContent>
  </Popover>
}

function CodexModelItem({ label, detail, title, selected, defaultOption, onSelect }: {
  label: string; detail?: string; title?: string; selected: boolean; defaultOption?: boolean; onSelect: () => void
}) {
  return <Button type="button" className={`model-list-item${defaultOption ? ' model-list-default' : ''}${selected ? ' selected' : ''}`}
    title={title} onClick={onSelect}>
    <span className="model-list-item-text"><span>{label}</span>{detail && <small>{detail}</small>}</span>
    {selected && <Check size={14} className="model-list-check" aria-hidden="true" />}
  </Button>
}

function WorkspaceButton({ directory, showName, temporary, ...props }: ComponentProps<'button'> & {
  directory?: string; showName: boolean; temporary: boolean
}) {
  const { t } = useUiLanguage()
  return <Button type="button" className="composer-folder workspace-anchor" aria-label={t('工作目录', 'Working directory')}
    title={directory ?? (temporary ? t('使用临时目录', 'Use temporary directory') : t('跟随默认工作目录', 'Use the default working directory'))} {...props}>
    <Folder size={17} />{showName && directory && <span>{folderName(directory)}</span>}
  </Button>
}

function chooseConversationDirectory(api: AssistantApi, select: (path: string) => void, reportError: (error: unknown) => void) {
  void api.chooseWorkspace('conversation').then(path => { if (path) select(path) }).catch(reportError)
}

const permissionIcons = {
  runtime: Shield,
  'read-only': Eye,
  'workspace-write': Folder,
  'request-approval': CircleHelp,
  'auto-review': Sparkles,
  'full-access': KeyRound,
} satisfies Record<AccessMode, typeof Shield>

function PermissionControl({ modes, value, disabled, select, load, showNextTurn, error }: {
  modes: ReturnType<typeof useRuntimeAccessOptions>
  value: AccessMode
  disabled: boolean
  select: (mode: AccessMode) => void
  load?: () => void
  showNextTurn?: boolean
  error?: string
}) {
  const { t } = useUiLanguage()
  const label = t('权限模式', 'Permission mode')
  const current = modes.find(mode => mode.id === value)?.label ?? t('当前模式不可用', 'Saved mode unavailable')
  const CurrentIcon = permissionIcons[value] ?? Shield
  return <DropdownMenu modal={false} onOpenChange={open => { if (open) load?.() }}>
    <DropdownMenuTrigger asChild><Button type="button" className="icon-button permissions-anchor" aria-label={label} data-permission-mode={value}
      title={`${label}：${current}`} disabled={disabled}><CurrentIcon size={16} aria-hidden="true" /></Button></DropdownMenuTrigger>
    <DropdownMenuContent side="top" align="start" className="runtime-selection-menu permission-selection-menu" aria-label={label}>
      <DropdownMenuRadioGroup value={value}>
        {modes.map(mode => {
          const Icon = permissionIcons[mode.id]
          return <DropdownMenuRadioItem key={mode.id} value={mode.id} textValue={mode.label} onSelect={() => select(mode.id)}>
            <Icon size={15} aria-hidden="true" /><span>{mode.label}<small>{mode.detail}</small></span>
          </DropdownMenuRadioItem>
        })}
      </DropdownMenuRadioGroup>
      {showNextTurn && <DropdownMenuLabel>{t('更改从下一轮消息起生效。', 'Changes take effect on the next message.')}</DropdownMenuLabel>}
      {error && <DropdownMenuLabel role="status" data-feedback="warning">{error}</DropdownMenuLabel>}
    </DropdownMenuContent>
  </DropdownMenu>
}

function PairedWorkspacePathDialog({ machine, directory, select, close }: {
  machine: TeamMachine
  directory?: string
  select: (directory: string) => void
  close: () => void
}) {
  const { t } = useUiLanguage()
  const [folderDraft, setFolderDraft] = useState(directory ?? '')
  const path = folderDraft.trim()
  return <Modal title={t('手动指定工作目录', 'Choose working directory')} onClose={close} className="paired-workspace-dialog">
    <form onSubmit={event => {
      event.preventDefault()
      event.stopPropagation()
      if (path) select(path)
    }}>
      <label>{t(`${machine.name} 上的工作目录`, `Working directory on ${machine.name}`)}
        <Input data-initial-focus value={folderDraft} maxLength={2048} placeholder={machine.platform.toLowerCase().includes('win') ? 'D:/Workspace/project' : '/home/user/project'}
          onChange={event => setFolderDraft(event.target.value)} />
      </label>
      <div>
        <Button type="button" variant="ghost" onClick={close}>{t('取消', 'Cancel')}</Button>
        <Button type="submit" size="sm" disabled={!path}>{t('应用', 'Apply')}</Button>
      </div>
    </form>
  </Modal>
}

interface RuntimeControlsProps {
  api: AssistantApi
  snapshot: Snapshot
  draft: RuntimeOptions
  chat?: Conversation
  assistantSpaceId?: string
  agentRuntime?: RuntimeOptions
  openAgentSettings?: () => void
  branchWorkspace?: boolean
  remoteOnly?: boolean
  selectableTarget?: boolean
  selectedMachineId?: string
  targetRuntimeId?: RuntimeId
  executionStatus?: ExecutionMachineStatus
  pairedOptions?: PairedConversationOptions
  changePairedOptions?: (options: PairedConversationOptions) => void
  onSelectTarget?: (target: ConversationTarget) => void
  disabled: boolean
  change: (options: RuntimeOptions) => void
  compact: (conversationId: string) => void
  openDirectory: (runtimeId?: LocalRuntimeId) => void
  reportError: (error: unknown) => void
}

export function RuntimeControls({
  api,
  snapshot,
  draft,
  chat,
  assistantSpaceId,
  agentRuntime,
  openAgentSettings,
  branchWorkspace,
  remoteOnly = false,
  selectableTarget = false,
  selectedMachineId,
  targetRuntimeId,
  executionStatus,
  pairedOptions,
  changePairedOptions,
  onSelectTarget,
  disabled,
  change,
  compact,
  openDirectory,
  reportError,
}: RuntimeControlsProps) {
  const { t } = useUiLanguage()
  const [catalogState, setCatalogState] = useState<{ key: string; loading: boolean; data?: RuntimeCatalog; error?: string }>()
  const request = useRef(0)
  const { runtime, codex } = snapshot
  const machineProfile = activeMachineRuntime(snapshot.machineRuntimeProfiles)
  const settings = chat?.runtime ?? draft
  const kind = targetRuntimeId ?? settings.runtimeId
  const switchingChatRuntime = Boolean(chat && targetRuntimeId && targetRuntimeId !== chat.runtime.runtimeId)
  const entry = localRuntime(snapshot, kind)
  const selectedMachine = selectedMachineId ? snapshot.workspace.machines?.find(machine => machine.id === selectedMachineId) : undefined
  const { daemon } = useMachineDaemon()
  const isOwnedMachine = !!selectedMachine && selectedMachine.ownerId === snapshot.account.current?.id
  const isLocalMachine = !selectedMachineId || (isOwnedMachine && selectedMachineId === daemon?.machineId)
  const machineLabel = isLocalMachine
    ? t('本机', 'Local machine')
    : selectedMachine?.name ?? t('离线的配对机器', 'Offline paired machine')
  const cliLabel = kind === 'codex' ? machineProfile?.name ?? 'Codex CLI' : kind === 'pi' ? 'Pi SDK' : 'GitHub Copilot CLI'
  const assistantWorkspace = assistantSpaceId ? snapshot.builtInAssistantWorkspaces?.[assistantSpaceId] : undefined
  const status = entry.status
  const context = JSON.stringify([kind, status?.state, status?.executable, machineProfile?.id, kind === 'pi' && snapshot.piDefaultModel, chat?.agent?.id])
  const rememberedCatalog = runtimeCatalogMemory.get(context)
  const visibleCatalog = catalogState?.key === context ? catalogState : rememberedCatalog ? { key: context, loading: false, data: rememberedCatalog } : undefined
  const catalog = visibleCatalog?.data
  const defaultModel = catalog?.settings.model ?? catalog?.models.find(model => model.default)?.id
  const modelId = settings.modelId ?? chat?.model
  const modelLabel = catalog?.models.find(model => model.id === modelId)?.label ?? modelId ?? t('默认', 'Default')
  const accessOptions = useRuntimeAccessOptions(snapshot.workspace, kind, chat ? undefined : catalog?.settings)
  const followsDefault = draft.workspaceOverride === undefined || draft.workspaceOverride === agentRuntime?.workspaceOverride
  const workspaceChoice = followsDefault ? 'default' : 'pick'
  const defaultDirectory = draft.workspaceMode === 'temporary' || agentRuntime?.workspaceMode === 'temporary' || assistantWorkspace?.workspaceMode === 'temporary'
    ? null : agentRuntime?.workspaceOverride ?? assistantWorkspace?.workspaceOverride ?? runtime.workspace
  const displayedDirectory = followsDefault ? defaultDirectory ?? undefined : draft.workspaceOverride
  const temporaryDirectory = followsDefault && defaultDirectory === null
  const defaultWorkspaceLabel = agentRuntime ? t('跟随 Agent 默认设置', 'Use Agent defaults')
    : assistantWorkspace ? t('跟随空间小助手设置', 'Use space assistant settings') : t('跟随 Runtime 默认设置', 'Use Runtime defaults')
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false)
  const [remoteDirectoryTarget, setRemoteDirectoryTarget] = useState<string>()
  const catalogError = visibleCatalog?.error ?? catalog?.modelError

  useEffect(() => {
    if (remoteOnly || kind !== 'codex' || codex.state !== 'ready' || runtimeCatalogMemory.has(context)) return
    let active = true
    void api.runtimeCatalog({
      runtimeId: 'codex',
      workspaceOverride: chat ? undefined : draft.workspaceOverride,
      workspaceMode: chat ? (chat.workspaceSource === 'temporary' ? 'temporary' : undefined) : draft.workspaceMode,
      builtInAssistantSpaceId: chat ? chat.builtInAssistantSpaceId : assistantSpaceId,
      agentId: chat?.agent?.id,
    }).then(data => {
      if (data.models.length > 0 && !data.modelError) runtimeCatalogMemory.set(context, data)
      if (active) setCatalogState({ key: context, loading: false, data })
    }).catch(() => undefined)
    return () => { active = false }
  }, [api, kind, codex.state, context, remoteOnly])

  function selectAccess(access: AccessMode) {
    if (chat) void api.setConversationAccess(chat.id, access).catch(reportError)
    else change({ ...draft, access })
  }

  function selectModel(value: string) {
    const next = value || undefined
    if (chat) {
      if (api.setConversationModel) void api.setConversationModel(chat.id, next).catch(reportError)
    } else change({ ...draft, modelId: next })
  }

  function updateCodexModel(patch: CodexModelPatch) {
    const hasModel = Object.hasOwn(patch, 'modelId')
    const hasEffort = Object.hasOwn(patch, 'reasoningEffort')
    const hasTier = Object.hasOwn(patch, 'serviceTier')
    const nextModel = hasModel ? (patch.modelId ?? undefined) : settings.modelId
    if (chat) {
      if (api.setConversationModel) {
        void api.setConversationModel(chat.id, nextModel, {
          ...(hasEffort ? { reasoningEffort: patch.reasoningEffort } : {}),
          ...(hasTier ? { serviceTier: patch.serviceTier } : {}),
        }).catch(reportError)
      }
      return
    }
    change({
      ...draft,
      ...(hasModel ? { modelId: patch.modelId ?? undefined } : {}),
      ...(hasEffort ? { reasoningEffort: patch.reasoningEffort ?? undefined } : {}),
      ...(hasTier ? { serviceTier: patch.serviceTier ?? undefined } : {}),
    })
  }

  function loadCatalog(force = false) {
    if (!force && visibleCatalog) return
    const id = ++request.current
    setCatalogState({ key: context, loading: true, data: visibleCatalog?.data })
    void api.runtimeCatalog({
      runtimeId: kind,
      workspaceOverride: chat ? undefined : draft.workspaceOverride,
      workspaceMode: chat ? (chat.workspaceSource === 'temporary' ? 'temporary' : undefined) : draft.workspaceMode,
      builtInAssistantSpaceId: chat ? chat.builtInAssistantSpaceId : assistantSpaceId,
      agentId: chat?.agent?.id,
      ...(force ? { force: true } : {}),
    }).then(data => {
      if (data.models.length > 0 && !data.modelError) runtimeCatalogMemory.set(context, data)
      if (request.current === id) setCatalogState({ key: context, loading: false, data })
    }).catch(error => {
      if (request.current !== id) return
      setCatalogState({ key: context, loading: false, error: String(error instanceof Error ? error.message : error) })
    })
  }

  const picker = (
    <RuntimeMachinePicker
      api={api}
      snapshot={snapshot}
      selectedRuntimeId={kind}
      selectedMachineId={selectedMachineId}
      machineLabel={machineLabel}
      runtimeLabel={entry.name}
      executionStatus={executionStatus}
      locked={!!chat}
      selectableTarget={selectableTarget}
      disabled={disabled}
      onSelectLocalRuntime={value => {
        if (disabled) return
        if (!chat) {
          if (value !== draft.runtimeId) change(switchRuntime(draft, value))
          onSelectTarget?.({ runtimeId: value })
        } else if (selectableTarget) {
          onSelectTarget?.({ runtimeId: value })
        }
      }}
      onSelectRemoteRuntime={selectableTarget && onSelectTarget ? (machineId, runtimeId) => {
        if (disabled) return
        onSelectTarget({ machineId, runtimeId })
      } : undefined}
      onOpenDirectory={openDirectory}
    />
  )

  const paired = remoteOnly && snapshot.workspace.supportsPairedConversationOptions && selectedMachine?.conversationCatalogs && changePairedOptions
    ? { machine: selectedMachine, change: changePairedOptions, options: pairedOptions ?? { access: 'read-only' as const } }
    : undefined
  if (!paired && (remoteOnly || switchingChatRuntime)) return picker

  const pairedModels = paired?.machine.conversationCatalogs?.[kind] ?? []
  const pairedModel = paired?.options.modelId
  const pairedDefaultModel = pairedModels.find(model => model.default)?.id
  const inheritedModel = agentRuntime?.runtimeId === kind ? agentRuntime.modelId : undefined
  const resolvedPairedModel = (pairedModel === undefined ? inheritedModel : pairedModel) ?? pairedDefaultModel
  const pairedModelLabel = pairedModels.find(model => model.id === resolvedPairedModel)?.label ?? resolvedPairedModel ?? t('默认', 'Default')
  const modelDisabled = disabled || (!paired && !!chat && !api.setConversationModel)
  const selectPairedModel = (value: PairedConversationOptions['modelId']) => paired?.change({ ...paired.options, modelId: value })
  const targetWorkspace = paired?.options.directory
  const directoryChoice = paired ? (targetWorkspace ? 'pick' : 'default') : workspaceChoice
  const workspaceLabel = paired || openAgentSettings ? t('跟随 Agent 默认设置', 'Use Agent defaults') : defaultWorkspaceLabel
  const pairedLocalDirectory = agentRuntime?.workspaceOverride ??
    (agentRuntime?.workspaceMode === 'temporary' ? undefined : assistantWorkspace?.workspaceOverride ??
      (assistantWorkspace?.workspaceMode === 'temporary' ? undefined : runtime.workspace))
  const workspaceDefaultPath = paired ? (isLocalMachine ? pairedLocalDirectory ?? undefined : undefined) : defaultDirectory ?? undefined
  const workspaceDefaultDetail = workspaceDefaultPath ?? (paired && !isLocalMachine
    ? t('使用目标电脑上的 Agent 设置', 'Use the Agent settings on the target machine')
    : t('自动使用临时目录', 'Use a temporary directory automatically'))
  const remoteDirectoryKey = paired ? paired.machine.id + ':' + kind : undefined
  const modelSelection = paired ? pairedModel === undefined ? 'agent' : pairedModel === null ? 'runtime' : 'model:' + pairedModel : settings.modelId ?? ''
  const modelChoices = paired ? [
    { value: 'agent', label: t('跟随 Agent', 'Use Agent default') },
    { value: 'runtime', label: t('使用目标机默认模型', 'Use target Runtime default'), description: pairedModels.find(model => model.default)?.label },
    ...pairedModels.map(model => ({ value: 'model:' + model.id, label: model.label, description: model.id })),
  ] : [
    { value: '', label: t('默认', 'Default'), description: defaultModel },
    ...(catalog?.models ?? []).map(model => ({ value: model.id, label: model.label, description: model.id })),
  ]

  return <>
    {picker}

    {!paired && (chat || branchWorkspace) ? <span className="composer-folder" title={chat?.cwd || t('此分支使用独立临时目录', 'This branch uses a separate temporary directory')}>
      <Folder size={17} />{chat?.workspaceSource === 'manual' && chat.cwd !== defaultDirectory && <span>{folderName(chat.cwd)}</span>}
    </span> : <>
      <DropdownMenu modal={false} open={workspaceMenuOpen} onOpenChange={setWorkspaceMenuOpen}><DropdownMenuTrigger asChild>
        <WorkspaceButton directory={paired ? targetWorkspace ?? workspaceDefaultPath : displayedDirectory}
          showName={directoryChoice === 'pick'} temporary={paired ? isLocalMachine : temporaryDirectory} disabled={disabled} />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="runtime-selection-menu workspace-selection-menu" aria-label={t('工作目录', 'Working directory')}
        onCloseAutoFocus={event => { if (document.querySelector('dialog:modal')) event.preventDefault() }}>
        <DropdownMenuLabel>{t('设置工作目录', 'Set working directory')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={directoryChoice}>
          <DropdownMenuRadioItem indicator="dot" value="default" textValue={workspaceLabel} onSelect={() => {
            if (paired) paired.change({ ...paired.options, directory: undefined })
            else change({ ...draft, workspaceOverride: agentRuntime?.workspaceOverride, workspaceMode: agentRuntime?.workspaceMode })
          }}>
            <span>{workspaceLabel}<small title={workspaceDefaultPath}>{workspaceDefaultDetail}</small></span>
            {openAgentSettings && <Button type="button" variant="ghost" mode="link" className="workspace-default-edit" title={t('打开此 Agent 的设置', 'Open this Agent’s settings')}
              onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation() }}
              onClick={event => { event.stopPropagation(); setWorkspaceMenuOpen(false); openAgentSettings() }}>{t('去修改', 'Edit')}</Button>}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem indicator="dot" value="pick" onSelect={() => {
            if (paired && !isLocalMachine) setRemoteDirectoryTarget(remoteDirectoryKey)
            else chooseConversationDirectory(api, directory => {
              if (paired) paired.change({ ...paired.options, directory })
              else change({ ...draft, workspaceOverride: directory, workspaceMode: undefined })
            }, reportError)
          }}>
            <span>{t('手动指定工作目录', 'Choose working directory')}{directoryChoice === 'pick' &&
              <small>{paired ? targetWorkspace : draft.workspaceOverride}</small>}</span>
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent></DropdownMenu>
    </>}
    {paired && remoteDirectoryTarget === remoteDirectoryKey && <PairedWorkspacePathDialog key={remoteDirectoryKey}
      machine={paired.machine} directory={targetWorkspace} close={() => setRemoteDirectoryTarget(undefined)}
      select={directory => { paired.change({ ...paired.options, directory }); setRemoteDirectoryTarget(undefined) }} />}

    {!paired && branchWorkspace ? <span className="access-button" title={t('分支首次运行使用只读权限', 'The first branch run is read-only')}><Eye size={16} />{t('只读', 'Read only')}</span> :
      <PermissionControl modes={paired ? accessOptions.filter(mode => pairedAccessModes(kind).some(allowed => allowed === mode.id)) : accessOptions}
        value={paired?.options.access ?? settings.access} disabled={disabled} showNextTurn={!!paired || !!chat}
        select={mode => {
          if (!paired) selectAccess(mode)
          else if (mode !== 'runtime') paired.change({ ...paired.options, access: mode })
        }}
        load={!paired && !chat ? loadCatalog : undefined} error={!paired && !chat ? catalog?.settingsError : undefined} />}

    {kind === 'codex' ? <CodexModelControl key={paired?.machine.id} modelLabel={paired ? pairedModelLabel : modelLabel}
      disabled={modelDisabled} {...(paired ? {
        catalog: { settings: {}, models: pairedModels },
        settings: { runtimeId: kind, access: paired.options.access, modelId: resolvedPairedModel,
          reasoningEffort: paired.options.reasoningEffort, serviceTier: paired.options.serviceTier },
        paired: { modelId: pairedModel, followAgent: () => selectPairedModel(undefined), tuning: paired.machine.conversationModelTuning === true },
        update: (patch: CodexModelPatch) => paired.change({
          ...paired.options,
          ...(Object.hasOwn(patch, 'modelId') ? { modelId: patch.modelId } : {}),
          ...(Object.hasOwn(patch, 'reasoningEffort') ? { reasoningEffort: patch.reasoningEffort ?? undefined } : {}),
          ...(Object.hasOwn(patch, 'serviceTier') ? { serviceTier: patch.serviceTier ?? undefined } : {}),
        }),
      } : { settings, chat, catalog, loading: !!visibleCatalog?.loading, error: catalogError, loadCatalog, update: updateCodexModel })} /> :
      <Combobox key={paired && paired.machine.id + ':' + kind} label={t('选择模型', 'Choose model')} value={modelSelection}
        valueLabel={paired ? modelChoices.find(item => item.value === modelSelection)?.label ?? pairedModelLabel : modelLabel}
        triggerLabel={paired ? pairedModelLabel : modelId ?? t('默认', 'Default')} disabled={modelDisabled} side="top" align="end" triggerVariant="ghost"
        className="access-button model-label model-anchor" searchPlaceholder={t('筛选模型', 'Filter models')} emptyText={t('没有匹配的模型', 'No matching models')}
        groups={[{ options: modelChoices }]} onOpenChange={open => { if (open && !paired) loadCatalog() }}
        onValueChange={value => {
          if (!paired) selectModel(value)
          else selectPairedModel(value === 'agent' ? undefined : value === 'runtime' ? null : value.slice(6))
        }}
        toolbar={paired ? (!pairedModels.length && <p className="composer-menu-detail">{t('目标机器尚未返回可用模型。', 'The target machine has not reported available models.')}</p>) : <><div className="runtime-model-source">
          <span>{t('来自', 'From')} {cliLabel}{catalog?.settings.effort ? ` · ${catalog.settings.effort}` : ''}</span>
          <Button type="button" variant="ghost" size="xs" mode="icon" title={t('刷新模型列表', 'Refresh model list')} aria-label={t('刷新模型列表', 'Refresh model list')} disabled={visibleCatalog?.loading} onClick={() => loadCatalog(true)}><RefreshCw size={14} /></Button>
        </div>
          {chat && <p className="composer-menu-detail">{t('更改从下一轮消息起生效。', 'Changes take effect on the next message.')}</p>}
          {visibleCatalog?.loading ? <LoadingSkeleton label={t('正在读取本机模型…', 'Loading local models…')} /> : catalogError ?
            <p className="composer-menu-detail error" role="alert" data-feedback="error">{catalogError}</p> : catalog && !catalog.models.length && <p className="composer-menu-detail">{t(`${cliLabel} 未返回模型列表`, `${cliLabel} returned no models`)}</p>}
        </>} />}
    {!paired && chat && kind === 'codex' && <ContextControl key={chat.id} api={api} chat={chat}
      running={!!activeLocalKind(snapshot, chat.id)}
      compacting={activeLocalKind(snapshot, chat.id) === 'compaction'}
      disabled={disabled || snapshot.activeId !== null || !chat.canCompact || codex.state !== 'ready'}
      compact={() => compact(chat.id)} />}
  </>
}

