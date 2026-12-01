import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { emptyGitAuthor } from '../../shared/git-author'
import { useEffect, useRef, useState } from 'react'
import {
  builtInAssistantBasePrompt,
  builtInAssistantDescription,
  builtInAssistantNameLimit,
  builtInAssistantRuntime,
  defaultTurnTimeoutMinutes,
  maxAgentSkills,
  maxTurnTimeoutMinutes,
} from '../../shared/assistant'
import type { AgentSkill, AgentWork, GitAuthorSettings, RuntimeOptions } from '../../shared/assistant'
import { AgentAutomations, AgentSection, AssignExistingTaskDialog, AssignedTaskDialog, WorkEditor, cleanWork, validWork } from './Agents'
import { builtInAgent, builtInAgentFavoriteId } from './AgentIdentity'
import { AgentIdentityEditor } from './AgentIdentityEditor'
import { AccountAvatar } from './AccountAvatar'
import { AgentInstructionEditor } from './AgentInstructionEditor'
import { AgentConnections, AgentRuntimeSettings, AgentSkills, AgentWorkspaceSettings } from './AgentSettings'
import { BuiltInAssistantAccessDialog } from './ResourceAccess'
import { SpaceMark } from './SpaceMark'
import { WorkspaceDrawer } from './WorkspaceDrawer'
import { Button } from './ui-kit/Button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Input } from './ui-kit/Input'
import { Archive, BookOpen, ChevronRight, ClipboardList, Ellipsis, FileText, FolderGit2, Maximize2, MessageCircle, Minimize2, Monitor, Plug, Plus, Shield, Star, X, Zap } from './ui-kit/icons'
import { useFavorites } from './favorites'
import { localRuntime } from './local-runtimes'
import { useUiLanguage } from './ui-language'
import { useWorkspaceAction } from './workspace-ui'
import './built-in-assistant.css'

