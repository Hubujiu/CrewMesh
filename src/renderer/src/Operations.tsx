import { FeedbackNotice } from './Feedback'
import { activeLocalKind, canQueueLocalRun } from '../../shared/application-api'
import type { AssistantApi, SendInput, Snapshot } from '../../shared/application-api'
import { useUiLanguage } from './ui-language'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui-kit/Table'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from './ui-kit/DropdownMenu'
import { useTaskStatusLanguage } from './task-status-language'
import { taskHasAssignee, taskStatusLabel } from '../../shared/project'
import { Select } from './ui-kit/Select'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Input } from './ui-kit/Input'
import { TimeField } from './ui-kit/TimeField'
import { Textarea } from './ui-kit/Textarea'
import { Switch } from './ui-kit/Switch'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui-kit/Accordion'
import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Ellipsis, Maximize2, GitFork, Play, Plus, Star, Trash2, UsersRound, Zap } from './ui-kit/icons'
import type { Automation, AutomationSettings, Crew, CrewSettings, OperationRun } from '../../shared/operations'
import { pendingAutomationRuns } from '../../shared/operations'
import { defaultProjectConfig, defaultTaskStatuses, taskPriorityOptions } from '../../shared/project'
import type { ProjectTask } from '../../shared/project'
import { Modal } from './Modal'
import { AssignedTaskDialog } from './Agents'
import { CrewTaskAssignmentDialog } from './CrewTaskAssignment'
import { CrewIntegrations } from './CrewIntegrations'
import { InstructionUsage, useInstructionTokenCount } from './InstructionUsage'
import { AutomationWebhookSettings } from './AutomationWebhookSettings'
import { AutomationConsentList } from './AutomationConsentList'
import { AutomationStateDialog, AutomationTriggerSummary, automationTriggerDescription } from './AutomationControls'
import type { AutomationStateChange } from './AutomationControls'
import type { RunTask } from './TaskAgentActions'
import { canRunCrew, pairedCrewAgent } from './crew-ui'
import { useFavorites } from './favorites'
import { TeamError, TeamPage } from './TeamPage'
import { useWorkspaceAction } from './workspace-ui'
import './operations.css'

interface Props {
  api: AssistantApi
  sendManual: (input: SendInput) => Promise<string>
  snapshot: Snapshot
  spaceId?: string | null
  assistantOnly?: true
  mine?: boolean
  selectedId?: string | null
  selectCrew?: (id: string | null) => void
  openConversation: (id: string, taskId?: string) => void
  openTask?: (id: string, spaceId: string) => void
  runTask?: RunTask
  selectAutomation?: (id: string | null) => void
}

function writableSpaces(snapshot: Snapshot, spaceId?: string | null) {
  return snapshot.workspace.spaces.filter(space => !space.archived && space.role && space.role !== 'guest' && (!spaceId || space.id === spaceId))
}

function availableAgents(snapshot: Snapshot, spaceId: string, makePublic = false, existingIds: readonly string[] = [], includePaired = false) {
  return snapshot.agents.filter(agent => agent.authorization.spaceId === spaceId && (agent.authorization.canStart ||
    (includePaired && pairedCrewAgent(snapshot, agent.id)) ||
    (agent.authorization.machineBinding === 'unbound' && !agent.authorization.archived && existingIds.includes(agent.id))) &&
    (!makePublic || agent.authorization.visibility === 'public'))
}

function remoteAutomationTarget(snapshot: Snapshot, agent: Snapshot['agents'][number] | undefined) {
  if (!agent || agent.authorization.archived || agent.authorization.ownerId !== snapshot.account.current?.id || !agent.authorization.remoteMachine) return { valid: false, available: false, message: '请选择你拥有且已指定远程机器的 Agent。' }
  const target = agent.authorization.remoteMachine
  const machine = snapshot.workspace.machines?.find(item => item.id === target.id && item.ownerId === snapshot.account.current?.id)
  if (!machine || machine.status === 'disconnected') return { valid: false, available: false, message: `${target.name} 已断开或不可访问，请在 Agent 设置中重新选择机器。` }
  if (machine.status === 'offline') return { valid: true, available: false, message: `${target.name} 离线，恢复连接后可接收运行。` }
  if (!target.available) return { valid: true, available: false, message: `${target.name} 当前未启用远程运行。` }
  return { valid: true, available: true, message: `${target.name} · 在线，可接收运行` }
}

function agentOptionName(agent: Snapshot['agents'][number]) {
  return agent.authorization.machineBinding === 'unbound' ? `${agent.name}（未绑定机器）` : agent.name
}

function agentName(snapshot: Snapshot, id?: string) {
  return id === undefined ? '小助手' : snapshot.agents.find(agent => agent.id === id)?.name ?? 'Agent 已不可用'
}

const runStates = { starting: '准备中', running: '运行中', completed: '已完成', stopped: '已停止', stopping: '正在停止', failed: '失败' }
const runSources = { manual: '手动', daily: '定时', 'task-status': '状态变更', 'task-comment': '新评论', webhook: 'Webhook' }

function operationRunState(snapshot: Snapshot, run: OperationRun) {
  return run.state === 'starting' && activeLocalKind(snapshot, run.conversationId) === 'turn' ? 'running' : run.state
}

function operationRunLabel(snapshot: Snapshot, run: OperationRun, state = operationRunState(snapshot, run)) {
  return snapshot.conversations.find(chat => chat.id === run.conversationId)?.sharing.remoteRun?.state === 'queued' ? '排队中' : runStates[state]
}

