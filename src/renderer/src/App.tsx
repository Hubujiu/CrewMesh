import {
  AgentDirectory, UnavailableAgentRoute, AccountForm, MembersPage, OrganizationSettings, ProfileSettings, SpacesPage,
  PreferencesPage, LocalMachineOverview, MachinesPage, GitSettings, PersonalTokens, DocumentsPage, IntegrationsPage,
  PersonalAccountBindings, MarketPage, SpaceSkillsPage, AutomationPage, CrewsPage, TasksPage, TransferPage, OrganizationTaskDefaults, pageIntent, preloadRoute,
} from './workspace-pages'
import { pairedConversationTarget } from '../../shared/machines'
import { activeLocalKind, canQueueLocalRun } from '../../shared/application-api'
import type { AssistantApi, SendInput, SlashCommandActivation, Snapshot } from '../../shared/application-api'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui-kit/Collapsible'
import { CodexApproval } from './CodexApproval'
import { CrewApprovalCard, CrewGitReceipt } from './CrewIntegrations'
import { CodexQuestion } from './CodexQuestion'
import { ChatTurnStatus, CodexChangedFiles, CodexTurnFlow, extractFinalReply } from './CodexTurnActivity'
import { ChatFollowUpActions, ChatQueuedMessages } from './ChatFollowUps'
import { ChatShareBar, shareEntryKey } from './ChatShareBar'
import type { ShareMessageEntry } from './ChatShareBar'
import './chat-thread.css'
import { Button } from './ui-kit/Button'
import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import { SegmentedToggle } from './ui-kit/SegmentedToggle'
import { Input } from './ui-kit/Input'
import { Select } from './ui-kit/Select'
import { Textarea } from './ui-kit/Textarea'
import { Checkbox } from './ui-kit/Checkbox'
import { Switch } from './ui-kit/Switch'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from './ui-kit/Accordion'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { version } from '../../../package.json'
import {
  ArrowDown, ArrowLeft, ArrowLeftRight, ArrowRight, ArrowUp, BookOpen, Bot, Sparkles, ChevronDown, Check, CircleAlert, CircleCheck, CircleDashed, CircleX, ClipboardList, Copy,
  Download, Ellipsis, FilePlus2, FolderInput, Forward, GitFork, Grip, HardDrive, Hash, House, Image, Inbox, KeyRound, Link2, ListTodo, Lock, LogOut, MessageCircle, MessageSquarePlus, MessagesSquare, Monitor,
  Pencil, Plug, Plus, Quote, RefreshCw, Search, Settings, Share2, SlidersHorizontal, Square, SquareTerminal, Star, Store, Upload, UserPlus, UserRound, UsersRound, Wrench, X, Zap,
  Maximize2, Minimize2,
} from './ui-kit/icons'
import { CrewMeshLogo } from './BrandLogo'
import { FeedbackNotice } from './Feedback'
import { formatConversationDeepLink, organizationDeepLinkAllowed, parseTaskDeepLink, parseWorkspaceDeepLink } from '../../shared/task-deep-link'
import type { OrganizationDeepLink, WorkspaceDeepLink } from '../../shared/task-deep-link'
import type { InvitationLink } from '../../shared/invitation-link'
import type { AgentDuplicationReceipt } from '../../shared/workspace'
import {
  builtInAssistantDescription, builtInAssistantRuntime, defaultRuntimeOptions, formatLocalTextAttachment,
} from '../../shared/assistant'
import type {
  AgentIdentity, Attachment, Conversation, RuntimeOptions, Turn, TurnQuote,
} from '../../shared/assistant'
import { chordLabel, pressedChord, sameChord, submitsMessage } from '../../shared/shortcuts'
import { appearanceAccents, appearanceThemes, resolveWindowTheme } from '../../shared/appearance'
import { getAssistantApi } from './browser-bridge'
import { emptyProject, isTriageEnabled, splitRemoteTaskPrompt, taskExecutionPrompt } from '../../shared/project'
import type { ProjectTask, TaskInput } from '../../shared/project'
import { readCrewHandoffPrompt } from '../../shared/operations'
import type { RunTask } from './TaskAgentActions'
import { canRunCrew, pairedCrewAgent } from './crew-ui'
import { buildTaskDraftPrompt, parseTaskDraftReply, readTaskDraftPrompt } from '../../shared/task-draft'
import { previewTurnReplyQuotes } from '../../shared/reply-quote'
import type { TaskDraftRequest } from '../../shared/task-draft'
import type { OpenDocument } from '../../shared/documents'
import { AgentTaskDraftOutcome, AgentTaskDraftRequestContext } from './AgentTaskDraft'
import type { AgentTaskDraftSubmission } from './AgentTaskDraft'
import { AgentIcon, builtInAgent } from './AgentIdentity'
import { NewConversationPicker } from './NewConversationPicker'
import { WorkspaceConnectionPicker } from './WorkspaceConnectionPicker'
import { ExecutionMachineIndicator, type ConversationTarget, type ExecutionMachineStatus } from './RuntimeMachinePicker'
import { maxConversationAttachments } from '../../shared/conversation-execution'
import { DesktopLayout } from './DesktopLayout'
import { OrganizationMark } from './OrganizationMark'
import { DirectMessageDirectory, DirectMessagePicker, MessagePane } from './DirectMessages'
import { AccountAvatar } from './AccountAvatar'
import { ChannelControls, ChannelDirectory, ChannelEditor } from './Channels'
import { ConversationTaskPicker, documentContextText, DocumentContextPicker } from './ConversationPickers'
import { buildGlobalSearchEntries } from './global-search'
import type { GlobalSearchEntry, GlobalSearchKind } from './global-search'
import { globalSearchSpaces, isSpaceSearchCommand, resolveGlobalSearchLink, searchCommandSpaces, searchIterationTarget, spaceSearchCommands } from './global-search-actions'
import type { SpaceSearchCommand } from './global-search-actions'
import type { IntegrationDirectoryPreferences } from './Integrations'
import { useLocalMachineAlias } from './local-runtimes'
import { hasTeamMachineConnection, MachineDaemonContext, useMachineDaemon, useMachineDaemonState } from './MachineDaemonSettings'
import { MachineSettingsDataContext, useMachineSettingsData } from './machine-settings-data'
import { Modal } from './Modal'
import { WorkspaceDrawer, WorkspaceDrawerHost } from './WorkspaceDrawer'
import type { ProjectMutation } from './project-ui'
import { localRuntime } from './local-runtimes'
import type { LocalRuntimeId } from './local-runtimes'
import { NetworkProxyDialog } from './NetworkProxyDialog'
import { getPreferences, storePreferences } from './workspace-preferences'
import type { Preferences } from './workspace-preferences'
import { TaskStatusLanguage } from './task-status-language'
import { readUiLanguage } from '../../shared/ui-language'
import { UiLanguageProvider, useUiLanguage } from './ui-language'
import { DesktopUpdateNotice } from './DesktopUpdateNotice'
import { formatRelativeTime } from './relative-time'
import { RuntimeControls } from './RuntimeControls'
import { QuickReplies } from './QuickReplies'
import { SlashCommandChip, SlashCommandMenu, readRecentSlashIds, recordRecentSlashId } from './SlashCommandMenu'
import {
  dedupeSlashCommands,
  detectSlashQuery,
  filterAndGroupSlashCommands,
  parseInlineSlashInvocation,
  stripSlashToken,
} from '../../shared/slash-commands'
import type { SlashCommandItem, SlashCommandOrigin, SlashQueryMatch } from '../../shared/slash-commands'
import { ConversationAccess, ConversationForwardDialog, ConversationMemberDialog } from './ResourceAccess'
import { ResourceForwardDialog } from './ResourceForwardDialog'
import { InboxPage, useInboxItems } from './Inbox'
import { useTriageOverview } from './use-triage-overview'
import { formatError, organizationRoles, useWorkspaceAction } from './workspace-ui'
import { MembersSidebar, OrganizationSidebar, SettingsSidebar, SpaceSidebar } from './WorkspaceNavigation'
import { useFavorites } from './favorites'
import { conversationSelection, useWorkspaceNavigation } from './workspace-navigation'
import type { HomePage, Route, SettingsPage, SpaceSection } from './workspace-navigation'
import './workspace.css'
import './agents.css'
import './product.css'
import './conversation-directory.css'

declare global {
  interface Window { assistant?: AssistantApi }
}

const WorkspaceAgentDrawer = lazy(() => import('./Agents').then(module => ({ default: module.WorkspaceAgentDrawer })))
const BuiltInAssistantPanel = lazy(() => import('./BuiltInAssistantPanel').then(module => ({ default: module.BuiltInAssistantPanel })))
const TeamDialog = lazy(() => import('./WorkspaceSettings').then(module => ({ default: module.TeamDialog })))
const WebhookIntakeSettings = lazy(() => import('./WebhookIntakeSettings').then(module => ({ default: module.WebhookIntakeSettings })))
const GlobalSearchDialog = lazy(() => import('./GlobalSearchDialog').then(module => ({ default: module.GlobalSearchDialog })))
const DocumentSearchDialog = lazy(() => import('./DocumentSearchDialog').then(module => ({ default: module.DocumentSearchDialog })))
const ConversationStorage = lazy(() => import('./ConversationStorage').then(module => ({ default: module.ConversationStorage })))
const TaskMoveDialog = lazy(() => import('./TaskMoveDialog').then(module => ({ default: module.TaskMoveDialog })))
const AutomationEditor = lazy(() => import('./Operations').then(module => ({ default: module.AutomationEditor })))
const CreateCrewDialog = lazy(() => import('./Operations').then(module => ({ default: module.CreateCrewDialog })))
const CrewRunDialog = lazy(() => import('./Operations').then(module => ({ default: module.CrewRunDialog })))
const TaskDetailDrawer = lazy(() => import('./TaskDetails').then(module => ({ default: module.TaskDetailDrawer })))
const TaskForm = lazy(() => import('./TaskDetails').then(module => ({ default: module.TaskForm })))
const IterationSettings = lazy(() => import('./ProjectPlanning').then(module => ({ default: module.IterationSettings })))
const EstimateSettings = lazy(() => import('./ProjectPlanning').then(module => ({ default: module.EstimateSettings })))
const taskDefaultLabels = { labels: ['任务标签', 'Task labels'], statuses: ['任务状态', 'Task statuses'],
  relationTypes: ['任务关联类型', 'Task relation types'], fields: ['自定义字段', 'Custom fields'] } as const
const englishOrganizationRoles = { owner: 'Owner', admin: 'Administrator', member: 'Member', guest: 'Guest' } as const
const englishSpaceCommands: Record<SpaceSearchCommand, string> = {
  'create-task': 'Create task', 'create-epic': 'Create epic', 'open-space': 'Open space',
  'open-iterations': 'Open iterations', 'open-current-iteration': 'Open current iteration',
  'open-upcoming-iteration': 'Open upcoming iteration', 'open-iteration-archive': 'Open iteration archive',
}
const blankSearchTaskDraft: Partial<TaskInput> = {}

const homeArea = { id: 'home', label: ['首页', 'Home'], icon: House } as const
const railAreas = [
  homeArea,
  { id: 'chat', label: ['聊天', 'Chat'], icon: MessagesSquare },
  { id: 'members', label: ['成员', 'Members'], icon: UsersRound },
  { id: 'settings', label: ['设置', 'Settings'], icon: Settings },
] as const
const assistantPage = { id: 'assistant', label: ['小助手', 'Assistant'], icon: Sparkles } as const
const agentsPage = { id: 'agents', label: ['全部 Agent', 'All agents'], icon: Bot } as const
const crewsPage = { id: 'crews', label: ['小队', 'Crews'], icon: UsersRound } as const
const tasksPage = { id: 'tasks', label: ['我的任务', 'My tasks'], icon: ListTodo } as const
const marketPage = { id: 'market', label: ['市场', 'Marketplace'], icon: Store } as const
const documentsPage = { id: 'documents', label: ['我的文档', 'My documents'], icon: BookOpen } as const
const skillsPage = { id: 'skills', label: ['技能与连接器', 'Skills and connectors'], icon: Wrench } as const
const automationPage = { id: 'automation', label: ['Agent 自动化', 'Agent automation'], icon: Zap } as const
const homePages = [
  { id: 'inbox', label: ['收件箱', 'Inbox'], icon: Inbox },
  tasksPage,
  assistantPage,
  agentsPage,
  marketPage,
] as const
const homeDestinations = [...homePages, crewsPage, automationPage, documentsPage, skillsPage] as const
const sidebarConversationLimit = 5
const taskPlanningPrompt = '帮我把下面的需求拆成可执行的任务，并为每项任务给出验收标准。\n\n需求：'

function TriageSettings({ api, snapshot, spaceId, openTriage, slackOnly }: {
  api: AssistantApi; snapshot: Snapshot; spaceId: string; openTriage: () => void; slackOnly?: boolean
}) {
  const { pending, error, run } = useWorkspaceAction()
  const [pendingEnabled, setPendingEnabled] = useState<boolean>()
  const [ruleText, setRuleText] = useState('')
  const [ruleAssignee, setRuleAssignee] = useState('')
  const space = snapshot.workspace.spaces.find(item => item.id === spaceId && item.role)
  if (!space) return <p className="team-empty">没有此空间的访问权限。</p>
  const project = snapshot.workspace.project ?? emptyProject()
  const enabled = isTriageEnabled(project, spaceId)
  const config = project.configs.find(item => item.spaceId === spaceId)
  const members = space.members ?? []
  const canEdit = space.role === 'admin' && !space.archived && !pending
  return <section className="team-page">
    <header className="team-page-heading">
      <div><span className="team-muted">{space.name}</span><h1>{slackOnly ? 'Slack 分拣设置' : '分拣台设置'}</h1></div>
      <Button type="button" className="secondary-button" onClick={openTriage} disabled={pending}>打开分拣台</Button>
    </header>
    <section className="team-card team-form">
      <label className="team-checkbox"><Switch aria-label="启用分拣台" checked={pendingEnabled ?? enabled} disabled={pending || space.role !== 'admin' || space.archived}
        onCheckedChange={checked => {
          const next = checked === true
          setPendingEnabled(next)
          void run(async () => {
            try { await api.workspaceCommand({ type: 'project.triageSettings', spaceId, enabled: next }) }
            finally { setPendingEnabled(undefined) }
          })
        }} />启用分拣台</label>
      <p className="team-muted">在空间内查看待分拣任务，决定是否纳入常规工作。停用后保留现有任务。</p>
      {snapshot.workspace.supportsTaskTriagePolicies && <><label className="team-checkbox"><Switch aria-label="要求明确优先级" checked={config?.triageRequirePriority === true} disabled={!canEdit} onCheckedChange={checked => {
        void run(() => api.workspaceCommand({ type: 'project.triageSettings', spaceId, requirePriority: checked === true }))
      }} />要求明确优先级</label>
      <p className="team-muted">接受任务或将其加入迭代前，需设置优先级。</p></>}
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
    </section>
    {!slackOnly && snapshot.workspace.supportsTaskTriagePolicies && <><section className="team-card team-form"><h2>分拣台责任</h2><p className="team-muted">新任务进入分拣台时，按规则或默认责任人分配。</p>
      <label>默认责任人<Select aria-label="默认责任人" value={config?.triageAssigneeId ?? ''} disabled={!canEdit} onChange={event => {
        void run(() => api.workspaceCommand({ type: 'project.triageSettings', spaceId, assigneeId: event.target.value || null }))
      }}><option value="">不执行操作</option>{members.map(member => <option key={member.id} value={member.id}>{member.name}</option>)}</Select></label>
    </section><section className="team-card team-form"><h2>分拣台规则</h2><p className="team-muted">按任务标题匹配关键词，第一条匹配的规则决定责任人。</p>
      {(config?.triageRules ?? []).length === 0 ? <p>暂无分拣台规则</p> : (config?.triageRules ?? []).map(rule => <div key={rule.id} className="team-inline-form"><span>标题包含「{rule.contains}」→ {members.find(member => member.id === rule.assigneeId)?.name ?? '成员不可用'}</span>
        <Button type="button" variant="outline" disabled={!canEdit} onClick={() => { void run(() => api.workspaceCommand({ type: 'project.triageSettings', spaceId, ruleDelete: rule.id })) }}>删除</Button></div>)}
      <label>标题关键词<Input value={ruleText} maxLength={100} disabled={!canEdit} onChange={event => setRuleText(event.target.value)} /></label>
      <label>分配给<Select value={ruleAssignee} disabled={!canEdit} onChange={event => setRuleAssignee(event.target.value)}><option value="">选择成员</option>{members.map(member => <option key={member.id} value={member.id}>{member.name}</option>)}</Select></label>
      <Button type="button" variant="outline" disabled={!canEdit || !ruleText.trim() || !ruleAssignee} onClick={() => { void run(async () => {
        await api.workspaceCommand({ type: 'project.triageSettings', spaceId, ruleAdd: { id: crypto.randomUUID(), contains: ruleText.trim(), assigneeId: ruleAssignee } }); setRuleText(''); setRuleAssignee('')
      }) }}>添加规则</Button>
    </section></>}
    <WebhookIntakeSettings api={api} snapshot={snapshot} spaceId={spaceId} triageEnabled={enabled} writable={space.role === 'admin' && !space.archived} slackOnly={slackOnly} />
  </section>
}

function SpacePlanningSettings({ api, snapshot, spaceId, mode, openIterations }: {
  api: AssistantApi; snapshot: Snapshot; spaceId: string; mode: 'iteration' | 'estimates'; openIterations?: () => void
}) {
  const { t } = useUiLanguage()
  const action = useWorkspaceAction()
  const space = snapshot.workspace.spaces.find(item => item.id === spaceId && item.role)
  if (!space) return <p className="team-empty">{t('没有此空间的访问权限。', 'You do not have access to this space.')}</p>
  const Settings = mode === 'iteration' ? IterationSettings : EstimateSettings
  return <section className="team-page">
    <header className="team-page-heading"><div><span className="team-muted">{space.name}</span><h1>{mode === 'iteration' ? t('迭代设置', 'Iteration settings') : t('任务估点设置', 'Task estimation settings')}</h1></div>
      {openIterations && <Button type="button" className="secondary-button" onClick={openIterations} disabled={action.pending}>{t('打开迭代', 'Open iterations')}</Button>}</header>
    <Settings space={space} context={{
      project: snapshot.workspace.project ?? emptyProject(), snapshot, pending: action.pending, error: action.error,
      mutate: (command, onSuccess) => { void action.run(async () => { const result = await api.workspaceCommand(command); onSuccess?.(result) }) },
    }} />
  </section>
}

function activeConversationIds(snapshot: Snapshot): string[] {
  const local = snapshot.activeOperations?.map(operation => operation.conversationId) ?? (snapshot.activeId ? [snapshot.activeId] : [])
  return [...local, ...snapshot.conversations.filter(chat => chat.sharing.remoteRun?.state === 'queued' || chat.sharing.remoteRun?.state === 'running').map(chat => chat.id)]
}

function ConversationList({ chats, selected, active, onSelect, layout = 'home', assistant, agents }: {
  chats: Conversation[]; selected?: string | null; active: string[]; onSelect: (id: string) => void
  layout?: 'home' | 'recent' | 'grouped'; assistant: AgentIdentity; agents: ReadonlyMap<string, AgentIdentity>
}) {
  const { language, t } = useUiLanguage()
  const statusLabels = { queued: t('排队中', 'Queued'), running: t('运行中', 'Running'), completed: t('已完成', 'Completed'),
    unfinished: t('未完成', 'Unfinished'), discarded: t('已废弃', 'Discarded'), failed: t('失败', 'Failed'), stopped: t('已停止', 'Stopped') }
  return <ul className="conversation-list" data-layout={layout}>{chats.map(chat => {
    const turn = chat.turns.findLast(turn => !turn.repositoryDelivery)
    const draft = turn && chat.taskDraft?.turnId === turn.id
    const proposal = draft && turn.state === 'completed' ? parseTaskDraftReply(turn.reply) : undefined
    const draftSummary = proposal?.description || proposal?.title || (turn?.state === 'completed' ? t('任务草稿待审核', 'Task draft ready for review') : t('任务草稿', 'Task draft'))
    const summary = (draft ? draftSummary : turn?.reply?.trim() || turn?.prompt?.trim() || '').replace(/\s+/g, ' ')
    const running = active.includes(chat.id)
    const status = chat.sharing.remoteRun?.state === 'queued' ? 'queued' : running ? 'running'
      : chat.sharing.workStatus ?? (turn?.state === 'failed' || turn?.state === 'stopped' ? turn.state : undefined)
    const state = status && <small className="conversation-directory-status" data-status={status}>{statusLabels[status]}</small>
    const time = formatRelativeTime(chat.updatedAt, language)
    const timestamp = time && <time dateTime={new Date(chat.updatedAt).toISOString()}>{time}</time>
    return <li key={chat.id}><Button type="button" className={`history-button conversation-directory-item ${selected === chat.id ? 'selected' : ''}`} onClick={() => onSelect(chat.id)} title={chat.title} aria-current={selected === chat.id ? 'page' : undefined}>
      {layout !== 'grouped' && <span className="conversation-directory-icon" aria-hidden="true">
        <AgentIcon agent={chat.agent ? agents.get(chat.agent.id) ?? chat.agent : assistant} size={13} />
      </span>}
      <span className="conversation-directory-content">
        <span className="conversation-directory-heading"><strong>{chat.title}</strong>{layout === 'grouped' && state}{layout !== 'recent' && timestamp}</span>
        {layout !== 'grouped' && (summary || state || layout === 'recent' && time) && <span className="conversation-directory-meta">
          {(summary || layout === 'recent') && <span>{summary}</span>}{layout === 'recent' && timestamp}{state}
        </span>}
      </span>
    </Button></li>
  })}</ul>
}

function ConversationDirectory({ chats, snapshot, style, selected, onSelect, agents }: {
  chats: Conversation[]; snapshot: Snapshot; style: Preferences['chatList']; selected?: string; onSelect: (id: string) => void
  agents: ReadonlyMap<string, AgentIdentity>
}) {
  const { t } = useUiLanguage()
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({})
  const previousSelection = useRef<{ style: typeof style; chatId?: string }>(undefined)
  const assistant = builtInAgent(snapshot, t('小助手', 'Assistant'))
  const groups = new Map<string, { name: string; items: Conversation[]; agent?: AgentIdentity }>()
  function add(key: string, name: string, chat: Conversation, agent?: AgentIdentity) {
    if (!groups.has(key)) groups.set(key, { name, items: [], agent })
    groups.get(key)!.items.push(chat)
  }
  const actor = snapshot.account.current?.id
  for (const chat of chats) {
    if (style === 'agents') {
      const agent = chat.agent ? agents.get(chat.agent.id) ?? chat.agent : assistant
      add(chat.agent?.id ?? 'assistant', agent.name, chat, agent)
    } else if (style === 'participants') {
      const other = [...new Set([chat.sharing.ownerId, ...chat.sharing.participants].filter(id => id && id !== actor))]
      if (!other.length) add('personal', t('个人会话', 'Personal conversations'), chat)
      for (const id of other) add(id, snapshot.workspace.members.find(member => member.id === id)?.name ?? t('成员不可用', 'Member unavailable'), chat)
    }
  }
  const selectedKeys = [...groups].filter(([, group]) => group.items.some(item => item.id === selected)).map(([id]) => `${style}:${id}`)
  useEffect(() => {
    const previous = previousSelection.current
    if (previous?.style === style && previous.chatId === selected) return
    previousSelection.current = { style, chatId: selected }
    if (selectedKeys.length) setOpenGroups(current => ({ ...current, ...Object.fromEntries(selectedKeys.map(id => [id, true])) }))
  }, [selected, style])
  if (!chats.length) return <p className="history-empty">{t('暂无会话', 'No conversations yet')}</p>
  const active = activeConversationIds(snapshot)
  const list = (items: Conversation[]) => <ConversationList chats={items} selected={selected} active={active} onSelect={onSelect}
    layout={style === 'recent' ? 'recent' : 'grouped'} assistant={assistant} agents={agents} />
  if (style === 'recent') return list(chats)
  return <div className="conversation-directory-groups">{[...groups].map(([id, group], index) => {
    const key = `${style}:${id}`
    const expanded = openGroups[key] ?? (group.items.some(item => item.id === selected) || index === 0)
    return <section key={key} className="conversation-directory-group"><Button type="button" variant="ghost" className="conversation-directory-group-toggle" aria-expanded={expanded} onClick={() => setOpenGroups(current => ({ ...current, [key]: !expanded }))}>
      {group.agent ? <AgentIcon agent={group.agent} size={13} /> : <UserRound size={15} aria-hidden="true" />}
      <span className="conversation-directory-group-name">{group.name}</span>
      <ChevronDown size={12} className={`conversation-directory-chevron${expanded ? '' : ' conversation-directory-closed'}`} aria-hidden="true" /></Button>
      {expanded && list(group.items)}
    </section>
  })}</div>
}

const ReplyMarkdown = lazy(() => import('./ReplyMarkdown'))

function TranscriptTurn({ turn, chatTurns, agent, runtimeLabel, userAvatar, userActions, onJumpQuote, shareMode, userSelected, onToggleUserSelect, replySelected, onToggleReplySelect, openLink, openTaskLink, copyText, requirement, draftResult, draftRequestContext, handoff, runStatus, taskContext, replyActions, interactions, waiting, downloadCrewFile, downloadConversationFile }: {
  turn: Turn; chatTurns: Turn[]; agent: AgentIdentity; runtimeLabel: string; userAvatar?: React.ReactNode; userActions?: React.ReactNode
  onJumpQuote?: (turnId: string) => void
  shareMode?: boolean; userSelected?: boolean; onToggleUserSelect?: (checked: boolean) => void
  replySelected?: boolean; onToggleReplySelect?: (checked: boolean) => void
  openLink: (href: string) => void; openTaskLink: (href: string) => void
  copyText: (text: string) => Promise<void>
  downloadCrewFile?: (id: string) => void
  downloadConversationFile?: (id: string) => void
  requirement?: string; draftResult?: ReturnType<typeof parseTaskDraftReply>
  draftRequestContext?: React.ReactNode
  handoff?: ReturnType<typeof readCrewHandoffPrompt>
  runStatus?: string
  taskContext?: ReturnType<typeof splitRemoteTaskPrompt>
  replyActions?: React.ReactNode
  interactions?: React.ReactNode
  waiting?: boolean
}) {
  const { t } = useUiLanguage()
  const renderReply = (text: string, streaming = false, copyCode = true) => (
    <div className={copyCode ? 'markdown chat-markdown bui-streaming-markdown' : 'markdown'} data-streaming={streaming || undefined}>
      <Suspense fallback={<span className="chat-plain-reply">{text}</span>}>
        <ReplyMarkdown text={text} copyCode={copyCode} openLink={openLink} openTaskLink={openTaskLink} copyText={copyText} />
      </Suspense>
    </div>
  )

  const userBlock = (
    <div className="user-message-block">
      <div className="user-message-row">
        <div className="user-message">
          {turn.attachments.length > 0 && <div className="sent-attachments">{turn.attachments.map((name, index) => {
            const file = turn.attachmentRefs?.[index - (turn.attachments.length - turn.attachmentRefs.length)]
            return file && downloadConversationFile
              ? <Button key={file.id} type="button" variant="outline" size="sm" onClick={() => downloadConversationFile(file.id)}><Download size={14} aria-hidden="true" />{file.name}</Button>
              : <span key={index}><Image size={15} aria-hidden="true" />{name}</span>
          })}</div>}
          <p>{requirement ?? handoff?.prompt ?? taskContext?.instruction ?? turn.prompt}</p>
          {draftRequestContext}
          {taskContext && <Accordion type="single" collapsible className="product-turn-context"><AccordionItem value="task">
            <AccordionTrigger>本轮任务上下文</AccordionTrigger><AccordionContent><pre>{taskContext.context}</pre></AccordionContent>
          </AccordionItem></Accordion>}
          {handoff && <Accordion type="single" collapsible className="product-turn-context"><AccordionItem value="previous">
            <AccordionTrigger>查看上一环节内容</AccordionTrigger><AccordionContent>
              <strong>原指令</strong><pre>{handoff.instruction}</pre><strong>执行回复</strong><pre>{handoff.output || '没有文本回复。'}</pre>
            </AccordionContent></AccordionItem></Accordion>}
        </div>
        {userAvatar && <span className="user-message-avatar" title={turn.authorName}>{userAvatar}</span>}
      </div>
      {turn.quote && <div className="user-message-quote">
        <Button type="button" variant="ghost" size="sm" className="user-message-quote-button"
          title={`${turn.quote.authorName}: ${turn.quote.text}`}
          onClick={() => onJumpQuote?.(turn.quote!.turnId)}>
          <span className="user-message-quote-label">{turn.quote.authorName}: {turn.quote.text.replace(/\s+/g, ' ').trim()}</span>
          <span className="user-message-quote-bar" aria-hidden="true" />
        </Button>
      </div>}
      {!shareMode && userActions && <div className="user-message-actions">{userActions}</div>}
    </div>
  )

  const effectiveReplyQuotes = previewTurnReplyQuotes(turn, chatTurns, turn.state === 'running')

  const responseBlock = (
    <div className="response">
      <span className="chat-agent-mark"><AgentIcon agent={agent} size={17} /></span>
      <div className="response-body">
        <div className="response-name">
          <strong>{agent.name}</strong>
          {turn.runSource && <small>{turn.runSource.machineName ?? t('本机', 'Desktop')} · {runtimeLabel}</small>}
        </div>
        {effectiveReplyQuotes.length > 0 && <div className="assistant-reply-quotes" aria-label={t('Agent 引用的消息', 'Messages quoted by agent')}>
          {effectiveReplyQuotes.map(item => (
            <Button key={`${item.turnId}:${item.part}`} type="button" variant="ghost" size="sm" className="assistant-reply-quote-button"
              title={`${item.authorName}: ${item.text}`}
              onClick={() => onJumpQuote?.(item.turnId)}>
              <span className="assistant-reply-quote-bar" aria-hidden="true" />
              <span className="assistant-reply-quote-label">
                <strong>{item.authorName}:</strong> {item.text.replace(/\s+/g, ' ').trim()}
              </span>
            </Button>
          ))}
        </div>}
        {turn.crewRelay && <section className="crew-relay" aria-label="小队自动协作">
          <div className="crew-relay-heading">小队自动协作 <span role="status" aria-live="polite" data-feedback="warning">{turn.crewRelay.state === 'running' ? '协作中' : turn.crewRelay.state === 'completed' ? '协作完成' : turn.crewRelay.state === 'stopped' ? '协作已停止' : '协作失败'}</span></div>
          <div className="crew-relay-message"><div className="crew-relay-person"><AgentIcon agent={turn.crewRelay.lead} size={16} /><strong>{turn.crewRelay.lead.name}</strong><small>队长的请求</small></div><p>{turn.crewRelay.request}</p></div>
          <div className="crew-relay-message"><div className="crew-relay-person"><AgentIcon agent={turn.crewRelay.delegate} size={16} /><strong>{turn.crewRelay.delegate.name}</strong><small>协作成员</small></div>
            {turn.crewRelay.reply ? renderReply(turn.crewRelay.reply, false, false)
              : <p className="team-muted">{turn.crewRelay.state === 'running' ? '等待成员回复…' : turn.crewRelay.state === 'failed' ? '成员协作失败。' : turn.crewRelay.state === 'stopped' ? '成员协作已停止。' : '成员未返回文本。'}</p>}
          </div>
        </section>}
        {draftResult && <p className="agent-task-draft-title">{draftResult.title}</p>}
        <CodexTurnFlow turn={turn} runtimeLabel={runtimeLabel} splitReply={!draftResult} renderReply={draftResult ? () => renderReply(draftResult.description) : renderReply} />
        {downloadCrewFile && !!turn.crewArtifacts?.length && <div className="sent-attachments" aria-label={t('小队生成的文件', 'Crew files')}>
          {turn.crewArtifacts.map(file => <Button key={file.id} type="button" variant="outline" size="sm" onClick={() => downloadCrewFile(file.id)}>
            <Download size={14} aria-hidden="true" />{file.name}
          </Button>)}
        </div>}
        {draftResult && <Collapsible className="activity"><CollapsibleTrigger>原始生成结果</CollapsibleTrigger><CollapsibleContent><pre>{turn.reply}</pre></CollapsibleContent></Collapsible>}
        <CodexChangedFiles turn={turn} />
        {interactions}
        <ChatTurnStatus turn={turn} runtimeLabel={runtimeLabel} externalStatus={runStatus} waiting={waiting} />
        {turn.state === 'stopped' && <div className="turn-note"><Square size={14} />已停止</div>}
        {turn.state === 'failed' && <div className="turn-note error" role="alert" data-feedback="error"><CircleAlert size={16} /><span>{turn.error ?? `${runtimeLabel} 运行失败。`}</span></div>}
        {turn.state === 'completed' && !turn.reply && !turn.codexNotices?.length && <div className="turn-note"><CircleCheck size={16} />本轮已完成，Codex 未返回文本。</div>}
        {!shareMode && replyActions && <div className="chat-turn-footer">{replyActions}</div>}
      </div>
    </div>
  )

  return (
    <article className="turn chat-turn">
      {shareMode && onToggleUserSelect ? (
        <div className="share-selectable-row is-user" data-selected={userSelected ? 'true' : 'false'}>
          <label className="share-selectable-check">
            <Checkbox checked={!!userSelected} aria-label={t('勾选此用户消息', 'Select user message')} onCheckedChange={checked => onToggleUserSelect(checked === true)} />
          </label>
          <div className="share-selectable-content">{userBlock}</div>
        </div>
      ) : userBlock}
      {shareMode && onToggleReplySelect ? (
        <div className="share-selectable-row is-assistant" data-selected={replySelected ? 'true' : 'false'}>
          <label className="share-selectable-check">
            <Checkbox checked={!!replySelected} aria-label={t('勾选此回复消息', 'Select assistant reply')} onCheckedChange={checked => onToggleReplySelect(checked === true)} />
          </label>
          <div className="share-selectable-content">{responseBlock}</div>
        </div>
      ) : responseBlock}
    </article>
  )
}