export function BuiltInAssistantEditor({
  api,
  snapshot,
  startChat,
  chatDisabled = false,
  close,
  expanded,
  toggleExpanded,
  openConversation,
  openTask,
  openAutomation,
  createAutomation,
  openConnections,
  favorite: externalFavorite,
  toggleFavorite: externalToggleFavorite,
}: {
  api: AssistantApi
  snapshot: Snapshot
  startChat?: () => void
  chatDisabled?: boolean
  close: () => void
  expanded?: boolean
  toggleExpanded?: () => void
  openConversation?: (id: string) => void
  openTask?: (id: string, spaceId: string) => void
  openAutomation?: (id: string, spaceId: string) => void
  createAutomation?: (spaceId: string) => void
  openConnections?: (spaceId: string) => void
  favorite?: boolean
  toggleFavorite?: () => void
}) {
  const { t, language } = useUiLanguage()
  const title = t('小助手设置', 'Assistant settings')
  const identity = builtInAgent(snapshot, t('小助手', 'Assistant'))
  const savedInstructions = snapshot.builtInAssistantInstructions ?? ''
  const savedRuntime = snapshot.builtInAssistantRuntime ?? builtInAssistantRuntime
  const savedSettings = snapshot.builtInAssistantSettings ?? {}
  const savedDescription = savedSettings.description ?? ''
  const savedRoleTitle = savedSettings.roleTitle ?? ''
  const savedSkills = savedSettings.skills ?? []
  const savedWork: AgentWork = savedSettings.work ?? (savedRuntime.workspaceOverride ? { mode: 'manual' } : { mode: 'none' })
  const savedGitAuthor = savedSettings.gitAuthor

  const [localFavorites, localToggleFavorite] = useFavorites(snapshot, 'agents')
  const favorite = externalFavorite ?? localFavorites.includes(builtInAgentFavoriteId)
  const toggleFavorite = externalToggleFavorite ?? (() => localToggleFavorite(builtInAgentFavoriteId))

  const [tab, setTab] = useState<'settings' | 'history' | 'tasks'>('settings')
  const [accessOpen, setAccessOpen] = useState(false)
  const [creatingTask, setCreatingTask] = useState(false)
  const [assigningTask, setAssigningTask] = useState(false)
  const [instructions, setInstructions] = useState(savedInstructions)
  const [runtime, setRuntime] = useState<RuntimeOptions>(savedRuntime)
  const [skills, setSkills] = useState<AgentSkill[]>(savedSkills)
  const [work, setWork] = useState<AgentWork>(savedWork)
  const [gitAuthor, setGitAuthor] = useState<GitAuthorSettings | undefined>(savedGitAuthor)
  const [localError, setLocalError] = useState('')
  const { pending, error, run } = useWorkspaceAction()

  const saveProfile = api.setBuiltInAssistantInstructions
  const saveRuntime = api.setBuiltInAssistantRuntime
  const saveSettings = api.setBuiltInAssistantSettings

  const writableSpaces = snapshot.workspace.spaces.filter(space => !space.archived && space.role && space.role !== 'guest')
  const savedAccess = savedSettings.access
  const activeSpace = (savedAccess?.spaceId ? snapshot.workspace.spaces.find(space => space.id === savedAccess.spaceId) : undefined)
    ?? writableSpaces[0] ?? snapshot.workspace.spaces[0]
  const defaultSpaceId = activeSpace?.id ?? ''
  const accessVisibility = savedAccess?.visibility ?? 'private'
  const canCreateTask = Boolean(activeSpace && !activeSpace.archived && activeSpace.role && activeSpace.role !== 'guest')
  const ownerPerson = snapshot.account.current
    ? { id: snapshot.account.current.id, name: snapshot.account.current.name, avatarRevision: snapshot.account.current.avatarRevision }
    : undefined
  const automations = snapshot.workspace.operations?.automations.filter(rule => rule.builtInAssistant === true) ?? []
  const canEditAutomations = writableSpaces.length > 0
  const openAutomationEditor = canEditAutomations && createAutomation && defaultSpaceId
    ? () => createAutomation(defaultSpaceId) : undefined

  const runsByConversation = new Map(
    (snapshot.workspace.operations?.runs ?? [])
      .filter(runItem => !runItem.agentId)
      .map(runItem => [runItem.conversationId, runItem]),
  )
  const history = snapshot.conversations
    .filter(chat => !chat.agent?.id && (chat.turns.length > 0 || runsByConversation.has(chat.id)))
    .sort((a, b) => b.updatedAt - a.updatedAt)

  const trimmedInstructions = instructions.replace(/\r\n?/g, '\n').trim()
  const instructionsTimerRef = useRef<number | null>(null)
  const gitAuthorTimerRef = useRef<number | null>(null)
  const timeoutTimerRef = useRef<number | null>(null)
  useEffect(() => () => {
    if (instructionsTimerRef.current !== null) window.clearTimeout(instructionsTimerRef.current)
    if (gitAuthorTimerRef.current !== null) window.clearTimeout(gitAuthorTimerRef.current)
    if (timeoutTimerRef.current !== null) window.clearTimeout(timeoutTimerRef.current)
  }, [])

  const displayedError = localError || error

  const builtInAgentView: Snapshot['agents'][number] = {
    ...identity,
    roleTitle: savedRoleTitle || undefined,
    description: savedDescription || t(builtInAssistantDescription.zh, builtInAssistantDescription.en),
    instructions,
    machineId: 'local',
    runtime,
    work,
    gitAuthor,
    skills,
    mcpConnections: [],
    disabledCodexMcp: savedSettings.disabledCodexMcp,
    authorization: {
      spaceId: defaultSpaceId,
      visibility: 'private',
      ownerId: snapshot.account.current?.id ?? '',
      permission: 'manage',
      canStart: true,
      canClone: false,
      canCreateVariant: false,
      archived: false,
      isVariant: false,
      machineBinding: 'local',
    },
  }

  function persistRuntime(next: RuntimeOptions, debounced = false) {
    setLocalError('')
    setRuntime(next)
    if (!saveRuntime) return
    if (timeoutTimerRef.current !== null) {
      window.clearTimeout(timeoutTimerRef.current)
      timeoutTimerRef.current = null
    }
    const commit = () => {
      void run(async () => { await saveRuntime(next) })
    }
    if (debounced) timeoutTimerRef.current = window.setTimeout(commit, 400)
    else commit()
  }

  function persistSkills(next: AgentSkill[]) {
    setLocalError('')
    setSkills(next)
    if (!saveSettings) return
    void run(async () => {
      await saveSettings({ skillPaths: next.map(skill => skill.path) })
    })
  }

  function persistWork(nextWork: AgentWork, nextRuntime: RuntimeOptions) {
    setLocalError('')
    setWork(nextWork)
    setRuntime(nextRuntime)
    const workError = validWork(nextWork, nextRuntime)
    if (workError) {
      setLocalError(workError)
      return
    }
    void run(async () => {
      if (saveRuntime && JSON.stringify(nextRuntime) !== JSON.stringify(savedRuntime)) {
        await saveRuntime(nextRuntime)
      }
      if (saveSettings) {
        await saveSettings({ work: cleanWork(nextWork) })
      }
    })
  }

  function persistInstructions(next: string) {
    setLocalError('')
    setInstructions(next)
    if (!saveProfile) return
    if (instructionsTimerRef.current !== null) window.clearTimeout(instructionsTimerRef.current)
    instructionsTimerRef.current = window.setTimeout(() => {
      instructionsTimerRef.current = null
      void run(async () => { await saveProfile(next) })
    }, 450)
  }

  function persistGitAuthor(next: GitAuthorSettings) {
    setLocalError('')
    setGitAuthor(next)
    if (!saveSettings) return
    if (gitAuthorTimerRef.current !== null) window.clearTimeout(gitAuthorTimerRef.current)
    gitAuthorTimerRef.current = window.setTimeout(() => {
      gitAuthorTimerRef.current = null
      void run(async () => { await saveSettings({ gitAuthor: next }) })
    }, 450)
  }

  function addSkills(chosen: AgentSkill[]) {
    const entries = new Map([...skills, ...chosen].map(skill => [skill.path, skill]))
    if (entries.size > maxAgentSkills) {
      setLocalError(`一个 Agent 最多可配置 ${maxAgentSkills} 个技能。`)
      return
    }
    persistSkills([...entries.values()])
  }

  function chooseSkillFile() {
    void run(async () => {
      const chosen = await api.chooseAgentSkills()
      if (chosen?.length) addSkills(chosen)
    })
  }

  function chooseWorkspace() {
    void run(async () => {
      const path = await api.chooseWorkspace('conversation')
      if (path) {
        const nextRuntime = { ...runtime, workspaceOverride: path, workspaceMode: undefined }
        persistWork({ mode: 'manual' }, nextRuntime)
      }
    })
  }

  const expandLabel = expanded ? t('恢复默认宽度', 'Restore default width') : t('全屏展开', 'Expand panel')
  const ownerName = snapshot.account.current?.name ?? snapshot.accountName
  const runtimeLabel = localRuntime(snapshot, runtime.runtimeId).name

  return <aside className="agent-editor" aria-label={title}>
    <form onSubmit={event => event.preventDefault()}>
      <div className="agent-editor-topbar">
        <Button type="button" className="icon-button" aria-label={t('关闭小助手设置', 'Close assistant settings')} disabled={pending} onClick={close}>
          <X size={17} />
        </Button>
        {toggleExpanded && <Button type="button" className="icon-button" aria-label={expandLabel} title={expandLabel} onClick={toggleExpanded}>
          {expanded ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
        </Button>}
      </div>
      <div className="agent-editor-scroll">
        <div className="agent-editor-inner">
          <header className="agent-editor-identity">
            <AgentIdentityEditor agent={identity} roleTitle={savedRoleTitle} nameLimit={builtInAssistantNameLimit}
              subtitle={ownerName ? `${runtimeLabel} · ${ownerName}` : runtimeLabel}
              save={saveProfile ? change => saveProfile(null, change) : undefined} />
            <p className="agent-editor-identity-desc">{savedDescription || t(builtInAssistantDescription.zh, builtInAssistantDescription.en)}</p>
            <Button type="button" variant="ghost" className="agent-editor-identity-meta" onClick={() => setAccessOpen(true)}>
              {activeSpace && <SpaceMark icon={activeSpace.icon} visibility={activeSpace.visibility} size={14} />}
              <span>{activeSpace?.name ?? t('请选择空间', 'Select space')}</span>
              <span className="agent-meta-sep" aria-hidden="true">·</span>
              <span>{accessVisibility === 'private' ? t('私有', 'Private') : t('公开', 'Public')}</span>
              {ownerPerson && <><span className="agent-meta-sep" aria-hidden="true">·</span><AccountAvatar api={api} snapshot={snapshot} person={ownerPerson} size={18} /><span>{ownerPerson.name}</span></>}
              <ChevronRight size={14} aria-hidden="true" />
            </Button>
          </header>
          <div className="agent-editor-sticky">
            <div className="agent-detail-actions">
              {canCreateTask ? <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="primary" size="md" className="agent-detail-action-primary">
                    <Plus size={15} />{t('新建或指派任务', 'Create or assign task')}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" matchTriggerWidth>
                  <DropdownMenuItem onSelect={() => setTimeout(() => setCreatingTask(true), 0)}>{t('创建新任务', 'Create task')}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setTimeout(() => setAssigningTask(true), 0)}>{t('指派已有任务', 'Assign existing task')}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu> : <Button type="button" variant="primary" size="md" className="agent-detail-action-primary" disabled>
                <Plus size={15} />{t('新建或指派任务', 'Create or assign task')}
              </Button>}
              <Button type="button" variant="outline" size="md" className="agent-detail-action-chat" disabled={!startChat || chatDisabled} onClick={startChat}>
                <MessageCircle size={15} />{t('对话', 'Chat')}
              </Button>
              <Button type="button" variant="outline" size="md" mode="icon" className="agent-detail-action-icon" aria-label={favorite ? t('取消收藏 Agent', 'Remove from favorites') : t('收藏 Agent', 'Favorite agent')} aria-pressed={favorite} onClick={toggleFavorite}>
                <Star size={16} fill={favorite ? 'currentColor' : 'none'} />
              </Button>
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="outline" size="md" mode="icon" className="agent-detail-action-icon" aria-label={t('更多操作', 'More actions')} title={t('更多操作', 'More actions')}>
                    <Ellipsis size={16} />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" aria-label={t('更多操作', 'More actions')}>
                  <DropdownMenuItem onSelect={() => setTab('history')}><ClipboardList size={15} />{t('查看运行历史', 'View run history')}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setAccessOpen(true)}><Shield size={15} />{t('可见性与成员权限', 'Visibility & member permissions')}</DropdownMenuItem>
                  <DropdownMenuItem disabled><Archive size={15} />{t('归档', 'Archive')}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <nav className="agent-detail-tabs" aria-label={t('Agent 详情', 'Agent details')}>
              <Button type="button" aria-pressed={tab === 'settings'} onClick={() => setTab('settings')}>{t('设置', 'Settings')}</Button>
              <Button type="button" aria-pressed={tab === 'history'} onClick={() => setTab('history')}>{t('运行历史', 'Run history')} {history.length}</Button>
              <Button type="button" aria-pressed={tab === 'tasks'} onClick={() => setTab('tasks')}>{t('任务', 'Tasks')} 0</Button>
            </nav>
          </div>
          <div className="agent-editor-content">
            {displayedError && <p className="agent-editor-inline-error" role="alert" data-feedback="error">{displayedError}</p>}
            {tab === 'tasks' ? <section className="agent-history" aria-label={t('Agent 任务', 'Agent tasks')}>
              <p>{t('小助手是内置不可删除的全局 Agent，可直接发起对话或在空间自动化中使用。', 'The assistant is a built-in, non-deletable global agent available for direct chats and space automations.')}</p>
            </section> : tab === 'history' ? <section className="agent-history" aria-label={t('运行历史', 'Run history')}>
              <p>{t('显示当前账号可访问的对话，按最近更新排序。', 'Conversations accessible to this account, ordered by recent activity.')}</p>
              {history.length ? history.map(chat => {
                const operation = runsByConversation.get(chat.id)
                const automation = operation && snapshot.workspace.operations?.automations.find(rule => rule.id === operation.operationId)
                const turn = chat.turns.at(-1)
                const state = operation?.state ?? turn?.state
                const startedAt = operation?.startedAt ?? turn?.execution?.startedAt ?? chat.updatedAt
                const summary = turn?.prompt?.replace(/\s+/g, ' ').trim().slice(0, 240)
                const origin = automation ? `自动化 · ${automation.name}` : operation?.source ? '自动化运行' : '对话'
                return <article className="agent-history-record" key={chat.id}>
                  <Button type="button" className="agent-history-item" disabled={!openConversation} onClick={() => openConversation?.(chat.id)}>
                    <strong>{chat.title}</strong>
                    <small>{origin}</small>
                    {summary && <span>{summary}</span>}
                    <small>
                      <time dateTime={new Date(startedAt).toISOString()}>{new Date(startedAt).toLocaleString(language === 'en' ? 'en-US' : 'zh-CN')}</time>
                      {state ? ` · ${{ starting: '准备中', running: '运行中', stopping: '正在停止', completed: '已完成', stopped: '已停止', failed: '失败' }[state]}` : ''}
                    </small>
                  </Button>
                </article>
              }) : <p>{t('暂无可访问的运行记录。', 'No accessible run history yet.')}</p>}
            </section> : <fieldset className="agent-fields" disabled={pending}>
              <AgentSection icon={<FileText size={17} />} title={t('指令', 'Instructions')}
                summary={trimmedInstructions ? t('已配置', 'Configured') : t('定义这个 Agent 的身份和工作风格，这些指令会注入到对话上下文中。', 'Define this agent’s identity and style in conversation context.')}>
                <div className="assistant-instructions">
                  <div className="assistant-default-instructions" role="group" aria-label={t('默认指令（只读）', 'Default instructions (read-only)')}>
                    {builtInAssistantBasePrompt}
                  </div>
                  <AgentInstructionEditor
                    value={instructions}
                    dirty={trimmedInstructions !== savedInstructions}
                    stale={false}
                    pending={pending}
                    saved={trimmedInstructions === savedInstructions}
                    error={displayedError}
                    change={persistInstructions}
                    reload={() => { setLocalError(''); setInstructions(savedInstructions) }}
                    load={persistInstructions}
                  />
                </div>
              </AgentSection>

              <AgentSection icon={<MessageCircle size={17} />} title={t('触发器 · IM 集成', 'Triggers & messaging')}
                summary={t('支持私聊对话、自动化调用与消息平台集成', 'Supports direct chat, automations, and messaging integrations')}>
                <p>{t('小助手作为内置 Agent 默认开启私聊与空间自动化调用。可在「设置 → 外部应用集成」中配置 Slack 等消息平台接入。', 'The built-in assistant is enabled for direct chat and space automations. Configure Slack and other messaging integrations under Settings → External integrations.')}</p>
                {openConnections && defaultSpaceId && <Button type="button" size="sm" variant="outline" onClick={() => openConnections(defaultSpaceId)}>
                  <Plug size={15} aria-hidden="true" />{t('打开外部应用集成', 'Open external integrations')}
                </Button>}
              </AgentSection>

              <AgentSection icon={<Plug size={17} />} title={t('工具 · 知识库 · MCP', 'Tools & MCP')}
                summary={t('设置 Agent 可以使用的外部应用数据、工具和 MCP', 'Manage tool connections and MCP servers for this agent')}>
                <AgentConnections
                  api={api}
                  snapshot={snapshot}
                  runtime={runtime}
                  agent={builtInAgentView}
                  connections={[]}
                  openDirectory={openConnections && defaultSpaceId ? () => openConnections(defaultSpaceId) : undefined}
                />
              </AgentSection>

              <AgentSection icon={<Monitor size={17} />} title={t('机器 · Runtime · 工作目录', 'Machine, Runtime & workspace')}
                summary={`${snapshot.runtime.machine} · ${runtimeLabel}`}>
                <AgentRuntimeSettings api={api} snapshot={snapshot} runtime={runtime} machinePending={pending} change={next => persistRuntime(next)} />
                <div className="agent-runtime-card agent-run-limits">
                  <AgentWorkspaceSettings
                    runtime={runtime}
                    runtimeWorkspace={snapshot.runtime.workspace}
                    locked={false}
                    chooseWorkspace={chooseWorkspace}
                    change={next => persistWork(next.workspaceOverride ? { mode: 'manual' } : { mode: 'none' }, next)}
                  />
                  <label className="agent-setting-row"><span>{t('单次运行的最长时间', 'Maximum run time')}</span>
                    <span className="agent-time-control"><Input variant="sm" aria-label={t('单次运行的最长时间（分钟）', 'Maximum run time (minutes)')} type="number" min={1} max={maxTurnTimeoutMinutes}
                      placeholder={String(defaultTurnTimeoutMinutes)} value={runtime.timeoutMinutes ?? ''} onChange={event => persistRuntime({ ...runtime, timeoutMinutes: event.target.value ? event.target.valueAsNumber : undefined }, true)} /><span>{t('分钟', 'minutes')}</span></span>
                  </label>
                </div>
              </AgentSection>

              <AgentSection icon={<FolderGit2 size={17} />} title={t('Git 仓库 · Git 设置', 'Git repository & settings')}
                summary={work.mode === 'repository' ? t('已连接仓库', 'Repository connected') : work.mode === 'manual' ? t('手动选择目录', 'Manual folder') : t('设置 Agent 需要读写的代码仓库', 'Configure code repository access')}>
                <WorkEditor
                  api={api}
                  snapshot={snapshot}
                  spaceId={defaultSpaceId}
                  work={work}
                  runtime={runtime}
                  allowSpaceDefault={false}
                  change={persistWork}
                  setError={setLocalError}
                />
                <p>{t('Agent 作者设置（留空继承空间或全局设置）', 'Agent author settings (leave blank to inherit space or global settings)')}</p>
                {(['name', 'email', 'coauthor'] as const).map((key, index) => (
                  <label className="agent-field" key={key}>
                    {[t('提交者名称', 'Author name'), t('提交者邮箱', 'Author email'), t('Co-authored-by 签名', 'Co-authored-by trailer')][index]}
                    <Input
                      value={gitAuthor?.[key] ?? ''}
                      onChange={event => persistGitAuthor({ ...emptyGitAuthor(), ...gitAuthor, [key]: event.target.value })}
                    />
                  </label>
                ))}
              </AgentSection>

              <AgentSection icon={<BookOpen size={17} />} title={t('技能 (Skills)', 'Skills')}
                summary={skills.length ? t(`已添加 ${skills.length} 项技能`, `${skills.length} skills added`) : t('设置 Agent 可以使用的技能', 'Choose skills available to this agent')}>
                <AgentSkills
                  api={api}
                  snapshot={snapshot}
                  runtime={runtime}
                  skills={skills}
                  spaceId={defaultSpaceId}
                  add={addSkills}
                  chooseFile={chooseSkillFile}
                  remove={path => persistSkills(skills.filter(item => item.path !== path))}
                />
              </AgentSection>

              <AgentSection icon={<Zap size={17} />} title={t('自动化', 'Automations')}
                summary={automations.length ? t(`${automations.length} 条规则`, `${automations.length} rules`) : t('指派给该 Agent 的定时与事件驱动自动化', 'Scheduled and event-driven automations for this agent')}>
                <AgentAutomations api={api} snapshot={snapshot} rules={automations} write={canEditAutomations} create={openAutomationEditor} open={openAutomation} />
              </AgentSection>

              <div className="agent-archive-card">
                <span className="agent-section-icon"><Archive size={17} aria-hidden="true" /></span>
                <div>
                  <strong>{t('归档', 'Archive')}</strong>
                  <span data-feedback="warning">{t('已归档 Agent 无法被指派或提及。历史会被保留，可以稍后恢复。', 'Archived agents cannot be assigned or mentioned. History is preserved and can be restored later.')}</span>
                </div>
                <Button type="button" variant="outline" size="sm" disabled title={t('内置 Agent 不可归档', 'Built-in agent cannot be archived')}>
                  {t('归档', 'Archive')}
                </Button>
              </div>
            </fieldset>}
          </div>
        </div>
      </div>
    </form>
    {accessOpen && <BuiltInAssistantAccessDialog api={api} snapshot={snapshot} close={() => setAccessOpen(false)} />}
    {creatingTask && defaultSpaceId && <AssignedTaskDialog api={api} spaceId={defaultSpaceId} agentId="" close={() => setCreatingTask(false)} saved={id => { setCreatingTask(false); openTask?.(id, defaultSpaceId) }} />}
    {assigningTask && defaultSpaceId && <AssignExistingTaskDialog api={api} snapshot={snapshot} spaceId={defaultSpaceId} agentId="" close={() => setAssigningTask(false)} saved={id => { setAssigningTask(false); openTask?.(id, defaultSpaceId) }} />}
  </aside>
}