function RunHistory({ runs, snapshot, openConversation, handOff }: {
  runs: OperationRun[]
  snapshot: Snapshot
  openConversation: Props['openConversation']
  handOff?: (run: OperationRun) => void
}) {
  const { t, language } = useUiLanguage()
  const [status, setStatus] = useState('all')
  const [source, setSource] = useState('all')
  const visibleRuns = runs.filter(run => (status === 'all' || operationRunState(snapshot, run) === status) &&
    (source === 'all' || run.source === source))
  return <section className="ops-runs">
    <h3>{t('运行记录', 'Run history')}</h3>
    {runs.length > 0 && <div className="ops-run-filters">
      <label>{t('状态', 'Status')}<Select value={status} onChange={event => setStatus(event.target.value)}>
        <option value="all">{t('全部状态', 'All statuses')}</option>{Object.entries(runStates).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </Select></label>
      {runs.some(run => run.source) && <label>{t('触发方式', 'Trigger')}<Select value={source} onChange={event => setSource(event.target.value)}>
        <option value="all">{t('全部触发方式', 'All triggers')}</option>{Object.entries(runSources).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </Select></label>}
      {(status !== 'all' || source !== 'all') && <Button type="button" className="secondary-button" onClick={() => { setStatus('all'); setSource('all') }}>{t('清除筛选', 'Clear filters')}</Button>}
    </div>}
    {runs.length === 0 ? <p className="team-muted">{t('暂无运行记录。', 'No run history yet.')}</p> : visibleRuns.length === 0 ? <p className="team-muted">{t('没有符合条件的运行记录。', 'No runs match the filters.')}</p> : visibleRuns.map(run => {
      const state = operationRunState(snapshot, run)
      const previous = run.from ? runs.find(item => item.conversationId === run.from) : undefined
      return <div className="ops-run" key={run.conversationId}>
        <Button type="button" className="ops-run-link" data-run-conversation={run.conversationId} onClick={() => openConversation(run.conversationId, run.taskId)}>
          <strong>{run.title}</strong>
          <small>{agentName(snapshot, run.agentId)} · {new Date(run.startedAt).toLocaleString(language === 'en' ? 'en-US' : 'zh-CN')}{run.source ? ` · ${runSources[run.source]}` : ''}</small>
          {previous && <small>接手自 {agentName(snapshot, previous.agentId)} 的运行</small>}
        </Button>
        <span className="ops-status" data-state={state}>{operationRunLabel(snapshot, run, state)}</span>
        {run.canHandOff && handOff &&
           <Button type="button" className="secondary-button" disabled={!snapshot.conversations.some(chat => chat.id === run.conversationId && chat.sharing.crewId) && !canQueueLocalRun(snapshot)} onClick={() => handOff(run)}><GitFork size={15} />{t('交接', 'Hand off')}</Button>}
      </div>
    })}
  </section>
}

export function AutomationEditor({ api, snapshot, spaceId: scoped, assistantOnly, agentId, rule, close, select }: Pick<Props, 'api' | 'snapshot' | 'spaceId' | 'assistantOnly'> & {
  agentId?: string
  rule?: Automation
  close: () => void
  select?: (id: string) => void
}) {
  const { t } = useUiLanguage()
  const statusLocale = useTaskStatusLanguage()
  const spaces = writableSpaces(snapshot, scoped)
  const [spaceId, setSpaceId] = useState(rule?.spaceId ?? spaces[0]?.id ?? '')
  const [settings, setSettings] = useState<AutomationSettings>(rule ?? {
    name: '', prompt: '', trigger: { type: 'manual' },
    ...(assistantOnly ? { builtInAssistant: true } : { agentId: availableAgents(snapshot, spaceId).find(agent => agent.id === agentId && agent.authorization.entryControls?.workflow !== false)?.id ?? availableAgents(snapshot, spaceId).find(agent => agent.authorization.entryControls?.workflow !== false)?.id ?? '' }),
  })
  const { pending, error, run } = useWorkspaceAction()
  const statuses = snapshot.workspace.project?.configs.find(config => config.spaceId === spaceId)?.statuses ?? defaultTaskStatuses
  const agents = snapshot.agents.filter(agent => agent.authorization.spaceId === spaceId && !agent.authorization.archived && (agent.authorization.canStart || (snapshot.workspace.supportsRemoteAutomation && agent.authorization.ownerId === snapshot.account.current?.id && !!agent.authorization.remoteMachine) || agent.id === rule?.agentId) && (agent.authorization.entryControls?.workflow !== false || agent.id === rule?.agentId))
  const selectedAgent = agents.find(agent => agent.id === settings.agentId)
  const remoteTarget = remoteAutomationTarget(snapshot, selectedAgent)
  const taskConfig = snapshot.workspace.project?.configs.find(config => config.spaceId === spaceId) ?? defaultProjectConfig(spaceId)
  const assistantRule = settings.builtInAssistant === true
  const notificationMembers = assistantRule ? [] : snapshot.workspace.spaces.find(space => space.id === spaceId)?.members ?? []
  const triggers = settings.triggers ?? [settings.trigger]
  const taskTriggered = triggers.some(item => item.type === 'task-status' || item.type === 'task-comment')
  const supportsOwnership = snapshot.workspace.supportsAutomationOwnership === true
  const triggerer = supportsOwnership && settings.ownerMode === 'triggerer'
  const canChooseTriggerer = taskTriggered && settings.execution !== 'remote' &&
    selectedAgent?.authorization.visibility === 'public' && selectedAgent.authorization.canStart
  const ownerModeValid = !triggerer || canChooseTriggerer
  const validExecutor = assistantRule ? snapshot.workspace.supportsBuiltInAssistantAutomation === true && spaces.some(space => space.id === spaceId)
    : agents.some(agent => agent.id === settings.agentId) && (settings.execution === 'remote' ? remoteTarget.valid
      : selectedAgent?.authorization.canStart || rule?.agentId === selectedAgent?.id && selectedAgent?.authorization.machineBinding === 'unbound')
  function updateTriggers(next: AutomationSettings['trigger'][]) { setSettings({ ...settings, trigger: next[0], triggers: next }) }
  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const result = await api.workspaceCommand({ type: 'automation.save', id: rule?.id, spaceId, settings })
      if (!result.id) throw new Error('团队服务没有返回自动化规则，请重试。')
      select?.(result.id)
      close()
    })
  }
  return <Modal title={rule ? (assistantRule ? t('编辑小助手自动化', 'Edit assistant automation') : t('编辑自动化', 'Edit automation')) : (assistantRule ? t('创建小助手自动化', 'Create assistant automation') : t('创建自动化', 'Create automation'))}
    className={`ops-dialog ops-automation-editor${assistantRule ? ' ops-assistant-automation-editor' : ''}`} onClose={() => { if (!pending) close() }}>
    <form className="team-form" onSubmit={submit}>
      <div className="ops-form-fields"><fieldset className="ops-editor-grid" disabled={pending}>
        <div className="ops-editor-core">
        <label>{t('名称', 'Name')}<Input data-initial-focus required maxLength={80} value={settings.name} onChange={event => setSettings({ ...settings, name: event.target.value })} /></label>
        {!rule && !scoped && <label>{t('空间', 'Space')}<Select value={spaceId} onChange={event => {
          const id = event.target.value
          setSpaceId(id)
          const trigger = { type: 'manual' } as const
          const next = { ...settings, ownerMode: undefined, trigger, triggers: [trigger], notifications: undefined }
          setSettings(next.builtInAssistant ? next : { ...next, agentId: availableAgents(snapshot, id).find(agent => agent.authorization.entryControls?.workflow !== false)?.id ?? '' })
        }}>{spaces.map(space => <option key={space.id} value={space.id}>{space.name}</option>)}</Select></label>}
        {settings.builtInAssistant ? <div className="ops-execution-setting">
          <strong>小助手 · 本机 Codex</strong><p className="team-muted">在当前账号的桌面端以只读权限运行，使用此空间的小助手配置。</p>
        </div> : <>
        <label>{t('执行 Agent', 'Agent')}<Select required value={settings.agentId} onChange={event => setSettings({ ...settings, agentId: event.target.value })}>
          <option value="">{t('选择 Agent', 'Choose agent')}</option>{agents.map(agent => <option key={agent.id} value={agent.id}>{agentOptionName(agent)}{agent.authorization.entryControls?.workflow === false ? '（已关闭自动化调用）' : ''}</option>)}
        </Select></label>
        {selectedAgent?.authorization.entryControls?.workflow === false && <p className="team-muted">此 Agent 已关闭自动化调用，已有规则可保留或改选其他 Agent。</p>}
        {!agents.length && <p className="team-muted">先在该空间创建或加入一个可用的 Agent。</p>}
        {snapshot.workspace.supportsRemoteAutomation && <div className="ops-execution-setting"><label>执行位置<Select aria-label="执行位置" value={settings.execution ?? 'local'} onChange={event => setSettings({ ...settings, execution: event.target.value === 'remote' ? 'remote' : undefined })}>
          <option value="local">本机桌面端</option><option value="remote" disabled={triggerer}>Agent 的远程机器</option>
        </Select></label><p className="team-muted">{settings.execution === 'remote' ? remoteTarget.message
          : triggerer ? '任务事件在触发者的桌面端执行。其他事件在规则创建者的桌面端执行。'
          : selectedAgent?.authorization.machineBinding === 'remote' ? '此 Agent 已指定远程机器，请选择远程执行，或在 Agent 设置中切换到本机。' : '由创建者的桌面端执行。'}</p></div>}
        </>}
        <label>{t('运行指令', 'Instructions')}<Textarea required maxLength={16000} rows={5} value={settings.prompt} onChange={event => setSettings({ ...settings, prompt: event.target.value })} /></label>
        </div>
        <div className="ops-editor-logic">
        <h3>{t('触发器', 'Triggers')}</h3>
        {triggers.map((trigger, index) => <div className="team-form ops-editor-trigger" key={index}>
          <label>{t('触发方式', 'Trigger')}<Select value={trigger.type} onChange={event => {
            const type = event.target.value
            const next: AutomationSettings['trigger'] = type === 'daily'
              ? { type, time: '09:00', zone: Intl.DateTimeFormat().resolvedOptions().timeZone }
              : type === 'task-comment' || type === 'webhook' ? { type }
              : type === 'task-status' ? { type, status: statuses.find(status => status.group === 'done')?.id ?? statuses[0]?.id ?? '' }
              : { type: 'manual' }
            updateTriggers(triggers.map((item, i) => i === index ? next : item))
          }}><option value="manual">{t('手动', 'Manual')}</option><option value="daily">{t('每日定时', 'Daily schedule')}</option><option value="task-status">{t('任务状态变更', 'Task status changed')}</option><option value="task-comment">{t('任务有新评论', 'New task comment')}</option>
            {snapshot.workspace.supportsAutomationWebhooks && <option value="webhook" disabled={triggers.some((item, position) => item.type === 'webhook' && position !== index)}>Webhook</option>}
          </Select></label>
          {trigger.type === 'webhook' && <p className="team-muted">保存规则后，在规则详情生成签名接收地址。</p>}
          {trigger.type === 'daily' && <div className="ops-pair">
            <label>{t('时间', 'Time')}<TimeField required label={t('时间', 'Time')} value={trigger.time} onValueChange={time => updateTriggers(triggers.map((item, i) => i === index ? { ...trigger, time } : item))} /></label>
            <label>{t('时区', 'Time zone')}<Input required value={trigger.zone} maxLength={100} onChange={event => updateTriggers(triggers.map((item, i) => i === index ? { ...trigger, zone: event.target.value } : item))} /></label>
          </div>}
          {trigger.type === 'task-status' && <label>{t('目标状态', 'Target status')}<Select required value={trigger.status} onChange={event => updateTriggers(triggers.map((item, i) => i === index ? { ...trigger, status: event.target.value } : item))}>
            {statuses.map(status => <option key={status.id} value={status.id}>{taskStatusLabel(status, statusLocale)}</option>)}
          </Select></label>}
          {(trigger.type === 'task-status' || trigger.type === 'task-comment') && <section className="ops-trigger-filters" aria-label={t('任务筛选器', 'Task filters')}>
            <strong>{t('任务筛选器', 'Task filters')}</strong><p className="team-muted">任务发生变更时，需同时满足选中的条件。</p>
            {([
              ['typeId', '任务类型', taskConfig.types.map(item => [item.id, item.name])],
              ['priority', '优先级', taskPriorityOptions(taskConfig.priorityLevels)],
              ['labelId', '标签', taskConfig.labels.map(item => [item.id, item.name])],
              ['assigneeId', '处理人', (snapshot.workspace.spaces.find(space => space.id === spaceId)?.members ?? []).map(item => [item.id, item.name])],
            ] as const).map(([key, label, options]) => <label key={key}>{label}<Select value={trigger.filter?.[key] ?? ''} onChange={event => {
              const filter = { ...trigger.filter, [key]: event.target.value || undefined }
              updateTriggers(triggers.map((item, i) => i === index ? { ...trigger, filter } : item))
            }}><option value="">{t('不限', 'Any')}</option>{options.map(([id, name]) => <option value={id} key={id}>{name}</option>)}</Select></label>)}
          </section>}
          {triggers.length > 1 && <Button type="button" className="secondary-button" onClick={() => updateTriggers(triggers.filter((_, i) => i !== index))}>{t('移除此触发方式', 'Remove trigger')}</Button>}
        </div>)}
        {triggers.length < 8 && <Button type="button" className="secondary-button" onClick={() => updateTriggers([...triggers, { type: 'task-comment' }])}>{t('添加触发方式', 'Add trigger')}</Button>}
        <p className="team-muted">{t('满足任一已启用条件即可触发。自动运行使用只读权限。', 'Any enabled trigger can start a run. Automatic runs use read-only access.')}</p>
        {supportsOwnership && !assistantRule && <section className="ops-editor-ownership" aria-label={t('运行归属', 'Run ownership')}>
          <label>{t('负责人', 'Owner')}<Select aria-label={t('负责人', 'Owner')} value={settings.ownerMode ?? 'creator'} onChange={event =>
            setSettings({ ...settings, ownerMode: event.target.value === 'triggerer' ? 'triggerer' : undefined })}>
            <option value="creator">{t('规则创建者', 'Rule creator')}</option>
            <option value="triggerer" disabled={!canChooseTriggerer}>{t('触发者', 'Triggering user')}</option>
          </Select></label>
          <p className="team-muted">{triggerer && ownerModeValid ? '符合权限的成员可查看运行指令并授权。只有已授权的成员操作会以自己的身份运行。'
            : '本机的任务状态或评论触发器可用共享 Agent，以触发者作为负责人。'}</p>
          {!ownerModeValid && <p className="team-error" role="alert" data-feedback="error">选择触发者时，请使用本机执行、共享 Agent 和至少一种任务事件触发器。</p>}
        </section>}
        <section className="ops-editor-notifications" aria-label={t('运行结果通知', 'Run result notifications')}>
          <h3>{t('运行结果通知', 'Run result notifications')}</h3>
          <p className="team-muted">{assistantRule ? '运行结果会发送到你的收件箱。' : '通知会发送到所选空间成员的收件箱。会话结果按现有访问权限开放。'}</p>
          <div className="team-options ops-editor-recipients" aria-label={t('通知接收人', 'Notification recipients')}>
            {(supportsOwnership || assistantRule) && <label className="team-checkbox">
              <Checkbox aria-label={assistantRule ? '通知我' : '通知负责人'} checked={settings.notifications?.includeRunOwner ?? false} onCheckedChange={checked => {
                const current = settings.notifications ?? { recipients: [], states: ['completed', 'failed', 'stopped'] }
                setSettings({ ...settings, notifications: { ...current, includeRunOwner: checked === true } })
              }} />{assistantRule ? '通知我' : '负责人'}
            </label>}
            {notificationMembers.map(member => <label className="team-checkbox" key={member.id}>
              <Checkbox checked={settings.notifications?.recipients.includes(member.id) ?? false} onCheckedChange={checked => {
                const current = settings.notifications ?? { recipients: [], states: ['completed', 'failed', 'stopped'] }
                setSettings({ ...settings, notifications: { ...current, recipients: checked === true ? [...current.recipients, member.id] : current.recipients.filter(id => id !== member.id) } })
              }} />{member.name}
            </label>)}
          </div>
          <div className="team-options" aria-label={t('通知状态', 'Notification states')}>{(['completed', 'failed', 'stopped'] as const).map(state => <label className="team-checkbox" key={state}>
            <Checkbox checked={settings.notifications?.states.includes(state) ?? true} onCheckedChange={checked => {
              const current = settings.notifications ?? { recipients: [], states: ['completed', 'failed', 'stopped'] }
              setSettings({ ...settings, notifications: { ...current, states: checked === true ? [...current.states, state] : current.states.filter(item => item !== state) } })
            }} />{state === 'completed' ? '完成' : state === 'failed' ? '失败' : '停止'}
          </label>)}</div>
        </section>
        </div>
      </fieldset></div>
      <TeamError error={error} />
      <div className="team-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={close}>{t('取消', 'Cancel')}</Button>
        <Button type="submit" className="team-primary" disabled={pending || !ownerModeValid || !spaceId || !settings.name.trim() || !settings.prompt.trim() || !validExecutor}>{t('保存规则', 'Save rule')}</Button></div>
    </form>
  </Modal>
}