const workspaceLinkUnavailable = '无法打开链接。链接可能已失效，或当前账号没有访问权限。'

function BranchReplyDialog({ api, chat, turn, part, previewText, close, created }: {
  api: AssistantApi; chat: Conversation; turn: Turn; part: 'prompt' | 'reply'; previewText: string; close: () => void; created: (id: string) => void
}) {
  const { t } = useUiLanguage()
  const [requestId] = useState(() => crypto.randomUUID())
  const { pending, error, run } = useWorkspaceAction()
  const isPrompt = part === 'prompt'
  return <Modal title={isPrompt ? t('从此消息创建分支', 'Branch from message') : t('创建会话分支', 'Branch conversation')} onClose={() => { if (!pending) close() }}>
    <form className="team-form" onSubmit={event => {
      event.preventDefault()
      void run(async () => {
        const result = await api.workspaceCommand({
          type: 'chat.branch',
          id: chat.id,
          turnId: turn.id,
          ...(isPrompt ? { part: 'prompt' as const } : {}),
          requestId,
        })
        if (!result.id) throw new Error(t('没有收到分支会话。', 'The branch was not returned.'))
        created(result.id)
      })
    }}>
      <p className="team-muted">{isPrompt
        ? t('此消息之前的已完成历史（含思维链与工具调用）将带入一个新的私有会话，这条消息会预填到输入框供修改或重新发送，首次运行使用只读的临时工作目录。', 'Completed history before this message (including reasoning and tool calls) will be carried into a new private conversation, with this message prefilled in the composer. Its first run uses a read-only temporary workspace.')
        : t('截至这条回复的已完成历史（含思维链与工具调用）将带入一个新的私有会话，首次运行使用只读的临时工作目录。', 'Completed history through this reply (including reasoning and tool calls) will be carried into a new private conversation. Its first run uses a read-only temporary workspace.')}</p>
      <blockquote className="conversation-reply-preview" aria-label={isPrompt ? t('分支起点消息', 'Message at branch point') : t('分支起点回复', 'Reply at branch point')}>{previewText}</blockquote>
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="team-actions">
        <Button type="button" variant="outline" disabled={pending} onClick={close}>{t('取消', 'Cancel')}</Button>
        <Button type="submit" variant="primary" disabled={pending}>{pending ? t('正在创建…', 'Creating…') : t('创建分支', 'Create branch')}</Button>
      </div>
    </form>
  </Modal>
}

export function App() {
  return <WorkspaceConnectionPicker api={window.assistant}><ConnectedApp api={getAssistantApi()} /></WorkspaceConnectionPicker>
}

function ConnectedApp({ api }: { api?: AssistantApi }) {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const machineDaemon = useMachineDaemonState(api)
  const { refresh: refreshMachineDaemon, daemon } = machineDaemon
  const [machineStartup, setMachineStartup] = useState(true)
  const machineSettings = useMachineSettingsData(api)
  const [failure, setFailure] = useState('')
  const [workspaceLink, setWorkspaceLink] = useState<WorkspaceDeepLink>()
  const [documentDraftId, setDocumentDraftId] = useState<string>()
  const [discardDraftForLink, setDiscardDraftForLink] = useState<WorkspaceDeepLink>()
  const [verifiedAlias, setVerifiedAlias] = useState<{ link: OrganizationDeepLink; accountId: string; server?: string }>()
  const [invitationLink, setInvitationLink] = useState<InvitationLink>()
  const [workspaceLinkError, setWorkspaceLinkError] = useState('')
  const [switchingLink, setSwitchingLink] = useState(false)
  const [networkProxyOpen, setNetworkProxyOpen] = useState(false)
  const [connectionPickerOpen, setConnectionPickerOpen] = useState(false)
  const desktop = window.assistant
  const canSwitchConnection = !!(desktop?.workspaceConnections && desktop.selectWorkspaceConnection)
  const openWorkspaceConnections = canSwitchConnection ? () => setConnectionPickerOpen(true) : undefined
  const accountId = snapshot?.account.current?.id
  const teamMachines = !!snapshot && hasTeamMachineConnection(snapshot)
  const ownedMachineIds = snapshot?.workspace.machines?.filter(machine => machine.ownerId === accountId).map(machine => machine.id).sort().join(',')
  const localPresence = snapshot?.workspace.machines?.find(machine => machine.id === daemon?.machineId && machine.ownerId === accountId)
  const localPresenceConfirmed = localPresence?.status === 'online' && localPresence.lastSeenAt >= (daemon?.startedAt ?? 0)
  useEffect(() => {
    if (teamMachines && accountId) void refreshMachineDaemon()
  }, [teamMachines, accountId, ownedMachineIds, refreshMachineDaemon])
  useEffect(() => {
    const timeout = window.setTimeout(() => setMachineStartup(false), 30_000)
    return () => window.clearTimeout(timeout)
  }, [])
  useEffect(() => {
    if (daemon?.status === 'online' && localPresenceConfirmed) setMachineStartup(false)
  }, [daemon?.status, localPresenceConfirmed])
  const server = snapshot?.account.server
  const foreignInvitation = canSwitchConnection && invitationLink?.server && invitationLink.server !== server ? invitationLink : undefined
  const selectedOrganizationId = snapshot?.workspace.organizationId
  const selectedOrganizationRef = useRef(selectedOrganizationId)
  selectedOrganizationRef.current = selectedOrganizationId
  const queueWorkspaceLink = useCallback((link: WorkspaceDeepLink | undefined) => {
    setWorkspaceLinkError('')
    setDiscardDraftForLink(undefined)
    const organizationId = selectedOrganizationRef.current
    setWorkspaceLink(link && 'documentId' in link && !link.organizationId && organizationId ? { ...link, organizationId } : link)
  }, [])
  const alias = workspaceLink && 'kind' in workspaceLink && workspaceLink.slug ? workspaceLink : undefined
  const documentLink = workspaceLink && 'documentId' in workspaceLink ? workspaceLink : undefined
  const legacyDocumentLink = documentLink && !documentLink.organizationId ? documentLink : undefined
  const documentDraftConflict = documentLink && documentDraftId && documentLink !== discardDraftForLink &&
    (documentLink.documentId !== documentDraftId || documentLink.organizationId !== selectedOrganizationId) ? documentLink : undefined
  const openableLink = legacyDocumentLink || documentDraftConflict || (alias && (verifiedAlias?.link !== alias || verifiedAlias.accountId !== accountId || verifiedAlias.server !== server)) ? undefined : workspaceLink
  const openableLinkRef = useRef(openableLink)
  useLayoutEffect(() => { openableLinkRef.current = openableLink }, [openableLink])
  useEffect(() => {
    if (api && snapshot && !snapshot.account.current) void api.setWindowTheme('light').catch(() => undefined)
  }, [api, !!snapshot?.account.current, !!snapshot])

  useEffect(() => {
    if (!api) return
    let mounted = true
    const receive = (value: Snapshot) => {
      if (mounted) setSnapshot(prior => !prior || value.revision >= prior.revision ? value : prior)
    }
    const unsubscribe = api.onSnapshot(receive)
    void api.snapshot().then(receive).catch(error => { if (mounted) setFailure(formatError(error)) })
    return () => { mounted = false; unsubscribe() }
  }, [api])

  useEffect(() => api?.onWorkspaceDeepLink?.(link => {
    if ('inviteCode' in link) setInvitationLink(link)
    else queueWorkspaceLink(link)
  }), [api, queueWorkspaceLink])
  useEffect(() => {
    if (!legacyDocumentLink || !accountId) return
    setWorkspaceLink(current => current !== legacyDocumentLink ? current : selectedOrganizationId ? { ...legacyDocumentLink, organizationId: selectedOrganizationId } : undefined)
    if (!selectedOrganizationId) setWorkspaceLinkError(workspaceLinkUnavailable)
  }, [legacyDocumentLink, accountId, selectedOrganizationId])
  useEffect(() => {
    if (!alias || !accountId) return
    let active = true
    const verify = async () => {
      try {
        const fresh = await api?.refreshWorkspace?.(true)
        if (!active) return
        if (!fresh || fresh.account.current?.id !== accountId || fresh.account.server !== server ||
            !organizationDeepLinkAllowed(alias, fresh.workspace.organizations, server)) throw new Error(workspaceLinkUnavailable)
        setSnapshot(prior => !prior || fresh.revision >= prior.revision ? fresh : prior)
        setVerifiedAlias({ link: alias, accountId, server })
      } catch {
        if (!active) return
        setWorkspaceLinkError(workspaceLinkUnavailable)
        setWorkspaceLink(link => link === alias ? undefined : link)
      }
    }
    void verify()
    return () => { active = false }
  }, [api, alias, accountId, server])
  useEffect(() => {
    if (!api || !snapshot?.account.current || !openableLink) return
    const key = openableLink.organizationId
    if (!key) return
    const available = 'kind' in openableLink ? organizationDeepLinkAllowed(openableLink, snapshot.workspace.organizations, snapshot.account.server)
      : snapshot.workspace.organizations.some(org => org.id === key)
    if (!available) {
      setWorkspaceLinkError(workspaceLinkUnavailable)
      setWorkspaceLink(undefined)
      return
    }
    if (snapshot.workspace.organizationId === key) return
    if (switchingLink) return
    setSwitchingLink(true)
    const select = async () => {
      if ('documentId' in openableLink && !await api.canOpenDocumentLink(key, openableLink.documentId)) throw new Error(workspaceLinkUnavailable)
      if (openableLinkRef.current !== openableLink) return
      await api.selectOrganization(key)
      const value = await api.snapshot()
      setSnapshot(prior => !prior || value.revision >= prior.revision ? value : prior)
      if (value.workspace.organizationId !== key) throw new Error('unavailable')
    }
    void select().catch(() => {
      if (openableLinkRef.current !== openableLink) return
      setWorkspaceLinkError(workspaceLinkUnavailable)
      setWorkspaceLink(link => link === openableLink ? undefined : link)
    }).finally(() => setSwitchingLink(false))
  }, [api, snapshot, openableLink, switchingLink])

  if (!api) return <div className="standalone-message">
    <div className="standalone-card">
      <div className="standalone-logo"><CrewMeshLogo size={54} /></div>
      <strong className="standalone-brand">CrewMesh</strong>
      <p className="standalone-status">请在 CrewMesh 桌面端打开。</p>
    </div>
  </div>
  if (!snapshot) return failure
    ? <div className="standalone-message"><p className="standalone-status error" role="alert" data-feedback="error">{failure}</p></div>
    : <LoadingSkeleton variant="workspace" />
  const connectionDialog = (connectionPickerOpen || foreignInvitation) && <WorkspaceConnectionPicker
    api={desktop} invitation={foreignInvitation} documentDraft={!!documentDraftId} close={() => {
      setConnectionPickerOpen(false)
      if (foreignInvitation) setInvitationLink(undefined)
    }} />
  if (!snapshot.account.current) return <div className="account-landing">
    <header className="auth-titlebar">
      <CrewMeshLogo size={24} />
      <span className="auth-brand-name">CrewMesh</span>
    </header>
    <section className="auth-card">
      <Suspense fallback={<LoadingSkeleton variant="editor" />}><AccountForm
        api={api}
        snapshot={snapshot}
        variant="landing"
        invitationNotice={!!(invitationLink && !foreignInvitation)}
      /></Suspense>
      <footer className="auth-footer">
        {openWorkspaceConnections && (
          <Button type="button" variant="ghost" size="sm" className="auth-footer-action" onClick={openWorkspaceConnections}>
            <ArrowLeftRight size={14} aria-hidden="true" />
            <span>切换工作区</span>
          </Button>
        )}
        {openWorkspaceConnections && <span className="auth-footer-sep" aria-hidden="true" />}
        <Button type="button" variant="ghost" size="sm" className="auth-footer-action" onClick={() => setNetworkProxyOpen(true)}>
          <SlidersHorizontal size={14} aria-hidden="true" />
          <span>网络代理</span>
        </Button>
      </footer>
    </section>
    {networkProxyOpen && <MachineSettingsDataContext.Provider value={machineSettings}>
      <NetworkProxyDialog api={api} close={() => setNetworkProxyOpen(false)} />
    </MachineSettingsDataContext.Provider>}
    {connectionDialog}
    <DesktopUpdateNotice api={api} />
  </div>
  return <UiLanguageProvider language={readUiLanguage(snapshot.account.current.uiLanguage)}>
    <MachineDaemonContext.Provider value={machineDaemon}>
      <MachineSettingsDataContext.Provider value={machineSettings}>
        <WorkspaceApp key={`${snapshot.account.current.id}:${snapshot.workspace.organizationId ?? ''}`} api={api} snapshot={snapshot} machineStartup={machineStartup} workspaceLink={openableLink}
          workspaceLinkError={workspaceLinkError} openWorkspaceLink={queueWorkspaceLink} onDocumentDraftChange={setDocumentDraftId}
          invitationLink={foreignInvitation ? undefined : invitationLink} clearInvitationLink={() => setInvitationLink(undefined)} openWorkspaceConnections={openWorkspaceConnections} />
      </MachineSettingsDataContext.Provider>
    </MachineDaemonContext.Provider>
    {connectionDialog}
    <DesktopUpdateNotice api={api} />
    {documentDraftConflict && <Modal title="打开文档链接" onClose={() => queueWorkspaceLink(undefined)}>
      <div className="team-form">
        <p>当前文档有未保存的修改。放弃修改并打开链接？</p>
        <div className="team-actions">
          <Button type="button" variant="outline" data-initial-focus onClick={() => queueWorkspaceLink(undefined)}>继续编辑</Button>
          <Button type="button" variant="destructive" onClick={() => setDiscardDraftForLink(documentDraftConflict)}>放弃修改并打开</Button>
        </div>
      </div>
    </Modal>}
  </UiLanguageProvider>
}

function useExecutionMachineStatus(snapshot: Snapshot, target: { id: string; name: string; available: boolean } | undefined, needsTarget: boolean, startingUp: boolean): ExecutionMachineStatus | undefined {
  const { t } = useUiLanguage()
  const { api, daemon, refresh } = useMachineDaemon()
  const machines = snapshot.workspace.machines ?? []
  const machine = machines.find(item => item.id === target?.id)
  const localMachine = machines.find(item => item.canManage && item.id === daemon?.machineId)
  const waitingForLocalMachine = startingUp && !!api?.machineDaemonStatus && daemon?.available !== false &&
    daemon?.runnerEnabled !== false && daemon?.status !== 'revoked' && !(daemon?.status === 'stopped' && daemon.lastError) &&
    machine?.status !== 'disconnected' && !machine?.outsideAllowedOrganization &&
    (target ? (daemon?.machineId ? daemon.machineId === target.id : !daemon && machine?.canManage) :
      needsTarget && (!daemon || (!!daemon.machineId && localMachine?.status !== 'disconnected' && !localMachine?.outsideAllowedOrganization)))
  const connecting = waitingForLocalMachine || !!machine?.runtimeProbing
  useEffect(() => {
    if (!waitingForLocalMachine || target?.available) return
    void refresh()
    const timer = window.setInterval(() => void refresh(), 2_000)
    return () => window.clearInterval(timer)
  }, [waitingForLocalMachine, target?.available, refresh])
  if (target?.available) return undefined
  if (connecting) return { state: 'connecting', label: t('正在连接执行机器', 'Connecting to the execution machine') }
  if (target) return { state: 'unavailable', label: t(`${target.name} 当前无法接收运行`, `${target.name} cannot accept runs right now`) }
  if (needsTarget) return { state: 'unavailable', label: t('请选择配对机器和 Runtime', 'Choose a paired machine and runtime') }
}