export function BuiltInAssistantPanel({
  api,
  snapshot,
  startChat,
  chatDisabled = false,
  close,
  openConversation,
  openTask,
  openAutomation,
  createAutomation,
  openConnections,
}: {
  api: AssistantApi
  snapshot: Snapshot
  startChat?: () => void
  chatDisabled?: boolean
  close: () => void
  openConversation?: (id: string) => void
  openTask?: (id: string, spaceId: string) => void
  openAutomation?: (id: string, spaceId: string) => void
  createAutomation?: (spaceId: string) => void
  openConnections?: (spaceId: string) => void
}) {
  const { t } = useUiLanguage()
  return <WorkspaceDrawer title={t('小助手设置', 'Assistant settings')} onClose={close} frameless>
    {({ close: animatedClose, expanded, toggleExpanded }) => (
      <BuiltInAssistantEditor
        api={api}
        snapshot={snapshot}
        startChat={startChat}
        chatDisabled={chatDisabled}
        close={animatedClose}
        expanded={expanded}
        toggleExpanded={toggleExpanded}
        openConversation={openConversation ? id => { close(); openConversation(id) } : undefined}
        openTask={openTask ? (id, spaceId) => { close(); openTask(id, spaceId) } : undefined}
        openAutomation={openAutomation ? (id, spaceId) => { close(); openAutomation(id, spaceId) } : undefined}
        createAutomation={createAutomation ? spaceId => { close(); createAutomation(spaceId) } : undefined}
        openConnections={openConnections ? spaceId => { close(); openConnections(spaceId) } : undefined}
      />
    )}
  </WorkspaceDrawer>
}