export function AutomationPage(props: Props) {
  const { api, snapshot, spaceId, assistantOnly, openConversation } = props
  const { t, language } = useUiLanguage()
  const statusLocale = useTaskStatusLanguage()
  const [localSelected, setLocalSelected] = useState<string>()
  const selected = props.selectAutomation ? props.selectedId ?? undefined : localSelected
  function setSelected(id?: string) { if (props.selectAutomation) props.selectAutomation(id ?? null); else setLocalSelected(id) }
  const [editor, setEditor] = useState<'new' | 'edit'>()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [stateChange, requestStateChange] = useState<AutomationStateChange>()
  const [actionRuleId, setActionRuleId] = useState<string>()
  const [notice, setNotice] = useState<{ viewId?: string; message: string; runConversationId?: string }>()
  const filterInput = useRef<HTMLInputElement>(null)
  const menuTransfersFocus = useRef(false)
  const [query, setQuery] = useState('')
  const [enabledFilter, setEnabledFilter] = useState('all')
  const [triggerFilter, setTriggerFilter] = useState('all')
  const { pending, error, run } = useWorkspaceAction()
  const operations = snapshot.workspace.operations
  const rules = operations?.automations.filter(rule => (!spaceId || rule.spaceId === spaceId) && (!assistantOnly || rule.builtInAssistant)) ?? []
  const hasTriggererRules = !assistantOnly && operations?.triggererRules?.some(rule => !spaceId || rule.spaceId === spaceId)
  const rule = rules.find(rule => rule.id === selected)
  const actionRule = actionRuleId ? rules.find(item => item.id === actionRuleId) : rule
  const stateRule = stateChange && rules.find(item => item.id === stateChange.id)
  const spaces = writableSpaces(snapshot, spaceId)
  const editable = !!rule && rule.ownerId === snapshot.account.current?.id && spaces.some(space => space.id === rule.spaceId)
  const ruleAgent = snapshot.agents.find(agent => agent.id === rule?.agentId && agent.authorization.spaceId === rule.spaceId)
  const remoteTarget = remoteAutomationTarget(snapshot, ruleAgent)
  const remote = rule?.execution === 'remote'
  const runnable = !!rule && editable && !rule.builtInAssistant && ruleAgent?.authorization.entryControls?.workflow !== false &&
    (remote ? snapshot.workspace.supportsRemoteAutomation === true && remoteTarget.available : availableAgents(snapshot, rule.spaceId).some(agent => agent.id === rule.agentId))
  const remoteRequest = useRef<{ ruleId: string; id: string } | undefined>(undefined)
  const visibleRules = rules.filter(item => `${item.name} ${item.prompt} ${agentName(snapshot, item.agentId)}`.toLowerCase().includes(query.trim().toLowerCase()) &&
    (enabledFilter === 'all' || item.enabled === (enabledFilter === 'enabled')) &&
    (triggerFilter === 'all' || (item.triggers ?? [item.trigger]).some(trigger => trigger.type === triggerFilter)))
  const ruleRuns = operations?.runs.filter(item => item.operationId === rule?.id).sort((a, b) => b.startedAt - a.startedAt) ?? []
  const latestRun = ruleRuns[0]
  const visibleNotice = notice?.viewId === selected ? notice : undefined
  const manualRunId = visibleNotice?.runConversationId
  const hasPendingRun = !!rule && pendingAutomationRuns(operations).some(item => item.id === rule.id)
  const ruleTriggers = rule && (rule.triggers ?? [rule.trigger])
  const dailyIndex = ruleTriggers?.findIndex(trigger => trigger.type === 'daily') ?? -1
  const schedule = ruleTriggers?.[dailyIndex]
  const next = rule?.nextDailyRun
  const nextRun = !rule || schedule?.type !== 'daily' ? t('未安排', 'Not scheduled')
    : !rule.enabled || rule.triggerStates?.[dailyIndex]?.enabled === false ? t('已暂停', 'Paused')
    : next?.status === 'waiting' ? t('等待运行', 'Waiting to run')
    : next?.status === 'scheduled' ? new Date(next.at).toLocaleString(language === 'en' ? 'en-US' : 'zh-CN', { timeZone: schedule.zone, dateStyle: 'medium', timeStyle: 'short' })
    : '—'
  const webhookIndex = rule ? (rule.triggers ?? [rule.trigger]).findIndex(trigger => trigger.type === 'webhook') : -1
  const creator = snapshot.workspace.members.find(member => member.id === rule?.ownerId)?.name ?? (rule?.ownerId === snapshot.account.current?.id ? snapshot.accountName : '未显示')
  const title = rule?.name ?? (assistantOnly ? t('小助手自动化', 'Assistant automation') : t('Agent 自动化', 'Agent automation'))
  const sourceLabels: Record<string, string> = { manual: 'Manual', daily: 'Daily schedule', 'task-status': 'Task status changed', 'task-comment': 'New task comment', webhook: 'Webhook' }
  function canEditRule(item: Automation) { return item.ownerId === snapshot.account.current?.id && spaces.some(space => space.id === item.spaceId) }
  function setEnabled(item: Automation, enabled: boolean) {
    setNotice(undefined)
    requestStateChange({ id: item.id, enabled })
  }
  function stateChanged(item: Automation, enabled: boolean) {
    requestStateChange(undefined)
    setNotice({ viewId: selected, message: `「${item.name}」已${enabled ? '恢复' : '暂停'}。` })
    if (!rule && enabledFilter !== 'all' && enabled !== (enabledFilter === 'enabled')) {
      requestAnimationFrame(() => filterInput.current?.focus())
    }
  }
  function setTriggerEnabled(item: Automation, triggerId: string, enabled: boolean) {
    setNotice(undefined)
    void run(async () => {
      await api.workspaceCommand({ type: 'automation.triggerEnabled', id: item.id, triggerId, enabled })
      setNotice({ viewId: selected, message: `触发器已${enabled ? '启用' : '暂停'}。` })
    })
  }
  return <TeamPage title={title} actions={rule ? <div className="ops-rule-header-actions">
    <Button variant="ghost" size="sm" type="button" onClick={() => setSelected(undefined)}><ArrowLeft size={15} />{assistantOnly ? t('小助手自动化', 'Assistant automation') : t('全部自动化', 'All automations')}</Button>
    <div className="ops-automation-switch">
      <Switch size="sm" aria-label={t('启用自动化规则', 'Enable automation rule')} checked={rule.enabled} disabled={pending || !editable} onCheckedChange={enabled => setEnabled(rule, enabled)} />
      <span>{rule.enabled ? t('规则已启用', 'Rule enabled') : t('规则已暂停', 'Rule paused')}</span>
    </div>
    {editable && <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t('规则操作', 'Rule actions')}><Ellipsis size={17} /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" onCloseAutoFocus={event => { if (menuTransfersFocus.current) event.preventDefault(); menuTransfersFocus.current = false }}>
        <DropdownMenuItem className="team-danger" disabled={pending} onSelect={() => { menuTransfersFocus.current = true; setActionRuleId(rule.id); setConfirmDelete(true) }}><Trash2 size={15} />{t('删除规则', 'Delete rule')}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>}
  </div>
    : !assistantOnly && spaces.length > 0 && <Button className="team-primary" type="button" onClick={() => setEditor('new')}><Plus size={16} />{t('创建自动化', 'Create automation')}</Button>}>
    <div className="ops-page">
      {rule ? <div className="ops-detail-layout"><div className="ops-detail-main">
        <div className="ops-panel">
          <div className="ops-heading">
            <Zap size={18} /><span><strong>{agentName(snapshot, rule.agentId)}</strong></span>
          </div>
          <p className="ops-instructions">{rule.prompt}</p>
          {remote && <p className="ops-execution-summary"><strong>执行位置</strong> · 远程机器 · {remoteTarget.message}</p>}
          {rule.builtInAssistant && <p className="ops-execution-summary">本机 Codex · 只读 · 仅创建者可查看</p>}
          {hasPendingRun && (!snapshot.workspace.supportsAutomationQueueStatus || rule.queuedTriggerCount === undefined) && <p className="team-muted">已有触发等待调度。</p>}
          {hasPendingRun && snapshot.automationError?.ruleId === rule.id &&
            <TeamError error={snapshot.automationError.message} />}
          {editable && <div className="ops-actions">
            <Button className="secondary-button" type="button" disabled={pending} onClick={() => { setActionRuleId(rule.id); setEditor('edit') }}>{t('编辑', 'Edit')}</Button>
            <Button className="team-primary" type="button" disabled={pending || (!remote && !canQueueLocalRun(snapshot, true)) || !rule.enabled || !runnable}
              onClick={() => void run(async () => {
                setNotice(undefined)
                let conversationId: string
                if (remote) {
                  if (remoteRequest.current?.ruleId !== rule.id) remoteRequest.current = { ruleId: rule.id, id: crypto.randomUUID() }
                  const result = await api.workspaceCommand({ type: 'automation.runRemote', id: rule.id, requestId: remoteRequest.current.id })
                  if (!result.id) throw new Error('未收到远程运行的会话，请重试。')
                  remoteRequest.current = undefined
                  conversationId = result.id
                } else conversationId = await props.sendManual({ conversationId: null, agentId: rule.agentId,
                  builtInAssistantSpaceId: rule.builtInAssistant ? rule.spaceId : undefined,
                  prompt: rule.prompt, attachmentIds: [], operation: { type: 'automation', id: rule.id } })
                setNotice({ viewId: rule.id, message: t('自动化已触发', 'Automation triggered'), runConversationId: conversationId })
              })}><Play size={15} />{t('立即运行', 'Run now')}</Button>
          </div>}
          {visibleNotice && manualRunId && <div className="ops-automation-notice ops-manual-run-notice">
            <p role="status">{visibleNotice.message}</p>
            <Button type="button" variant="ghost" size="sm" onClick={() => openConversation(manualRunId)}>{t('查看本次运行', 'View this run')}</Button>
          </div>}
          {editable && !runnable && <p className="team-muted" data-feedback="warning">{rule.builtInAssistant ? '小助手仅用于交互式使用指导。' : ruleAgent?.authorization.entryControls?.workflow === false ? '此 Agent 已关闭自动化调用，可以编辑规则更换 Agent。' : '执行 Agent 已不可用，可以编辑规则更换。'}</p>}
        </div>
        <section className="ops-trigger-list" aria-label={t('触发器', 'Triggers')}>
          <h3>触发器</h3>
          {!rule.enabled && <p className="team-muted ops-trigger-note">规则恢复后，以下已启用的触发器会继续生效。</p>}
          {(rule.triggers ?? [rule.trigger]).map((trigger, index) => {
            const state = snapshot.workspace.supportsAutomationTriggerPause ? rule.triggerStates?.[index] : undefined
            const description = automationTriggerDescription(rule, snapshot, trigger, statusLocale, language)
            return <div className="ops-trigger-row" key={state?.id ?? index}>
              <div><strong>{t(runSources[trigger.type], sourceLabels[trigger.type])}</strong><small>{description}</small></div>
              {trigger.type === 'manual' ? <span className="team-muted">按需运行</span> : state ? <div className="ops-trigger-toggle"><Switch size="sm" aria-label={`${t(runSources[trigger.type], sourceLabels[trigger.type])}触发器 ${index + 1}：${description}`} checked={state.enabled} disabled={pending || !editable} onCheckedChange={checked => setTriggerEnabled(rule, state.id, checked)} /><span>{state.enabled ? '已启用' : '已暂停'}</span></div> : <span className="team-muted">{snapshot.workspace.supportsAutomationTriggerPause ? '状态不可用' : '旧服务不支持单独暂停'}</span>}
            </div>
          })}
          {snapshot.workspace.supportsAutomationQueueStatus && rule.queuedTriggerCount !== undefined && <p role="status" className="ops-trigger-queue" data-feedback="info">{rule.queuedTriggerCount ? `${rule.queuedTriggerCount} 个触发等待调度` : '没有等待调度的触发'}</p>}
          {editable && snapshot.workspace.supportsAutomationTriggerPause && <p className="team-muted ops-trigger-note">暂停触发器会移除仅由它产生的待处理事件。</p>}
        </section>
        {snapshot.workspace.supportsAutomationWebhooks && webhookIndex >= 0 &&
          <AutomationWebhookSettings key={rule.id} api={api} ruleId={rule.id} server={snapshot.account.server} editable={editable}
            accepting={rule.enabled && rule.triggerStates?.[webhookIndex]?.enabled !== false}
            endpoint={snapshot.workspace.automationWebhooks?.find(endpoint => endpoint.automationId === rule.id)} />}
        <RunHistory key={rule.id} runs={ruleRuns} snapshot={snapshot} openConversation={openConversation} />
      </div><aside className="ops-metadata" aria-label={t('自动化基本信息', 'Automation details')}><h3>{t('基本信息', 'Details')}</h3><dl>
        <div><dt>{t('执行对象', 'Agent')}</dt><dd>{agentName(snapshot, rule.agentId)}</dd></div><div><dt>{t('创建者', 'Created by')}</dt><dd>{creator}</dd></div>
        {snapshot.workspace.supportsAutomationOwnership && <div><dt>{t('负责人', 'Owner')}</dt><dd>{rule.ownerMode === 'triggerer' ? '任务触发者' : '规则创建者'}</dd></div>}
        <div><dt>{t('创建时间', 'Created')}</dt><dd>{rule.createdAt ? new Date(rule.createdAt).toLocaleString() : '—'}</dd></div>
        <div><dt>{t('运行计划', 'Schedule')}</dt><dd>{schedule?.type === 'daily' ? `每天 ${schedule.time}（${schedule.zone}）` : t('未安排', 'Not scheduled')}</dd></div>
        <div><dt>{t('下次运行', 'Next run')}</dt><dd>{nextRun}</dd></div>
        <div><dt>{t('上次运行', 'Last run')}</dt><dd>{latestRun ? `${new Date(latestRun.startedAt).toLocaleString()} · ${operationRunLabel(snapshot, latestRun)}` : t('暂无运行', 'No runs yet')}</dd></div>
      </dl></aside></div> : rules.length ? <><div className="team-filter-bar ops-rule-filters"><Input ref={filterInput} type="search" aria-label={t('搜索自动化', 'Search automations')} placeholder={t('搜索自动化', 'Search automations')} value={query} onChange={event => setQuery(event.target.value)} />
        <Select aria-label={t('筛选启用状态', 'Filter by status')} value={enabledFilter} onChange={event => setEnabledFilter(event.target.value)}><option value="all">{t('全部状态', 'All statuses')}</option><option value="enabled">{t('已启用', 'Enabled')}</option><option value="paused">{t('已暂停', 'Paused')}</option></Select>
        <Select aria-label={t('筛选触发方式', 'Filter by trigger')} value={triggerFilter} onChange={event => setTriggerFilter(event.target.value)}><option value="all">{t('全部触发方式', 'All triggers')}</option>{Object.entries(runSources).map(([value, label]) => <option key={value} value={value}>{t(label, sourceLabels[value] ?? label)}</option>)}</Select>
        {(query || enabledFilter !== 'all' || triggerFilter !== 'all') && <Button type="button" className="secondary-button" onClick={() => { setQuery(''); setEnabledFilter('all'); setTriggerFilter('all') }}>{t('清除筛选', 'Clear filters')}</Button>}
      </div>{visibleRules.length ? <Table aria-label={t('自动化列表', 'Automations')} className="ops-automation-table" wrapperProps={{ 'aria-label': t('自动化列表', 'Automations'), className: 'ops-automation-table-wrap' }}>
        <TableHeader><TableRow><TableHead>{t('名称与触发方式', 'Name and trigger')}</TableHead><TableHead>{t('创建者', 'Created by')}</TableHead><TableHead>{t('已启用', 'Enabled')}</TableHead><TableHead><span className="ops-sr-only">{t('操作', 'Actions')}</span></TableHead></TableRow></TableHeader>
        <TableBody>{visibleRules.map(item => { const canEdit = canEditRule(item); const owner = snapshot.workspace.members.find(member => member.id === item.ownerId)?.name ?? (item.ownerId === snapshot.account.current?.id ? snapshot.accountName : '未显示')
          return <TableRow key={item.id}><TableCell><Button type="button" variant="ghost" className="ops-automation-name" onClick={() => setSelected(item.id)}><Zap size={17} /><span><strong>{item.name}</strong><small>{agentName(snapshot, item.agentId)} · <AutomationTriggerSummary rule={item} snapshot={snapshot} /></small></span></Button></TableCell>
            <TableCell>{owner}</TableCell><TableCell><div className="ops-automation-switch" title={!canEdit ? t('仅规则创建者可在可写空间中修改', 'Only the rule creator can edit it in a writable space') : undefined}><Switch size="sm" aria-label={t(`启用 ${item.name}`, `Enable ${item.name}`)} checked={item.enabled} disabled={pending || !canEdit} onCheckedChange={checked => setEnabled(item, checked)} /><span>{item.enabled ? t('已启用', 'Enabled') : t('已暂停', 'Paused')}</span></div></TableCell>
            <TableCell><DropdownMenu modal={false}><DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t(`${item.name}的操作`, `Actions for ${item.name}`)}><Ellipsis size={16} /></Button></DropdownMenuTrigger><DropdownMenuContent align="end" onCloseAutoFocus={event => { if (menuTransfersFocus.current) event.preventDefault(); menuTransfersFocus.current = false }}>
              <DropdownMenuItem onSelect={() => setSelected(item.id)}>{t('查看详情', 'View details')}</DropdownMenuItem>
              {canEdit && <><DropdownMenuItem disabled={pending} onSelect={() => { menuTransfersFocus.current = true; setActionRuleId(item.id); setEditor('edit') }}>{t('编辑', 'Edit')}</DropdownMenuItem><DropdownMenuItem disabled={pending} onSelect={() => { menuTransfersFocus.current = true; setActionRuleId(item.id); setConfirmDelete(true) }}>{t('删除', 'Delete')}</DropdownMenuItem></>}
            </DropdownMenuContent></DropdownMenu></TableCell></TableRow>
        })}</TableBody></Table> : <p className="team-empty">{t('没有符合条件的自动化。', 'No automations match the filters.')}</p>}</> : !hasTriggererRules && <div className="ops-automation-empty"><Zap size={28} aria-hidden="true" /><h2>{t('自动化', 'Automation')}</h2><p>{t('暂无自动化规则。创建规则后可以手动运行，或设定触发条件。', 'No automation rules yet. Create one to run manually or respond to triggers.')}</p>{spaces.length > 0 && <Button type="button" variant="primary" onClick={() => setEditor('new')}><Plus size={16} />{t('创建自动化', 'Create automation')}</Button>}</div>}
      {visibleNotice && !manualRunId && <FeedbackNotice message={visibleNotice.message} />}
      <TeamError error={error} />
      {!rule && !assistantOnly && snapshot.workspace.supportsAutomationOwnership && <AutomationConsentList api={api} snapshot={snapshot} spaceId={spaceId} />}
    </div>
    {stateChange && <AutomationStateDialog key={stateChange.id} api={api} change={stateChange} rule={stateRule}
      writable={!!stateRule && canEditRule(stateRule)} close={() => requestStateChange(undefined)} complete={stateChanged} />}
    {confirmDelete && actionRule && <Modal title={t('删除自动化', 'Delete automation')} onClose={() => { if (!pending) { setConfirmDelete(false); setActionRuleId(undefined) } }}>
      <p>{t(`确定删除「${actionRule.name}」？此规则将不再触发，已有对话仍会保留。`, `Delete ${actionRule.name}? The rule will stop triggering; existing conversations remain.`)}</p>
      <TeamError error={error} />
      <div className="team-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={() => { setConfirmDelete(false); setActionRuleId(undefined) }}>{t('取消', 'Cancel')}</Button>
        <Button type="button" className="team-primary" disabled={pending} onClick={() => void run(async () => {
          await api.workspaceCommand({ type: 'automation.delete', id: actionRule.id })
          setConfirmDelete(false)
          if (selected === actionRule.id) setSelected(undefined)
          setActionRuleId(undefined)
          setNotice({ viewId: selected === actionRule.id ? undefined : selected, message: `「${actionRule.name}」已删除。` })
        })}>{t('删除规则', 'Delete rule')}</Button></div>
    </Modal>}
    {actionRuleId && !actionRule && (confirmDelete || editor === 'edit') && <Modal title="自动化不可用" onClose={() => { setActionRuleId(undefined); setConfirmDelete(false); setEditor(undefined) }}><p>此规则已被删除或不可访问，请返回列表。</p><Button type="button" onClick={() => { setActionRuleId(undefined); setConfirmDelete(false); setEditor(undefined) }}>{t('关闭', 'Close')}</Button></Modal>}
    {editor && (editor === 'new' || actionRule) && <AutomationEditor {...props} rule={editor === 'edit' ? actionRule : undefined} close={() => { setEditor(undefined); setActionRuleId(undefined) }} select={setSelected} />}
  </TeamPage>
}