function WorkspaceApp({ api, snapshot, machineStartup, workspaceLink, workspaceLinkError, openWorkspaceLink, onDocumentDraftChange, invitationLink, clearInvitationLink, openWorkspaceConnections }: {
  machineStartup: boolean
  api: AssistantApi; snapshot: Snapshot; workspaceLink?: WorkspaceDeepLink; workspaceLinkError: string
  openWorkspaceLink: (link: WorkspaceDeepLink | undefined) => void
  onDocumentDraftChange: (id: string | undefined) => void
  invitationLink?: InvitationLink; clearInvitationLink: () => void
  openWorkspaceConnections?: () => void
}) {
  const { language, t } = useUiLanguage()
  const inboxItems = useInboxItems(snapshot)
  const [favoriteTriageSpaces, toggleTriageFavorite] = useFavorites(snapshot, 'triage')
  const [favoriteChatAgents, toggleChatAgentFavorite] = useFavorites(snapshot, 'agents')
  const [preferences, setPreferences] = useState(() => getPreferences(snapshot.account))
  const directoryPreferences = useRef(new Map<string, IntegrationDirectoryPreferences>())
  useLayoutEffect(() => {
    const choice = preferences.appearance
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const root = document.documentElement
    const apply = () => {
      const theme = resolveWindowTheme(choice.theme, query.matches)
      const colors = appearanceThemes[theme]
      const accent = appearanceAccents[choice.accent]
      root.dataset.theme = theme
      root.dataset.density = choice.density
      root.toggleAttribute('data-custom-accent', choice.accent !== 'blue')
      for (const name of ['chrome', 'sidebar', 'surface', 'ink'] as const) root.style.setProperty(`--${name}`, colors[name])
      root.style.setProperty('--accent-palette', theme === 'light' ? accent.light : accent.dark)
      void api.setWindowTheme(theme).catch(() => undefined)
    }
    apply()
    if (choice.theme === 'system') query.addEventListener('change', apply)
    return () => {
      query.removeEventListener('change', apply)
      delete root.dataset.theme
      delete root.dataset.density
      root.removeAttribute('data-custom-accent')
      for (const name of ['chrome', 'sidebar', 'surface', 'ink', 'accent-palette']) root.style.removeProperty(`--${name}`)
    }
  }, [api, preferences.appearance])
  const apple = /Mac/.test(navigator.platform)
  const [machineAlias] = useLocalMachineAlias(snapshot)
  const navigation = useWorkspaceNavigation(preferences.start === 'chat'
    ? { area: 'chat', entityId: snapshot.activeId ?? undefined }
    : { area: 'home', page: 'assistant', entityId: snapshot.activeId ?? undefined })
  const { route } = navigation
  const { now: taskTime, counts: triageCounts } = useTriageOverview(snapshot.workspace, route.area === 'home' && route.page === 'tasks')
  const [drawerHost, setDrawerHost] = useState<HTMLElement | null>(null)
  const [taskPreview, setTaskPreview] = useState<{ id: string; commentId?: string }>()
  const previewAction = useWorkspaceAction()
  useLayoutEffect(() => {
    setTaskPreview(undefined)
  }, [route, snapshot.account.current?.id, snapshot.workspace.organizationId])
  const currentRoute = useRef<Route | undefined>(route)
  const chatSettingsReturn = useRef<{ route: Route; accountId?: string; organizationId: string | null }>(undefined)
  useLayoutEffect(() => {
    currentRoute.current = route
    return () => { currentRoute.current = undefined }
  }, [route])
  const area = railAreas.find(item => item.id === route.area)!
  const orderedAreas = preferences.layout === 'chat' ? [railAreas[1], railAreas[0], railAreas[2], railAreas[3]] : railAreas
  const homePage = route.area === 'home' ? homeDestinations.find(item => item.id === route.page)! : assistantPage
  const settingsPage = route.area === 'settings' ? route.page : undefined
  const previousSettingsPage = navigation.previous?.area === 'settings' ? navigation.previous.page : undefined
  const fromJiraImport = (previousSettingsPage === 'transfer' || previousSettingsPage === 'integrations') && navigation.previous?.entityId === 'jira'
  const fromPersonalBindings = previousSettingsPage === 'account-bindings'
  const defaultCategory = settingsPage === 'labels' || settingsPage === 'statuses' ||
    settingsPage === 'relationTypes' || settingsPage === 'fields' ? settingsPage : undefined
  const personalSettings = settingsPage === 'preferences' || settingsPage === 'shortcuts' || settingsPage === 'notifications' ||
    settingsPage === 'getting-started' || settingsPage === 'about' ? settingsPage : undefined
  const pageSpace = 'spaceId' in route ? route.spaceId ?? null : null
  const jiraIntegrationRoute = settingsPage === 'integrations' && !pageSpace && route.entityId === 'jira'
  const [showAllConversations, setShowAllConversations] = useState(false)
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false)
  const directPeerId = route.area === 'chat' ? route.directPeerId : undefined
  const channelId = route.area === 'chat' ? route.channelId : undefined
  const directPeers = snapshot.workspace.directPeers ?? []
  const directPeer = directPeers.find(item => item.id === directPeerId)
  const directThreads = snapshot.workspace.directThreads ?? []
  const directThread = directThreads.find(item => item.otherId === directPeerId)
  const supportsDirect = snapshot.workspace.supportsDirectMessages === true
  const supportsChannels = snapshot.workspace.supportsChannels === true
  const channels = snapshot.workspace.channels ?? []
  const channel = channels.find(item => item.id === channelId)
  const chatListMode = preferences.chatList
  const chatRoute = route.area === 'chat' && !directPeerId && !channelId || route.area === 'home' && route.page === 'assistant' ? route : undefined
  const splitTask = route.area === 'home' && route.page === 'tasks' && route.entityId && (route.conversationId || route.newTaskChat) ? route : undefined
  const splitAutomation = route.area === 'home' && route.page === 'automation' && route.entityId && route.conversationId &&
    snapshot.workspace.operations?.automations.some(rule => rule.id === route.entityId && (!route.spaceId || rule.spaceId === route.spaceId)) &&
    snapshot.workspace.operations.runs.some(run => run.operationId === route.entityId && run.conversationId === route.conversationId) &&
    snapshot.conversations.some(chat => chat.id === route.conversationId) ? route : undefined
  const selection = splitAutomation || route.area !== 'home' || route.page !== 'automation' ? conversationSelection(route) : undefined
  const selected = selection?.id
  const selectedAgentId = selection?.agentId
  const selectedCrewId = selection?.crewId
  const [draft, setDraft] = useState('')
  const [draftRuntime, setDraftRuntime] = useState<RuntimeOptions>()
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [nextTarget, setNextTarget] = useState<{ scope: string; target: ConversationTarget }>()
  const [newChatPickerOpen, setNewChatPickerOpen] = useState(false)
  const [slashMatch, setSlashMatch] = useState<SlashQueryMatch | null>(null)
  const [slashDismissedKey, setSlashDismissedKey] = useState<string>()
  const [slashOrigin, setSlashOrigin] = useState<SlashCommandOrigin | 'all'>('all')
  const [slashActiveIndex, setSlashActiveIndex] = useState(0)
  const [activeSlashCommand, setActiveSlashCommand] = useState<SlashCommandItem | null>(null)
  const [activeSlashArgs, setActiveSlashArgs] = useState<Record<string, string>>({})
  const [missingSlashArg, setMissingSlashArg] = useState<string>()
  const [dynamicSlashCommands, setDynamicSlashCommands] = useState<SlashCommandItem[]>([])
  const [loadingDynamicSlash, setLoadingDynamicSlash] = useState(false)
  const slashFetchNonce = useRef(0)
  const loadedSlashContextKeyRef = useRef<string | null>(null)
  const suppressEnterNewlineRef = useRef(0)
  const slashRecentKey = `crewmesh:slash-recent:${snapshot.account.server ?? 'local'}:${snapshot.account.current?.id ?? ''}`
  const [recentSlashIds, setRecentSlashIds] = useState<string[]>(() => readRecentSlashIds(slashRecentKey))
  useEffect(() => {
    setRecentSlashIds(readRecentSlashIds(slashRecentKey))
  }, [slashRecentKey])
  const [taskReview, setTaskReview] = useState<{ spaceId: string; title: string; description: string; conversationId?: string; manual?: boolean }>()
  const [agentReview, setAgentReview] = useState<{ chatId: string; turnId: string }>()
  const [savingReview, setSavingReview] = useState(false)
  const [modal, setModal] = useState<'runtime-directory' | 'assistant-profile' | 'agent-profile' | 'new-direct-message' | 'new-channel' | 'new-agent-automation' | 'new-member-agent' | 'new-member-crew' | 'network-proxy' | 'search' | 'search-space' | 'search-person' | 'member-profile' | 'document-search' | 'move-task' | 'account' | 'organization' | 'join' | 'space' | 'invite' | 'access' | 'share' | 'document-context' | 'bind-task' | 'forward-conversation' | 'conversation-workspace' | 'conversation-invite' | 'crew-conversation-invite' | 'conversation-transfer' | 'crew-handoff' | null>(null)
  const [runtimeDirectoryEntry, setRuntimeDirectoryEntry] = useState<LocalRuntimeId>()
  const [automationSeed, setAutomationSeed] = useState<{ agentId: string; spaceId: string }>()
  useEffect(() => {
    if (invitationLink) setModal(null)
  }, [invitationLink])
  const teamDialog = invitationLink ? 'join'
    : modal === 'organization' || modal === 'join' || modal === 'space' || modal === 'invite' || modal === 'share' ? modal : undefined
  const [moveCandidate, setMoveCandidate] = useState<string | null>(null)
  const selectedMoveTask = route.area === 'home' && route.page === 'tasks' ? route.entityId ?? null : null
  const [search, setSearch] = useState('')
  const [searchScope, setSearchScope] = useState('')
  const [searchKind, setSearchKind] = useState<GlobalSearchKind | 'all'>('all')
  const [documentSearch, setDocumentSearch] = useState<{ query: string; spaceId?: string }>({ query: '' })
  const [searchSpace, setSearchSpace] = useState<{ command: SpaceSearchCommand; target: string }>()
  const [memberProfileId, setMemberProfileId] = useState('')
  const [searchCreate, setSearchCreate] = useState<{ kind: 'task' | 'epic'; spaceId: string }>()
  const [sending, setSending] = useState(false)
  const [followUpMode, setFollowUpMode] = useState<'queue' | 'steer'>('queue')
  const remoteRequest = useRef<{ key: string; id: string } | undefined>(undefined)
  const remoteTaskRequest = useRef<{ key: string; id: string } | undefined>(undefined)
  const [pendingRunId, setPendingRunId] = useState<string>()
  const waitingForSlot = !!pendingRunId && snapshot.localExecution.queuedRequestIds?.includes(pendingRunId) === true
  const [failure, setFailure] = useState('')
  const [createdSpace, setCreatedSpace] = useState<{ organizationId: string; id: string; name: string }>()
  const [duplicatedAgent, setDuplicatedAgent] = useState<AgentDuplicationReceipt & { organizationId: string; actorId: string }>()
  const [requested, setRequested] = useState<string | null>(null)
  const [follow, setFollow] = useState(true)
  const [replyReceipt, setReplyReceipt] = useState<{ turnId: string; part: 'prompt' | 'reply'; action: 'copy' | 'share' }>()
  const [replyAction, setReplyAction] = useState<{ conversationId: string; turnId: string; part: 'prompt' | 'reply'; action: 'share' | 'branch'; text: string; authorLabel: string }>()
  const [draftQuote, setDraftQuote] = useState<TurnQuote>()
  const [shareSelection, setShareSelection] = useState<{ conversationId: string; keys: string[] }>()
  const [highlightedTurnId, setHighlightedTurnId] = useState<string>()
  const highlightTimer = useRef<number | undefined>(undefined)
  const input = useRef<HTMLTextAreaElement>(null)
  const conversationMenu = useRef<HTMLButtonElement>(null)
  const transcript = useRef<HTMLDivElement>(null)
  const teamChatModeButton = useRef<HTMLButtonElement>(null)

  function navigate(destination: Route, replace = false) {
    preloadRoute(destination)
    if (replace) navigation.replace(destination, route)
    else navigation.push(destination)
    setFailure('')
    setCreatedSpace(undefined)
    setDuplicatedAgent(undefined)
    setModal(null)
    setReplyAction(undefined)
    setShareSelection(undefined)
    setAgentReview(undefined)
  }

  useEffect(() => api.onNotificationOpen(() => {
    navigation.push({ area: 'home', page: 'inbox' })
    setFailure('')
    setDuplicatedAgent(undefined)
    setModal(null)
    setAgentReview(undefined)
  }), [api, navigation.push])

  function savePreference(next: Preferences) {
    try {
      storePreferences(snapshot.account, next)
      setPreferences(next)
      setFailure('')
    } catch { setFailure('无法保存本机偏好。') }
  }

  function changeLayout(layout: Preferences['layout']) {
    savePreference({ ...preferences, layout })
    setLayoutMenuOpen(false)
  }

  function resetComposer() {
    setNextTarget(undefined)
    remoteRequest.current = undefined
    chatSettingsReturn.current = undefined
    setDraft('')
    setDraftQuote(undefined)
    setDraftRuntime(undefined)
    setAttachments([])
    setShareSelection(undefined)
    setSlashMatch(null)
    setSlashDismissedKey(undefined)
    setSlashOrigin('all')
    setSlashActiveIndex(0)
    setActiveSlashCommand(null)
    setActiveSlashArgs({})
    setMissingSlashArg(undefined)
    setFollow(true)
  }

  function quoteMessage(quote: TurnQuote) {
    setDraftQuote(quote)
    requestAnimationFrame(() => input.current?.focus())
  }

  function jumpToTurn(turnId: string) {
    const target = transcript.current?.querySelector<HTMLElement>(`[data-turn-id="${CSS.escape(turnId)}"]`)
    if (!target) return
    setFollow(false)
    setHighlightedTurnId(turnId)
    target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })
    if (highlightTimer.current !== undefined) window.clearTimeout(highlightTimer.current)
    highlightTimer.current = window.setTimeout(() => setHighlightedTurnId(current => current === turnId ? undefined : current), 2200)
  }

  function enterShareMode(conversationId: string, initialKey: string) {
    setShareSelection({ conversationId, keys: [initialKey] })
  }

  function toggleShareKey(conversationId: string, key: string, checked: boolean) {
    setShareSelection(current => {
      if (!current || current.conversationId !== conversationId) return { conversationId, keys: checked ? [key] : [] }
      const next = checked ? [...new Set([...current.keys, key])] : current.keys.filter(item => item !== key)
      return { conversationId, keys: next }
    })
  }

  function insertTaskPlanningPrompt() {
    setDraft(value => [value.trimEnd(), t(taskPlanningPrompt, 'Break this request into actionable tasks and add acceptance criteria for each.\n\nRequest:')].filter(Boolean).join('\n\n').slice(0, 32_000))
    requestAnimationFrame(() => input.current?.focus())
  }

  function selectChat(id: string | null, agentId = '', target: 'home' | 'chat' = 'home', builtInAssistantSpaceId?: string) {
    resetComposer()
    const selection = { entityId: id ?? undefined, agentId: agentId || undefined, builtInAssistantSpaceId: !id && !agentId ? builtInAssistantSpaceId : undefined }
    navigate(target === 'home' ? { area: 'home', page: 'assistant', ...selection } : { area: 'chat', ...selection })
    requestAnimationFrame(() => input.current?.focus())
  }

  function selectListedChat(id: string, target: 'home' | 'chat') {
    if (chatRoute?.area === target && selected === id) {
      input.current?.focus()
      return
    }
    if (!sending || waitingForSlot) selectChat(id, '', target)
  }

  function openConversationReply(id: string, turnId: string) {
    resetComposer()
    navigate({ area: 'chat', entityId: id, turnId })
  }

  function openDirectMessage(peerId: string, restore = false) {
    if (!supportsDirect || sending && !waitingForSlot || !directPeers.some(peer => peer.id === peerId)) return
    if (chatListMode !== 'participants') savePreference({ ...preferences, chatList: 'participants' })
    navigate({ area: 'chat', directPeerId: peerId })
    const thread = directThreads.find(item => item.otherId === peerId)
    if (restore && thread?.hidden) action(api.workspaceCommand({ type: 'direct.setVisibility', id: thread.id, hidden: false }))
  }

  function openChannel(id: string) {
    if (!supportsChannels || sending && !waitingForSlot) return
    if (chatListMode !== 'participants') savePreference({ ...preferences, chatList: 'participants' })
    navigate({ area: 'chat', channelId: id })
  }

  function moveHistory(delta: -1 | 1) {
    const destination = delta < 0 ? navigation.previous : navigation.next
    if (!destination || (sending && !waitingForSlot)) return
    const destinationChat = conversationSelection(destination)
    const restoreDraft = chatSettingsReturn.current
    if (restoreDraft?.route === destination && restoreDraft.accountId === snapshot.account.current?.id && restoreDraft.organizationId === snapshot.workspace.organizationId) {
      chatSettingsReturn.current = undefined
      requestAnimationFrame(() => input.current?.focus())
    } else if (destinationChat?.id !== selected || destinationChat?.agentId !== selectedAgentId || destinationChat?.crewId !== selectedCrewId ||
        (route.area === 'home' && route.newTaskChat && destination.entityId !== route.entityId)) resetComposer()
    setModal(null)
    setReplyAction(undefined)
    setFailure('')
    setDuplicatedAgent(undefined)
    navigation.move(delta)
  }

  function showMoveTask(id: string | null = selectedMoveTask) {
    setMoveCandidate(id)
    setModal('move-task')
  }

  const beginGlobalSearch = useCallback(() => {
    setSearch('')
    setSearchScope('')
    setSearchKind('all')
    setModal('search')
  }, [])

  useEffect(() => {
    function shortcuts(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229 || document.querySelector('dialog:modal')) return
      const chord = pressedChord(event, apple)
      if (chord && sameChord(chord, preferences.shortcuts.search)) {
        event.preventDefault()
        beginGlobalSearch()
      } else if (chord && sameChord(chord, preferences.shortcuts.find)) {
        const search = document.querySelector<HTMLInputElement>('input[data-task-search]')
        if (!search || !search.getClientRects().length) return
        event.preventDefault()
        search.focus()
        search.select()
      } else if (chord && sameChord(chord, preferences.shortcuts.moveTask) && snapshot.workspace.organizationId) {
        event.preventDefault()
        showMoveTask(selectedMoveTask)
      } else if (event.key.toLowerCase() === 'n' && !event.shiftKey && !event.altKey && (apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) {
        event.preventDefault()
        if (!sending && snapshot.workspace.organizationId) {
          if (route.area !== 'home' && route.area !== 'chat') selectChat(null, '', 'home')
          setNewChatPickerOpen(true)
        }
      }
    }
    window.addEventListener('keydown', shortcuts)
    return () => window.removeEventListener('keydown', shortcuts)
  }, [sending, apple, preferences.shortcuts, snapshot.workspace.organizationId, selectedMoveTask, route.area, beginGlobalSearch])

  const chat = snapshot.conversations.find(item => item.id === selected)
  const workStatus = chat?.sharing.workStatus
  const workStatuses = {
    completed: { icon: CircleCheck, label: t('已完成', 'Completed') },
    unfinished: { icon: CircleDashed, label: t('未完成', 'Unfinished') },
    discarded: { icon: CircleX, label: t('已废弃', 'Discarded') },
  }
  const currentWorkStatus = workStatus ? workStatuses[workStatus] : undefined
  const WorkStatusIcon = currentWorkStatus?.icon ?? RefreshCw
  const workStatusLabel = currentWorkStatus
    ? t(`工作状态：${currentWorkStatus.label}`, `Work status: ${currentWorkStatus.label}`)
    : t('工作状态：无状态', 'Work status: No status')
  const revision = snapshot.revision
  const organization = snapshot.workspace.organizations.find(item => item.id === snapshot.workspace.organizationId)
  const channelActor = snapshot.account.current?.id
  const canCreateChannel = supportsChannels && !!channelActor && !!organization && organization.role !== 'guest'
  const integrationDirectoryKey = JSON.stringify([snapshot.account.server, snapshot.account.current?.id, organization?.id, pageSpace])
  const slackNotificationsRoute = settingsPage === 'notifications' && route.entityId === 'slack'
  const showAssistant = !!organization && !!(chatRoute || splitTask || splitAutomation)
  const currentChatId = showAssistant ? chat?.id : undefined
  const replyAnchor = route.area === 'chat' ? route.turnId : undefined
  const activeReply = replyAction?.conversationId === chat?.id
    ? chat?.turns.find(turn => turn.id === replyAction?.turnId && (replyAction.part === 'prompt' ? !!turn.prompt.trim() : turn.state === 'completed' && !!turn.reply.trim()))
    : undefined
  useEffect(() => {
    const log = transcript.current
    if (log && follow) log.scrollTop = log.scrollHeight
  }, [revision, selected, follow, showAssistant])

  useEffect(() => {
    if (!replyAnchor || !showAssistant) return
    const target = transcript.current?.querySelector<HTMLElement>(`[data-turn-id="${CSS.escape(replyAnchor)}"]`)
    if (!target) return
    setFollow(false)
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'center', inline: 'nearest' })
  }, [replyAnchor, chat?.id, showAssistant])

  useEffect(() => {
    const box = input.current
    if (!box) return
    box.style.height = '0px'
    box.style.height = `${Math.min(178, Math.max(chat ? 44 : 70, box.scrollHeight))}px`
  }, [draft, chat?.id, showAssistant])

  function action<T>(result: Promise<T>, onSuccess?: (value: T) => void) {
    setFailure('')
    void result.then(onSuccess).catch(error => setFailure(formatError(error)))
  }

  const chats = [...snapshot.conversations].sort((left, right) => right.updatedAt - left.updatedAt)
  const visibleChats = chats.filter(item => !item.sharing.archived)
  const usableAgents = snapshot.agents.filter(agent => agent.authorization.canStart || agent.authorization.remoteMachine !== undefined)
  const chatAgents = splitTask?.newTaskChat ? usableAgents.filter(agent => agent.authorization.spaceId === splitTask.spaceId &&
    (agent.authorization.canStart || snapshot.workspace.supportsRemoteTaskRuns && !!agent.authorization.remoteMachine)) : usableAgents.filter(agent => agent.authorization.entryControls?.directChat !== false)
  const profile = (splitTask?.newTaskChat ? chatAgents : usableAgents).find(agent => agent.id === selectedAgentId)
  const assistant = builtInAgent(snapshot, t('小助手', 'Assistant'))
  const agentsById = useMemo(() => new Map(snapshot.agents.map(agent => [agent.id, agent])), [snapshot.agents])
  const agent = chat ? (chat.agent ? agentsById.get(chat.agent.id) ?? chat.agent : assistant) : profile ?? assistant
  const pairedCrewId = chat?.sharing.crewId ?? selectedCrewId
  const pairedCrew = pairedCrewId ? snapshot.workspace.operations?.crews.find(item => item.id === pairedCrewId) : undefined
  const pairedCrewConversation = !!chat?.sharing.crewId
  const pairedCrewComposer = !!pairedCrewId
  const composerAgent = pairedCrew ? { ...agent, id: 'crew:' + pairedCrew.id, name: pairedCrew.name } : agent
  const agentDisplayName = pairedCrew?.name ?? agent.name
  const executionAgent = chat ? snapshot.agents.find(item => item.id === chat.agent?.id) : profile
  const configuredRemote = pairedCrewComposer ? undefined : executionAgent?.authorization.remoteMachine
  const remoteRun = chat?.sharing.remoteRun
  const remoteTask = chat?.sharing.remoteTask === true
  const remoteAutomation = chat?.sharing.remoteAutomation === true
  const ordinaryConversation = !!chatRoute && !pairedCrewComposer && !splitTask?.newTaskChat && !chat?.sharing.taskId &&
    !chat?.taskDraft && !chat?.sharing.slackAssistant && !chat?.sharing.channelAgentMention && !remoteTask && !remoteAutomation &&
    !snapshot.workspace.operations?.runs.some(item => item.conversationId === chat?.id)
  const selectableTarget = snapshot.workspace.supportsMachineConversationRuns && ordinaryConversation &&
    (!chat || chat.sharing.canManage) && (!executionAgent || executionAgent.authorization.ownerId === snapshot.account.current?.id && executionAgent.authorization.machineBinding !== 'unbound')
  const targetScope = chat?.id ?? 'new:' + agent.id
  const pairedOnly = !!selectableTarget && snapshot.workspace.requiresPairedConversationRuns === true
  const defaultMachine = pairedConversationTarget(snapshot.workspace.machines ?? [], snapshot.account.current?.id,
    configuredRemote?.id, executionAgent?.runtime.runtimeId ?? snapshot.builtInAssistantRuntime?.runtimeId ?? 'codex', chat?.turns.at(-1)?.runSource)
  const chosenTarget = selectableTarget ? nextTarget?.scope === targetScope ? nextTarget.target : defaultMachine : undefined
  const savedPairedOptions = chosenTarget?.machineId
    ? chat?.turns.findLast(turn => turn.runSource?.machineId === chosenTarget.machineId &&
      turn.runSource?.runtimeId === chosenTarget.runtimeId)?.runSource?.options
    : undefined
  const conversationTarget: ConversationTarget | undefined = chosenTarget && {
    ...chosenTarget, options: ('options' in chosenTarget ? chosenTarget.options : undefined) ?? savedPairedOptions,
  }
  const targetMachine = conversationTarget?.machineId && snapshot.workspace.machines?.find(item => item.id === conversationTarget.machineId)
  const remoteMachine = conversationTarget ? conversationTarget.machineId ? {
    id: conversationTarget.machineId, name: targetMachine ? targetMachine.name : t('配对机器', 'Paired machine'),
    available: !!targetMachine && !targetMachine.runtimeProbing && targetMachine.acceptsRuns === true && targetMachine.runtimes?.includes(conversationTarget.runtimeId) === true,
  } : undefined : configuredRemote && {
    ...configuredRemote,
    available: configuredRemote.available && !snapshot.workspace.machines?.some(item => item.id === configuredRemote.id && item.runtimeProbing),
  }
  const executionStatus = useExecutionMachineStatus(snapshot, remoteMachine, pairedOnly && !conversationTarget, machineStartup)
  const canAttachConversationFiles = ordinaryConversation && snapshot.workspace.supportsConversationAttachments &&
    !!api.chooseConversationAttachments && (!remoteMachine || !!conversationTarget)
  const localImages = attachments.filter(file => !file.conversationUpload)
  const uploadedAttachmentIds = attachments.filter(file => file.conversationUpload).map(file => file.id)
  const taskRemoteTargetId = splitTask?.newTaskChat ? splitTask.taskRemoteTargetId : undefined
  const taskRemoteTargetChanged = !!taskRemoteTargetId && taskRemoteTargetId !== remoteMachine?.id
  const remoteComposer = !!pairedOnly || pairedCrewComposer || !!remoteMachine || remoteTask || !!taskRemoteTargetId
  const remoteOwnerRunning = !!remoteRun && chat?.sharing.ownerId === snapshot.account.current?.id
  const guideDraft = !chat && !selectedAgentId && !pairedCrewComposer && !splitTask?.newTaskChat
  const runtimeDraft = draftRuntime ?? chat?.runtime ?? profile?.runtime ?? (guideDraft ? snapshot.builtInAssistantRuntime ?? builtInAssistantRuntime : defaultRuntimeOptions)
  const activePage = area.id === 'home' ? homePage : area
  const homeAgentResources = route.area === 'home' && (route.page === 'agents' || route.page === 'crews')
  const homeCrewRoute = homeAgentResources && route.page === 'crews'
  const showAgents = !!organization && (homeAgentResources || settingsPage === 'agents' ||
    route.area === 'members' && (route.page === 'agents' || route.page === 'my-agents'))
  const mineAgents = route.area === 'members' && route.page === 'my-agents'
  const canCreateMemberResource = !!organization && organization.role !== 'guest' && snapshot.workspace.spaces.some(space => space.role && space.role !== 'guest' && !space.archived)
  const canInviteOrganizationMember = organization?.role === 'owner' || organization?.role === 'admin'
  const unavailableAgentRoute = showAgents && (pageSpace && !snapshot.workspace.spaces.some(space => space.id === pageSpace && space.role) ? 'space'
    : !homeCrewRoute && route.entityId && !snapshot.agents.some(agent => agent.id === route.entityId && (!pageSpace || agent.authorization.spaceId === pageSpace) &&
      (!mineAgents || agent.authorization.ownerId === snapshot.account.current?.id)) ? 'agent' : undefined)
  const showCrews = !!organization && (settingsPage === 'crews' ||
    route.area === 'members' && (route.page === 'crews' || route.page === 'my-crews'))
  const showMachines = settingsPage === 'runtime' || route.area === 'members' && route.page === 'runtime'
  const PageIcon = activePage.icon
  const sidebarChats = showAllConversations ? visibleChats : visibleChats.slice(0, sidebarConversationLimit)
  const globalSearchIndex = useMemo(() => modal === 'search' ? buildGlobalSearchEntries(snapshot, language, preferences.taskStatusLanguage) : [],
    [snapshot, modal, language, preferences.taskStatusLanguage])
  const allTasks = snapshot.workspace.project?.tasks ?? []
  const previewTask = taskPreview && allTasks.find(task => task.id === taskPreview.id && task.deletedAt === undefined)
  const mutatePreviewTask: ProjectMutation = (command, onSuccess) => {
    void previewAction.run(async () => onSuccess?.(await api.workspaceCommand(command)))
  }

  const workspaceLinkRefresh = useRef<{ link: WorkspaceDeepLink; snapshot: Promise<Snapshot> } | undefined>(undefined)
  useEffect(() => {
    if (workspaceLinkError) setFailure(workspaceLinkError)
  }, [workspaceLinkError])
  useEffect(() => {
    if (!workspaceLink) { workspaceLinkRefresh.current = undefined; return }
    if (snapshot.workspace.organizationId !== workspaceLink.organizationId || ('kind' in workspaceLink && !organizationDeepLinkAllowed(workspaceLink, snapshot.workspace.organizations, snapshot.account.server))) return
    const project = snapshot.workspace.project
    const task = 'taskId' in workspaceLink ? project?.tasks.find(item => item.id === workspaceLink.taskId && !item.archived) : undefined
    const iteration = 'iterationId' in workspaceLink ? project?.iterations.find(item => item.id === workspaceLink.iterationId) : undefined
    const epic = 'epicId' in workspaceLink ? project?.epics.find(item => item.id === workspaceLink.epicId) : undefined
    const epicSpaceId = epic && [epic.spaceId, ...epic.additionalSpaceIds].find(id => snapshot.workspace.spaces.some(space => space.id === id && space.role && !space.archived))
    const conversation = 'conversationId' in workspaceLink ? snapshot.conversations.find(item => item.id === workspaceLink.conversationId) : undefined
    const conversationTask = conversation?.sharing.taskId ? project?.tasks.find(item => item.id === conversation.sharing.taskId && !item.archived) : undefined
    const target: Route | undefined = 'kind' in workspaceLink && workspaceLink.kind === 'organization' ? { area: 'settings', page: 'organization' } : task ? { area: 'home', page: 'tasks', spaceId: task.spaceId, entityId: task.id, commentId: 'commentId' in workspaceLink ? workspaceLink.commentId : undefined }
      : iteration ? { area: 'home', page: 'tasks', projectPage: 'iterations', spaceId: iteration.spaceId, iterationId: iteration.id }
      : epic && epicSpaceId ? { area: 'home', page: 'tasks', projectPage: 'epics', spaceId: epicSpaceId, epicId: epic.id }
      : conversation && conversationTask ? { area: 'home', page: 'tasks', spaceId: conversationTask.spaceId, entityId: conversationTask.id, conversationId: conversation.id }
      : conversation ? { area: 'chat', entityId: conversation.id } : undefined
    const finish = (destination?: Route) => {
      if (destination) {
        navigation.push(destination)
        setFailure('')
        setModal(null)
      } else setFailure('无法打开链接。该内容可能已删除，或当前账号没有访问权限。')
      openWorkspaceLink(undefined)
    }
    const documentLink = 'documentId' in workspaceLink ? workspaceLink : undefined
    const taskLink = 'taskId' in workspaceLink ? workspaceLink : undefined
    if (target || (!taskLink && !documentLink) || !api.refreshWorkspace) { finish(target); return }

    // A document link is resolved against the current authorized index before entering its library.
    if (workspaceLinkRefresh.current?.link !== workspaceLink) workspaceLinkRefresh.current = { link: workspaceLink, snapshot: api.refreshWorkspace(!!documentLink) }
    let active = true
    void workspaceLinkRefresh.current.snapshot.then(latest => {
      if (!active) return
      if (latest.account.current?.id !== snapshot.account.current?.id || latest.account.server !== snapshot.account.server ||
        latest.workspace.organizationId !== workspaceLink.organizationId) { finish(); return }
      if (documentLink) {
        const document = latest.workspace.documents?.find(item => item.id === documentLink.documentId)
        finish(document ? { area: 'home', page: 'documents', spaceId: document.spaceId, entityId: document.id } : undefined)
        return
      }
      const currentTask = latest.workspace.project?.tasks.find(item => item.id === taskLink?.taskId && !item.archived)
      finish(currentTask ? { area: 'home', page: 'tasks', spaceId: currentTask.spaceId, entityId: currentTask.id, commentId: taskLink?.commentId } : undefined)
    }, () => { if (active) finish() })
    return () => { active = false }
  }, [api, workspaceLink, snapshot.account.current?.id, snapshot.account.server, snapshot.workspace.organizationId, snapshot.workspace.organizations, snapshot.workspace.project, snapshot.workspace.spaces, snapshot.conversations, navigation.push, openWorkspaceLink])
  const documents = snapshot.workspace.documents ?? []
  const searchSpaces = globalSearchSpaces(snapshot)
  const searchLink = modal === 'search' ? resolveGlobalSearchLink(search) : undefined
  const searchTargets = modal === 'search-space' && searchSpace ? searchCommandSpaces(snapshot, searchSpace.command) : []
  const viewingMemberProfile = modal === 'search-person' || modal === 'member-profile'
  const memberProfile = viewingMemberProfile ? snapshot.workspace.members.find(item => item.id === memberProfileId) : undefined
  const searchEntries: GlobalSearchEntry[] = modal === 'search' ? [...globalSearchIndex] : []
  if (modal === 'search' && organization) {
    const addCommand = (id: string, title: string, scopeIds: readonly string[], keywords?: string[]) => {
      searchEntries.push({ id, kind: 'commands', title, scopeIds, keywords })
    }
    const ids = searchSpaces.map(space => space.id)
    const addSpaceCommand = (command: SpaceSearchCommand) => {
      const targets = searchCommandSpaces(snapshot, command)
      if (targets.length) addCommand(command, t(spaceSearchCommands[command], englishSpaceCommands[command]), targets.map(space => space.id))
    }
    addSpaceCommand('create-task')
    addSpaceCommand('create-epic')
    if (organization.role !== 'guest') addCommand('create-space', t('新建空间', 'Create space'), ids)
    for (const command of ['open-space', 'open-iterations', 'open-current-iteration', 'open-upcoming-iteration', 'open-iteration-archive'] as const) addSpaceCommand(command)
    const writable = searchCommandSpaces(snapshot, 'create-task')
    if (writable.length) addCommand('move-task', t('将任务移动到空间', 'Move task to space'), writable.map(space => space.id))
    addCommand('search-documents', t('在文档中搜索', 'Search documents'), ids)
    addCommand('open-share', t('打开会话分享', 'Open shared conversation'), ids)
    if (searchLink) addCommand('workspace-link', searchLink.title, ids, [search])
  }
  const linkedTask = allTasks.find(item => item.id === chat?.sharing.taskId)
  const operations = snapshot.workspace.operations
  const operationRun = operations?.runs.find(run => run.conversationId === chat?.id)
  const automationRule = (remoteAutomation || !!chat?.builtInAssistantSpaceId) && operations?.automations.find(rule => rule.id === operationRun?.operationId)
  const conversationCrew = operationRun && operations?.crews.find(crew => crew.id === operationRun.operationId)
  const previousCrewRun = conversationCrew && operationRun?.from ? operations?.runs.find(run => run.conversationId === operationRun.from) : undefined
  const nextCrewRun = conversationCrew && operations?.runs.find(run => run.operationId === conversationCrew.id && run.from === chat?.id)
  const canHandOff = !!conversationCrew && !!operationRun?.canHandOff && snapshot.agents.some(agent => agent.id !== operationRun.agentId &&
    conversationCrew.agentIds.includes(agent.id) && agent.authorization.spaceId === conversationCrew.spaceId &&
    (pairedCrewConversation ? pairedCrewAgent(snapshot, agent.id) : agent.authorization.canStart) && agent.authorization.entryControls?.crew !== false &&
    (conversationCrew.visibility === 'private' || agent.authorization.visibility === 'public'))
  const taskChatContext = splitTask?.newTaskChat ? allTasks.find(item => item.id === splitTask.entityId && !item.archived) : undefined
  const activeKind = chat ? activeLocalKind(snapshot, chat.id) : undefined
  const activeHere = remoteOwnerRunning || activeKind !== undefined || (!!chat && snapshot.activeId === chat.id)
  const runningHere = remoteOwnerRunning || activeKind === 'turn'
  const stopRunLabel = remoteRun?.state === 'queued' ? t('取消排队', 'Cancel queued run') : t('停止运行', 'Stop run')
  const compactingHere = activeKind === 'compaction'
  const activeChatIds = activeConversationIds(snapshot)
  const busy = snapshot.busy
  const runningElsewhere = !activeHere && ['starting', 'running', 'stopping'].includes(chat?.turns.at(-1)?.state ?? '')
  const taskDraft = chat?.taskDraft
  const taskDraftProject = snapshot.workspace.project
  const returnsToTriage = !!taskDraft && !!taskDraftProject && isTriageEnabled(taskDraftProject, taskDraft.spaceId) &&
    taskDraftProject.configs.find(config => config.spaceId === taskDraft.spaceId)?.statuses.some(status => status.id === taskDraft.attributes.status && status.group === 'triage') === true
  const draftLocked = !!taskDraft && !taskDraft.createdTaskId
  const channelMentionSource = chat?.sharing.channelAgentMention
  const mentionChannel = channelMentionSource && channels.find(item => item.id === channelMentionSource.channelId)
  const canBindConversationTask = !!chat?.sharing.canManage && !chat.sharing.archived && !chat.sharing.slackAssistant && !draftLocked && !remoteTask && !channelMentionSource
  const writableDraftSpace = taskDraft && snapshot.workspace.spaces.find(space => space.id === taskDraft.spaceId && space.role && space.role !== 'guest' && !space.archived)
  const reviewTurn = agentReview?.chatId === chat?.id && agentReview?.turnId === taskDraft?.turnId
    ? chat?.turns.find(turn => turn.id === agentReview?.turnId && turn.state === 'completed')
    : undefined
  const reviewProposal = reviewTurn ? parseTaskDraftReply(reviewTurn.reply) : undefined
  const reviewOriginal = reviewTurn ? readTaskDraftPrompt(reviewTurn.prompt)?.initial : undefined
  const taskFromChatSpaces = chat && !taskDraft && !channelMentionSource && chat.sharing.canManage && !chat.sharing.archived && !chat.sharing.taskId && !activeHere && !runningElsewhere
    ? snapshot.workspace.spaces.filter(space => space.role && space.role !== 'guest' && !space.archived &&
      (!chat.sharing.spaceId || chat.sharing.spaceId === space.id) &&
      chat.sharing.participants.every(id => space.members?.some(member => member.id === id)))
    : []
  const inaccessible = (!!selected && !chat) || (!chat && !!selectedAgentId && !profile) ||
    (!chat && !!selectedCrewId && (!pairedCrew?.pairedLead || !canRunCrew(snapshot, pairedCrew))) || (!!splitTask?.newTaskChat && !taskChatContext)
  const directChatBlocked = !pairedCrewComposer && !splitTask?.newTaskChat && !taskChatContext && !chat?.sharing.taskId && !taskDraft && !operationRun && !channelMentionSource &&
    snapshot.agents.find(item => item.id === (chat ? chat.agent?.id : selectedAgentId))?.authorization.entryControls?.directChat === false
  const readOnly = inaccessible || directChatBlocked || remoteAutomation || (remoteTask && !remoteMachine) || !!chat && !chat.sharing.canSend
  const remoteRunStatus = remoteRun?.state === 'queued' ? '等待配对机器领取…'
    : remoteRun?.state === 'running' ? (pairedCrewConversation ? '小队正在执行…' : remoteMachine ? `正在 ${remoteMachine.name} 运行…` : undefined) : undefined
  const activeAgentId = chat?.agent?.id ?? selectedAgentId
  const unboundChatAgent = snapshot.agents.find(item => item.id === activeAgentId && item.authorization.machineBinding === 'unbound')
  const builtInSpaceId = chat?.builtInAssistantSpaceId ?? (!chat && !profile?.id && !pairedCrewComposer && chatRoute ? chatRoute.builtInAssistantSpaceId : undefined)
  const assistantKnowledgeCount = builtInSpaceId ? snapshot.builtInAssistantKnowledge?.[builtInSpaceId]?.length ?? 0 : 0
  const assistantSpaceWritable = !builtInSpaceId || (snapshot.workspace.supportsBuiltInAssistantSpace === true && !!organization?.role && organization.role !== 'guest' && snapshot.workspace.spaces.some(space => space.id === builtInSpaceId && !!space.role && space.role !== 'guest' && !space.archived))
  const builtInDraftAllowed = !!chat || assistantSpaceWritable
  const assistantDraft = route.area === 'home' && route.page === 'assistant' && !selected && !selectedAgentId && !selectedCrewId
  const chatDestination = route.area === 'chat' ? 'chat' : 'home'
  const ordinaryChatHeader = !!chatRoute && (assistantDraft || chatDestination === 'chat') && !inaccessible && !channelMentionSource && !taskDraft && !operationRun &&
    !chat?.sharing.taskId && !chat?.sharing.remoteAutomation && !chat?.sharing.remoteTask
  const switchableRecentChats = ordinaryChatHeader ? visibleChats.filter(item => (item.agent?.id ?? '') === agent.id && item.builtInAssistantSpaceId === builtInSpaceId &&
    !item.sharing.taskId && !item.taskDraft && !item.sharing.channelAgentMention && !item.sharing.remoteAutomation && !item.sharing.remoteTask &&
    (item.id === chat?.id || item.sharing.ownerId === snapshot.account.current?.id) && !operations?.runs.some(run => run.conversationId === item.id)).slice(0, sidebarConversationLimit) : []
  const currentAgentProfile = agent.id ? snapshot.agents.find(item => item.id === agent.id) : undefined
  const canStartRelatedChat = agent.id ? chatAgents.some(item => item.id === agent.id) : assistantSpaceWritable
  const currentAgentFavorite = favoriteChatAgents.includes(agent.id)
  function startRelatedChat() {
    if (!canStartRelatedChat || sending) return
    if (chat) selectChat(null, agent.id, chatDestination, builtInSpaceId)
    else input.current?.focus()
  }
  const composerRuntime = conversationTarget?.runtimeId ?? chat?.runtime.runtimeId ?? runtimeDraft.runtimeId
  const piMode = composerRuntime === 'pi'
  const ready = snapshot.codex.state === 'ready'
  const { name: chatRuntimeLabel, status: composerStatus } = localRuntime(snapshot, composerRuntime)
  function openLocalRuntimeDirectory(entry?: LocalRuntimeId) { setRuntimeDirectoryEntry(entry); setModal('runtime-directory') }
  const openLocalMachineSettings = () => navigate({ area: 'settings', page: 'runtime', entityId: 'local' })
  const composerRuntimeStatus = composerStatus?.state
  const queuedFollowUps = snapshot.queuedFollowUps?.filter(item => item.conversationId === chat?.id) ?? []
  const codexFollowUp = remoteComposer || conversationTarget || uploadedAttachmentIds.length || !chat ? undefined : snapshot.activeOperations?.find(run => run.conversationId === chat.id)?.codexFollowUp
  const steerAvailable = codexFollowUp === 'steer' && !attachments.length
  const followUpAction = !conversationTarget && !uploadedAttachmentIds.length && (codexFollowUp || queuedFollowUps.length) ? steerAvailable && followUpMode === 'steer' ? 'steer' : 'queue' : undefined
  const canSend = builtInDraftAllowed && !!draft.trim() && !sending && (!activeHere || !!followUpAction) && !runningElsewhere && !readOnly && !taskRemoteTargetChanged && (!piMode || localImages.length === 0) &&
    (remoteComposer ? (pairedCrewComposer || !!remoteMachine?.available) && localImages.length === 0 && (!uploadedAttachmentIds.length || !!conversationTarget) : followUpAction === 'steer' || canQueueLocalRun(snapshot) && composerRuntimeStatus !== 'checking')
  const writableTaskSpaces = useMemo(
    () => snapshot.workspace.spaces.filter(space => !!space.role && space.role !== 'guest' && !space.archived),
    [snapshot.workspace.spaces],
  )
  const epicCommandSpaces = useMemo(
    () => searchCommandSpaces(snapshot, 'create-epic'),
    [snapshot],
  )
  const branchWorkspace = Boolean(chat?.sharing.independentBranch && !chat.cwd)
  const canCompactNow = Boolean(
    chat && chat.cwd && composerRuntime === 'codex' && chat.canCompact &&
    snapshot.codex.state === 'ready' && snapshot.activeId === null && !remoteComposer,
  )
  const slashCommands = useMemo<SlashCommandItem[]>(() => {
    const items: SlashCommandItem[] = []
    if (canStartRelatedChat) {
      items.push({
        id: 'session:clear',
        name: 'clear',
        aliases: ['new'],
        description: t('清空当前上下文并开启同一 Agent 的新会话', 'Clear context and start a new conversation with this agent'),
        origin: 'session',
        originLabel: t('会话', 'Session'),
        group: 'session',
        mode: 'action',
        icon: 'clear',
        keywords: ['清空', '新会话', '重置', 'reset'],
        execution: { kind: 'host-action', actionId: 'clear' },
      })
    }
    if (canCompactNow) {
      items.push({
        id: 'session:compact',
        name: 'compact',
        description: t('压缩当前会话历史以释放上下文窗口', 'Compact conversation history to free context space'),
        origin: 'session',
        originLabel: t('会话', 'Session'),
        group: 'session',
        mode: 'action',
        icon: 'compact',
        keywords: ['压缩', '上下文', 'summarize'],
        execution: { kind: 'host-action', actionId: 'compact' },
      })
    }
    if (canBindConversationTask) {
      items.push({
        id: 'session:bind-task',
        name: 'bind-task',
        description: t('将当前会话关联到已有任务', 'Link this conversation to an existing task'),
        origin: 'session',
        originLabel: t('会话', 'Session'),
        group: 'session',
        mode: 'action',
        icon: 'bind-task',
        keywords: ['关联任务', '绑定任务', 'link'],
        execution: { kind: 'host-action', actionId: 'bind-task' },
      })
    }
    if (chat && taskFromChatSpaces.length > 0) {
      items.push({
        id: 'session:to-task',
        name: 'to-task',
        description: t('将当前对话转为空间任务', 'Convert this conversation into a task'),
        origin: 'session',
        originLabel: t('会话', 'Session'),
        group: 'session',
        mode: 'action',
        icon: 'to-task',
        keywords: ['转为任务', '生成任务'],
        execution: { kind: 'host-action', actionId: 'to-task' },
      })
    }
    if (!chat && ordinaryChatHeader) {
      items.push({
        id: 'session:task-draft',
        name: 'task-draft',
        description: t('插入任务拆解与验收标准提示词', 'Insert a task breakdown prompt template'),
        origin: 'session',
        originLabel: t('会话', 'Session'),
        group: 'session',
        mode: 'action',
        icon: 'task-draft',
        keywords: ['任务拆解', '提示词', 'plan'],
        execution: { kind: 'host-action', actionId: 'task-draft' },
      })
    }
    if (chat && chat.turns.length > 0) {
      items.push({
        id: 'session:export',
        name: 'export',
        description: t('导出当前会话记录为 JSON 文件', 'Export this conversation as JSON'),
        origin: 'session',
        originLabel: t('会话', 'Session'),
        group: 'session',
        mode: 'action',
        icon: 'export',
        keywords: ['导出', '下载', 'json'],
        execution: { kind: 'host-action', actionId: 'export' },
      })
    }
    if (chat && chat.sharing.canManage && !builtInSpaceId) {
      items.push({
        id: 'session:share',
        name: 'share',
        description: t('管理当前会话的访问权限与分享', 'Manage conversation permissions and sharing'),
        origin: 'session',
        originLabel: t('会话', 'Session'),
        group: 'session',
        mode: 'action',
        icon: 'share',
        keywords: ['分享', '权限', '共享'],
        execution: { kind: 'host-action', actionId: 'share' },
      })
    }
    if (chat?.cwd) {
      items.push({
        id: 'session:copy-cwd',
        name: 'copy-cwd',
        description: t('复制当前会话的工作目录路径', 'Copy this conversation’s working directory path'),
        origin: 'session',
        originLabel: t('会话', 'Session'),
        group: 'session',
        mode: 'action',
        icon: 'copy',
        keywords: ['复制路径', '工作目录', 'path'],
        execution: { kind: 'host-action', actionId: 'copy-cwd' },
      })
    }

    if (writableTaskSpaces.length > 0) {
      items.push({
        id: 'workspace:task',
        name: 'task',
        aliases: ['new-task'],
        description: t('在空间中创建新任务', 'Create a new task in a space'),
        argumentHint: t('[任务标题]', '[task title]'),
        origin: 'crewmesh',
        originLabel: 'CrewMesh',
        group: 'workspace',
        mode: 'chip',
        icon: 'task',
        keywords: ['创建任务', '新建任务', '任务', 'todo'],
        execution: { kind: 'host-action', actionId: 'create-task' },
      })
    }
    if (canCreateMemberResource) {
      items.push({
        id: 'workspace:agent',
        name: 'agent',
        aliases: ['new-agent'],
        description: t('创建新的自定义 Agent', 'Create a new custom agent'),
        origin: 'crewmesh',
        originLabel: 'CrewMesh',
        group: 'workspace',
        mode: 'action',
        icon: 'agent',
        keywords: ['创建agent', '新建agent', '智能体'],
        execution: { kind: 'host-action', actionId: 'create-agent' },
      })
      items.push({
        id: 'workspace:crew',
        name: 'crew',
        aliases: ['new-crew'],
        description: t('创建新的协作小队', 'Create a new crew'),
        origin: 'crewmesh',
        originLabel: 'CrewMesh',
        group: 'workspace',
        mode: 'action',
        icon: 'crew',
        keywords: ['创建小队', '新建小队', '小队', '团队'],
        execution: { kind: 'host-action', actionId: 'create-crew' },
      })
    }
    if (organization) {
      items.push({
        id: 'workspace:space',
        name: 'space',
        aliases: ['new-space'],
        description: t('创建新的协作空间', 'Create a new workspace space'),
        origin: 'crewmesh',
        originLabel: 'CrewMesh',
        group: 'workspace',
        mode: 'action',
        icon: 'space',
        keywords: ['创建空间', '新建空间', '空间'],
        execution: { kind: 'host-action', actionId: 'create-space' },
      })
    }
    if (epicCommandSpaces.length > 0) {
      items.push({
        id: 'workspace:epic',
        name: 'epic',
        aliases: ['new-epic'],
        description: t('在空间中创建新专项', 'Create a new epic'),
        origin: 'crewmesh',
        originLabel: 'CrewMesh',
        group: 'workspace',
        mode: 'action',
        icon: 'epic',
        keywords: ['创建专项', '新建专项', '专项'],
        execution: { kind: 'host-action', actionId: 'create-epic' },
      })
    }
    items.push({
      id: 'workspace:doc',
      name: 'doc',
      aliases: ['context'],
      description: t('从文档库选择并引用文档内容', 'Attach a document from the library as context'),
      origin: 'crewmesh',
      originLabel: 'CrewMesh',
      group: 'workspace',
      mode: 'action',
      icon: 'doc',
      keywords: ['文档', '引用文档', '知识库'],
      execution: { kind: 'host-action', actionId: 'doc-context' },
    })
    if (chat?.sharing.canInvite || canInviteOrganizationMember) {
      items.push({
        id: 'workspace:invite',
        name: 'invite',
        description: chat?.sharing.canInvite
          ? t('邀请成员加入当前会话', 'Invite members to this conversation')
          : t('邀请新成员加入组织', 'Invite members to this organization'),
        origin: 'crewmesh',
        originLabel: 'CrewMesh',
        group: 'workspace',
        mode: 'action',
        icon: 'invite',
        keywords: ['邀请', '成员'],
        execution: { kind: 'host-action', actionId: 'invite' },
      })
    }
    if (supportsDirect) {
      items.push({
        id: 'workspace:dm',
        name: 'dm',
        description: t('发起新的成员私信', 'Start a direct message'),
        origin: 'crewmesh',
        originLabel: 'CrewMesh',
        group: 'workspace',
        mode: 'action',
        icon: 'dm',
        keywords: ['私信', '消息', '聊天'],
        execution: { kind: 'host-action', actionId: 'dm' },
      })
    }
    if (canCreateChannel && channelActor) {
      items.push({
        id: 'workspace:channel',
        name: 'channel',
        description: t('创建新的协作频道', 'Create a new channel'),
        origin: 'crewmesh',
        originLabel: 'CrewMesh',
        group: 'workspace',
        mode: 'action',
        icon: 'channel',
        keywords: ['频道', '群聊'],
        execution: { kind: 'host-action', actionId: 'channel' },
      })
    }

    if (!remoteComposer) {
      items.push({
        id: 'runtime:model',
        name: 'model',
        description: t('打开模型与思考模式选择器', 'Open the model and reasoning selector'),
        origin: 'crewmesh',
        originLabel: t('快捷控制', 'Control'),
        group: 'runtime',
        mode: 'action',
        icon: 'model',
        keywords: ['模型', '切换模型', '思考强度'],
        execution: { kind: 'host-action', actionId: 'open-model' },
      })
    }
    if (!remoteComposer || selectableTarget) {
      items.push({
        id: 'runtime:runtime',
        name: 'runtime',
        aliases: ['machine'],
        description: t('打开执行机器与 Runtime 选择器', 'Open the machine and runtime selector'),
        origin: 'crewmesh',
        originLabel: t('快捷控制', 'Control'),
        group: 'runtime',
        mode: 'action',
        icon: 'runtime',
        keywords: ['机器', '运行环境', '工具', 'harness'],
        execution: { kind: 'host-action', actionId: 'open-runtime' },
      })
    }
    if (!remoteComposer && !branchWorkspace) {
      items.push({
        id: 'runtime:permissions',
        name: 'permissions',
        aliases: ['access'],
        description: t('打开权限模式菜单', 'Open the permission mode menu'),
        origin: 'crewmesh',
        originLabel: t('快捷控制', 'Control'),
        group: 'runtime',
        mode: 'action',
        icon: 'permissions',
        keywords: ['权限', '审批', '沙箱'],
        execution: { kind: 'host-action', actionId: 'open-permissions' },
      })
    }
    if (!remoteComposer && !chat && !branchWorkspace) {
      items.push({
        id: 'runtime:cwd',
        name: 'cwd',
        aliases: ['dir'],
        description: t('选择本会话的工作目录', 'Choose the working directory for this conversation'),
        origin: 'crewmesh',
        originLabel: t('快捷控制', 'Control'),
        group: 'runtime',
        mode: 'action',
        icon: 'cwd',
        keywords: ['工作目录', '目录', '文件夹', 'folder'],
        execution: { kind: 'host-action', actionId: 'open-cwd' },
      })
    }
    if (currentAgentProfile || (!remoteComposer && !channelMentionSource)) {
      items.push({
        id: 'runtime:settings',
        name: 'settings',
        description: currentAgentProfile
          ? t('打开当前 Agent 设置', 'Open current agent settings')
          : t('打开小助手设置', 'Open assistant settings'),
        origin: 'crewmesh',
        originLabel: t('快捷控制', 'Control'),
        group: 'runtime',
        mode: 'action',
        icon: 'settings',
        keywords: ['设置', '配置'],
        execution: { kind: 'host-action', actionId: 'open-settings' },
      })
    }
    if (organization) {
      items.push({
        id: 'runtime:search',
        name: 'search',
        description: t('打开全局搜索（Ctrl + K）', 'Open global search (Ctrl + K)'),
        argumentHint: t('[关键词]', '[query]'),
        origin: 'crewmesh',
        originLabel: t('快捷控制', 'Control'),
        group: 'runtime',
        mode: 'chip',
        icon: 'search',
        keywords: ['搜索', '全局搜索', '查找'],
        execution: { kind: 'host-action', actionId: 'open-search' },
      })
    }
    items.push({
      id: 'runtime:reply',
      name: 'reply',
      description: t('打开快捷回复列表', 'Open quick replies'),
      origin: 'crewmesh',
      originLabel: t('快捷控制', 'Control'),
      group: 'runtime',
      mode: 'action',
      icon: 'reply',
      keywords: ['快捷回复', '常用语'],
      execution: { kind: 'host-action', actionId: 'open-reply' },
    })

    return dedupeSlashCommands([...items, ...dynamicSlashCommands])
  }, [
    canStartRelatedChat,
    canCompactNow,
    canBindConversationTask,
    chat,
    taskFromChatSpaces.length,
    ordinaryChatHeader,
    builtInSpaceId,
    writableTaskSpaces.length,
    canCreateMemberResource,
    organization,
    epicCommandSpaces.length,
    canInviteOrganizationMember,
    supportsDirect,
    canCreateChannel,
    channelActor,
    remoteComposer,
    selectableTarget,
    branchWorkspace,
    currentAgentProfile,
    channelMentionSource,
    dynamicSlashCommands,
    t,
  ])

  const slashSections = useMemo(
    () => slashMatch ? filterAndGroupSlashCommands(slashCommands, slashMatch.query, slashOrigin, recentSlashIds) : [],
    [slashMatch, slashCommands, slashOrigin, recentSlashIds],
  )
  const flatSlashItems = useMemo(() => slashSections.flatMap(section => section.items), [slashSections])
  const slashMenuOpen = !sending && !readOnly && slashMatch !== null && slashDismissedKey !== `${draft}:${slashMatch.start}`

  const slashQueryContextKey = JSON.stringify([
    snapshot.account.server ?? 'local',
    snapshot.account.current?.id ?? '',
    snapshot.workspace.organizationId ?? '',
    composerRuntime,
    chat?.id ?? '',
    agent.id,
    chat ? '' : (runtimeDraft.workspaceOverride ?? ''),
    chat ? '' : (runtimeDraft.workspaceMode ?? ''),
    chat ? (chat.builtInAssistantSpaceId ?? '') : (builtInSpaceId ?? ''),
    remoteComposer,
    language,
  ])

  const loadDynamicSlashCommands = useCallback((force = false) => {
    if (!api.slashCommands || !organization) return
    if (!force && loadedSlashContextKeyRef.current === slashQueryContextKey) return
    const nonce = ++slashFetchNonce.current
    const targetContextKey = slashQueryContextKey
    if (force || loadedSlashContextKeyRef.current !== targetContextKey) setLoadingDynamicSlash(true)
    void api.slashCommands({
      runtimeId: composerRuntime,
      agentId: agent.id || undefined,
      conversationId: chat?.id ?? null,
      workspaceOverride: chat ? undefined : runtimeDraft.workspaceOverride,
      workspaceMode: chat ? undefined : runtimeDraft.workspaceMode,
      builtInAssistantSpaceId: chat ? chat.builtInAssistantSpaceId : builtInSpaceId,
      isRemote: remoteComposer,
      language,
      force,
    }).then(result => {
      if (slashFetchNonce.current === nonce) {
        loadedSlashContextKeyRef.current = targetContextKey
        setDynamicSlashCommands(Array.isArray(result) ? result : [])
      }
    }).catch(() => {
      if (slashFetchNonce.current === nonce) setDynamicSlashCommands([])
    }).finally(() => {
      if (slashFetchNonce.current === nonce) setLoadingDynamicSlash(false)
    })
  }, [
    api,
    organization,
    slashQueryContextKey,
    composerRuntime,
    agent.id,
    chat,
    runtimeDraft.workspaceOverride,
    runtimeDraft.workspaceMode,
    builtInSpaceId,
    remoteComposer,
    language,
  ])

  useEffect(() => {
    loadedSlashContextKeyRef.current = null
    setDynamicSlashCommands([])
  }, [slashQueryContextKey])

  useEffect(() => {
    if (!slashMenuOpen) return
    loadDynamicSlashCommands(false)
  }, [slashMenuOpen, slashQueryContextKey, loadDynamicSlashCommands])

  useEffect(() => {
    if (slashActiveIndex >= flatSlashItems.length) setSlashActiveIndex(0)
  }, [flatSlashItems.length, slashActiveIndex])

  function syncSlashFromInput(value: string, caret: number | null) {
    if (sending || readOnly || caret === null) {
      setSlashMatch(null)
      return
    }
    const next = detectSlashQuery(value, caret)
    setSlashMatch(next)
    if (!next) {
      setSlashOrigin('all')
      setSlashActiveIndex(0)
    }
  }

  function executeSlashCommand(command: SlashCommandItem, args = '') {
    setRecentSlashIds(recordRecentSlashId(slashRecentKey, command.id))
    if (command.execution.kind !== 'host-action') return
    switch (command.execution.actionId) {
      case 'clear':
        if (chat) startRelatedChat()
        else {
          resetComposer()
          requestAnimationFrame(() => input.current?.focus())
        }
        break
      case 'compact':
        if (chat) action(api.compactConversation(chat.id))
        break
      case 'bind-task':
        setModal('bind-task')
        break
      case 'to-task':
        if (chat && taskFromChatSpaces.length > 0) {
          setFailure('')
          setTaskReview({ spaceId: taskFromChatSpaces[0].id, title: chat.title, description: '', conversationId: chat.id })
        }
        break
      case 'task-draft':
        insertTaskPlanningPrompt()
        break
      case 'export':
        if (chat) exportConversation(chat)
        break
      case 'share':
        setModal('access')
        break
      case 'copy-cwd':
        if (chat?.cwd) action(api.copyText(chat.cwd))
        break
      case 'create-task': {
        const spaceId = builtInSpaceId ?? pageSpace ?? writableTaskSpaces[0]?.id
        if (spaceId) {
          setFailure('')
          setTaskReview({ spaceId, title: args, description: '', manual: true })
        }
        break
      }
      case 'create-agent':
        navigate({ area: 'members', page: 'agents' })
        setModal('new-member-agent')
        break
      case 'create-crew':
        navigate({ area: 'members', page: 'crews' })
        setModal('new-member-crew')
        break
      case 'create-space':
        setModal('space')
        break
      case 'create-epic': {
        const preferred = epicCommandSpaces.find(space => space.id === (builtInSpaceId ?? pageSpace))
        if (preferred || epicCommandSpaces.length === 1) {
          runSpaceSearchCommand('create-epic', preferred?.id ?? epicCommandSpaces[0].id)
        } else if (epicCommandSpaces.length > 1) {
          setSearchSpace({ command: 'create-epic', target: epicCommandSpaces[0].id })
          setModal('search-space')
        }
        break
      }
      case 'doc-context':
        setModal('document-context')
        break
      case 'invite':
        setModal(chat?.sharing.canInvite ? 'conversation-invite' : 'invite')
        break
      case 'dm':
        setModal('new-direct-message')
        break
      case 'channel':
        setModal('new-channel')
        break
      case 'open-model':
        requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.composer-toolbar .model-anchor')?.click())
        break
      case 'open-runtime':
        requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.composer-toolbar .runtime-anchor')?.click())
        break
      case 'open-permissions':
        requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.composer-toolbar .permissions-anchor')?.click())
        break
      case 'open-cwd':
        requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.composer-toolbar .workspace-anchor')?.click())
        break
      case 'open-settings':
        if (currentAgentProfile) setModal('agent-profile')
        else if (agent.id) openLocalMachineSettings()
        else setModal('assistant-profile')
        break
      case 'open-search':
        beginGlobalSearch()
        if (args) setSearch(args)
        break
      case 'open-reply':
        requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.composer-toolbar .product-quick-replies-compact')?.click())
        break
    }
  }

  function selectSlashCommand(item: SlashCommandItem) {
    const match = slashMatch
    let cleaned = draft
    let nextCaret = draft.length
    if (match) {
      const stripped = stripSlashToken(draft, match)
      cleaned = stripped.text
      nextCaret = stripped.caret
    }
    setSlashMatch(null)
    setSlashDismissedKey(undefined)
    setSlashOrigin('all')
    setSlashActiveIndex(0)

    if (item.mode === 'chip') {
      suppressEnterNewlineRef.current = performance.now() + 120
      const nextText = cleaned.replace(/^\s+/, '')
      setDraft(nextText)
      setActiveSlashCommand(item)
      setActiveSlashArgs({})
      setMissingSlashArg(undefined)
      const hasMcpForm = item.execution.kind === 'mcp-prompt' && (item.execution.arguments?.length ?? 0) > 0
      if (!hasMcpForm) {
        requestAnimationFrame(() => {
          const element = input.current
          if (!element) return
          element.focus()
          const pos = Math.min(nextCaret, nextText.length)
          element.setSelectionRange(pos, pos)
        })
      }
      return
    }

    if (item.execution.kind !== 'host-action') {
      suppressEnterNewlineRef.current = performance.now() + 120
      setDraft('')
      setActiveSlashCommand(item)
      requestAnimationFrame(() => input.current?.form?.requestSubmit())
      return
    }

    setDraft(cleaned)
    requestAnimationFrame(() => executeSlashCommand(item, ''))
  }

  const notificationCount = inboxItems.filter(item => item.state === 'active').length

  function showSettings(page: SettingsPage, space: string | null = null, section?: SpaceSection, entityId?: string) {
    navigate({ area: 'settings', page, spaceId: space ?? undefined, section, entityId })
  }

  function chooseLabelScope(spaceId: string | null) {
    if (spaceId) showSettings('spaces', spaceId, 'labels')
    else showSettings('labels')
  }

  function backToIntegrations(detail?: 'slack') {
    const previous = navigation.previous
    if (previous?.area === 'settings' && previous.page === 'integrations' && previous.entityId === detail && !previous.spaceId) moveHistory(-1)
    else showSettings('integrations', null, undefined, detail)
  }

  function openPage(page: HomePage, spaceId: string | null = null) {
    navigate({ area: 'home', page, spaceId: spaceId ?? undefined })
  }

  function switchArea(target: Route['area']) {
    if (target === route.area) return
    const last = navigation.lastInArea(target)
    if (last) { navigate(last); return }
    if (target === 'settings') showSettings('organization')
    else if (target === 'members') navigate({ area: 'members', page: 'agents' })
    else if (target === 'chat') navigate({ area: 'chat', entityId: selected })
    else openPage('assistant')
  }

  function openAgents(spaceId: string | null, id: string | null = null) {
    navigate({ area: 'home', page: 'agents', spaceId: spaceId ?? undefined, entityId: id ?? undefined })
  }

  function selectDirectoryAgent(id: string | null, targetSpace?: string) {
    if (homeAgentResources) openAgents(targetSpace ?? pageSpace, id)
    else if (route.area !== 'chat') navigate({ ...route, spaceId: targetSpace ?? route.spaceId, entityId: id ?? undefined })
  }

  function openDuplicatedAgent(receipt: AgentDuplicationReceipt) {
    const organizationId = snapshot.workspace.organizationId
    const actorId = snapshot.account.current?.id
    if (!organizationId || !actorId || currentRoute.current !== route) return
    if (showAgents) selectDirectoryAgent(receipt.id, pageSpace ? receipt.spaceId : undefined)
    else openAgents(receipt.spaceId, receipt.id)
    setDuplicatedAgent({ ...receipt, organizationId, actorId })
  }

  function openTask(id: string, knownSpaceId?: string, commentId?: string) {
    const spaceId = knownSpaceId ?? allTasks.find(item => item.id === id)?.spaceId
    if (!spaceId) return
    navigate({ area: 'home', page: 'tasks', spaceId, entityId: id, commentId })
  }

  function previewTaskDetails(id: string, _spaceId?: string, commentId?: string) {
    previewAction.clearError()
    setTaskPreview({ id, commentId })
  }

  function openLinkedTask(href: string) {
    const destination = parseWorkspaceDeepLink(href)
    if (destination) { openWorkspaceLink(destination); return }
    const link = parseTaskDeepLink(href)
    const task = link && link.organizationId === snapshot.workspace.organizationId
      ? allTasks.find(item => item.id === link.taskId && !item.archived) : undefined
    if (task) previewTaskDetails(task.id, task.spaceId, link?.commentId)
    else setFailure('任务不可用，或您无权访问该任务。')
  }

  function openDocument(id: string) {
    const document = documents.find(item => item.id === id)
    if (!document) return
    navigate({ area: 'home', page: 'documents', spaceId: document.spaceId, entityId: id })
  }

  function openGlobalSearchLink(value: string): boolean {
    const link = resolveGlobalSearchLink(value)
    if (!link) return false
    setModal(null)
    if ((link.kind === 'conversation' || link.kind === 'workspace' && 'conversationId' in link.target) && sending && !waitingForSlot) {
      setFailure('当前发送结束后即可切换对话。')
    } else if (link.kind === 'workspace') {
      openWorkspaceLink(link.target)
    } else if (link.kind === 'task' && allTasks.some(item => item.id === link.id && !item.archived && item.deletedAt === undefined)) {
      openTask(link.id)
    } else if (link.kind === 'document') {
      openWorkspaceLink({ documentId: link.id })
    } else if (link.kind === 'conversation' && visibleChats.some(item => item.id === link.id)) {
      selectChat(link.id)
    } else {
      setFailure('无法打开链接。该内容可能已删除，或当前账号没有访问权限。')
    }
    return true
  }

  function runSpaceSearchCommand(command: SpaceSearchCommand, id: string) {
    if (!searchCommandSpaces(snapshot, command).some(space => space.id === id)) return
    if (command === 'create-task' || command === 'create-epic') {
      const kind = command === 'create-task' ? 'task' : 'epic'
      setSearchCreate({ kind, spaceId: id })
      navigate({ area: 'home', page: 'tasks', spaceId: id, projectPage: kind === 'epic' ? 'epics' : 'tasks' })
    } else if (command === 'open-space') {
      openPage('tasks', id)
    } else {
      navigate({ area: 'home', page: 'tasks', spaceId: id, projectPage: 'iterations', ...searchIterationTarget(snapshot, id, command) })
    }
  }

  function openDocumentSearch(query: string, spaceId?: string) {
    setDocumentSearch({ query, spaceId })
    setModal('document-search')
  }

  function openGlobalSearchEntry(entry: GlobalSearchEntry, scope?: string) {
    switch (entry.kind) {
      case 'tasks': openTask(entry.id, entry.spaceId); break
      case 'documents': openDocument(entry.id); break
      case 'agents': openAgents(entry.spaceId ?? null, entry.id); break
      case 'spaces': openPage('tasks', entry.id); break
      case 'views': navigate({ area: 'home', page: 'tasks', spaceId: entry.spaceId, projectPage: 'views', viewId: entry.id }); break
      case 'epics': navigate({ area: 'home', page: 'tasks', spaceId: scope && entry.scopeIds?.includes(scope) ? scope : entry.spaceId, projectPage: 'epics', epicId: entry.id }); break
      case 'conversations': {
        if (sending && !waitingForSlot) { setModal(null); setFailure('当前发送结束后即可切换对话。'); break }
        const taskId = snapshot.conversations.find(item => item.id === entry.id)?.sharing.taskId
        const task = taskId ? allTasks.find(item => item.id === taskId && !item.archived && item.deletedAt === undefined) : undefined
        if (task) openTaskConversation(entry.id, task)
        else selectChat(entry.id)
        break
      }
      case 'people': {
        if (supportsDirect && directPeers.some(peer => peer.id === entry.id) && (!sending || waitingForSlot)) openDirectMessage(entry.id, true)
        else { setMemberProfileId(entry.id); setModal('search-person') }
        break
      }
      case 'commands': {
        if (isSpaceSearchCommand(entry.id)) {
          const targets = searchCommandSpaces(snapshot, entry.id)
          const selectedSpace = targets.find(space => space.id === scope)
          if (selectedSpace || targets.length === 1) {
            runSpaceSearchCommand(entry.id, selectedSpace?.id ?? targets[0].id)
          } else if (targets.length) {
            setSearchSpace({ command: entry.id, target: targets.find(space => space.id === pageSpace)?.id ?? targets[0].id })
            setModal('search-space')
          }
        } else if (entry.id === 'create-space') setModal('space')
        else if (entry.id === 'move-task') showMoveTask()
        else if (entry.id === 'search-documents') openDocumentSearch('', scope)
        else if (entry.id === 'open-share') setModal('share')
        else if (entry.id === 'workspace-link') openGlobalSearchLink(search)
        break
      }
    }
  }

  function openTaskConversation(id: string, task?: ProjectTask) {
    const taskRoute = route.area === 'home' && route.page === 'tasks' ? route : undefined
    const taskId = task?.id ?? taskRoute?.entityId
    if (!taskId) { selectChat(id); return }
    const conversation = snapshot.conversations.find(candidate => candidate.id === id)
    if (conversation && conversation.sharing.taskId !== taskId) { selectChat(id); return }
    resetComposer()
    navigate({
      ...taskRoute, area: 'home', page: 'tasks', spaceId: taskRoute?.spaceId ?? task?.spaceId,
      entityId: taskId, commentId: taskRoute?.entityId === taskId ? taskRoute.commentId : undefined, conversationId: id,
      newTaskChat: undefined, agentId: undefined, taskRemoteTargetId: undefined,
    })
  }

  function openNewTaskChat(task: ProjectTask, agentId: string) {
    const taskRoute = route.area === 'home' && route.page === 'tasks' ? route : undefined
    const target = snapshot.agents.find(agent => agent.id === agentId)?.authorization.remoteMachine
    resetComposer()
    navigate({ ...taskRoute, area: 'home', page: 'tasks', spaceId: task.spaceId, entityId: task.id,
      commentId: taskRoute?.entityId === task.id ? taskRoute.commentId : undefined, conversationId: undefined,
      newTaskChat: true, agentId, taskRemoteTargetId: target?.id })
    requestAnimationFrame(() => input.current?.focus())
  }

  function openCrewConversation(id: string, taskId?: string) {
    const task = taskId ? allTasks.find(item => item.id === taskId) : undefined
    if (task) openTaskConversation(id, task)
    else selectChat(id)
  }

  const [approvalSend, setApprovalSend] = useState<SendInput>()
  const approvalResolution = useRef<((approved: boolean) => void) | undefined>(undefined)
  useEffect(() => () => approvalResolution.current?.(false), [])

  function finishFullAccessConfirmation(approved: boolean) {
    const resolve = approvalResolution.current
    approvalResolution.current = undefined
    setApprovalSend(undefined)
    resolve?.(approved)
  }

  async function sendManual(input: SendInput): Promise<string> {
    const captured = structuredClone(input)
    const operation = captured.operation
    if ((captured.conversationId && snapshot.conversations.some(item => item.id === captured.conversationId && item.sharing.crewId)) ||
      (operation?.type === 'crew' && (operation.from
        ? snapshot.conversations.some(item => item.id === operation.from && item.sharing.crewId)
        : snapshot.workspace.operations?.crews.some(crew => crew.id === operation.id && crew.pairedLead)))) {
      return api.send(captured)
    }
    const targetRoute = currentRoute.current
    const accountId = snapshot.account.current?.id
    const organizationId = snapshot.workspace.organizationId
    function selectedRuntime(view: Snapshot) {
      if (captured.conversationId) {
        const conversation = view.conversations.find(item => item.id === captured.conversationId)
        return conversation?.cwd ? conversation.runtime : captured.runtime ?? conversation?.runtime
      }
      return captured.runtime ?? view.agents.find(item => item.id === captured.agentId)?.runtime
    }
    const effective = selectedRuntime(snapshot)
    const confirmPairedFullAccess = captured.conversationTarget?.options?.access === 'full-access'
    const confirmDesktopFullAccess = !captured.conversationTarget?.machineId &&
      (!captured.conversationTarget || captured.conversationTarget.runtimeId === effective?.runtimeId) &&
      effective?.access === 'full-access' && effective.collaborationMode !== 'plan'
    if (confirmPairedFullAccess || confirmDesktopFullAccess) {
      if (approvalResolution.current) throw new Error('已有一项运行等待确认。')
      const approved = await new Promise<boolean>(resolve => {
        approvalResolution.current = resolve
        setApprovalSend(captured)
      })
      if (!approved) throw new Error('已取消运行。')
      const latest = await api.snapshot()
      const currentEffective = selectedRuntime(latest)
      if (currentRoute.current !== targetRoute || latest.account.current?.id !== accountId || latest.workspace.organizationId !== organizationId ||
          (confirmDesktopFullAccess && JSON.stringify(currentEffective) !== JSON.stringify(effective))) throw new Error('运行上下文已更改，请重新提交。')
      captured.confirmFullAccess = true
    }
    return api.send(captured)
  }

  const runTask: RunTask = async (task, request) => {
    const target = request.target
    const instruction = request.kind === 'execute' ? undefined : request.prompt
    const assignTaskRevision = request.kind === 'assign' ? task.updatedAt : undefined
    const machine = target?.kind === 'agent'
      ? snapshot.agents.find(item => item.id === target.id && item.authorization.spaceId === task.spaceId)?.authorization.remoteMachine
      : undefined
    let id: string
    if (target?.kind === 'agent' && (target.remoteMachineId || machine)) {
      if (!snapshot.workspace.supportsRemoteTaskRuns || !machine?.available || (target.remoteMachineId && target.remoteMachineId !== machine.id)) {
        throw new Error('远程执行机器不可用或已更改，请重新选择 Agent。')
      }
      const key = JSON.stringify([task.id, target.id, machine.id, instruction, assignTaskRevision])
      if (remoteTaskRequest.current?.key !== key) remoteTaskRequest.current = { key, id: crypto.randomUUID() }
      const requestId = remoteTaskRequest.current.id
      const result = await api.workspaceCommand({ type: 'task.runRemote', taskId: task.id, agentId: target.id, machineId: machine.id, requestId, instruction, assignTaskRevision })
      if (!result.id) throw new Error('未收到远程运行的会话，请重试。')
      if (remoteTaskRequest.current?.id === requestId) remoteTaskRequest.current = undefined
      id = result.id
    } else {
      const crew = target?.kind === 'crew' ? operations?.crews.find(item => item.id === target.id && item.spaceId === task.spaceId) : undefined
      if (target?.kind === 'crew' && (!crew || !canRunCrew(snapshot, crew))) throw new Error('此小队的队长不可运行。')
      const runAgent = snapshot.agents.find(item => item.id === (crew?.leadId ?? target?.id))
      if (!crew?.pairedLead && (!runAgent || runAgent.runtime.runtimeId === 'codex') && !ready) throw new Error('请先在 Runtime 设置中连接本机 Codex。')
      id = await sendManual({ conversationId: null, taskId: task.id, agentId: crew?.leadId ?? target?.id, attachmentIds: [],
        operation: crew ? { type: 'crew', id: crew.id } : undefined, assignTaskRevision,
        prompt: crew?.pairedLead ? instruction ?? `请处理任务 ${task.key}。` : taskExecutionPrompt(task, instruction) })
    }
    const shouldOpen = request.kind === 'execute' ||
      (request.kind === 'assign' ? preferences.openAssignedTaskChat : preferences.openTaskCommandChat)
    if (shouldOpen && currentRoute.current === route) openTaskConversation(id, task)
    return id
  }

  async function sendTaskDraft(taskDraft: TaskDraftRequest, prompt: string, agentId?: string, runtime?: RuntimeOptions, attachmentIds: string[] = []) {
    const id = await api.send({ conversationId: null, taskDraft, prompt, agentId, runtime, attachmentIds })
    const latest = await api.snapshot()
    if (latest.account.current?.id === snapshot.account.current?.id && latest.workspace.organizationId === snapshot.workspace.organizationId) selectChat(id)
  }

  function draftTaskWithAgent(spaceId: string, request: AgentTaskDraftSubmission, document?: OpenDocument) {
    const space = snapshot.workspace.spaces.find(item => item.id === spaceId && item.role && item.role !== 'guest' && !item.archived)
    if (!space) throw new Error('当前空间不可创建任务。')
    const { title, description, ...attributes } = request.input
    const context = document ? [description, documentContextText({ ...document, content: document.content.slice(0, 12_000) + (document.content.length > 12_000 ? '\n…' : '') }, language)].filter(Boolean).join('\n\n') : description
    const prompt = buildTaskDraftPrompt(request.requirement, title || context ? { title, description: context } : undefined)
    if (prompt.length > 32_000) throw new Error('任务需求和已有描述合计过长，请缩短后重试。')
    return sendTaskDraft({ spaceId: space.id, attributes, autoCreate: request.autoCreate, ...(document ? { sourceDocumentId: document.id } : {}) }, prompt, request.agentId, request.runtime, request.attachmentIds)
  }

  function retryTaskDraft(source: Conversation, turn: Turn) {
    const session = source.taskDraft
    if (!session || session.source === 'slack' || session.createdTaskId || turn.attachments.length || snapshot.busy || sending) return
    setSending(true)
    action(sendTaskDraft({ spaceId: session.spaceId, attributes: session.attributes, autoCreate: session.autoCreate, sourceDocumentId: session.sourceDocumentId }, turn.prompt, source.agent?.id, source.runtime)
      .finally(() => setSending(false)))
  }

  function addDraftReferences(references: string[], newChat = false) {
    const existing = newChat ? '' : draft.trimEnd()
    const combined = [existing, ...references].filter(Boolean).join('\n\n')
    if (combined.length > 30_000) {
      const excess = (combined.length - 30_000).toLocaleString(language)
      throw new Error(t(`消息与引用内容最多为 30,000 字符，当前超出 ${excess} 字符。请减少引用内容或缩短消息。`,
        `Messages with references allow up to 30,000 characters. Remove references or shorten the message by ${excess} characters.`))
    }
    if (newChat) selectChat(null)
    setDraft(combined + '\n\n')
    setModal(null)
    requestAnimationFrame(() => input.current?.focus())
  }

  function closeDocumentContext() {
    const destination = currentRoute.current
    setModal(null)
    requestAnimationFrame(() => { if (currentRoute.current === destination) input.current?.focus() })
  }

  function addConversationFiles() {
    const choose = api.chooseConversationAttachments
    if (!choose) return
    const destination = currentRoute.current
    action(choose(maxConversationAttachments - attachments.length).then(result => {
      if (currentRoute.current !== destination) return
      setAttachments(current => [...current, ...result.attachments.map(file => ({ ...file, conversationUpload: true as const }))].slice(0, maxConversationAttachments))
      if (result.errors.length) throw new Error(result.errors.join('\n'))
    }))
  }

  function addLocalChatFiles() {
    const choose = api.chooseChatFiles
    if (!choose) return
    const destination = currentRoute.current
    action(choose(draft.trimEnd().length).then(files => {
      if (!files || currentRoute.current !== destination) return
      if (files.text.length) addDraftReferences(files.text.map(formatLocalTextAttachment))
      if (files.images.length) setAttachments(files.images)
    }))
  }

  function exportConversation(conversation: Conversation) {
    const contents = {
      format: 'crewmesh-conversation', version: 1, title: conversation.title, agent: conversation.agent?.name,
      exportedAt: new Date().toISOString(),
      turns: conversation.turns.map(({ prompt, reply, state, attachments, authorName }) => ({ prompt, reply, state, attachments, authorName })),
    }
    action(api.saveTextFile('conversation', JSON.stringify(contents, null, 2)))
  }

  function buildSlashActivation(
    command: SlashCommandItem,
    inlineArgs = '',
    formArgs: Record<string, string> = {},
  ): { activation?: SlashCommandActivation; displayArgs?: string; missingRequired?: string } {
    if (command.execution.kind === 'skill') {
      const shared = command.execution.source?.startsWith('shared:') ? command.execution.source.slice(7).split(':') : undefined
      return {
        activation: {
          kind: 'skill',
          name: command.execution.skillName,
          ...(command.execution.path ? { skillPath: command.execution.path } : {}),
          ...(shared && shared.length === 2 ? { sharedSkillSpaceId: shared[0], sharedSkillId: shared[1] } : {}),
        },
        displayArgs: inlineArgs,
      }
    }
    if (command.execution.kind === 'harness-native') {
      return {
        activation: {
          kind: 'harness',
          name: command.execution.command,
          harnessMode: command.execution.mode,
        },
        displayArgs: inlineArgs,
      }
    }
    if (command.execution.kind === 'mcp-prompt') {
      const argDefs = command.execution.arguments ?? []
      const merged: Record<string, string> = {}
      for (const def of argDefs) {
        const val = (formArgs[def.name] ?? '').trim()
        if (val) merged[def.name] = val
      }
      if (inlineArgs && argDefs.length === 1 && !merged[argDefs[0].name]) {
        merged[argDefs[0].name] = inlineArgs
      }
      const missing = argDefs.find(def => def.required && !merged[def.name])
      if (missing) return { missingRequired: missing.name }
      const argSummary = Object.entries(merged).map(([key, value]) => `${key}=${value}`).join(' ')
      const extraNote = argDefs.length === 1 && merged[argDefs[0].name] === inlineArgs ? '' : inlineArgs
      return {
        activation: {
          kind: 'mcp',
          name: command.name,
          mcpServer: command.execution.server,
          mcpPrompt: command.execution.prompt,
          ...(Object.keys(merged).length ? { mcpArguments: merged } : {}),
        },
        displayArgs: [argSummary, extraNote].filter(Boolean).join(' '),
      }
    }
    return {}
  }

  async function send(event: FormEvent) {
    event.preventDefault()
    if (sending) return
    let effectivePrompt = draft
    let slashActivation: SlashCommandActivation | undefined
    if (activeSlashCommand) {
      const command = activeSlashCommand
      const args = draft.trim()
      if (command.execution.kind === 'host-action') {
        setActiveSlashCommand(null)
        setActiveSlashArgs({})
        setMissingSlashArg(undefined)
        setDraft('')
        setSlashMatch(null)
        requestAnimationFrame(() => executeSlashCommand(command, args))
        return
      }
      const built = buildSlashActivation(command, args, activeSlashArgs)
      if (built.missingRequired) {
        setMissingSlashArg(built.missingRequired)
        setFailure(t(`请填写必填参数「${built.missingRequired}」。`, `Please fill in required argument “${built.missingRequired}”.`))
        return
      }
      slashActivation = built.activation
      effectivePrompt = built.displayArgs ? `/${command.name} ${built.displayArgs}` : `/${command.name}`
      setRecentSlashIds(recordRecentSlashId(slashRecentKey, command.id))
    } else if (!followUpAction) {
      const inline = parseInlineSlashInvocation(draft, slashCommands)
      if (inline) {
        if (inline.command.execution.kind === 'host-action') {
          setDraft('')
          setSlashMatch(null)
          requestAnimationFrame(() => executeSlashCommand(inline.command, inline.args))
          return
        }
        const built = buildSlashActivation(inline.command, inline.args)
        if (built.missingRequired) {
          setActiveSlashCommand(inline.command)
          setActiveSlashArgs({})
          setMissingSlashArg(built.missingRequired)
          setDraft('')
          setFailure(t(`请填写必填参数「${built.missingRequired}」。`, `Please fill in required argument “${built.missingRequired}”.`))
          return
        }
        slashActivation = built.activation
        effectivePrompt = built.displayArgs ? `/${inline.command.name} ${built.displayArgs}` : `/${inline.command.name}`
        setRecentSlashIds(recordRecentSlashId(slashRecentKey, inline.command.id))
      }
    }
    if (!canSend && !slashActivation) return
    if (!followUpAction && !remoteComposer && composerRuntime === 'codex' && !ready) {
      setFailure(t('本机 Codex 尚未就绪，请在 Runtime 设置中检查连接。', 'Local Codex is unavailable. Check its connection in Runtime settings.'))
      return
    }
    setFailure('')
    setSending(true)
    const requestKey = remoteComposer || conversationTarget || uploadedAttachmentIds.length ? JSON.stringify([pairedCrewId ?? remoteMachine?.id, conversationTarget?.runtimeId, conversationTarget?.options, chat?.id, taskChatContext?.id, agent.id, effectivePrompt.trim(), draftQuote, uploadedAttachmentIds]) : undefined
    if (requestKey !== undefined && remoteRequest.current?.key !== requestKey) remoteRequest.current = { key: requestKey, id: crypto.randomUUID() }
    const requestId = requestKey ? remoteRequest.current!.id : crypto.randomUUID()
    const requestedRoute = currentRoute.current
    if (!remoteComposer && !followUpAction) setPendingRunId(requestId)
    try {
      const quotePayload = draftQuote ? { quote: draftQuote } : {}
      const slashPayload = slashActivation ? { slashCommand: slashActivation } : {}
      const followUpInput: SendInput | undefined = chat && followUpAction ? { requestId, conversationId: chat.id, followUp: followUpAction,
        prompt: effectivePrompt, ...quotePayload, ...slashPayload, attachmentIds: attachments.map(item => item.id) } : undefined
      const id = followUpInput ? await (followUpAction === 'steer' ? api.send(followUpInput) : sendManual(followUpInput))
        : pairedCrewId ? await api.send({ requestId, conversationId: chat?.id ?? null, attachmentIds: [],
          prompt: draftQuote ? `引用消息（上下文）\n${draftQuote.text.slice(0, 2000)}\n\n${effectivePrompt}`.slice(0, 32_000) : effectivePrompt,
          operation: chat ? undefined : { type: 'crew', id: pairedCrewId },
        })
        : conversationTarget?.machineId ? await sendManual({ requestId, conversationTarget, uploadedAttachmentIds, conversationId: chat?.id ?? null,
          agentId: chat ? undefined : profile?.id, prompt: effectivePrompt, ...quotePayload, ...slashPayload, attachmentIds: [],
          ...(!chat && !profile?.id && builtInSpaceId ? { builtInAssistantSpaceId: builtInSpaceId } : {}),
        })
        : remoteMachine ? await api.send({ requestId, remoteTargetId: remoteMachine.id, conversationId: chat?.id ?? null,
        agentId: chat ? undefined : profile?.id, taskId: taskChatContext?.id, prompt: effectivePrompt, ...quotePayload, ...slashPayload, attachmentIds: [] }) : await sendManual({
        requestId,
        conversationId: chat?.id ?? null, taskId: taskChatContext?.id,
        prompt: taskChatContext ? taskExecutionPrompt(taskChatContext, effectivePrompt.trim()) : effectivePrompt, ...quotePayload, ...slashPayload, attachmentIds: localImages.map(item => item.id),
        ...(uploadedAttachmentIds.length ? { uploadedAttachmentIds } : {}), ...(conversationTarget ? { conversationTarget } : {}),
        agentId: chat ? undefined : profile?.id,
        runtime: chat?.cwd ? undefined : guideDraft ? runtimeDraft : draftRuntime,
        ...(!chat && !profile?.id && !taskChatContext && builtInSpaceId ? { builtInAssistantSpaceId: builtInSpaceId } : {}),
      })
      if (remoteRequest.current?.id === requestId) remoteRequest.current = undefined
      if (currentRoute.current === requestedRoute) {
        if (chatRoute) navigation.replace({ ...chatRoute, entityId: id, crewId: undefined }, chatRoute)
        else if (splitTask?.newTaskChat) navigation.replace({ ...splitTask, conversationId: id, newTaskChat: undefined, agentId: undefined, taskRemoteTargetId: undefined }, splitTask)
        setDraft('')
        setActiveSlashCommand(null)
        setActiveSlashArgs({})
        setMissingSlashArg(undefined)
        setDraftQuote(undefined)
        setAttachments([])
        setNextTarget(undefined)
        setFollow(true)
      }
    } catch (error) {
      const message = formatError(error)
      if (message !== '已取消排队。' && message !== '已取消运行。') setFailure(message)
    } finally {
      setPendingRunId(undefined)
      setSending(false)
      input.current?.focus()
    }
  }

  const conversationDrawer = splitTask || splitAutomation
  function closeConversationDrawer() {
    resetComposer()
    if (splitTask) {
      navigate({ ...splitTask, conversationId: undefined, newTaskChat: undefined, agentId: undefined, taskRemoteTargetId: undefined })
    } else if (splitAutomation) {
      navigate({ ...splitAutomation, conversationId: undefined })
    }
  }

  function renderConversationHeader(close?: () => void, expanded?: boolean, toggleExpanded?: () => void) {
    return <header className={ordinaryChatHeader ? 'workspace-header conversation-session-header' : 'workspace-header'}>
            <div className="workspace-identity">
              {assistantDraft && <Button type="button" className="icon-button" aria-label={t('关闭小助手草稿', 'Close assistant draft')} title={t('关闭小助手草稿', 'Close assistant draft')} disabled={sending} onClick={() => {
                resetComposer()
                if (navigation.previous) moveHistory(-1)
                else openPage('inbox')
              }}><X size={16} aria-hidden="true" /></Button>}
              {close && <Button type="button" className="icon-button" aria-label={t('关闭会话面板', 'Close conversation pane')}
                disabled={sending} onClick={close}><X size={16} aria-hidden="true" /></Button>}
              {toggleExpanded && <Button type="button" className="icon-button" aria-pressed={expanded}
                aria-label={expanded ? t('恢复默认宽度', 'Restore default width') : t('扩大面板', 'Expand panel')} onClick={toggleExpanded}>
                {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
              </Button>}
              {ordinaryChatHeader ? <AgentIcon agent={agent} size={15} /> : <PageIcon size={19} />}{showAssistant ? <>
                <strong title={agentDisplayName}>{agentDisplayName}</strong><span className="path-divider">/</span>
                {ordinaryChatHeader ? <>
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="sm" className="conversation-switch-trigger" disabled={sending}
                      aria-label={t('切换会话', 'Switch conversations')} title={chat?.title ?? t('开始新会话', 'Start conversation')}>
                      <span>{chat?.title ?? t('开始新会话', 'Start conversation')}</span><ChevronDown size={13} aria-hidden="true" />
                    </Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="start" aria-label={agent.id ? t('同一 Agent 的会话', 'Conversations with this agent') : t('小助手会话', 'Assistant conversations')}
                      className="product-chat-menu" onCloseAutoFocus={event => { if (input.current === document.activeElement) event.preventDefault() }}>
                      <DropdownMenuItem disabled={!canStartRelatedChat} onSelect={startRelatedChat}><MessageSquarePlus size={15} aria-hidden="true" />{t('新建会话', 'New conversation')}</DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuLabel>{switchableRecentChats.length ? t('最近会话', 'Recent conversations') : t('暂无历史会话', 'No conversation history')}</DropdownMenuLabel>
                      {switchableRecentChats.map(item => <DropdownMenuItem key={item.id} aria-current={item.id === chat?.id ? 'page' : undefined}
                        onSelect={() => { if (item.id === chat?.id) input.current?.focus(); else selectChat(item.id, '', chatDestination) }} title={item.title}>
                        <span className="assistant-chat-menu-title">{item.title}</span>{item.id === chat?.id && <Check size={14} aria-hidden="true" />}
                      </DropdownMenuItem>)}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <Button type="button" className="icon-button" aria-label={agent.id ? t('新建同一 Agent 会话', 'New conversation with this agent') : t('新建小助手会话', 'New assistant conversation')}
                    title={t('新建会话', 'New conversation')} disabled={sending || !canStartRelatedChat} onClick={startRelatedChat}><MessageSquarePlus size={16} aria-hidden="true" /></Button>
                </> : <span className="workspace-title" title={chat?.title ?? taskChatContext?.title}>{chat?.title ?? (taskChatContext ? t(`新会话 · ${taskChatContext.key}`, `New conversation · ${taskChatContext.key}`) : t('开始新会话', 'Start conversation'))}</span>}
              </> : <h1 className="workspace-page-title">{t(activePage.label[0], activePage.label[1])}</h1>}
            </div>
            <div className="team-inline conversation-header-actions">
              {chat && (chat.sharing.canManage && !chat.sharing.archived
                ? <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" variant="dim" size="xs" mode={workStatus ? undefined : 'icon'}
                        className={workStatus ? 'conversation-work-status' : undefined} data-status={workStatus}
                        aria-label={workStatusLabel} title={workStatusLabel} disabled={sending || activeHere || runningElsewhere}>
                        <WorkStatusIcon size={15} aria-hidden="true" />
                        {currentWorkStatus && <>{currentWorkStatus.label}<ChevronDown size={12} data-slot="button-arrow" aria-hidden="true" /></>}
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" aria-label={t('会话工作状态', 'Chat work status')}>
                      <DropdownMenuRadioGroup value={workStatus ?? ''}>
                        {(['completed', 'unfinished', 'discarded'] as const).map(status => {
                          const { icon: StatusIcon, label } = workStatuses[status]
                          return <DropdownMenuRadioItem key={status} value={status}
                            onSelect={() => { if (status !== workStatus) action(api.workspaceCommand({ type: 'chat.update', id: chat.id, workStatus: status })) }}>
                            <StatusIcon size={15} aria-hidden="true" />{label}
                          </DropdownMenuRadioItem>
                        })}
                      </DropdownMenuRadioGroup>
                      {chat.sharing.workStatus && <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem disabled={sending}
                          onSelect={() => action(api.workspaceCommand({ type: 'chat.update', id: chat.id, workStatus: null }))}>
                          {t('移除状态标记', 'Remove status')}
                        </DropdownMenuItem>
                      </>}
                    </DropdownMenuContent>
                  </DropdownMenu>
                : currentWorkStatus && <span className="conversation-work-status" data-status={workStatus}><WorkStatusIcon size={15} aria-hidden="true" />{currentWorkStatus.label}</span>)}
              {linkedTask && !splitTask && chat && <Button type="button" variant="dim" size="xs" onClick={() => previewTaskDetails(linkedTask.id)}><ListTodo size={16} /><span>{linkedTask.key}</span></Button>}
              {canHandOff && <Button type="button" variant="dim" size="xs" title="交接给下一位 Agent" aria-label="交接给下一位 Agent"
                disabled={busy || sending} onClick={() => setModal('crew-handoff')}><GitFork size={16} /><span>交接</span></Button>}
              {canBindConversationTask && <Button type="button" variant="dim" size="xs" mode="icon" title="关联任务" aria-label="关联任务"
                disabled={sending || runningHere || runningElsewhere} onClick={() => setModal('bind-task')}><ClipboardList size={16} /></Button>}
              {(ordinaryChatHeader || chat) && <DropdownMenu key={chat?.id ?? 'draft'} modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button
                    ref={chat ? conversationMenu : undefined}
                    variant="dim" size="xs" mode="icon"
                    type="button"
                    aria-label={chat ? t('更多会话操作', 'More conversation actions') : agent.id ? t('更多会话草稿操作', 'More draft actions') : t('更多小助手操作', 'More assistant actions')}
                    disabled={!chat && (sending || readOnly)}
                  >
                    <Ellipsis size={17} aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  className="product-chat-menu"
                  aria-label={chat ? t('会话操作', 'Conversation actions') : t('会话草稿操作', 'Conversation draft actions')}
                  align="end"
                  onCloseAutoFocus={event => {
                    if (document.querySelector('dialog:modal') || input.current === document.activeElement) event.preventDefault()
                  }}
                >
                  <DropdownMenuItem
                    disabled={sending || (chat ? (ordinaryChatHeader && !canStartRelatedChat) : false)}
                    onSelect={() => {
                      if (ordinaryChatHeader) startRelatedChat()
                      else selectChat(null, chatAgents.some(item => item.id === agent.id) ? agent.id : '')
                    }}
                  >
                    <MessageSquarePlus size={15} aria-hidden="true" />{t('创建新对话', 'New conversation')}
                  </DropdownMenuItem>
                  {chat && automationRule && (automationRule.builtInAssistant || remoteAutomation) && (
                    <DropdownMenuItem onSelect={() => navigate({ area: 'home', page: 'automation', spaceId: automationRule.spaceId, entityId: automationRule.id, assistantAutomationOnly: automationRule.builtInAssistant })}>
                      <Zap size={15} aria-hidden="true" />{t('查看自动化规则', 'View automation rule')}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem disabled={!chat || !chat.sharing.canInvite} onSelect={() => { if (chat) setModal('conversation-invite') }}>
                    <UserPlus size={15} aria-hidden="true" />{t('邀请其他成员加入对话', 'Invite members to conversation')}
                  </DropdownMenuItem>
                  {chat?.sharing.canInvite && !!conversationCrew?.memberIds?.length && (
                    <DropdownMenuItem onSelect={() => setModal('crew-conversation-invite')}>
                      <UsersRound size={15} aria-hidden="true" />{t('邀请小队成员', 'Invite crew members')}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    disabled={!chat || !canBindConversationTask || !!builtInSpaceId || sending || runningHere || runningElsewhere}
                    onSelect={() => { if (chat) setModal('conversation-transfer') }}
                  >
                    <ArrowLeftRight size={15} aria-hidden="true" />{t('转让该对话给其他成员', 'Transfer conversation')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!chat || !chat.sharing.canManage || !!builtInSpaceId}
                    onSelect={() => { if (chat) setModal('access') }}
                  >
                    <UsersRound size={15} aria-hidden="true" />{t('授权管理', 'Access management')}
                  </DropdownMenuItem>
                  {chat && !chat.sharing.archived && !channelMentionSource && (
                    <DropdownMenuItem onSelect={() => setModal('forward-conversation')}>
                      <Forward size={15} aria-hidden="true" />{t('转发至会话', 'Forward to conversation')}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    disabled={!chat || !taskFromChatSpaces.length || sending}
                    onSelect={() => {
                      if (!chat || !taskFromChatSpaces.length) return
                      setFailure('')
                      setTaskReview({ spaceId: taskFromChatSpaces[0].id, title: chat.title, description: '', conversationId: chat.id })
                    }}
                  >
                    <FilePlus2 size={15} aria-hidden="true" />{t('将该对话转为任务', 'Convert to task')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!chat || !canBindConversationTask || sending || runningHere || runningElsewhere}
                    onSelect={() => { if (chat) setModal('bind-task') }}
                  >
                    <FolderInput size={15} aria-hidden="true" />{chat?.sharing.taskId ? t('管理关联任务', 'Manage linked task') : t('将该对话绑定到已有任务', 'Link to existing task')}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    disabled={!chat || !organization}
                    onSelect={() => { if (chat && organization) action(api.copyText(formatConversationDeepLink({ conversationId: chat.id, organizationId: organization.id }))) }}
                  >
                    <Link2 size={15} aria-hidden="true" />{t('复制链接', 'Copy link')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!chat || !chat.sharing.canManage || !!builtInSpaceId}
                    onSelect={() => { if (chat) setModal('access') }}
                  >
                    <Pencil size={15} aria-hidden="true" />{t('重命名', 'Rename')}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    disabled={!chat?.cwd}
                    onSelect={() => { if (chat?.cwd) action(api.copyText(chat.cwd)) }}
                  >
                    <Copy size={15} aria-hidden="true" />{t('复制工作目录路径', 'Copy working directory path')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!chat?.cwd}
                    onSelect={() => { if (chat?.cwd) setModal('conversation-workspace') }}
                  >
                    <HardDrive size={15} aria-hidden="true" />{t('工作目录存储管理…', 'Manage working directory storage…')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!chat || !chat.turns.length}
                    onSelect={() => { if (chat) exportConversation(chat) }}
                  >
                    <Download size={15} aria-hidden="true" />{t('导出 ACP session', 'Export ACP session')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>}
              {ordinaryChatHeader && currentAgentProfile && <Button type="button" variant={currentAgentFavorite ? 'ghost' : 'dim'} size="xs" mode="icon"
                aria-label={currentAgentFavorite ? t('取消收藏当前 Agent', 'Remove current agent from favorites') : t('收藏当前 Agent', 'Favorite current agent')}
                title={currentAgentFavorite ? t('取消收藏', 'Remove from favorites') : t('收藏 Agent', 'Favorite agent')} aria-pressed={currentAgentFavorite}
                onClick={() => toggleChatAgentFavorite(currentAgentProfile.id)}><Star size={16} fill={currentAgentFavorite ? 'currentColor' : 'none'} aria-hidden="true" /></Button>}
              {currentAgentProfile ? <Button type="button" variant="dim" size="xs" onClick={() => setModal('agent-profile')}>
                <SlidersHorizontal size={16} aria-hidden="true" />{t('设置', 'Settings')}</Button>
                : !remoteComposer && !channelMentionSource && <Button type="button" variant="dim" size="xs"
                  aria-label={agent.id ? t('设置', 'Settings') : t('小助手设置', 'Assistant settings')}
                  title={agent.id ? t('设置', 'Settings') : t('小助手设置', 'Assistant settings')}
                  onClick={() => agent.id ? openLocalMachineSettings() : setModal('assistant-profile')}>
                  <SlidersHorizontal size={16} aria-hidden="true" />{t('设置', 'Settings')}</Button>}
            </div>
          </header>
  }

  const pendingDialog = (close: () => void) => <Modal title={t('正在打开…', 'Opening…')} onClose={close}><LoadingSkeleton variant="editor" /></Modal>
  const closeModal = () => setModal(null)
  return (
    <TaskStatusLanguage.Provider value={preferences.taskStatusLanguage}>
      {approvalSend && <Modal title={t('确认完全访问', 'Confirm full access')} onClose={() => finishFullAccessConfirmation(false)}>
        <p>{approvalSend.conversationTarget?.machineId
          ? t(`本轮允许 Codex 访问 ${snapshot.workspace.machines?.find(machine => machine.id === approvalSend.conversationTarget?.machineId)?.name ?? '目标机器'} 上的文件和网络，并执行命令。`, 'For this turn, Codex can access files and the network and run commands on the selected machine.')
          : t(`本轮允许 ${chatRuntimeLabel} 访问本机文件和网络，并执行命令。`, `${chatRuntimeLabel} can access local files and the network and run commands for this turn.`)}</p>
        {approvalSend.conversationTarget?.options?.directory && <p>{approvalSend.conversationTarget.options.directory}</p>}
        <pre className="codex-approval-preview" aria-label={t('本轮请求', 'Request for this turn')}>{approvalSend.prompt}</pre>
        <div className="codex-approval-actions">
          <Button type="button" className="secondary-button" onClick={() => finishFullAccessConfirmation(false)}>{t('取消', 'Cancel')}</Button>
          <Button type="button" className="team-primary" onClick={() => finishFullAccessConfirmation(true)}>{t('确认并运行', 'Confirm and run')}</Button>
        </div>
      </Modal>}
      <DesktopLayout
        accountName={snapshot.accountName}
        accountAvatar={snapshot.account.current && <AccountAvatar api={api} snapshot={snapshot} person={snapshot.account.current} size={28} />}
        organizationName={organization?.name ?? t('选择组织', 'Select organization')}
        organizationBrand={organization?.brand}
        accountOptions={<>
          <DropdownMenuLabel><strong>{snapshot.accountName}</strong><small>{snapshot.account.current?.email ?? t('本机账号', 'Device account')}</small></DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => showSettings('profile')}><UserRound size={16} />{t('个人资料', 'Profile')}</DropdownMenuItem>
          <DropdownMenuItem onSelect={openLocalMachineSettings}><SquareTerminal size={16} />{t('Runtime 设置', 'Runtime settings')}</DropdownMenuItem>
          {openWorkspaceConnections && <DropdownMenuItem disabled={busy || sending} onSelect={openWorkspaceConnections}><Plug size={16} />{t('切换工作区…', 'Switch workspace…')}</DropdownMenuItem>}
          <DropdownMenuSeparator />
          {snapshot.account.remembered.filter(account => account.id !== snapshot.account.current?.id).map(account =>
            <DropdownMenuItem key={account.id} disabled={busy} onSelect={() => action(api.accountCommand({ type: 'switch', accountId: account.id }))}><UserRound size={16} />{account.name}</DropdownMenuItem>)}
          <DropdownMenuItem disabled={busy} onSelect={() => setModal('account')}><Plus size={16} />{t('添加账号', 'Add account')}</DropdownMenuItem>
          <DropdownMenuItem disabled={busy} onSelect={() => action(api.accountCommand({ type: 'logout' }))}><LogOut size={16} />{t('退出登录', 'Sign out')}</DropdownMenuItem>
        </>}
        organizationOptions={<>
          <DropdownMenuLabel>{t('切换组织', 'Switch organization')}</DropdownMenuLabel>
          {snapshot.workspace.organizations.map(org => <DropdownMenuItem key={org.id} disabled={busy} textValue={org.name}
            aria-current={org.id === organization?.id ? 'true' : undefined} onSelect={() => action(api.selectOrganization(org.id))}>
            <OrganizationMark brand={org.brand} /><span>{org.name}</span>{org.id === organization?.id ? <Check size={14} aria-hidden="true" /> : <small>{t(organizationRoles[org.role], englishOrganizationRoles[org.role])}</small>}
          </DropdownMenuItem>)}
          <DropdownMenuSeparator />
          {organization && <DropdownMenuItem onSelect={() => showSettings('organization')}><Settings size={16} />{t('组织设置', 'Organization settings')}</DropdownMenuItem>}
          <DropdownMenuItem disabled={busy} onSelect={() => setModal('organization')}><Plus size={16} />{t('创建组织', 'Create organization')}</DropdownMenuItem>
          <DropdownMenuItem disabled={busy} onSelect={() => setModal('join')}><KeyRound size={16} />{t('用邀请码加入', 'Join with an invite code')}</DropdownMenuItem>
        </>}
        search={(
          <div className="titlebar-tools">
            <nav className="titlebar-nav" aria-label={t('导航历史', 'Navigation history')}>
              <Button type="button" className="icon-button" aria-label={t('后退', 'Back')} title={t('后退', 'Back')} disabled={!navigation.previous || (sending && !waitingForSlot)} onClick={() => moveHistory(-1)}>
                <ArrowLeft size={15} />
              </Button>
              <Button type="button" className="icon-button" aria-label={t('前进', 'Forward')} title={t('前进', 'Forward')} disabled={!navigation.next || (sending && !waitingForSlot)} onClick={() => moveHistory(1)}>
                <ArrowRight size={15} />
              </Button>
            </nav>
            <Button type="button" className="search-button" data-shared-source="global-search" onClick={beginGlobalSearch}>
              <span data-shared-part="search-icon" style={{ display: 'inline-flex' }}><Search size={15} /></span><span>{t('全局搜索', 'Global search')}</span><kbd>{chordLabel(preferences.shortcuts.search, apple)}</kbd>
            </Button>
          </div>
        )}
        rail={orderedAreas.map(item => (
          <Button key={item.id} type="button" className="rail-button" {...pageIntent(item.id === 'members' ? 'agents' : item.id === 'settings' ? 'organization' : undefined)} aria-label={t(item.label[0], item.label[1])} title={t(item.label[0], item.label[1])}
            aria-current={area.id === item.id ? 'page' : undefined} onClick={() => switchArea(item.id)}><item.icon size={19} /></Button>
        ))}
        railFooter={<Popover open={layoutMenuOpen} onOpenChange={setLayoutMenuOpen}>
          <PopoverTrigger asChild><Button className="rail-button" type="button" aria-label={t('布局选项', 'Layout options')} title={t('布局选项', 'Layout options')}><Grip size={18} /></Button></PopoverTrigger>
          <PopoverContent side="right" align="end" collisionPadding={8} className="product-layout-popover team-card" aria-label={t('布局选项', 'Layout options')}>
            <strong>{t('布局选项', 'Layout options')}</strong>
            <div className="product-layout-choices" role="group" aria-label={t('导航顺序', 'Navigation order')}>
              {([['work', '任务优先', 'Tasks first'], ['chat', '对话优先', 'Chat first']] as const).map(([layout, zh, en]) => <Button type="button" key={layout}
                variant="outline" size="content" className="product-layout-choice" aria-pressed={preferences.layout === layout}
                onClick={() => changeLayout(layout)}>
                <span className="product-layout-preview" data-layout={layout} aria-hidden="true"><i /><span><i /><i /><i /></span></span>
                {t(zh, en)}
              </Button>)}
            </div>
          </PopoverContent>
        </Popover>}
        sidebarTitle={route.area === 'settings' ? t('全部设置', 'All settings') : route.area === 'home' && preferences.layout === 'chat' ? t('工作', 'Work') : t(area.label[0], area.label[1])}
        sidebarAction={route.area === 'members' && (canCreateMemberResource || canInviteOrganizationMember) ? <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild><Button type="button" className="icon-button" variant="ghost" size="sm" mode="icon" aria-label={t('添加组织资源', 'Add organization resource')} title={t('添加组织资源', 'Add organization resource')}><Plus size={16} /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canCreateMemberResource && <>
              <DropdownMenuItem onSelect={() => { if (route.page !== 'agents' && route.page !== 'my-agents') navigate({ area: 'members', page: 'agents' }); setModal('new-member-agent') }}><Plus size={15} />{t('新建 Agent', 'Create agent')}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => { if (route.page !== 'crews' && route.page !== 'my-crews') navigate({ area: 'members', page: 'crews' }); setModal('new-member-crew') }}><UsersRound size={15} />{t('创建小队', 'Create crew')}</DropdownMenuItem>
            </>}
            {canInviteOrganizationMember && <DropdownMenuItem onSelect={() => setModal('invite')}><UserPlus size={15} />{t('邀请成员', 'Invite a member')}</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu> : !!organization && (route.area === 'home' || route.area === 'chat') && (
          <NewConversationPicker
            assistant={assistant}
            agents={usableAgents.filter(item => item.authorization.entryControls?.directChat !== false)}
            crews={operations?.crews.filter(crew => crew.pairedLead && canRunCrew(snapshot, crew))}
            disabled={sending}
            open={newChatPickerOpen}
            onOpenChange={setNewChatPickerOpen}
            trigger={<Button type="button" className="sidebar-new-chat" aria-label={t('新建会话', 'New conversation')} title={t(apple ? '新建会话（⌘ N）' : '新建会话（Ctrl N）', `New conversation (${apple ? '⌘ N' : 'Ctrl N'})`)} disabled={sending}><Plus size={17} /></Button>}
            select={id => {
              const destination = route.area === 'chat' ? 'chat' : 'home'
              if (id.startsWith('crew:')) {
                const crewId = id.slice(5)
                resetComposer()
                navigate(destination === 'chat' ? { area: 'chat', crewId } : { area: 'home', page: 'assistant', crewId })
                return
              }
              selectChat(null, id, destination)
            }}
            manage={() => openAgents(null)}
          />
        )}
        sidebar={route.area === 'home' ? (
          <div className="sidebar-scroll">
            <nav className="home-nav" aria-label={t('首页导航', 'Home navigation')}>
              {homePages.map(item => (
                <Button key={item.id} type="button" className="home-nav-item" {...pageIntent(item.id)}
                  aria-current={!currentChatId && !pageSpace && (homePage.id === item.id || (homePage.id === 'crews' && item.id === 'agents')) ? 'page' : undefined}
                  onClick={() => {
                    if (item.id === 'assistant' && (selected || selectedAgentId)) {
                      if (!sending) selectChat(null)
                    } else openPage(item.id)
                  }}>
                  <item.icon size={16} /><span>{t(item.label[0], item.label[1])}</span>{item.id === 'inbox' && preferences.inboxBadge && notificationCount > 0 && <small className="team-count">{notificationCount}</small>}
                </Button>
              ))}
            </nav>
            {!!organization && <Collapsible className="sidebar-conversations" defaultOpen>
              <CollapsibleTrigger>{t('对话', 'Conversations')}<ChevronDown size={12} /></CollapsibleTrigger><CollapsibleContent>
              {visibleChats.length > 0
                ? <ConversationList chats={sidebarChats} selected={currentChatId} active={activeChatIds} assistant={assistant} agents={agentsById} onSelect={id => selectListedChat(id, 'home')} />
                : <p className="history-empty">{t('暂无会话', 'No conversations yet')}</p>}
              {visibleChats.length > sidebarConversationLimit && <Button type="button" className="sidebar-more" onClick={() => setShowAllConversations(value => !value)}>
                {showAllConversations ? t('收起', 'Show less') : t(`更多（${visibleChats.length - sidebarConversationLimit}）`, `Show more (${visibleChats.length - sidebarConversationLimit})`)}
              </Button>}
            </CollapsibleContent></Collapsible>}
            {!!organization && <>
              <SpaceSidebar snapshot={snapshot} route={route} navigate={navigate} favoriteTriageSpaces={favoriteTriageSpaces} triageCounts={triageCounts} />
              <OrganizationSidebar navigate={navigate} personalDocuments={!snapshot.workspace.spaces.some(space => !!space.role && !space.archived)} />
            </>}
          </div>
        ) : route.area === 'settings' ? <SettingsSidebar snapshot={snapshot} route={route} navigate={navigate} create={() => setModal('space')}
          openNetworkProxy={() => setModal('network-proxy')} />
          : route.area === 'members' ? <MembersSidebar snapshot={snapshot} page={route.page} navigate={navigate} />
          : <div className="product-chat-directory">
            <div className="sidebar-scroll chat-list-panel">
              {chatListMode === 'participants' && <>
                {supportsDirect && <DirectMessageDirectory api={api} snapshot={snapshot} active={directPeerId} peers={directPeers} threads={directThreads}
                  open={openDirectMessage} create={() => setModal('new-direct-message')} />}
                {supportsChannels && <ChannelDirectory key={`${organization?.id}:${channelActor}`} channels={channels} active={channelId} open={openChannel}
                  create={canCreateChannel ? () => setModal('new-channel') : undefined} />}
              </>}
              <ConversationDirectory chats={visibleChats} snapshot={snapshot} style={chatListMode} selected={currentChatId} agents={agentsById}
                onSelect={id => selectListedChat(id, 'chat')} />
            </div>
            <SegmentedToggle
              size="sm"
              iconVisibility="always"
              className="product-chat-directory-modes"
              ariaLabel={t('会话列表模式', 'Conversation list mode')}
              value={chatListMode}
              onValueChange={mode => savePreference({ ...preferences, chatList: mode })}
              options={([
                ['recent', '微信模式', 'WeChat mode', MessageCircle],
                ['participants', 'Slack 模式', 'Slack mode', Hash],
                ['agents', '多会话模式', 'Multi-chat mode', ListTodo],
              ] as const).map(([mode, zh, en, Icon]) => {
                const label = t(zh, en)
                return {
                  value: mode,
                  label: chatListMode === mode ? label : undefined,
                  ariaLabel: label,
                  title: label,
                  icon: <Icon size={14} aria-hidden="true" />,
                  buttonRef: mode === 'participants' ? teamChatModeButton : undefined,
                }
              })}
            />
          </div>}
      >
        <main ref={setDrawerHost} className="workspace" aria-label={snapshot.workspace.spaces.find(space => space.id === pageSpace && route.area === 'home')?.name ?? t(activePage.label[0], activePage.label[1])}>
          {createdSpace && createdSpace.organizationId === organization?.id && <div className="space-created-notice">
            <span role="status"><CircleCheck size={16} aria-hidden="true" />{t(`已创建空间「${createdSpace.name}」`, `Created space “${createdSpace.name}”`)}</span>
            <Button type="button" variant="outline" onClick={() => showSettings('spaces', createdSpace.id)}>{t('打开空间设置', 'Open space settings')}</Button>
            <Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t('关闭空间创建提示', 'Dismiss space creation notice')} onClick={() => setCreatedSpace(undefined)}><X size={16} /></Button>
          </div>}
          {duplicatedAgent && showAgents && route.entityId === duplicatedAgent.id && duplicatedAgent.organizationId === organization?.id && duplicatedAgent.actorId === snapshot.account.current?.id && <div className="space-created-notice agent-duplication-notice">
            <span role="status"><CircleCheck size={16} aria-hidden="true" />{duplicatedAgent.variant
              ? t(`已创建分身「${duplicatedAgent.name}」`, `Created variant “${duplicatedAgent.name}”`)
              : t(`已创建副本「${duplicatedAgent.name}」`, `Created copy “${duplicatedAgent.name}”`)}</span>
            <Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t('关闭 Agent 创建提示', 'Dismiss agent creation notice')} onClick={() => setDuplicatedAgent(undefined)}><X size={16} /></Button>
          </div>}
          <WorkspaceDrawerHost.Provider value={drawerHost}>
          <Suspense fallback={<LoadingSkeleton variant="page" />}>
          <FeedbackNotice tone="error" message={(!taskReview && failure) || (showAssistant ? snapshot.storageError || (chat && snapshot.followUpErrors?.[chat.id]) : snapshot.account.syncError)} />
          {organization && directPeerId && (supportsDirect && directPeer && snapshot.account.current ? <MessagePane
            key={`${organization.id}:${snapshot.account.current.id}:${directPeer.id}`} api={api} snapshot={snapshot} peer={directPeer} thread={directThread}
            actorId={snapshot.account.current.id} sendKey={preferences.sendKey} closeHidden={() => navigate({ area: 'chat' })} />
            : <p className="team-empty" data-feedback="error">{t('此私信当前不可访问。', 'This direct message is unavailable.')}</p>)}
          {organization && channelId && (supportsChannels && channel && channelActor ? <MessagePane
            key={`${organization.id}:${channelActor}:${channel.id}`} api={api} snapshot={snapshot} actorId={channelActor} sendKey={preferences.sendKey}
            channelAgentMentions={snapshot.workspace.supportsChannelAgentMentions && organization.role !== 'guest' ? {
              agents: snapshot.agents,
              start: (channelId, messageId, agentId) => api.send({ conversationId: null, agentId, channelAgentMention: { channelId, messageId },
                prompt: '处理频道消息中的提及', attachmentIds: [], requestId: messageId }),
              open: id => selectChat(id, '', 'chat'),
            } : undefined}
            channel={channel} actions={<ChannelControls channel={channel}
              members={snapshot.workspace.members} actorId={channelActor} api={api} left={() => {
                navigate({ area: 'chat' })
                requestAnimationFrame(() => teamChatModeButton.current?.focus())
              }} />} />
            : <p className="team-empty" data-feedback="error">{t('此频道当前不可访问。', 'This channel is unavailable.')}</p>)}
          {unavailableAgentRoute ? <UnavailableAgentRoute resource={unavailableAgentRoute}
            back={navigation.previous ? () => moveHistory(-1) : undefined} backDisabled={sending && !waitingForSlot}
            list={() => {
              if (route.area !== 'chat') navigate({ ...route, entityId: undefined, spaceId: unavailableAgentRoute === 'space' ? undefined : route.spaceId }, true)
            }} />
            : showAgents ? <AgentDirectory key={`${route.area}:${homeAgentResources ? 'agent-resources' : 'page' in route ? route.page : ''}:${pageSpace ?? ''}`}
            selectedAgentId={homeCrewRoute ? null : route.entityId ?? null}
            onSelectAgent={selectDirectoryAgent} onAgentDuplicated={openDuplicatedAgent}
            crewDirectory={homeAgentResources ? {
              selectedId: homeCrewRoute ? route.entityId ?? null : null,
              focusCrewList: homeCrewRoute && !route.entityId,
              select: id => navigate({ area: 'home', page: 'crews', spaceId: pageSpace ?? undefined, entityId: id }),
              closeDetail: () => openAgents(pageSpace),
              renderDetail: id => <Suspense fallback={<LoadingSkeleton variant="page" />}>
                <CrewsPage api={api} snapshot={snapshot} spaceId={pageSpace} sendManual={sendManual} detailId={id}
                  openConversation={openCrewConversation} openTask={previewTaskDetails} runTask={runTask} />
              </Suspense>,
              renderCreate: (close, created) => <Suspense fallback={pendingDialog(close)}>
                <CreateCrewDialog api={api} snapshot={snapshot} spaceId={pageSpace} close={close} created={created} />
              </Suspense>,
            } : undefined}
            api={api} snapshot={snapshot} disabled={sending} startChat={id => selectChat(null, id, 'chat')} openConversation={selectChat}
            openTask={previewTaskDetails} openAutomation={(id, spaceId) => navigate({ area: 'home', page: 'automation', spaceId, entityId: id })}
            createAutomation={(agentId, spaceId) => { setAutomationSeed({ agentId, spaceId }); setModal('new-agent-automation') }}
            openConnections={spaceId => showSettings('integrations', spaceId)}
            mine={mineAgents}
            memberDirectory={route.area === 'members' ? { createRequested: modal === 'new-member-agent' && canCreateMemberResource, dismissCreate: () => setModal(current => current === 'new-member-agent' ? null : current) } : undefined}
            spaceId={pageSpace} selectSpace={id => { if (route.area !== 'chat') navigate({ ...route, spaceId: id ?? undefined, entityId: undefined }) }}
            openSpaces={() => showSettings('spaces', pageSpace)} /> : showAssistant && !conversationDrawer ? renderConversationHeader() : null}

          {area.id === 'settings' && settingsPage === 'organization' && <OrganizationSettings api={api} snapshot={snapshot} />}
          {area.id === 'settings' && settingsPage === 'profile' && <ProfileSettings key={snapshot.account.current?.id} api={api} snapshot={snapshot} />}
          {area.id === 'settings' && settingsPage === 'personal-tokens' && <div className="team-page"><PersonalTokens api={api} snapshot={snapshot} /></div>}
          {settingsPage === 'account-bindings' && <PersonalAccountBindings api={api} snapshot={snapshot}
            openIntegrations={organization ? () => showSettings('integrations') : undefined}
            focusJira={route.entityId === 'jira'}
            openJiraImport={organization && !fromJiraImport ? () => showSettings('transfer', null, undefined, 'jira') : undefined}
            returnTo={fromJiraImport ? { label: '返回 Jira 导入', open: () => moveHistory(-1) }
              : previousSettingsPage === 'members' && navigation.previous?.entityId === 'external-accounts'
                ? { label: '返回外部账号', open: () => moveHistory(-1) } : undefined} />}
          {personalSettings && <PreferencesPage key={`${personalSettings}:${slackNotificationsRoute ? 'slack' : ''}`} api={api} account={snapshot.account} value={preferences} update={setPreferences} snapshot={snapshot}
            view={personalSettings} version={version} initialNotificationChannel={slackNotificationsRoute ? 'slack' : undefined}
            backToSlack={slackNotificationsRoute ? () => backToIntegrations('slack') : undefined}
            openGuide={destination => {
              const space = snapshot.workspace.spaces.find(item => item.role && item.role !== 'guest' && !item.archived)
              if (destination === 'agents') openAgents(null)
              else if (destination === 'spaces' || destination === 'members' || destination === 'transfer' || destination === 'fields') showSettings(destination)
              else if (destination === 'runtime') navigate({ area: 'settings', page: 'runtime', entityId: 'local' })
              else if (destination === 'document-collections') {
                const joined = snapshot.workspace.spaces.filter(item => item.role && !item.archived)
                const library = snapshot.workspace.documentCollections?.find(item => joined.some(space => space.id === item.spaceId))
                const target = library?.spaceId ?? space?.id ?? joined[0]?.id
                if (target) openPage('documents', target)
                else showSettings('spaces')
              }
              else if (destination === 'triage') {
                const project = snapshot.workspace.project
                const configured = project && snapshot.workspace.spaces.find(item => item.role && !item.archived && isTriageEnabled(project, item.id))
                const target = configured ?? snapshot.workspace.spaces.find(item => item.canManageMembers && !item.archived) ?? space
                if (target) showSettings('spaces', target.id, 'triage')
                else showSettings('spaces')
              }
              else if (destination === 'chat') selectChat(null, '', 'chat')
              else if (destination === 'automation' || destination === 'tasks') openPage(destination, space?.id)
              else if (destination === 'iterations' || destination === 'epics' || destination === 'views') {
                if (space) navigate({ area: 'home', page: 'tasks', spaceId: space.id, projectPage: destination })
                else showSettings('spaces')
              } else openPage(destination)
            }}
            openDiagnostics={() => navigate({ area: 'settings', page: 'runtime', entityId: 'local' })} />}
          {route.area === 'settings' && route.page === 'spaces' && <>
            {route.spaceId && route.section && route.section !== 'members' ? <>
              <div className="destination-space-header">
                {route.section === 'workflow' && navigation.previous?.area === 'settings' && ['fields', 'statuses'].includes(navigation.previous.page) &&
                  <Button type="button" variant="ghost" onClick={() => moveHistory(-1)}>← {navigation.previous.page === 'fields' ? t('自定义字段', 'Custom fields') : t('任务状态', 'Task statuses')}</Button>}
                {route.section === 'triage' && route.entityId === 'slack' &&
                  <Button type="button" variant="ghost" onClick={() => backToIntegrations('slack')}><ArrowLeft size={14} aria-hidden="true" />返回 Slack</Button>}
                <Button type="button" className="secondary-button" onClick={() => showSettings('spaces', route.spaceId)}>← {t('空间设置', 'Space settings')}</Button>
              </div>
              {route.section === 'triage' ? <TriageSettings key={`${route.spaceId}:${route.entityId ?? ''}`} api={api} snapshot={snapshot} spaceId={route.spaceId} slackOnly={route.entityId === 'slack'}
                openTriage={() => navigate({ area: 'home', page: 'tasks', spaceId: route.spaceId, projectPage: 'triage' })} />
                : route.section === 'estimates' ? <SpacePlanningSettings key={`${route.spaceId}:estimates`} api={api} snapshot={snapshot} spaceId={route.spaceId} mode="estimates" />
                : route.section === 'iteration' ? <SpacePlanningSettings key={`${route.spaceId}:iteration`} api={api} snapshot={snapshot} spaceId={route.spaceId} mode="iteration"
                  openIterations={() => navigate({ area: 'home', page: 'tasks', spaceId: route.spaceId, projectPage: 'iterations' })} />
                : route.section === 'git' ? <GitSettings key={route.spaceId} api={api} snapshot={snapshot} spaceId={route.spaceId} />
                : <TasksPage key={`${route.spaceId}:${route.section}:${route.entityId ?? ''}`} api={api} snapshot={snapshot} spaceId={route.spaceId} page="config" currentTime={taskTime}
                  chooseLabelScope={chooseLabelScope}
                  settingsCategory={route.section === 'labels' ? 'labels' : 'types'} fixedSettingsCategory={route.section === 'labels'}
                  settingsTypeId={route.section === 'workflow' ? route.entityId : undefined}
                  settingsTypeTab={route.section === 'workflow' && navigation.previous?.area === 'settings'
                    ? navigation.previous.page === 'statuses' ? 'statuses'
                      : navigation.previous.page === 'fields' && navigation.previous.entityId && route.entityId ? 'fields' : undefined
                    : undefined} />}
            </> : <SpacesPage key={`${route.spaceId ?? 'index'}:${route.section ?? 'general'}`} api={api} snapshot={snapshot}
              selected={pageSpace} select={id => showSettings('spaces', id)} section={route.section === 'members' ? 'members' : undefined}
              openSection={(id, section) => showSettings('spaces', id, section)} create={() => setModal('space')} openAgents={openAgents} />}
          </>}
          {showMachines && <section className="team-page">
            {route.entityId === 'local' ? <>
              <header className="team-page-heading">
                <div><p className="team-muted">本机</p><h1>{machineAlias || snapshot.runtime.machine}</h1></div>
                <Button type="button" className="secondary-button" onClick={() => navigate({ ...route, entityId: undefined })}>返回机器列表</Button>
              </header>
              <LocalMachineOverview key={`${snapshot.account.current?.id ?? ''}:${snapshot.workspace.organizationId ?? ''}`} api={api} snapshot={snapshot}
                onAgentDuplicated={openDuplicatedAgent}
                openConversation={selectChat} openTask={previewTaskDetails} openAutomation={(id, spaceId) => navigate({ area: 'home', page: 'automation', spaceId, entityId: id })} />
            </> : <MachinesPage api={api} snapshot={snapshot} selected={route.entityId} select={id => navigate({ ...route, entityId: id })} openAgent={openAgents} />}
          </section>}
          {settingsPage === 'git' && organization && <GitSettings api={api} snapshot={snapshot} spaceId={pageSpace ?? undefined}
            openSpace={id => showSettings('spaces', id, 'git')} />}
          {settingsPage === 'integrations' && !jiraIntegrationRoute && organization && <IntegrationsPage key={integrationDirectoryKey} api={api} snapshot={snapshot} spaceId={pageSpace}
            openSkills={pageSpace ? () => openPage('skills', pageSpace) : undefined}
            slackDetail={!pageSpace && route.entityId === 'slack'}
            openSlack={!pageSpace ? () => showSettings('integrations', null, undefined, 'slack') : undefined}
            buglyDetail={!pageSpace && route.entityId === 'bugly'}
            openBugly={!pageSpace ? () => showSettings('integrations', null, undefined, 'bugly') : undefined}
            openBuglyTask={previewTaskDetails}
            tapdDetail={!pageSpace && route.entityId === 'tapd'}
            openTapd={!pageSpace ? () => showSettings('integrations', null, undefined, 'tapd') : undefined}
            openTapdExcel={!pageSpace ? () => showSettings('transfer', null, undefined, 'tapd') : undefined}
            azureDetail={!pageSpace && route.entityId === 'azure-devops'}
            openAzure={!pageSpace ? () => showSettings('integrations', null, undefined, 'azure-devops') : undefined}
            gitLabDetail={!pageSpace && route.entityId === 'gitlab-jihu' ? 'jihu' : !pageSpace && route.entityId === 'gitlab-selfHosted' ? 'selfHosted' : !pageSpace && route.entityId === 'gitlab-gitee' ? 'gitee' : !pageSpace && route.entityId === 'gitlab-gitcode' ? 'gitcode' : !pageSpace && route.entityId === 'gitlab-gongfeng' ? 'gongfeng' : undefined}
            openGitLab={!pageSpace ? kind => showSettings('integrations', null, undefined, `gitlab-${kind}`) : undefined}
            backToDirectory={() => backToIntegrations()}
            openLinear={!pageSpace ? () => navigate({ area: 'settings', page: 'transfer', entityId: 'linear' }) : undefined}
            openJira={!pageSpace ? () => showSettings('integrations', null, undefined, 'jira') : undefined}
            openSlackNotifications={!pageSpace ? () => showSettings('notifications', null, undefined, 'slack') : undefined}
            openSlackIntake={!pageSpace && snapshot.account.server && snapshot.workspace.taskWebhooks ? spaceId => showSettings('spaces', spaceId, 'triage', 'slack') : undefined}
            openSlackAgentTask={previewTaskDetails} openSlackAgentConversation={openTaskConversation}
            initialDirectoryPreferences={directoryPreferences.current.get(integrationDirectoryKey)}
            onDirectoryPreferencesChange={value => { directoryPreferences.current.set(integrationDirectoryKey, value) }} />}
          {defaultCategory && organization && <section className="destination-defaults">
            {defaultCategory === 'statuses' && <header className="team-page-heading"><h1>{t(taskDefaultLabels.statuses[0], taskDefaultLabels.statuses[1])}</h1></header>}
            <OrganizationTaskDefaults key={`${snapshot.account.current?.id}:${organization.id}:${defaultCategory}`} api={api} snapshot={snapshot} category={defaultCategory}
              chooseLabelScope={chooseLabelScope}
              expandedFieldId={defaultCategory === 'fields' ? route.entityId : undefined}
              openType={(spaceId, typeId, fieldId) => {
                if (route.area === 'settings' && route.page === 'fields' && route.entityId !== fieldId) navigation.replace({ ...route, entityId: fieldId }, route)
                showSettings('spaces', spaceId, 'workflow', typeId)
              }} />
          </section>}
          {(settingsPage === 'transfer' || jiraIntegrationRoute) && organization && <TransferPage
            key={`${snapshot.account.server}:${snapshot.account.current?.id}:${organization.id}:${settingsPage}:${route.entityId ?? ''}`}
            api={api} snapshot={snapshot} openTasks={id => openPage('tasks', id)} initialSource={route.entityId === 'linear' || route.entityId === 'jira' || route.entityId === 'tapd' ? route.entityId : undefined}
            openJiraAccount={route.entityId === 'jira' && !fromPersonalBindings ? () => showSettings('account-bindings', null, undefined, 'jira') : undefined}
            returnTo={route.entityId === 'tapd' ? { label: '返回 TAPD 集成', open: () => showSettings('integrations', null, undefined, 'tapd') } : route.entityId === 'jira' && fromPersonalBindings ? { label: '返回第三方账号绑定', open: () => moveHistory(-1) }
              : route.entityId === 'linear' || route.entityId === 'jira' ? { label: '返回外部应用集成', open: () => backToIntegrations() } : undefined} />}
          {(settingsPage === 'members' || route.area === 'members' && route.page === 'people') && <MembersPage api={api} snapshot={snapshot}
            invite={() => setModal('invite')} openDirect={supportsDirect ? id => openDirectMessage(id, true) : undefined}
            viewProfile={id => { setMemberProfileId(id); setModal('member-profile') }}
            directory={settingsPage === 'members' ? {
              externalSelected: route.entityId === 'external-accounts',
              select: external => showSettings('members', null, undefined, external ? 'external-accounts' : undefined),
              openIntegrations: () => showSettings('integrations'),
              openPersonalBindings: () => showSettings('account-bindings'),
            } : undefined} />}
          {organization && activePage.id === 'inbox' && <InboxPage api={api} snapshot={snapshot} all={inboxItems} openTask={previewTaskDetails}
            openTaskComment={(id, commentId) => previewTaskDetails(id, undefined, commentId)} openDocument={openDocument} openConversation={selectChat} openConversationReply={openConversationReply} />}
          {organization && route.area === 'home' && route.page === 'tasks' && <TasksPage key={pageSpace ?? 'personal'} api={api} snapshot={snapshot}
            currentTime={taskTime} triageCount={pageSpace ? triageCounts.get(pageSpace) : undefined}
            chooseLabelScope={chooseLabelScope}
            spaceId={pageSpace} taskId={route.entityId ?? null} commentId={route.commentId} openTaskLink={openLinkedTask}
            initialDraft={searchCreate?.kind === 'task' && pageSpace === searchCreate.spaceId && route.projectPage === 'tasks' ? blankSearchTaskDraft : undefined}
            onConsumeDraft={() => setSearchCreate(undefined)}
            page={route.projectPage ?? 'tasks'} onPageChange={page => navigate({ ...route, projectPage: page, iterationId: undefined, iterationView: undefined, iterationStatus: undefined, epicId: undefined, planningTab: undefined, planningFilterGroup: undefined, planningFilterKey: undefined, planningFilterName: undefined, entityId: undefined, commentId: undefined, conversationId: undefined, newTaskChat: undefined, agentId: undefined, taskRemoteTargetId: undefined, viewId: undefined })}
            iterationView={route.iterationView} onIterationViewChange={iterationView => navigate({ ...route, iterationId: undefined, iterationView, entityId: undefined, commentId: undefined,
              planningTab: undefined, planningFilterGroup: undefined, planningFilterKey: undefined, planningFilterName: undefined })}
            iterationStatus={route.iterationStatus}
            iterationId={route.iterationId} onSelectIteration={(iterationId, tab) => navigate({ ...route, iterationId, epicId: undefined, planningTab: tab, planningFilterGroup: undefined, planningFilterKey: undefined, planningFilterName: undefined, entityId: undefined, commentId: undefined })}
            epicId={route.epicId} onSelectEpic={epicId => navigate({ ...route, epicId, iterationId: undefined, planningTab: undefined, planningFilterGroup: undefined, planningFilterKey: undefined, planningFilterName: undefined, entityId: undefined, commentId: undefined })}
            consumeEpicCreate={searchCreate?.kind === 'epic' && pageSpace === searchCreate.spaceId && route.projectPage === 'epics' ? () => setSearchCreate(undefined) : undefined}
            planningTab={route.planningTab} planningFilter={route.planningFilterGroup && route.planningFilterKey !== undefined && route.planningFilterName !== undefined && (route.epicId || route.iterationId) ? { id: (route.epicId || route.iterationId)!, group: route.planningFilterGroup, key: route.planningFilterKey, name: route.planningFilterName } : undefined}
            onPlanningTabChange={(planningTab, filter) => navigate({ ...route, planningTab, planningFilterGroup: filter?.group, planningFilterKey: filter?.key, planningFilterName: filter?.name })}
            openEpicSpace={(spaceId, taskId) => navigate({ area: 'home', page: 'tasks', spaceId, projectPage: 'epics', entityId: taskId })}
            viewId={route.viewId ?? ''} onViewChange={viewId => navigate({ ...route, projectPage: viewId ? 'views' : route.projectPage, viewId: viewId || undefined, entityId: undefined, commentId: undefined, conversationId: undefined, newTaskChat: undefined, agentId: undefined, taskRemoteTargetId: undefined })}
            openTriageSettings={space => showSettings('spaces', space, 'triage')}
            triageFavorite={pageSpace ? { selected: favoriteTriageSpaces.includes(pageSpace), toggle: () => toggleTriageFavorite(pageSpace) } : undefined}
            openIterationSettings={space => showSettings('spaces', space, 'iteration')}
            openModuleSettings={space => showSettings('spaces', space)}
            onSelectTask={id => navigate({ ...route, entityId: id ?? undefined, commentId: undefined, conversationId: undefined, newTaskChat: undefined, agentId: undefined, taskRemoteTargetId: undefined })}
            openChat={openTaskConversation} newTaskChat={openNewTaskChat} runTask={runTask} openDocument={openDocument}
            draftTaskWithAgent={draftTaskWithAgent} sendKey={preferences.sendKey} branchShortcut={preferences.shortcuts.copyTaskBranch} openMove={showMoveTask} />}
          {organization && activePage.id === 'market' && <MarketPage key={JSON.stringify([snapshot.account.current?.id, snapshot.workspace.organizationId])} api={api} snapshot={snapshot} spaceId={pageSpace} openAgent={openAgents}
            openSkillLibrary={(spaceId, libraryId) => navigate({ area: 'home', page: 'skills', spaceId, entityId: libraryId })} />}
          {organization && route.area === 'home' && route.page === 'skills' && (route.entityId === 'connectors' && pageSpace
            ? <IntegrationsPage api={api} snapshot={snapshot} spaceId={pageSpace} openSkills={() => openPage('skills', pageSpace)} />
            : <SpaceSkillsPage api={api} snapshot={snapshot} spaceId={pageSpace} selectedSkillId={route.entityId} openMarket={() => openPage('market', pageSpace)}
              openIntegrations={spaceId => navigate({ area: 'home', page: 'skills', spaceId, entityId: 'connectors' })} />)}
          {organization && route.area === 'home' && route.page === 'documents' && <DocumentsPage key={pageSpace ?? 'personal'} api={api} snapshot={snapshot}
            spaceId={pageSpace ?? undefined} documentId={route.entityId ?? null} collectionId={route.documentCollectionId}
            onSelect={(id, collectionId) => navigate({ ...route, entityId: id ?? undefined, documentCollectionId: collectionId, documentTaskId: undefined })}
            onDraftStateChange={onDocumentDraftChange} openWorkspaceLink={openWorkspaceLink}
            taskId={route.documentTaskId} openDocumentTask={id => navigate({ ...route, documentTaskId: id })}
            closeDocumentTask={() => {
              const previous = navigation.previous
              if (previous?.area === 'home' && previous.page === 'documents' && previous.entityId === route.entityId && !previous.documentTaskId) navigation.move(-1)
              else navigate({ ...route, documentTaskId: undefined }, true)
            }}
            openDocument={openDocument} openTaskChat={openTaskConversation} newTaskChat={openNewTaskChat} runTask={runTask} openTaskLink={openLinkedTask} openMoveTask={showMoveTask}
            draftTaskWithAgent={draftTaskWithAgent} sendKey={preferences.sendKey} branchShortcut={preferences.shortcuts.copyTaskBranch}
            openLibrary={(id, target) => navigate({ area: 'home', page: 'documents', spaceId: id ?? undefined,
              entityId: target?.documentId, documentCollectionId: target?.collectionId })} openTask={previewTaskDetails}
            useInChat={document => { try { addDraftReferences([documentContextText(document, language)], true) } catch (error) { setFailure(formatError(error)) } }} />}
          {organization && route.area === 'home' && route.page === 'automation' && <AutomationPage key={`${snapshot.account.current?.id}:${organization.id}:${pageSpace ?? 'all'}:${route.assistantAutomationOnly ?? false}`} api={api} snapshot={snapshot} sendManual={sendManual} spaceId={pageSpace} assistantOnly={route.assistantAutomationOnly} openConversation={id => {
            const origin = route, actorId = snapshot.account.current?.id, orgId = snapshot.workspace.organizationId
            void api.snapshot().then(latest => {
              if (currentRoute.current !== origin || latest.account.current?.id !== actorId || latest.workspace.organizationId !== orgId || !origin.entityId ||
                !latest.workspace.operations?.automations.some(rule => rule.id === origin.entityId && (!origin.spaceId || rule.spaceId === origin.spaceId)) ||
                !latest.workspace.operations.runs.some(run => run.operationId === origin.entityId && run.conversationId === id) ||
                !latest.conversations.some(chat => chat.id === id)) return
              resetComposer()
              navigate({ ...origin, conversationId: id })
            }).catch(error => setFailure(formatError(error)))
          }} selectedId={route.entityId ?? null} selectAutomation={id => navigate({ ...route, entityId: id ?? undefined, conversationId: undefined })} />}
          {showCrews && <CrewsPage key={route.area === 'members' ? route.page : 'settings'} api={api} snapshot={snapshot} sendManual={sendManual}
            spaceId={pageSpace} mine={route.area === 'members' && route.page === 'my-crews'} openConversation={openCrewConversation}
            openTask={previewTaskDetails} runTask={runTask} selectedId={route.entityId ?? null} selectCrew={id => navigate({ ...route, entityId: id ?? undefined })} />}
          {!organization && (area.id === 'home' || area.id === 'chat') && <div className="team-page">
            <header className="team-page-heading"><h1>组织</h1></header>
            <div className="team-inline"><Button className="team-primary" disabled={busy} onClick={() => setModal('organization')}>创建组织</Button>
              <Button className="secondary-button" disabled={busy} onClick={() => setModal('join')}>用邀请码加入</Button></div>
          </div>}

          {showAssistant && (() => {
            const inShareMode = !!chat && shareSelection?.conversationId === chat.id
            const selectedShareSet = new Set(inShareMode ? shareSelection.keys : [])
            const shareEntries: ShareMessageEntry[] = chat ? chat.turns.flatMap((turn, index) => {
              if (turn.repositoryDelivery) return []
              const draft = taskDraft?.turnId === turn.id ? taskDraft : undefined
              const draftTurn = !!draft || chat.sharing.draftTurnId === turn.id
              const senderPerson = turn.authorName
                ? (snapshot.workspace.members.find(member => member.name === turn.authorName) ?? { id: `author:${turn.authorName}`, name: turn.authorName })
                : (snapshot.account.current ?? { id: 'local-user', name: t('我', 'Me') })
              const requirementText = draftTurn ? readTaskDraftPrompt(turn.prompt)?.requirement : undefined
              const taskContextPart = remoteTask ? splitRemoteTaskPrompt(turn.prompt) : undefined
              const handoffPart = index === 0 && (operationRun?.handoff || operationRun?.from) ? readCrewHandoffPrompt(turn.prompt) : undefined
              const draftResult = draftTurn && turn.state === 'completed' ? parseTaskDraftReply(turn.reply) : undefined
              const userText = (requirementText ?? handoffPart?.prompt ?? taskContextPart?.instruction ?? turn.prompt).trim()
              const replyText = draftResult ? `${draftResult.title}\n\n${draftResult.description}`.trim() : extractFinalReply(turn, !draftResult)
              const items: ShareMessageEntry[] = []
              if (userText) items.push({ key: shareEntryKey(turn.id, 'prompt'), turnId: turn.id, part: 'prompt', turn, authorName: senderPerson.name, text: userText })
              if (turn.state === 'completed' && replyText) items.push({ key: shareEntryKey(turn.id, 'reply'), turnId: turn.id, part: 'reply', turn, authorName: agent.name, text: replyText })
              return items
            }) : []
            const body = <div className={chat ? 'workspace-body has-chat' : 'workspace-body empty-chat'}>
            {chat ? <>
              {conversationCrew && (previousCrewRun || nextCrewRun) && <nav className="product-crew-stages" aria-label="小队交接记录">
                {previousCrewRun && <Button className="secondary-button" type="button" onClick={() => openCrewConversation(previousCrewRun.conversationId, previousCrewRun.taskId)}><ArrowLeft size={14} />上一环节</Button>}
                <span>{conversationCrew.name}</span>
                {nextCrewRun && <Button className="secondary-button" type="button" onClick={() => openCrewConversation(nextCrewRun.conversationId, nextCrewRun.taskId)}>下一环节<ArrowRight size={14} /></Button>}
              </nav>}
              <div className="transcript" ref={transcript} onScroll={event => {
                const log = event.currentTarget
                setFollow(log.scrollHeight - log.scrollTop - log.clientHeight < 48)
              }}>
                <div className="transcript-inner">
                {chat.branchSource && <div className="conversation-branch-source"><Button type="button" variant="ghost" size="sm"
                  onClick={() => openConversationReply(chat.branchSource!.conversationId, chat.branchSource!.turnId)}>
                  <GitFork size={15} aria-hidden="true" /><span>{t('来源会话', 'Source conversation')} · {chat.branchSource.title}</span>
                </Button></div>}
                {chat.turns.map((turn, index) => {
                  if (turn.repositoryDelivery) return null
                  const draft = taskDraft?.turnId === turn.id ? taskDraft : undefined
                  const draftTurn = !!draft || chat.sharing.draftTurnId === turn.id
                  const created = draft?.createdTaskId ? allTasks.find(task => task.id === draft.createdTaskId) : undefined
                  const slackDraftAvailable = draft?.source !== 'slack' || !!snapshot.workspace.slackAgentMessages?.some(message => message.draftConversationId === chat.id && message.status === 'pending')
                  const canReview = !!draft && slackDraftAvailable && !draft.createdTaskId && !!writableDraftSpace && chat.sharing.canManage && !chat.sharing.archived && !activeHere && !runningElsewhere && turn.state === 'completed'
                  const canRetry = !!draft && draft.source !== 'slack' && !draft.createdTaskId && !!writableDraftSpace && chat.sharing.canManage && !chat.sharing.archived && !busy && !sending &&
                    turn.attachments.length === 0 && (turn.state === 'failed' || turn.state === 'stopped')
                  const senderPerson = turn.authorName
                    ? (snapshot.workspace.members.find(member => member.name === turn.authorName) ?? { id: `author:${turn.authorName}`, name: turn.authorName })
                    : (snapshot.account.current ?? { id: 'local-user', name: t('我', 'Me') })
                  const requirementText = draftTurn ? readTaskDraftPrompt(turn.prompt)?.requirement : undefined
                  const taskContextPart = remoteTask ? splitRemoteTaskPrompt(turn.prompt) : undefined
                  const handoffPart = index === 0 && (operationRun?.handoff || operationRun?.from) ? readCrewHandoffPrompt(turn.prompt) : undefined
                  const draftResult = draftTurn && turn.state === 'completed' ? parseTaskDraftReply(turn.reply) : undefined
                  const userText = (requirementText ?? handoffPart?.prompt ?? taskContextPart?.instruction ?? turn.prompt).trim()
                  const replyText = draftResult ? `${draftResult.title}\n\n${draftResult.description}`.trim() : extractFinalReply(turn, !draftResult)
                  const userReceipt = replyReceipt?.turnId === turn.id && replyReceipt.part === 'prompt' ? replyReceipt.action : undefined
                  const aiReceipt = replyReceipt?.turnId === turn.id && replyReceipt.part === 'reply' ? replyReceipt.action : undefined
                  const userKey = shareEntryKey(turn.id, 'prompt')
                  const replyKey = shareEntryKey(turn.id, 'reply')
                  return <div key={turn.id} className="product-transcript-turn" data-turn-id={turn.id} data-reply-target={(turn.id === replyAnchor || turn.id === highlightedTurnId) || undefined} tabIndex={turn.id === replyAnchor ? -1 : undefined}>
                    <TranscriptTurn turn={turn} chatTurns={chat.turns} agent={composerAgent} runtimeLabel={turn.runSource ? localRuntime(snapshot, turn.runSource.runtimeId).name : chatRuntimeLabel}
                      userAvatar={<AccountAvatar api={api} snapshot={snapshot} person={senderPerson} size={32} />}
                      onJumpQuote={jumpToTurn}
                      downloadConversationFile={api.downloadConversationAttachment ? id => action(api.downloadConversationAttachment!(chat.id, id)) : undefined}
                      downloadCrewFile={chat.sharing.crewId && api.downloadCrewArtifact ? id => action(api.downloadCrewArtifact!(chat.id, id)) : undefined}
                      shareMode={inShareMode}
                      userSelected={selectedShareSet.has(userKey)}
                      onToggleUserSelect={userText ? checked => toggleShareKey(chat.id, userKey, checked) : undefined}
                      replySelected={selectedShareSet.has(replyKey)}
                      onToggleReplySelect={turn.state === 'completed' && replyText ? checked => toggleShareKey(chat.id, replyKey, checked) : undefined}
                      userActions={!inaccessible && !!userText && <div className="conversation-reply-actions" role="group" aria-label={t('消息操作', 'Message actions')}>
                        {userReceipt && <FeedbackNotice tone="success" message={userReceipt === 'copy' ? t('已复制', 'Copied') : t('已分享', 'Shared')} />}
                        <Button type="button" variant="ghost" size="sm" mode="icon" title={t('复制消息', 'Copy message')}
                          aria-label={t('复制消息', 'Copy message')} onClick={() => action(api.copyText(userText), () => setReplyReceipt({ turnId: turn.id, part: 'prompt', action: 'copy' }))}>
                          {userReceipt === 'copy' ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                        </Button>
                        {!readOnly && <Button type="button" variant="ghost" size="sm" mode="icon" title={t('引用消息', 'Quote message')} aria-label={t('引用消息', 'Quote message')} disabled={sending}
                          onClick={() => quoteMessage({ turnId: turn.id, part: 'prompt', authorName: senderPerson.name, text: userText })}><Quote size={15} aria-hidden="true" /></Button>}
                        <Button type="button" variant="ghost" size="sm" mode="icon"
                          title={t('分享消息', 'Share message')} aria-label={t('分享消息', 'Share message')}
                          onClick={() => enterShareMode(chat.id, userKey)}><Share2 size={15} aria-hidden="true" /></Button>
                        {chat.sharing.canBranch && <Button type="button" variant="ghost" size="sm" mode="icon" disabled={sending}
                          title={t('从此消息创建分支', 'Branch from this message')} aria-label={t('从此消息创建分支', 'Branch from this message')}
                          onClick={() => setReplyAction({ conversationId: chat.id, turnId: turn.id, part: 'prompt', action: 'branch', text: userText, authorLabel: senderPerson.name })}><GitFork size={15} aria-hidden="true" /></Button>}
                      </div>}
                      openLink={href => action(api.openLink(href))} openTaskLink={openLinkedTask}
                      copyText={api.copyText}
                      waiting={snapshot.pendingApproval?.some(request => request.conversationId === chat.id && request.turnId === turn.id) ||
                        snapshot.pendingUserInput?.some(request => request.conversationId === chat.id && request.turnId === turn.id && request.delivery !== 'async')}
                      interactions={!readOnly && <div className="conversation-interactions">
                        {snapshot.workspace.managedCrew?.approvals.filter(request => request.conversationId === chat.id && request.turnId === turn.id)
                          .map(request => <CrewApprovalCard key={request.id} api={api} request={request} />)}
                        {snapshot.pendingApproval?.filter(request => request.conversationId === chat.id && request.turnId === turn.id).map(request => <CodexApproval key={request.id} api={api} request={request} runtimeLabel={turn.runSource ? localRuntime(snapshot, turn.runSource.runtimeId).name : chatRuntimeLabel} />)}
                        {snapshot.pendingUserInput?.filter(request => request.conversationId === chat.id && request.turnId === turn.id).map(request => <CodexQuestion key={request.id} api={api} request={request} runtimeLabel={chatRuntimeLabel}
                          confirmFullAccess={request.delivery === 'async' && codexFollowUp !== 'steer' && chat.runtime.access === 'full-access' && chat.runtime.collaborationMode !== 'plan'} />)}
                      </div>}
                      requirement={requirementText}
                      draftRequestContext={draft && <AgentTaskDraftRequestContext session={draft} snapshot={snapshot} />}
                      taskContext={taskContextPart}
                      runStatus={index === chat.turns.length - 1 ? remoteRunStatus : undefined}
                      handoff={handoffPart}
                      replyActions={!inaccessible && turn.state === 'completed' && !!replyText && <div className="conversation-reply-actions" role="group" aria-label={t('回复操作', 'Reply actions')}>
                        <Button type="button" variant="ghost" size="sm" mode="icon" title={t('复制回复', 'Copy reply')}
                          aria-label={t('复制回复', 'Copy reply')} onClick={() => action(api.copyText(replyText), () => setReplyReceipt({ turnId: turn.id, part: 'reply', action: 'copy' }))}>
                          {aiReceipt === 'copy' ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                        </Button>
                        {!readOnly && <Button type="button" variant="ghost" size="sm" mode="icon" title={t('引用回复', 'Quote reply')} aria-label={t('引用回复', 'Quote reply')} disabled={sending}
                          onClick={() => quoteMessage({ turnId: turn.id, part: 'reply', authorName: agent.name, text: replyText })}><Quote size={15} aria-hidden="true" /></Button>}
                        <Button type="button" variant="ghost" size="sm" mode="icon"
                          title={t('分享回复', 'Share reply')} aria-label={t('分享回复', 'Share reply')}
                          onClick={() => enterShareMode(chat.id, replyKey)}><Share2 size={15} aria-hidden="true" /></Button>
                        {chat.sharing.canBranch && <Button type="button" variant="ghost" size="sm" mode="icon" disabled={sending}
                          title={t('从此回复创建分支', 'Branch from this reply')} aria-label={t('从此回复创建分支', 'Branch from this reply')}
                          onClick={() => setReplyAction({ conversationId: chat.id, turnId: turn.id, part: 'reply', action: 'branch', text: replyText, authorLabel: agent.name })}><GitFork size={15} aria-hidden="true" /></Button>}
                        {aiReceipt && <FeedbackNotice tone="success" message={aiReceipt === 'copy' ? t('已复制', 'Copied') : t('已分享', 'Shared')} />}
                      </div>}
                      draftResult={draftResult} />
                    {turn.crewGit && <CrewGitReceipt git={turn.crewGit} />}
                    {draft && <AgentTaskDraftOutcome session={draft} chat={chat} turn={turn} snapshot={snapshot} task={created}
                      review={canReview ? () => setAgentReview({ chatId: chat.id, turnId: turn.id }) : undefined}
                      retry={canRetry ? () => retryTaskDraft(chat, turn) : undefined}
                      openTask={() => { if (created) previewTaskDetails(created.id) }}
                      returnsToTriage={returnsToTriage} openBoard={() => navigate({ area: 'home', page: 'tasks', spaceId: draft.spaceId, projectPage: returnsToTriage ? 'triage' : undefined })} />}
                  </div>
                })}
                  {!!chat.forwarded?.length && <section className="product-chat-forwards" aria-label="会话转发记录">
                    <h2>会话转发</h2>
                    {chat.forwarded.map(item => <article key={item.id} className="team-card team-row">
                      <div><small>{item.from} · {new Date(item.createdAt).toLocaleString()}</small><strong>{item.title}</strong>{item.note && <p>{item.note}</p>}</div>
                      <Button type="button" className="secondary-button" disabled={sending} onClick={() => selectChat(item.sourceId, '', chatDestination)}>{t('打开原会话', 'Open original conversation')}</Button>
                    </article>)}
                  </section>}
                </div>
              </div>
              {!follow && <Button type="button" className="jump-button" aria-label={t('跳到最新消息', 'Jump to latest message')} title={t('跳到最新消息', 'Jump to latest message')} onClick={() => setFollow(true)}><ArrowDown size={17} /></Button>}
            </> : <div className="welcome">
              <AgentIcon agent={agent} size={33} />
              <h1>{t(`和${agentDisplayName}开始对话`, `Start a conversation with ${agentDisplayName}`)}</h1>
              {taskChatContext ? <p>{t(`第一条消息会附带 ${taskChatContext.key} 的任务内容。`, `The first message includes the details of ${taskChatContext.key}.`)} {remoteComposer && t('配对机器以只读权限运行。', 'The paired machine runs with read-only access.')}</p>
                : guideDraft ? <p>{t(builtInAssistantDescription.zh, builtInAssistantDescription.en)}</p>
                : profile?.description ? <p>{profile.description}</p> : !profile && <p>{t('用本机 Codex 分析代码、梳理想法和规划下一步。', 'Use Codex on this device to analyze code, organize ideas, and plan your next steps.')}</p>}
            </div>}

            <div className="conversation-controls">
              {inShareMode && chat ? (
                <ChatShareBar
                  api={api}
                  snapshot={snapshot}
                  chat={chat}
                  entries={shareEntries}
                  selectedKeys={shareSelection.keys}
                  onToggleAll={checked => setShareSelection({ conversationId: chat.id, keys: checked ? shareEntries.map(item => item.key) : [] })}
                  onCancel={() => setShareSelection(undefined)}
                  onForwardSingle={entry => {
                    setShareSelection(undefined)
                    setReplyAction({ conversationId: chat.id, turnId: entry.turnId, part: entry.part, action: 'share', text: entry.text, authorLabel: entry.authorName })
                  }}
                />
              ) : <>
              {!readOnly && <ChatQueuedMessages key={chat?.id} messages={queuedFollowUps} cancel={api.cancelLocalRun ? id => action(api.cancelLocalRun!(id)) : undefined} />}
              {readOnly ? <div className="chat-readonly">
                <Lock size={16} /><span>{chat?.sharing.archived ? t('此会话已归档，可回看历史。', 'This conversation is archived. You can still read its history.')
                  : channelMentionSource ? t('频道提及的私有运行记录', 'Private run from a channel mention')
                  : chat?.sharing.slackAssistant ? t('Slack 私信 · 在原线程继续', 'Slack direct message · Continue in the original thread')
                  : directChatBlocked ? t('此 Agent 已关闭私聊，请选择其他 Agent 或联系管理者。', 'This agent has turned off direct chats. Choose another agent or contact an administrator.')
                  : remoteAutomation ? t('自动化运行记录', 'Automation run')
                  : remoteTask && !remoteMachine && chat?.sharing.canManage ? t('此任务会话需要配对机器。', 'Pair a machine to run this task conversation.')
                  : unboundChatAgent ? t('此 Agent 未绑定执行机器。', 'No execution machine is assigned to this agent.')
                  : !remoteTask && remoteMachine && (chat?.sharing.taskId || taskDraft || operationRun) ? t('此会话需要在本机执行。', 'Run this conversation on its assigned computer.')
                  : inaccessible ? t('当前会话或 Agent 已不可访问。', 'This conversation or agent is no longer accessible.')
                  : t('当前仅可查看历史。', 'You can only view the conversation history.')}</span>
                {mentionChannel && <Button type="button" className="secondary-button" onClick={() => openChannel(mentionChannel.id)}>{t('返回来源频道', 'Back to source channel')}</Button>}
                {channelMentionSource && activeKind === 'turn' && chat && <Button type="button" className="secondary-button"
                  disabled={chat.turns.at(-1)?.state === 'stopping'} onClick={() => action(api.stop(chat.id))}>停止运行</Button>}
                {remoteMachine && (!remoteAutomation || remoteRun) && <Button type="button" className="secondary-button" data-execution-state={executionStatus?.state} onClick={() => navigate({ area: 'settings', page: 'runtime', entityId: remoteMachine.id })}>
                  {executionStatus ? <ExecutionMachineIndicator status={executionStatus} visibleLabel={executionStatus.label} /> : '查看执行机器'}
                </Button>}
                {remoteOwnerRunning && chat && <Button type="button" className="secondary-button" onClick={() => action(api.stop(chat.id))}>{remoteRun?.state === 'queued' ? '取消排队' : '停止远程运行'}</Button>}
                {automationRule && <Button type="button" className="secondary-button" onClick={() => navigate({ area: 'home', page: 'automation', spaceId: automationRule.spaceId, entityId: automationRule.id, assistantAutomationOnly: automationRule.builtInAssistant })}>查看自动化规则</Button>}
                {!remoteAutomation && unboundChatAgent?.authorization.permission === 'manage' && !unboundChatAgent.authorization.archived && !chat?.sharing.archived && <Button type="button" className="secondary-button"
                  onClick={() => openAgents(unboundChatAgent.authorization.spaceId, unboundChatAgent.id)}>打开 Agent 设置</Button>}
                {chat?.sharing.canRequestAgent && chat.agent && <Button type="button" className="secondary-button" disabled={requested === chat.id}
                  onClick={() => action(api.workspaceCommand({ type: 'agent.request', id: chat.agent!.id }), () => setRequested(chat.id))}>
                  {requested === chat.id ? '已提交申请' : '申请使用 Agent'}
                </Button>}
                {inaccessible && <Button type="button" className="secondary-button" onClick={() => selectChat(null)}>新建会话</Button>}
              </div> : <form className="composer chat-thread-composer" onSubmit={send}>
                {slashMenuOpen && (
                  <SlashCommandMenu
                    sections={slashSections}
                    allItems={slashCommands}
                    query={slashMatch?.query ?? ''}
                    activeIndex={slashActiveIndex}
                    originFilter={slashOrigin}
                    loadingDynamic={loadingDynamicSlash}
                    onOriginFilterChange={origin => { setSlashOrigin(origin); setSlashActiveIndex(0) }}
                    onActiveIndexChange={setSlashActiveIndex}
                    onSelect={selectSlashCommand}
                    onRefresh={() => loadDynamicSlashCommands(true)}
                  />
                )}
                {activeSlashCommand && (
                  <SlashCommandChip
                    command={activeSlashCommand}
                    mcpArgs={activeSlashArgs}
                    missingArg={missingSlashArg}
                    onMcpArgChange={(name, value) => {
                      setActiveSlashArgs(current => ({ ...current, [name]: value }))
                      if (missingSlashArg === name && value.trim()) setMissingSlashArg(undefined)
                    }}
                    onSubmit={() => input.current?.form?.requestSubmit()}
                    onClear={() => {
                      setActiveSlashCommand(null)
                      setActiveSlashArgs({})
                      setMissingSlashArg(undefined)
                      requestAnimationFrame(() => input.current?.focus())
                    }}
                  />
                )}
                {draftQuote && <div className="composer-quote-bar" role="note" aria-label={t('引用的消息', 'Quoted message')}>
                  <span className="composer-quote-accent" aria-hidden="true" />
                  <span className="composer-quote-text" title={`${draftQuote.authorName}: ${draftQuote.text}`}>
                    <strong>{draftQuote.authorName}:</strong>
                    <span>{draftQuote.text.replace(/\s+/g, ' ').trim()}</span>
                  </span>
                  <Button type="button" variant="ghost" size="sm" mode="icon" className="composer-quote-clear"
                    aria-label={t('移除引用', 'Remove quote')} title={t('移除引用', 'Remove quote')}
                    onClick={() => setDraftQuote(undefined)}><X size={14} aria-hidden="true" /></Button>
                </div>}
                {attachments.length > 0 && <div className="attachments">
                  {attachments.map(item => <span className="attachment" key={item.id} title={item.name}><Image size={15} /><span>{item.name}</span><Button type="button" aria-label={t(`移除 ${item.name}`, `Remove ${item.name}`)} disabled={sending} onClick={() => setAttachments(list => list.filter(value => value.id !== item.id))}><X size={14} /></Button></span>)}
                </div>}
                <FeedbackNotice tone="error" message={!builtInDraftAllowed && t('所选空间已不可用，请新建普通对话或选择有权限的空间。', 'Choose an accessible space or start a regular conversation.')} />
                <FeedbackNotice tone="error" message={localImages.length > 0 && (remoteMachine
                  ? t('请用「上传会话附件」添加可跨机读取的文件。', 'Use conversation attachments to upload files for runs on another machine.')
                  : piMode && t('Pi 使用文本对话。请移除图片或切换 Runtime。', 'Pi accepts text only. Remove the images or choose another runtime.'))} />
                {builtInSpaceId && assistantKnowledgeCount > 0 && <p className="team-muted">{snapshot.workspace.spaces.find(space => space.id === builtInSpaceId)?.name ?? t('所选空间', 'Selected space')}{t(` 已绑定 ${assistantKnowledgeCount} 份知识文档。`, ` · Linked documents: ${assistantKnowledgeCount}.`)}</p>}
                <Textarea ref={input} aria-label={t('消息', 'Message')} placeholder={activeSlashCommand?.argumentHint ? t(`输入 ${activeSlashCommand.argumentHint} 后按 Enter…`, `Enter ${activeSlashCommand.argumentHint} and press Enter…`) : chat ? t(`继续和${agentDisplayName}对话…`, `Continue with ${agentDisplayName}…`) : guideDraft ? t('想了解 CrewMesh 的哪个功能？', 'What would you like to know about CrewMesh?') : t('今天想处理什么？', 'What would you like to work on?')} value={draft} maxLength={32_000} readOnly={sending} onChange={event => {
                  const nextValue = event.target.value
                  if (performance.now() < suppressEnterNewlineRef.current && nextValue === '\n' && draft === '') return
                  setDraft(nextValue)
                  setSlashDismissedKey(undefined)
                  setSlashActiveIndex(0)
                  syncSlashFromInput(nextValue, event.target.selectionStart)
                }} onClick={event => syncSlashFromInput(event.currentTarget.value, event.currentTarget.selectionStart)}
                  onKeyUp={event => {
                    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End') {
                      syncSlashFromInput(event.currentTarget.value, event.currentTarget.selectionStart)
                    }
                  }}
                  onFocus={() => loadDynamicSlashCommands(false)}
                  onBlur={() => setSlashMatch(null)}
                  onKeyDown={event => {
                  if (slashMenuOpen && !event.nativeEvent.isComposing) {
                    if (event.key === 'ArrowDown') {
                      event.preventDefault()
                      if (flatSlashItems.length) setSlashActiveIndex(index => (index + 1) % flatSlashItems.length)
                      return
                    }
                    if (event.key === 'ArrowUp') {
                      event.preventDefault()
                      if (flatSlashItems.length) setSlashActiveIndex(index => (index - 1 + flatSlashItems.length) % flatSlashItems.length)
                      return
                    }
                    if (event.key === 'Escape') {
                      event.preventDefault()
                      setSlashDismissedKey(`${draft}:${slashMatch!.start}`)
                      setSlashMatch(null)
                      return
                    }
                    if ((event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey)) && flatSlashItems[slashActiveIndex]) {
                      event.preventDefault()
                      event.stopPropagation()
                      selectSlashCommand(flatSlashItems[slashActiveIndex])
                      return
                    }
                  }
                  if (event.key === 'Backspace' && activeSlashCommand && !draft && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    setActiveSlashCommand(null)
                    return
                  }
                  if (event.key === 'Escape' && activeSlashCommand && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    setActiveSlashCommand(null)
                    return
                  }
                  if (event.key === 'Escape' && draftQuote && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    setDraftQuote(undefined)
                    return
                  }
                  if (submitsMessage(event.nativeEvent, preferences.sendKey)) {
                    event.preventDefault()
                    event.currentTarget.form?.requestSubmit()
                  }
                }} />
                <div className="composer-toolbar">
                  {taskRemoteTargetChanged && splitTask && profile &&
                    <Button type="button" variant="outline" title={t('请确认本轮执行机器', 'Confirm the machine for this run')} data-execution-state="unavailable"
                      onClick={() => navigation.replace({ ...splitTask, taskRemoteTargetId: remoteMachine?.id }, splitTask)}>
                      <CircleAlert size={15} aria-hidden="true" />{remoteMachine ? `使用 ${remoteMachine.name}` : '改用本机'}
                    </Button>}
                  {(!remoteComposer || pairedCrewComposer || canAttachConversationFiles) && <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild><Button type="button" className="icon-button" aria-label={t('添加附件', 'Add attachment')} title={t('添加附件', 'Add attachment')}><Plus size={18} /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent side="top" align="start" aria-label={t('添加附件', 'Add attachment')}
                      onCloseAutoFocus={event => { if (document.querySelector('dialog:modal')) event.preventDefault() }}>
                      {canAttachConversationFiles && <DropdownMenuItem disabled={sending || attachments.length >= maxConversationAttachments} onSelect={addConversationFiles}>
                        <Upload size={16} aria-hidden="true" />{t('上传会话附件', 'Upload a conversation attachment')}</DropdownMenuItem>}
                      {!remoteComposer && (api.chooseChatFiles ? <DropdownMenuItem disabled={sending}
                        onSelect={addLocalChatFiles}><Upload size={16} aria-hidden="true" />{t('本地文件', 'Local files')}</DropdownMenuItem> : <>
                      <DropdownMenuItem disabled={sending}
                        onSelect={() => action(api.chooseImages(), result => { if (result) setAttachments(result) })}><Image size={16} />{t('本地图片', 'Local images')}</DropdownMenuItem>
                      <DropdownMenuItem disabled={sending}
                        onSelect={() => action(api.chooseTextAttachments().then(files => {
                          if (files?.length) addDraftReferences(files.map(formatLocalTextAttachment))
                        }))}><ClipboardList size={16} />{t('本地文本文件', 'Local text files')}</DropdownMenuItem></>)}
                      {pairedCrewComposer && <DropdownMenuItem disabled={sending}
                        onSelect={() => action(api.chooseTextAttachments(), files => {
                          if (files?.length) addDraftReferences(files.map(formatLocalTextAttachment))
                        })}><ClipboardList size={16} />{t('本地文本文件', 'Local text files')}</DropdownMenuItem>}
                      <DropdownMenuItem disabled={sending} onSelect={() => setModal('document-context')}><BookOpen size={16} />{t('从文档库选择', 'Choose from documents')}</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>}
                  {remoteComposer && !selectableTarget ? <Button type="button" className="access-button remote-chat-target" data-execution-state={executionStatus?.state}
                    disabled={!remoteMachine} onClick={() => { if (remoteMachine) navigate({ area: 'settings', page: 'runtime', entityId: remoteMachine.id }) }}>
                    <Monitor size={15} />{executionStatus ? <ExecutionMachineIndicator status={executionStatus} visibleLabel={executionStatus.label} /> :
                      <span>{taskRemoteTargetChanged ? '执行机器已变更' : pairedCrewComposer ? pairedCrew?.name ?? '小队' : remoteMachine?.name}</span>}
                  </Button> :
                  <RuntimeControls api={api} snapshot={snapshot} draft={runtimeDraft} chat={chat?.cwd ? chat : undefined} assistantSpaceId={builtInSpaceId}
                    agentRuntime={currentAgentProfile ? { ...currentAgentProfile.runtime, workspaceOverride: currentAgentProfile.runtime.workspaceOverride ?? currentAgentProfile.inheritedWorkDirectory }
                      : !agent.id ? snapshot.builtInAssistantRuntime : undefined}
                    openAgentSettings={currentAgentProfile || !agent.id ? () => setModal(agent.id ? 'agent-profile' : 'assistant-profile') : undefined}
                    branchWorkspace={chat?.sharing.independentBranch && !chat.cwd} disabled={sending}
                    remoteOnly={remoteComposer} selectableTarget={selectableTarget} selectedMachineId={conversationTarget?.machineId} targetRuntimeId={conversationTarget?.runtimeId}
                    executionStatus={executionStatus}
                    pairedOptions={conversationTarget?.options}
                    changePairedOptions={conversationTarget?.machineId ? options => setNextTarget({ scope: targetScope, target: { ...conversationTarget, options } }) : undefined}
                    onSelectTarget={target => {
                      if (!target.machineId && !defaultMachine && (!chat || target.runtimeId === chat.runtime.runtimeId)) {
                        setNextTarget(undefined)
                      } else {
                        setNextTarget({ scope: targetScope, target })
                      }
                    }}
                    change={setDraftRuntime} compact={id => action(api.compactConversation(id))}
                    openDirectory={openLocalRuntimeDirectory} reportError={error => setFailure(formatError(error))} />}
                  {!sending && <QuickReplies account={snapshot.account} draft={draft} focusComposer={() => input.current?.focus()} insert={text => {
                    setDraft(value => [value.trimEnd(), text].filter(Boolean).join('\n\n').slice(0, 32_000))
                  }} />}
                  {waitingForSlot ? <Button type="button" variant="outline" disabled={!api.cancelLocalRun}
                    title={t('消息正在排队，等待本机执行槽', 'Message queued for a local run slot')}
                    onClick={() => action(api.cancelLocalRun!(pendingRunId!))}><CircleDashed size={15} aria-hidden="true" />{t('取消排队', 'Cancel queued run')}</Button>
                    : snapshot.activeId && !activeHere ? <Button type="button" variant="outline" onClick={() => selectChat(snapshot.activeId)}>{t('查看正在运行的会话', 'View active conversation')}</Button>
                    : null}
                  <FeedbackNotice message={remoteRun?.state === 'queued' ? remoteRunStatus
                    : runningElsewhere ? t('会话正在另一台客户端运行。', 'This conversation is running on another client.')
                    : compactingHere ? t('正在压缩上下文…', 'Compacting context…')
                    : !remoteMachine && !snapshot.localExecution.enabled ? t('本机已暂停接收新执行。', 'New runs are paused on this device.') : undefined} />
                  {followUpAction && <ChatFollowUpActions mode={followUpAction} steerAvailable={steerAvailable} disabled={sending} canSend={canSend} changeMode={setFollowUpMode}
                    stopLabel={stopRunLabel} stopping={chat?.turns.at(-1)?.state === 'stopping'} stop={runningHere && chat ? () => action(api.stop(chat.id)) : undefined} />}
                  {!followUpAction && (runningHere && chat ? <Button type="button" className="send-button" aria-label={stopRunLabel} title={stopRunLabel} disabled={chat.turns.at(-1)?.state === 'stopping'} onClick={() => action(api.stop(chat.id))}><Square size={14} /></Button> : <Button type="submit" className="send-button" aria-label={t('发送消息', 'Send message')} title={t('发送消息', 'Send message')} disabled={!canSend && !activeSlashCommand}><ArrowUp size={19} /></Button>)}
                </div>
              </form>}
              {!chat && !readOnly && !taskChatContext && (assistantDraft ? builtInDraftAllowed && <div className="quick-actions" aria-label={t('小助手快捷入口', 'Assistant shortcuts')}>
                <Button type="button" variant="outline" size="content" autoHeight className="quick-card" disabled={sending} onClick={() => openAgents(builtInSpaceId ?? null)}>
                  <span className="quick-icon"><Bot size={19} aria-hidden="true" /></span><span><strong>{t('Agent', 'Agents')}</strong><small>{t('查看、创建或调整 Agent', 'View, create, or edit agents')}</small></span>
                </Button>
                <Button type="button" variant="outline" size="content" autoHeight className="quick-card" disabled={sending} onClick={() => {
                    setDraft(value => [value.trimEnd(), t('我是第一次使用 CrewMesh，可以带我了解主要功能和入门步骤吗？', 'I’m new to CrewMesh. Can you walk me through the main features and how to get started?')].filter(Boolean).join('\n\n').slice(0, 32_000))
                    requestAnimationFrame(() => input.current?.focus())
                  }}>
                  <span className="quick-icon"><BookOpen size={19} aria-hidden="true" /></span><span><strong>{t('使用指南', 'Getting started')}</strong><small>{t('了解 CrewMesh 的主要功能', 'Explore the main CrewMesh features')}</small></span>
                </Button>
              </div> : <div className="quick-actions" aria-label={t('快捷提示', 'Quick prompts')}>
                <Button type="button" variant="outline" size="content" autoHeight className="quick-card" onClick={insertTaskPlanningPrompt}>
                  <span className="quick-icon"><ClipboardList size={19} aria-hidden="true" /></span><span><strong>{t('任务', 'Tasks')}</strong><small>{t('把需求拆成可执行步骤', 'Break a request into actionable steps')}</small></span>
                </Button>
              </div>)}
              </>}
            </div>
          </div>
            return conversationDrawer
              ? <WorkspaceDrawer title={chat?.title ?? t('任务会话', 'Task conversation')} onClose={closeConversationDrawer}
                  disabled={sending} frameless panelClassName="conversation-drawer-panel">
                  {({ close, expanded, toggleExpanded }) => <>{renderConversationHeader(close, expanded, toggleExpanded)}{body}</>}
                </WorkspaceDrawer>
              : body
          })()}
          </Suspense>
          <Suspense fallback={pendingDialog(closeModal)}>
          {modal === 'assistant-profile' && showAssistant && !agent.id && <BuiltInAssistantPanel
            key={`${snapshot.account.current?.id ?? ''}:${snapshot.workspace.organizationId ?? ''}`} api={api} snapshot={snapshot} close={() => setModal(null)}
            chatDisabled={sending} startChat={() => { setModal(null); selectChat(null, agent.id, chatDestination, builtInSpaceId) }}
            openConversation={id => selectChat(id, '', chatDestination, builtInSpaceId)}
            openTask={previewTaskDetails}
            openAutomation={(id, spaceId) => navigate({ area: 'home', page: 'automation', spaceId, entityId: id })}
            openConnections={spaceId => showSettings('integrations', spaceId)} />}
          {modal === 'agent-profile' && showAssistant && currentAgentProfile && <WorkspaceAgentDrawer
            key={currentAgentProfile.id} api={api} snapshot={snapshot} agent={currentAgentProfile}
            close={() => setModal(null)}
            onAgentDuplicated={receipt => { setModal(null); openAgents(receipt.spaceId, receipt.id) }}
            openConversation={id => selectChat(id, currentAgentProfile.id, chatDestination)}
            openTask={previewTaskDetails}
            openAutomation={(id, spaceId) => navigate({ area: 'home', page: 'automation', spaceId, entityId: id })}
            openConnections={spaceId => showSettings('integrations', spaceId)} />}
          {modal === 'runtime-directory' && <WorkspaceDrawer title={t('机器设置', 'Machine settings')} panelClassName="machine-drawer-panel" onClose={() => setModal(null)}>
            <LocalMachineOverview api={api} snapshot={snapshot} initialRuntime={runtimeDirectoryEntry}
              onAgentDuplicated={openDuplicatedAgent} openConversation={selectChat} openTask={previewTaskDetails}
              openAutomation={(id, spaceId) => navigate({ area: 'home', page: 'automation', spaceId, entityId: id })} />
          </WorkspaceDrawer>}
          </Suspense>
          {previewTask && snapshot.workspace.project && <Suspense fallback={<LoadingSkeleton variant="page" />}>
            <TaskDetailDrawer api={api} task={previewTask}
              context={{ snapshot, project: snapshot.workspace.project, pending: previewAction.pending, error: previewAction.error, mutate: mutatePreviewTask }}
              close={() => setTaskPreview(undefined)} onDeleted={() => setTaskPreview(undefined)}
              openTask={previewTaskDetails} initialCommentId={taskPreview?.commentId}
              openChat={id => openTaskConversation(id, previewTask)} newTaskChat={openNewTaskChat} runTask={runTask}
              openDocument={openDocument} openTaskLink={openLinkedTask} sendKey={preferences.sendKey}
              branchShortcut={preferences.shortcuts.copyTaskBranch} openMove={showMoveTask} />
          </Suspense>}
          </WorkspaceDrawerHost.Provider>
        </main>
      </DesktopLayout>

      <Suspense fallback={pendingDialog(() => { if (invitationLink) clearInvitationLink(); closeModal() })}>
      {modal === 'network-proxy' && <NetworkProxyDialog api={api} close={() => setModal(null)} />}
      {modal === 'new-direct-message' && supportsDirect && <DirectMessagePicker api={api} snapshot={snapshot} peers={directPeers} close={() => setModal(null)} choose={id => openDirectMessage(id, true)} />}
      {modal === 'new-channel' && canCreateChannel && channelActor && <ChannelEditor api={api} actorId={channelActor}
        members={snapshot.workspace.members} close={() => setModal(null)} saved={openChannel} />}
      {modal === 'new-member-crew' && route.area === 'members' && canCreateMemberResource && <Suspense fallback={pendingDialog(closeModal)}>
        <CreateCrewDialog api={api} snapshot={snapshot} spaceId={pageSpace} close={() => setModal(null)}
          created={id => navigate({ area: 'members', page: route.page === 'my-crews' ? 'my-crews' : 'crews', entityId: id })} />
      </Suspense>}
      {modal === 'new-agent-automation' && automationSeed && <Suspense fallback={pendingDialog(closeModal)}>
        <AutomationEditor api={api} snapshot={snapshot} {...automationSeed} close={() => { setAutomationSeed(undefined); setModal(null) }} />
      </Suspense>}
      {modal === 'move-task' && <TaskMoveDialog api={api} snapshot={snapshot} selected={moveCandidate} close={() => setModal(null)} moved={openTask} />}
      {modal === 'search' && <GlobalSearchDialog entries={searchEntries} spaces={searchSpaces} query={search} space={searchScope} kind={searchKind}
        onQueryChange={setSearch} onSpaceChange={setSearchScope} onKindChange={setSearchKind} close={() => setModal(null)} open={openGlobalSearchEntry} onDeepLink={openGlobalSearchLink}
        onDocumentSearch={organization ? spaceId => openDocumentSearch(search, spaceId) : undefined} />}
      {modal === 'search-space' && searchSpace && <Modal title={t(spaceSearchCommands[searchSpace.command], englishSpaceCommands[searchSpace.command])} onClose={() => setModal('search')}>
        <form className="team-form" onSubmit={event => {
          event.preventDefault()
          runSpaceSearchCommand(searchSpace.command, searchSpace.target)
        }}>
          <label>{t('目标空间', 'Target space')}<Select data-initial-focus value={searchSpace.target}
            onChange={event => setSearchSpace({ ...searchSpace, target: event.target.value })}>
            {searchTargets.map(space => <option key={space.id} value={space.id}>{space.name}</option>)}
          </Select></label>
          {!searchTargets.length && <p className="team-muted">{t('当前没有可用空间。', 'No spaces are available.')}</p>}
          <footer className="agent-dialog-actions">
            <Button type="button" variant="outline" onClick={() => setModal('search')}>{t('返回搜索', 'Back to search')}</Button>
            <Button type="submit" variant="primary" disabled={!searchTargets.some(space => space.id === searchSpace.target)}>{t('继续', 'Continue')}</Button>
          </footer>
        </form>
      </Modal>}
      {viewingMemberProfile && <Modal title={memberProfile?.name ?? t('组织成员', 'Organization member')} onClose={() => setModal(modal === 'search-person' ? 'search' : null)}>
        {memberProfile ? <div className="member-profile-details">
          <div className="team-inline"><AccountAvatar api={api} snapshot={snapshot} person={memberProfile} size={36} /><span className="team-tag">{t(organizationRoles[memberProfile.role], englishOrganizationRoles[memberProfile.role])}</span></div>
          {memberProfile.bio && <p>{memberProfile.bio}</p>}
          {memberProfile.email && <p className="team-muted">{memberProfile.email}</p>}
          <ul>{searchSpaces.filter(space => space.members?.some(member => member.id === memberProfile.id)).map(space => <li key={space.id}>{space.name}</li>)}</ul>
        </div> : <p className="team-muted" data-feedback="error">{t('此成员当前不可访问。', 'This member is unavailable.')}</p>}
        {modal === 'search-person' && <footer className="agent-dialog-actions"><Button type="button" variant="outline" onClick={() => setModal('search')}>{t('返回搜索', 'Back to search')}</Button>
          <Button type="button" variant="primary" onClick={() => navigate({ area: 'members', page: 'people' })}>{t('打开成员目录', 'Open member directory')}</Button></footer>}
      </Modal>}
      {modal === 'document-search' && <DocumentSearchDialog api={api} snapshot={snapshot} initialQuery={documentSearch.query} spaceId={documentSearch.spaceId}
        close={() => setModal('search')} choose={document => openDocument(document.id)} />}
      {modal === 'document-context' && <DocumentContextPicker api={api} snapshot={snapshot} close={closeDocumentContext}
        insert={opened => addDraftReferences(opened.map(document => documentContextText(document, language)))} />}
      {modal === 'bind-task' && chat && <ConversationTaskPicker api={api} snapshot={snapshot} chat={chat} close={() => setModal(null)}
        bound={id => {
          setModal(null)
          if (!id && splitTask) navigate({ ...splitTask, conversationId: undefined, newTaskChat: undefined, agentId: undefined, taskRemoteTargetId: undefined })
          else if (id) {
            const task = allTasks.find(item => item.id === id)
            if (task) {
              resetComposer()
              navigate({ area: 'home', page: 'tasks', spaceId: task.spaceId, entityId: task.id, conversationId: chat.id })
            }
          }
        }} />}
      {reviewTurn && chat && taskDraft && !taskDraft.createdTaskId && writableDraftSpace && chat.sharing.canManage && !chat.sharing.archived &&
        <Suspense fallback={pendingDialog(() => setAgentReview(undefined))}><TaskForm key={reviewTurn.id} dialogTitle="审核任务草稿" space={writableDraftSpace}
          context={{ project: snapshot.workspace.project ?? emptyProject(), snapshot, pending: activeHere || runningElsewhere, error: '', mutate: () => undefined }}
          notice={taskDraft.failure ?? '确认标题、描述和任务属性后创建。'}
          sourceDocumentTitle={documents.find(document => document.id === taskDraft.sourceDocumentId)?.title}
          preset={{
            ...taskDraft.attributes, title: reviewProposal?.title ?? reviewOriginal?.title ?? '',
            description: reviewProposal?.description ?? reviewOriginal?.description ?? reviewTurn.reply.slice(0, 24_000),
          }}
          close={() => setAgentReview(undefined)}
          onSubmitTask={async (input: TaskInput) => {
            const result = await api.workspaceCommand({ type: 'chat.createTaskFromDraft', id: chat.id, turnId: reviewTurn.id, input })
            if (!result.id) throw new Error('创建任务失败，请重试。')
            return result.id
          }}
          saved={id => navigate({ area: 'home', page: 'tasks', spaceId: writableDraftSpace.id, entityId: id, conversationId: chat.id })} /></Suspense>}
      {taskReview && <Modal title={taskReview.manual ? '新建任务' : taskReview.conversationId ? '将对话转为任务' : '审核任务草稿'} onClose={() => { if (!savingReview) setTaskReview(undefined) }} className="team-dialog-wide">
        <form className="team-form" onSubmit={event => {
          event.preventDefault()
          if (savingReview) return
          setSavingReview(true)
          const { spaceId, title, description, conversationId } = taskReview
          action(api.workspaceCommand(conversationId
            ? { type: 'chat.createTask', id: conversationId, spaceId, title, description }
            : { type: 'task.create', spaceId, input: { title, description } }
          ).finally(() => setSavingReview(false)), result => {
            setTaskReview(undefined)
            if (result.id) {
              navigate({ area: 'home', page: 'tasks', spaceId: taskReview.spaceId, entityId: result.id })
            }
          })
        }}>
          <label>目标空间<Select value={taskReview.spaceId} onChange={event => setTaskReview({ ...taskReview, spaceId: event.target.value })}>
            {(taskReview.conversationId ? taskFromChatSpaces : snapshot.workspace.spaces.filter(item => item.role && item.role !== 'guest' && !item.archived))
              .map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></label>
          <label>标题<Input data-initial-focus maxLength={200} required value={taskReview.title} onChange={event => setTaskReview({ ...taskReview, title: event.target.value })} /></label>
          <label>描述<Textarea rows={8} maxLength={24_000} value={taskReview.description} onChange={event => setTaskReview({ ...taskReview, description: event.target.value })} /></label>
          {!!failure && <p className="team-error" role="alert" data-feedback="error">{failure}</p>}
          <div className="team-actions"><Button type="submit" className="team-primary" disabled={savingReview}>创建任务</Button></div>
        </form>
      </Modal>}
      {modal === 'account' && <Modal title={t('添加账号', 'Add account')} onClose={() => setModal(null)}><AccountForm api={api} snapshot={snapshot} close={() => setModal(null)} /></Modal>}
      {teamDialog &&
        <TeamDialog key={invitationLink && JSON.stringify(invitationLink)} api={api} snapshot={snapshot} dialog={teamDialog}
          initialInvitation={invitationLink} close={() => {
            if (invitationLink) clearInvitationLink()
            setModal(null)
          }}
          onSpace={(id, name, copied) => {
            if (!organization) return
            if (copied) navigate({ area: 'home', page: 'tasks', spaceId: id })
            setCreatedSpace({ organizationId: organization.id, id, name })
          }} />}
      {modal === 'access' && chat && <ConversationAccess api={api} snapshot={snapshot} chat={chat} close={() => setModal(null)} />}
      {modal === 'crew-handoff' && operationRun && conversationCrew && <Suspense fallback={pendingDialog(closeModal)}><CrewRunDialog
        key={operationRun.conversationId} api={api} snapshot={snapshot} sendManual={sendManual} crew={conversationCrew} from={operationRun}
        openConversation={openCrewConversation} close={() => setModal(null)} /></Suspense>}
      {modal === 'forward-conversation' && chat && <ConversationForwardDialog api={api} snapshot={snapshot} chat={chat} close={() => setModal(null)} />}
      {chat && activeReply && replyAction?.action === 'share' && <ResourceForwardDialog key={`${activeReply.id}:${replyAction.part}`} api={api} snapshot={snapshot}
        resource={{ kind: 'conversation', id: chat.id, turnId: activeReply.id, ...(replyAction.part === 'prompt' ? { part: 'prompt' as const } : {}) }}
        previewText={replyAction.text} authorLabel={replyAction.authorLabel} close={() => setReplyAction(undefined)}
        sent={() => setReplyReceipt({ turnId: activeReply.id, part: replyAction.part, action: 'share' })} />}
      {chat && activeReply && replyAction?.action === 'branch' && <BranchReplyDialog key={`${activeReply.id}:${replyAction.part}`} api={api} chat={chat} turn={activeReply}
        part={replyAction.part} previewText={replyAction.text} close={() => setReplyAction(undefined)}
        created={id => {
          const prefill = replyAction.part === 'prompt' ? replyAction.text : ''
          selectChat(id, '', chatDestination)
          if (prefill) {
            setDraft(prefill)
            requestAnimationFrame(() => input.current?.focus())
          }
        }} />}
      {(modal === 'conversation-invite' || modal === 'crew-conversation-invite' || modal === 'conversation-transfer') && chat &&
        <ConversationMemberDialog api={api} snapshot={snapshot} chat={chat}
        mode={modal === 'conversation-transfer' ? 'transfer' : 'invite'}
        crewMembers={modal === 'crew-conversation-invite' ? conversationCrew?.memberIds ?? [] : undefined} close={() => setModal(null)}
        sent={() => { if (modal === 'conversation-transfer') selectChat(null) }} />}
      {modal === 'conversation-workspace' && chat?.cwd && <ConversationStorage key={chat.id} api={api} chat={chat} active={activeHere || runningElsewhere} close={() => {
        setModal(null)
        requestAnimationFrame(() => conversationMenu.current?.focus())
      }} />}
      </Suspense>
    </TaskStatusLanguage.Provider>
  )
}