type CrewField = 'members' | 'instructions' | 'directory'

function CrewEditor({ api, snapshot, spaceId: scoped, crew, close, select, focus }: Pick<Props, 'api' | 'snapshot' | 'spaceId'> & {
  crew?: Crew
  close: () => void
  select: (id: string) => void
  focus?: CrewField
}) {
  const spaces = writableSpaces(snapshot, scoped)
  const membersOnly = !!crew && focus === 'members'
  const [spaceId, setSpaceId] = useState(crew?.spaceId ?? spaces[0]?.id ?? '')
  const [memberQuery, setMemberQuery] = useState('')
  const [initialRoster] = useState(() => ({ agentIds: crew?.agentIds ?? [], memberIds: crew?.memberIds ?? [], leadId: crew?.leadId ?? '' }))
  const [settings, setSettings] = useState<CrewSettings>(crew ?? { name: '', description: '', instructions: '', leadId: '', agentIds: [], visibility: 'private' })
  const agents = availableAgents(snapshot, spaceId, settings.visibility === 'public', crew?.agentIds, true).filter(agent => agent.authorization.entryControls?.crew !== false || crew?.agentIds.includes(agent.id))
  const { pending, error, run } = useWorkspaceAction()
  const roster = agents.filter(agent => settings.agentIds.includes(agent.id))
  const humanEnabled = snapshot.workspace.supportsCrewMembers === true
  const humans = (snapshot.workspace.spaces.find(space => space.id === spaceId)?.members ?? []).filter(member => member.role !== 'guest' && member.id !== (crew?.ownerId ?? snapshot.account.current?.id))
  const memberIds = settings.memberIds ?? []
  const matchingHumans = humans.filter(member => member.name.toLowerCase().includes(memberQuery.trim().toLowerCase()))
  const lead = settings.agentIds.includes(settings.leadId) ? settings.leadId : roster[0]?.id ?? ''
  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      if (membersOnly && crew && humanEnabled) {
        const changed = (left: string[], right: string[]) => left.length !== right.length || left.some(id => !right.includes(id))
        const agentsChanged = changed(settings.agentIds, initialRoster.agentIds) || lead !== initialRoster.leadId
        const membersChanged = changed(memberIds, initialRoster.memberIds)
        if (agentsChanged || membersChanged) await api.workspaceCommand({ type: 'crew.roster', id: crew.id,
          ...(agentsChanged ? { agentIds: settings.agentIds, leadId: lead } : {}),
          ...(membersChanged ? { memberIds } : {}) })
        select(crew.id)
      } else {
        const result = await api.workspaceCommand({ type: 'crew.save', id: crew?.id, spaceId, settings: membersOnly && crew ? { ...crew, leadId: lead, agentIds: settings.agentIds } : { ...settings, leadId: lead, agentIds: settings.agentIds } })
        if (result.id) select(result.id)
      }
      close()
    })
  }
  return <Modal title={membersOnly ? '添加成员' : crew ? '编辑小队' : '创建小队'} className="ops-dialog" onClose={() => { if (!pending) close() }}>
    <form className="team-form" onSubmit={submit}>
      <div className="ops-form-fields"><fieldset disabled={pending}>
        {!membersOnly && <><label>名称<Input data-initial-focus={!focus || undefined} required maxLength={80} value={settings.name} onChange={event => setSettings({ ...settings, name: event.target.value })} /></label>
        <label>说明<Input maxLength={300} value={settings.description} onChange={event => setSettings({ ...settings, description: event.target.value })} /></label>
        <div className="ops-crew-scope">
          {!crew && !scoped && <label>空间<Select value={spaceId} onChange={event => {
            setSpaceId(event.target.value)
            setSettings({ ...settings, agentIds: [], memberIds: [], leadId: '' })
          }}>{spaces.map(space => <option key={space.id} value={space.id}>{space.name}</option>)}</Select></label>}
          <label>可见性<Select value={settings.visibility} onChange={event => {
            const visibility = event.target.value === 'public' ? 'public' : 'private'
            setSettings({ ...settings, visibility })
          }}><option value="private">私有</option><option value="public">同空间成员可见</option></Select></label>
        </div>
        </>}
        <div className={membersOnly ? "ops-roster ops-roster-focused" : "ops-roster"}>
          <span>成员（{settings.agentIds.length} 位 Agent{humanEnabled ? `，${memberIds.length} 位空间成员` : ''}）</span>
          <Input type="search" aria-label="搜索小队成员" data-initial-focus={focus === 'members' || undefined} placeholder={humanEnabled ? "搜索 Agent 和空间成员" : "搜索 Agent"} value={memberQuery} onChange={event => setMemberQuery(event.target.value)} />
          {humanEnabled && <><strong className="ops-roster-group">空间成员（最多 20 位）</strong>
            {matchingHumans.map(member => <label key={member.id}><Checkbox size="sm" checked={memberIds.includes(member.id)} disabled={memberIds.length >= 20 && !memberIds.includes(member.id)}
              onCheckedChange={checked => setSettings({ ...settings, memberIds: checked === true
                ? [...memberIds, member.id] : memberIds.filter(id => id !== member.id) })} />{member.name}</label>)}
            {!matchingHumans.length && <p className="team-muted">没有符合条件的空间成员。</p>}
            <p className="team-muted">创建者自动加入。小队成员可查看和使用小队，但仍需相应 Agent 权限；加入小队不会授予会话访问权。</p>
          </>}
          <strong className="ops-roster-group">Agent（最多 8 位）</strong>
          {agents.length === 0 && <p className="team-muted">此空间暂无可用的{settings.visibility === 'public' ? '公开' : ''} Agent。</p>}
          {agents.filter(agent => agent.name.toLowerCase().includes(memberQuery.trim().toLowerCase())).map(agent => <label key={agent.id}><Checkbox size="sm" checked={settings.agentIds.includes(agent.id)}
            disabled={(settings.agentIds.length >= 8 || agent.authorization.entryControls?.crew === false) && !settings.agentIds.includes(agent.id)}
            onCheckedChange={checked => setSettings({ ...settings, agentIds: checked === true
              ? [...settings.agentIds, agent.id] : settings.agentIds.filter(id => id !== agent.id) })} />{agentOptionName(agent)}{agent.authorization.entryControls?.crew === false ? '（已关闭小队协作）' : ''}</label>)}
        </div>
        <label>队长<Select required value={lead} onChange={event => setSettings({ ...settings, leadId: event.target.value })}>
          <option value="">选择队长</option>{lead && !roster.some(agent => agent.id === lead) && <option value={lead}>{agentName(snapshot, lead)}（当前不可选）</option>}{roster.map(agent => <option key={agent.id} value={agent.id}>{agentOptionName(agent)}</option>)}
        </Select></label>
        {!membersOnly && <><label className="ops-crew-directory-setting"><Switch size="sm" data-initial-focus={focus === 'directory' || undefined}
          checked={!!settings.shareTaskDirectory} onCheckedChange={shareTaskDirectory => setSettings({ ...settings, shareTaskDirectory })} />同一任务共享本机目录</label>
        <p className="team-muted">开启后，同一账号、组织和小队对同一任务的新本机运行共用应用管理的目录，即使 Agent 配置了自己的目录。自动协作和最终汇总可读取此目录。已有会话继续使用原目录。</p>
        {snapshot.workspace.supportsCrewRelay === true && <><label className="ops-crew-directory-setting"><Switch size="sm" checked={!!settings.autoCollaborate}
          onCheckedChange={autoCollaborate => setSettings({ ...settings, autoCollaborate })} />自动协作</label>
        <p className="team-muted">开启后，队长可请求一位有权限的小队成员协助，再汇总结果回复。</p></>}
        <label>协作指令<Textarea data-initial-focus={focus === 'instructions' || undefined} rows={4} maxLength={8000} value={settings.instructions} onChange={event => setSettings({ ...settings, instructions: event.target.value })} /></label></>}
      </fieldset></div>
      <TeamError error={error} />
      <div className="team-actions"><Button className="secondary-button" type="button" disabled={pending} onClick={close}>取消</Button>
        <Button className="team-primary" type="submit" disabled={pending || !spaceId || !lead || !settings.name.trim()}>{membersOnly ? '保存成员' : '保存小队'}</Button></div>
    </form>
  </Modal>
}

export function CrewRunDialog({ api, snapshot, sendManual, openConversation, crew, from, close }: Pick<Props, 'api' | 'snapshot' | 'sendManual' | 'openConversation'> & {
  crew: Crew
  from?: OperationRun
  close: () => void
}) {
  const paired = from ? snapshot.conversations.some(chat => chat.id === from.conversationId && chat.sharing.crewId) : crew.pairedLead === true
  const eligible = availableAgents(snapshot, crew.spaceId, crew.visibility === 'public', [], paired).filter(agent =>
    crew.agentIds.includes(agent.id) && agent.authorization.entryControls?.crew !== false && (!paired || pairedCrewAgent(snapshot, agent.id)) &&
    (from ? agent.id !== from.agentId : agent.id === crew.leadId))
  const [agentId, setAgentId] = useState(eligible[0]?.id ?? '')
  const [prompt, setPrompt] = useState('')
  const [taskId, setTaskId] = useState('')
  const [taskQuery, setTaskQuery] = useState('')
  const [creatingTask, setCreatingTask] = useState(false)
  const runRequest = useRef<{ key: string; id: string } | undefined>(undefined)
  const { pending, error, run } = useWorkspaceAction()
  const tasks = snapshot.workspace.project?.tasks.filter(task => task.spaceId === crew.spaceId && !task.archived) ?? []
  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const key = JSON.stringify([crew.id, from?.conversationId, agentId, taskId, prompt])
      if (runRequest.current?.key !== key) runRequest.current = { key, id: crypto.randomUUID() }
      const conversationId = await sendManual({
        conversationId: null, agentId, prompt, attachmentIds: [], taskId: taskId || undefined, requestId: runRequest.current.id,
        operation: { type: 'crew', id: crew.id, from: from?.conversationId },
      })
      close()
      openConversation(conversationId, from?.taskId ?? (taskId || undefined))
    })
  }
  return <><Modal title={from ? '交接给下一位 Agent' : `发起小队运行 · ${crew.name}`} className="ops-dialog" onClose={() => { if (!pending) close() }}>
    <form className="team-form" onSubmit={submit}>
      <div className="ops-form-fields"><fieldset disabled={pending}>
        <label>{from ? '接手 Agent' : '队长'}<Select required value={agentId} onChange={event => setAgentId(event.target.value)}>
          <option value="">选择 Agent</option>{eligible.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
        </Select></label>
        {!from && <><label>搜索任务<Input type="search" value={taskQuery} onChange={event => setTaskQuery(event.target.value)} placeholder="搜索编号或标题" /></label><label>关联任务（可选）<Select value={taskId} onChange={event => setTaskId(event.target.value)}>
          <option value="">不关联</option>{tasks.filter(task => task.id === taskId || `${task.key} ${task.title}`.toLowerCase().includes(taskQuery.trim().toLowerCase())).map(task => <option key={task.id} value={task.id}>{task.key} · {task.title}</option>)}
        </Select></label><Button type="button" className="secondary-button" disabled={!agentId} onClick={() => setCreatingTask(true)}><Plus size={15} />创建任务</Button></>}
        {from && <p className="team-muted">将附带上一环节的指令与输出。</p>}
        <label>{from ? '交接要求' : '工作要求'}<Textarea data-initial-focus required rows={5} maxLength={8000} value={prompt} onChange={event => setPrompt(event.target.value)} /></label>
      </fieldset></div>
      <TeamError error={error} />
      <div className="team-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={close}>取消</Button>
        <Button type="submit" className="team-primary" disabled={(!paired && !canQueueLocalRun(snapshot)) || pending || !eligible.some(agent => agent.id === agentId) || !prompt.trim()}><Play size={15} />开始运行</Button></div>
    </form>
  </Modal>{creatingTask && <AssignedTaskDialog api={api} spaceId={crew.spaceId} agentId={agentId}
    crewId={snapshot.workspace.supportsCrewTaskAssignmentRun ? crew.id : undefined} close={() => setCreatingTask(false)}
    saved={id => { setCreatingTask(false); setTaskId(id); setTaskQuery('') }} />}</>
}

export function CrewsPage(props: Props & { detailId?: string }) {
  const { api, snapshot, spaceId, openConversation, mine, selectedId, selectCrew, detailId } = props
  const [localSelection, setLocalSelection] = useState<string>()
  const selected = detailId ?? (selectCrew ? selectedId : localSelection)
  function setSelected(id?: string) {
    if (selectCrew) selectCrew(id ?? null)
    else if (!detailId) setLocalSelection(id)
  }
  const [editor, setEditor] = useState<'new' | 'edit'>()
  const [editorFocus, setEditorFocus] = useState<CrewField>()
  const [composer, setComposer] = useState<'new' | OperationRun>()
  const [query, setQuery] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [favorites, toggleFavorite] = useFavorites(snapshot, 'crews')
  const [assigningTask, setAssigningTask] = useState(false)
  const [started, setStarted] = useState<{ crewId: string; task: ProjectTask; conversationId: string }>()
  const [taskQuery, setTaskQuery] = useState('')
  const [rosterQuery, setRosterQuery] = useState('')
  const [instructionDrafts, setInstructionDrafts] = useState<Record<string, {base:string; value:string; submitted?:string}>>({})
  const [instructionNotice, setInstructionNotice] = useState<{key:string; message:string}>()
  const instructionInput = useRef<HTMLTextAreaElement>(null)
  const instructionExpandButton = useRef<HTMLButtonElement>(null)
  const [instructionExpanded, setInstructionExpanded] = useState(false)
  const [removingMember, setRemovingMember] = useState<string>()
  const { pending, error, run } = useWorkspaceAction()
  const operations = snapshot.workspace.operations
  const crews = operations?.crews.filter(crew => (!spaceId || crew.spaceId === spaceId) && (!mine || crew.ownerId === snapshot.account.current?.id || (crew.memberIds ?? []).includes(snapshot.account.current?.id ?? ''))) ?? []
  const crew = crews.find(crew => crew.id === selected)
  const instructionKey = JSON.stringify([snapshot.account.server, snapshot.account.current?.id, snapshot.workspace.organizationId, crew?.id])
  const instructionDraft = instructionDrafts[instructionKey]
  const instructionValue = instructionDraft?.value ?? crew?.instructions ?? ''
  const instructionTokens = useInstructionTokenCount(instructionValue)
  const instructionStale = !!crew && !!instructionDraft && crew.instructions !== instructionDraft.base && crew.instructions !== instructionDraft.submitted
  const instructionWaiting = instructionDraft?.submitted !== undefined && crew?.instructions !== instructionDraft.submitted
  const visibleCrews = crews.filter(item => item.archived === showArchived && (!favoritesOnly || favorites.includes(item.id)) && `${item.name} ${item.description}`.toLowerCase().includes(query.toLowerCase()))
  const writable = crew && writableSpaces(snapshot, crew.spaceId).length > 0
  const eligible = crew ? availableAgents(snapshot, crew.spaceId, crew.visibility === 'public', [], crew.pairedLead === true).filter(agent => crew.agentIds.includes(agent.id)) : []
  const editable = crew?.canManage && !crew.archived
  const crewHumans = crew ? [crew.ownerId, ...(crew.memberIds ?? []).filter(id => id !== crew.ownerId)] : []
  const humanName = (id: string) => snapshot.workspace.spaces.find(space => space.id === crew?.spaceId)?.members?.find(member => member.id === id)?.name ?? snapshot.workspace.members.find(member => member.id === id)?.name ?? '已不可用的成员'
  const canStartCrew = !!crew && canRunCrew(snapshot, crew) && snapshot.agents.find(agent => agent.id === crew.leadId)?.authorization.entryControls?.crew !== false
  function openEditor(focus?: CrewField) { setEditorFocus(focus); setEditor('edit') }
  function saveInstructions() {
    if (!crew || !editable || pending || instructionStale || instructionWaiting) return
    void run(async () => {
      const value = instructionValue.trim(), base = instructionDraft?.base ?? crew.instructions
      await api.workspaceCommand({ type: 'crew.instructions', id: crew.id, instructions: value, expectedInstructions: base })
      setInstructionDrafts(current => ({ ...current, [instructionKey]: {base, value, submitted:value} }))
      setInstructionNotice({key:instructionKey, message:'小队指令已保存。'})
    })
  }
  function closeInstructionExpanded() {
    if (pending) return
    setInstructionExpanded(false)
    requestAnimationFrame(() => instructionExpandButton.current?.focus())
  }
  const instructionEditor = crew && editable && <div className="ops-crew-instruction-editor">
    <label>小队指令<Textarea ref={instructionInput} data-initial-focus={instructionExpanded ? '' : undefined} aria-label="小队指令" rows={instructionExpanded ? 16 : 8} maxLength={8000} disabled={pending} value={instructionValue} onChange={event => {
      const value = event.target.value; setInstructionNotice(undefined)
      setInstructionDrafts(current => ({...current, [instructionKey]: {base:current[instructionKey]?.submitted === crew.instructions ? crew.instructions : current[instructionKey]?.base ?? crew.instructions,value}}))
    }} /></label><InstructionUsage value={instructionValue} limit={8000} tokens={instructionTokens} />
    {instructionStale && <p role="alert" className="team-error" data-feedback="error">指令已在其他位置修改，本地草稿仍保留。<Button type="button" disabled={pending} onClick={() => { setInstructionDrafts(current => {const next={...current}; delete next[instructionKey]; return next}); requestAnimationFrame(() => instructionInput.current?.focus()) }}>重新加载指令</Button></p>}
    {instructionWaiting && <FeedbackNotice message="已保存，正在同步…" />}{instructionNotice?.key === instructionKey && <FeedbackNotice message={instructionNotice.message} />}
    <Button type="button" className="team-primary" disabled={pending || instructionStale || instructionWaiting || instructionValue.trim() === crew.instructions} onClick={saveInstructions}>保存指令</Button>
  </div>

  if (detailId && !crew) return <p className="team-muted">小队已删除、不可访问或不在当前空间。</p>

  const content = <>
    <div className="ops-page">
      {!crew && <><p className="team-page-description">组织多个 Agent 协作，统一管理成员和指令。</p>
        <div className="team-filter-bar"><Input aria-label="搜索小队" placeholder="搜索小队" value={query} onChange={event => setQuery(event.target.value)} />
          <label className="team-checkbox"><Checkbox size="sm" checked={favoritesOnly} onCheckedChange={value => setFavoritesOnly(value === true)} />只看收藏</label>
          <div className="team-switch" aria-label="小队状态"><Button type="button" aria-pressed={!showArchived} onClick={() => setShowArchived(false)}>活跃</Button><Button type="button" aria-pressed={showArchived} onClick={() => setShowArchived(true)}>已归档</Button></div></div></>}
      {crew ? <>
        <div className="ops-panel ops-crew-panel">
          <div className="ops-heading"><UsersRound size={18} /><span><strong>{agentName(snapshot, crew.leadId)}</strong><small>队长 · {crew.visibility === 'public' ? '同空间成员可见' : '私有'}</small></span>
            <Button type="button" className="icon-button" aria-label={favorites.includes(crew.id) ? "取消收藏小队" : "收藏小队"} aria-pressed={favorites.includes(crew.id)} onClick={() => toggleFavorite(crew.id)}><Star size={18} fill={favorites.includes(crew.id) ? "currentColor" : "none"} /></Button>
            {crew.archived && <span className="ops-status">已归档</span>}
          </div>
          {crew.description && <p>{crew.description}</p>}
          <div className="ops-actions">
            {editable && <Button className="secondary-button" type="button" onClick={() => openEditor()}>编辑小队</Button>}
            {crew.canManage && <Button className="secondary-button" type="button" disabled={pending}
              onClick={() => void run(() => api.workspaceCommand({ type: 'crew.archive', id: crew.id, archived: !crew.archived }))}>{crew.archived ? '恢复' : '归档'}</Button>}
            {!crew.archived && writable && props.runTask && props.openTask && snapshot.workspace.supportsCrewTaskAssignmentRun && <Button className="team-primary" type="button"
              onClick={() => setAssigningTask(true)}><Plus size={15} />创建或指派任务</Button>}
            {!crew.archived && writable && <Button className="secondary-button" type="button" disabled={(!crew.pairedLead && !canQueueLocalRun(snapshot)) || !canStartCrew}
              onClick={() => setComposer('new')}><Play size={15} />开始小队运行</Button>}
          </div>
          {started?.crewId === crew.id && <div className="ops-crew-started"><span role="status">已启动 {started.task.key} 的小队执行。</span>
            <Button type="button" mode="link" onClick={() => openConversation(started.conversationId, started.task.id)}>查看执行会话</Button></div>}
        </div>
        <Accordion key={crew.id} type="multiple" className="ops-crew-details">
          <AccordionItem value="instructions"><AccordionTrigger>小队指令</AccordionTrigger><AccordionContent><div className="ops-crew-detail-content">
            {editable && snapshot.workspace.supportsCrewInstructions ? <><div className="ops-crew-instruction-expand"><Button ref={instructionExpandButton} type="button" variant="ghost" size="sm" mode="icon" aria-label="展开编辑指令" onClick={() => setInstructionExpanded(true)}><Maximize2 size={15} /></Button></div>{!instructionExpanded && instructionEditor}</> : <><p className={crew.instructions ? 'ops-instructions' : 'team-muted'}>{crew.instructions || '尚未设置协作指令。'}</p>
              {editable && <Button type="button" variant="outline" onClick={() => openEditor('instructions')}>编辑指令</Button>}</>}
          </div></AccordionContent></AccordionItem>
          <AccordionItem value="members"><AccordionTrigger>成员 · {crew.agentIds.length + (snapshot.workspace.supportsCrewMembers ? crewHumans.length : 0)}</AccordionTrigger><AccordionContent><div className="ops-crew-detail-content">
            <div className="ops-member-search"><Input type="search" aria-label="搜索小队成员" placeholder="搜索成员" value={rosterQuery} onChange={event => setRosterQuery(event.target.value)} />
              {editable && <Button type="button" variant="outline" onClick={() => openEditor('members')}><Plus size={15} />添加成员</Button>}</div>
            <ul className="ops-member-list">{crew.agentIds.filter(id => agentName(snapshot, id).toLowerCase().includes(rosterQuery.trim().toLowerCase())).map(id => <li key={id}><span>{agentName(snapshot, id)} <small className="team-muted">{id === crew.leadId ? '队长 · Agent' : 'Agent'}</small></span></li>)}
              {snapshot.workspace.supportsCrewMembers && crewHumans.filter(id => humanName(id).toLowerCase().includes(rosterQuery.trim().toLowerCase())).map(id => <li key={id}><span>{humanName(id)} <small className="team-muted">{id === crew.ownerId ? '创建者' : '空间成员'}</small></span>
                {editable && id !== crew.ownerId && <Button type="button" variant="outline" onClick={() => setRemovingMember(id)}>移除</Button>}</li>)}</ul>
          </div></AccordionContent></AccordionItem>
          <AccordionItem value="directory"><AccordionTrigger>任务运行设置</AccordionTrigger><AccordionContent><div className="ops-crew-detail-content">
            {snapshot.workspace.supportsCrewRelay === true ? <div className="ops-run-settings">
              <div className="ops-run-setting"><div><strong id="crew-directory-label">同一任务共享本机目录</strong><p id="crew-directory-help" className="team-muted">开启后，同一账号、组织和小队对同一任务的新本机运行共用应用管理目录，即使 Agent 有自己的目录。自动协作和最终汇总可读取；已有会话继续使用原目录。</p></div>
                <Switch size="sm" aria-labelledby="crew-directory-label" aria-describedby="crew-directory-help" aria-disabled={pending || undefined} disabled={!editable} checked={!!crew.shareTaskDirectory}
                  onCheckedChange={shareTaskDirectory => { if (!pending && editable) void run(() => api.workspaceCommand({ type: 'crew.runSettings', id: crew.id, shareTaskDirectory })) }} /></div>
              <div className="ops-run-setting"><div><strong id="crew-relay-label">自动协作</strong><p id="crew-relay-help" className="team-muted">小队运行时，队长可按需请求一位有权限的成员协助，再汇总回复。</p></div>
                <Switch size="sm" aria-labelledby="crew-relay-label" aria-describedby="crew-relay-help" aria-disabled={pending || undefined} disabled={!editable} checked={!!crew.autoCollaborate}
                  onCheckedChange={autoCollaborate => { if (!pending && editable) void run(() => api.workspaceCommand({ type: 'crew.runSettings', id: crew.id, autoCollaborate })) }} /></div>
            </div> : <><p>{crew.shareTaskDirectory ? '同一任务共享本机目录' : '按 Agent 工作目录设置运行'}</p>
              {editable && <Button type="button" variant="outline" onClick={() => openEditor('directory')}>编辑运行设置</Button>}</>}
          </div></AccordionContent></AccordionItem>
          {!crew.archived && crew.ownerId === snapshot.account.current?.id && snapshot.workspace.managedCrew && <AccordionItem value="integrations">
            <AccordionTrigger>跨机 Git 和 MCP</AccordionTrigger><AccordionContent><div className="ops-crew-detail-content">
              <CrewIntegrations api={api} vault={snapshot.workspace.managedCrew} crewId={crew.id} />
            </div></AccordionContent>
          </AccordionItem>}
        </Accordion>
        <section className="ops-runs"><h3>小队任务</h3><p className="team-muted">已指派给小队或有小队运行记录的任务。</p>
          <Input type="search" aria-label="搜索小队任务" placeholder="搜索任务" value={taskQuery} onChange={event => setTaskQuery(event.target.value)} />
          {(() => {
            const runTasks = new Set((operations?.runs ?? []).filter(run => run.operationId === crew.id).map(run => run.taskId).filter(Boolean))
            const tasks = (snapshot.workspace.project?.tasks ?? []).filter(task => (runTasks.has(task.id) || taskHasAssignee(task, 'crew', crew.id)) &&
              `${task.key} ${task.title}`.toLowerCase().includes(taskQuery.trim().toLowerCase()))
            return tasks.length ? tasks.map(task => <Button type="button" key={task.id} className="ops-run-link" disabled={!props.openTask} onClick={() => props.openTask?.(task.id, task.spaceId)}>{task.key} · {task.title}</Button>) : <p className="team-muted">没有符合条件的关联任务。</p>
          })()}
        </section>
        <RunHistory runs={operations?.runs.filter(run => run.operationId === crew.id) ?? []} snapshot={snapshot} openConversation={openConversation}
          handOff={eligible.length > 1 ? setComposer : undefined} />
      </> : query.trim() && !visibleCrews.length ? <p className="team-empty">没有符合条件的小队。</p> : <>
        {(['public', 'private'] as const).map(visibility => {
          const label = visibility === 'public' ? '共享' : '私有'
          const group = visibleCrews.filter(item => item.visibility === visibility)
          return <section className="ops-crew-group" key={visibility} aria-label={`${label}小队`}>
            <h2>{label}小队 <small>{group.length}</small></h2>
            {group.length ? <div className="ops-list">{group.map(item => <Button type="button" className="ops-card" key={item.id} onClick={() => setSelected(item.id)}>
              <UsersRound size={18} /><span><strong>{item.name}</strong><small>{item.description || `${item.agentIds.length + (snapshot.workspace.supportsCrewMembers ? 1 + (item.memberIds ?? []).filter(id => id !== item.ownerId).length : 0)} 位成员`}</small></span>
              <span className="ops-crew-lead"><small>队长</small>{agentName(snapshot, item.leadId)}</span>
              {item.archived && <span className="ops-status">已归档</span>}<ArrowRight size={16} />
            </Button>)}</div> : <p className="team-empty">暂无{showArchived ? '已归档的' : ''}{label}小队。</p>}
          </section>
        })}
      </>}
      <TeamError error={error} />
    </div>
    {crew && assigningTask && props.runTask && props.openTask && <CrewTaskAssignmentDialog api={api} snapshot={snapshot} crew={crew}
      runTask={props.runTask} openTask={props.openTask} close={() => setAssigningTask(false)} onRun={(task, conversationId) => {
        setStarted({ crewId: crew.id, task, conversationId }); setAssigningTask(false)
      }} />}
    {removingMember && crew && <Modal title="移除小队成员" onClose={() => { if (!pending) setRemovingMember(undefined) }}>
      <p>确定将「{humanName(removingMember)}」移出小队？</p><TeamError error={error} />
      <div className="team-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={() => setRemovingMember(undefined)}>取消</Button>
        <Button type="button" className="team-primary" disabled={pending} onClick={() => void run(async () => {
          await api.workspaceCommand({ type: 'crew.roster', id: crew.id, memberIds: (crew.memberIds ?? []).filter(id => id !== removingMember) })
          setRemovingMember(undefined)
        })}>移除成员</Button></div>
    </Modal>}
    {instructionExpanded && crew && editable && <Modal title="编辑小队指令" className="team-dialog-wide" onClose={closeInstructionExpanded}>{instructionEditor}</Modal>}
    {editor && <CrewEditor {...props} crew={editor === 'edit' ? crew : undefined} focus={editor === 'edit' ? editorFocus : undefined} close={() => setEditor(undefined)} select={setSelected} />}
    {crew && composer && <CrewRunDialog {...props} crew={crew} from={composer === 'new' ? undefined : composer} close={() => setComposer(undefined)} />}
  </>
  if (detailId) return content

  return <TeamPage title={crew?.name ?? '小队'} actions={crew ? <Button className="secondary-button" type="button" onClick={() => setSelected(undefined)}>全部小队</Button>
    : writableSpaces(snapshot, spaceId).length > 0 && <Button className="team-primary" type="button" onClick={() => setEditor('new')}><Plus size={16} />创建小队</Button>}>
    {content}
  </TeamPage>
}



/** Reuses the same editor and permissions as the standalone crew page. */
export function CreateCrewDialog({ api, snapshot, spaceId, close, created }: Pick<Props, 'api' | 'snapshot' | 'spaceId'> & {
  close: () => void
  created: (id: string) => void
}) {
  if (!writableSpaces(snapshot, spaceId).length) return <Modal title="创建小队" onClose={close}>
    <p className="team-muted">当前空间不可创建小队。</p>
    <div className="team-actions"><Button type="button" variant="outline" onClick={close}>关闭</Button></div>
  </Modal>
  return <CrewEditor api={api} snapshot={snapshot} spaceId={spaceId} close={close} select={created} />
}
