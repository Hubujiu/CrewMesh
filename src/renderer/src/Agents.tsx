import { FeedbackNotice } from './Feedback'
import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import type { AgentInput, AssistantApi, Snapshot, TemplateAgentResult } from '../../shared/application-api'
import type { Visibility } from '../../shared/workspace-access'
import { emptyGitAuthor } from '../../shared/git-author'
import { repositoriesForSpace } from './git-registry'
import { useUiLanguage } from './ui-language'
import { WorkspaceDrawer } from './WorkspaceDrawer'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui-kit/Collapsible'
import { useTaskStatusLanguage } from './task-status-language'
import { configFor } from './project-ui'
import { TaskCardMenu } from './TaskMoreMenu'
import { AgentTaskDisplayOptions, readAgentTaskDisplay } from './AgentTaskDisplayOptions'
import type { AgentTaskDisplay } from './AgentTaskDisplayOptions'
import { addTaskAssignee, defaultProjectConfig, defaultTaskType, taskHasAssignee, taskStatusLabel } from '../../shared/project'
import type { ProjectTask } from '../../shared/project'
import { Button } from './ui-kit/Button'
import { SegmentedToggle } from './ui-kit/SegmentedToggle'
import { Combobox } from './ui-kit/Combobox'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from './ui-kit/DropdownMenu'
import { Select, SelectField } from './ui-kit/Select'
import { Input } from './ui-kit/Input'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { Textarea } from './ui-kit/Textarea'
import { Switch } from './ui-kit/Switch'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Archive, BookOpen, Bot, ClipboardList, ChevronDown, ChevronRight, Copy, Ellipsis, FileText, GitFork, FolderGit2, Globe2, LockKeyhole, Maximize2, MessageCircle, Minimize2, Monitor, Plug, Plus, Shield, Star, UserRound, X, Zap } from './ui-kit/icons'
import { agentNameLimit, defaultRuntimeOptions, maxAgentSkills, maxAgentRoleTitleLength } from '../../shared/assistant'
import type { AgentProfile, AgentSkill, AgentWork, RuntimeId, RuntimeOptions } from '../../shared/assistant'
import type { GrokTemplatePreview } from '../../shared/grok-market'
import type { AgentDuplicationReceipt, AgentEntry } from '../../shared/workspace'
import type { Automation } from '../../shared/operations'
import { AutomationStateDialog, AutomationTriggerSummary } from './AutomationControls'
import type { AutomationStateChange } from './AutomationControls'
import { AgentConnections, AgentRuntimeSettings, AgentSkills, AgentWorkspaceSettings } from './AgentSettings'
import { SharedSkillBindings } from './SharedSpaceSkills'
import { localRuntime, switchRuntime } from './local-runtimes'
import { RuntimeBrandIcon, WifiSignal } from './RuntimeMachinePicker'
import { AgentLocalRuntimeSettings } from './AgentLocalRuntimeSettings'
import { AgentInstructionEditor } from './AgentInstructionEditor'
import { Modal } from './Modal'
import { AgentTemplateDialog, AgentTemplateSkills } from './AgentTemplateDialog'
import { SlackAgentConnections } from './SlackAgentConnections'
import { GitHubAccount } from './GitHubAccount'
import { TeamError } from './TeamPage'
import { formatError, useWorkspaceAction } from './workspace-ui'
import { useFavorites } from './favorites'
import { AccountAvatar } from './AccountAvatar'
import { SpaceMark } from './SpaceMark'
import { AgentAccessDialog, DuplicateAgentDialog } from './ResourceAccess'
import './agents.css'
import { AgentAvatarPicker, AgentIcon } from './AgentIdentity'
import { AgentIdentityEditor } from './AgentIdentityEditor'
import { AgentRepositoryEditor } from './AgentRepositoryEditor'
import { maxAgentRepositories, parseAgentRepository, repositorySourceLabel } from '../../shared/agent-repositories'
import type { AgentRepository } from '../../shared/agent-repositories'

export function AgentSection({ icon, title, summary, children }: { icon: ReactNode; title: string; summary: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return <Collapsible className="agent-section" open={open} onOpenChange={setOpen}>
    <CollapsibleTrigger><span className="agent-section-icon">{icon}</span><span><strong>{title}</strong><small>{summary}</small></span><ChevronRight className="agent-section-chevron" size={17} /></CollapsibleTrigger>
    <CollapsibleContent>{open && <div className="agent-section-body">{children}</div>}</CollapsibleContent>
  </Collapsible>
}

export type ProfileFields = Pick<AgentInput, 'name' | 'description' | 'avatar' | 'roleTitle'>

export function WorkEditor({ api, snapshot, spaceId, work, runtime, change, setError, allowSpaceDefault = true, compact = false }: { api: AssistantApi; snapshot: Snapshot; spaceId: string; work: AgentWork; runtime: RuntimeOptions; change: (work: AgentWork, runtime: RuntimeOptions) => void; setError: (message: string) => void; allowSpaceDefault?: boolean; compact?: boolean }) {
  const [repositoryDraft, setRepositoryDraft] = useState<AgentRepository[]>(() => work.mode === 'repository' ? work.repositories ?? [] : [])
  const legacyRepository = work.mode === 'repository' ? work.repository : undefined
  const space = snapshot.workspace.spaces.find(item => item.id === spaceId)
  const [githubAccountOpen, setGithubAccountOpen] = useState(false)
  const [githubItems, setGithubItems] = useState<{ fullName: string; private: boolean }[]>([])
  const [githubPage, setGithubPage] = useState(0)
  const [githubHasNext, setGithubHasNext] = useState(false)
  const [githubSearch, setGithubSearch] = useState('')
  const [githubPending, setGithubPending] = useState(false)
  const [githubError, setGithubError] = useState('')
  const githubKey = `${snapshot.account.current?.id ?? ''}:${snapshot.githubConnection?.source ?? ''}:${snapshot.githubConnection?.login ?? ''}:${snapshot.githubConnection?.revision ?? ''}`
  const [githubItemsKey, setGithubItemsKey] = useState(githubKey)
  const githubKeyRef = useRef(githubKey)
  githubKeyRef.current = githubKey
  useEffect(() => { setGithubItems([]); setGithubPage(0); setGithubHasNext(false); setGithubSearch(''); setGithubError(''); setGithubPending(false) }, [githubKey])
  async function loadGithub(page: number) {
    const requestKey = githubKey
    setGithubPending(true); setGithubError(''); setError('')
    try {
      const result = await api.githubRepositories(page)
      if (githubKeyRef.current !== requestKey) return
      setGithubItemsKey(requestKey)
      setGithubItems(previous => page === 1 ? result.items : [...previous, ...result.items.filter(item => !previous.some(old => old.fullName === item.fullName))])
      setGithubPage(page); setGithubHasNext(result.hasNext)
    } catch (error) { if (githubKeyRef.current === requestKey) setGithubError(formatError(error)) }
    finally { if (githubKeyRef.current === requestKey) setGithubPending(false) }
  }
  const repositories = repositoriesForSpace(snapshot.account.current?.id, snapshot.workspace.organizationId, spaceId)
  const currentLocalPath = legacyRepository?.kind === 'local' ? legacyRepository.path : ''
  const currentGithubRepository = legacyRepository?.kind === 'github' ? legacyRepository.repository : ''
  const loadedGithub = githubPage > 0 && githubItemsKey === githubKey
  const githubQuery = githubSearch.trim().toLowerCase()
  const visibleGithubItems = githubItems.filter(item => item.fullName.toLowerCase().includes(githubQuery))
  async function selectRegistered(path: string) {
    if (!path) return
    try { change({ mode: 'repository', repository: { kind: 'local', path: await api.validateGitRepository(path) } }, runtime); setError('') }
    catch (error) { setError(formatError(error)) }
  }
  async function choose(localRepo: boolean) {
    try {
      const path = await api.chooseWorkspace('conversation')
      if (!path) return
      if (localRepo) change({ mode: 'repository', repository: { kind: 'local', path: await api.validateGitRepository(path) } }, runtime)
      else change({ mode: 'manual' }, { ...runtime, workspaceOverride: path, workspaceMode: undefined })
      setError('')
    } catch (error) { setError(formatError(error)) }
  }
  return <div className="agent-work-editor">
    {compact ? <div className="agent-field">工作方式<SelectField aria-label="工作方式" value={work.mode} onValueChange={mode => {
      setError('')
      change(mode === 'repository' ? { mode, repositories: repositoryDraft } : mode === 'manual' ? { mode } : { mode: 'none' }, runtime)
    }} options={[
      { value: 'repository', label: 'Agent 自动拉取 Git 代码仓库', description: '每个会话使用独立的 Git 工作区，多任务并行互不干扰。' },
      { value: 'manual', label: '手动指定代码所在目录', description: '直接使用已有目录，适合超大仓库等场景。' },
      { value: 'none', label: '不需要代码库', description: '适合临时生成代码或无需 Git 代码库的场景。' },
    ]} /></div> : <label className="agent-field">工作方式<Select aria-label="工作方式" value={work.mode} onChange={event => {
      const mode = event.target.value
      setError('')
      change(mode === 'manual' ? { mode } : mode === 'repository' ? { mode, repository: { kind: 'url', url: '' } } : mode === 'space' ? { mode } : { mode: 'none' }, runtime)
    }}>{allowSpaceDefault && <option value="space">使用空间默认仓库</option>}<option value="none">不需要代码库</option><option value="manual">手动指定代码目录</option><option value="repository">Agent 自行克隆 Git 仓库</option></Select></label>}
    {work.mode === 'space' && <p className="team-muted">{snapshot.spaceGitRepositories?.[spaceId] ?? '此设备暂无空间默认仓库，将使用临时目录。'}</p>}
    {work.mode === 'manual' && <div><p>{runtime.workspaceOverride || '尚未选择目录'}</p><Button type="button" className="secondary-button" onClick={() => void choose(false)}>选择工作目录</Button></div>}
    {work.mode === 'repository' && work.repositories && <AgentRepositoryEditor api={api} space={space} repositories={work.repositories}
      canShare={!!snapshot.workspace.supportsSpaceGitRepositories && !!space?.role && space.role !== 'guest' && !space.archived}
      change={next => { setRepositoryDraft(next); setError(''); change({ mode: 'repository', repositories: next }, runtime) }} />}
    {legacyRepository && <div className="agent-repository-fields">
      {legacyRepository.kind === 'url' && !legacyRepository.url && !!space?.gitRepositories?.length &&
        <Button type="button" variant="outline" size="sm" onClick={() => change({ mode: 'repository', repositories: repositoryDraft }, runtime)}>从空间添加 Git 仓库</Button>}
      <label className="agent-field">仓库来源<Select aria-label="仓库来源" value={legacyRepository.kind} onChange={event => { setError(''); setGithubError(''); change({ mode: 'repository', repository: event.target.value === 'local' ? { kind: 'local', path: '' } : event.target.value === 'github' ? { kind: 'github', repository: '' } : { kind: 'url', url: '' } }, runtime) }}><option value="url">HTTPS 地址</option><option value="local">本机仓库</option><option value="github">GitHub 仓库</option></Select></label>
      {legacyRepository.kind === 'url' ? <label className="agent-field">仓库 URL<Input placeholder="https://example.com/owner/repository.git" value={legacyRepository.url} onChange={event => { setError(''); change({ mode: 'repository', repository: { kind: 'url', url: event.target.value } }, runtime) }} /></label> : legacyRepository.kind === 'local' ? <div>{repositories.length > 0 && <label className="agent-field">已登记的仓库<Select value={repositories.some(item => item.path === currentLocalPath) ? currentLocalPath : ''} onChange={event => void selectRegistered(event.target.value)}><option value="">选择已登记仓库</option>{repositories.map(item => <option key={item.id} value={item.path}>{item.label} · {item.path}</option>)}</Select></label>}<p>{legacyRepository.path || '尚未选择仓库'}</p><Button type="button" className="secondary-button" onClick={() => void choose(true)}>附加 Git 仓库</Button></div> : <div className="agent-github-work">
        {currentGithubRepository && <p>已选仓库：{currentGithubRepository}</p>}
        {(!snapshot.githubConnection || snapshot.githubConnection.source === 'none') && <div>
          <p>连接个人 GitHub 账号后可读取有权限的仓库。</p>
          <Button type="button" className="secondary-button" onClick={() => setGithubAccountOpen(true)}>关联 GitHub 账号</Button>
        </div>}
        <div className="team-inline">
          <Button type="button" className="secondary-button" disabled={githubPending} onClick={() => void loadGithub(1)}>
            {loadedGithub ? '刷新仓库' : '查找 GitHub 仓库'}
          </Button>
          {loadedGithub && githubHasNext && <Button type="button" className="secondary-button" disabled={githubPending}
            onClick={() => void loadGithub(githubPage + 1)}>加载下一页</Button>}
        </div>
        {githubPending && <LoadingSkeleton label="正在读取仓库…" />}
        {loadedGithub && <>
          <label className="agent-field">搜索已加载的仓库
            <Input type="search" value={githubSearch} onChange={event => setGithubSearch(event.target.value)} placeholder="搜索仓库名称" />
          </label>
          <label className="agent-field">选择 GitHub 仓库
            <Select value={visibleGithubItems.some(item => item.fullName === currentGithubRepository) ? currentGithubRepository : ''}
              onChange={event => { setError(''); change({ mode: 'repository', repository: { kind: 'github', repository: event.target.value } }, runtime) }}>
              <option value="">{visibleGithubItems.length ? '选择仓库' : '没有匹配的仓库'}</option>
              {visibleGithubItems.map(item => <option key={item.fullName} value={item.fullName}>{item.fullName}{item.private ? ' · 私有' : ''}</option>)}
            </Select>
          </label>
        </>}
        {githubError && <p className="team-error" role="alert" data-feedback="error">{githubError}</p>}
        {githubAccountOpen && <Modal title="关联 GitHub 账号" onClose={() => setGithubAccountOpen(false)} className="ecosystem-dialog"><GitHubAccount api={api} snapshot={snapshot} /></Modal>}
      </div>}
    </div>}
  </div>
}

export function validWork(work: AgentWork, runtime: RuntimeOptions): string {
  if (work.mode === 'manual' && !runtime.workspaceOverride?.trim()) return '请选择工作目录。'
  if (work.mode === 'repository') {
    if (work.repositories) {
      if (!work.repositories.length) return '请附加 Git 仓库，或选择其他工作方式。'
      if (work.repositories.length > maxAgentRepositories) return '已超过 Agent 的仓库数量上限。'
      return ''
    }
    if (work.repository.kind === 'local' ? !work.repository.path.trim() : work.repository.kind === 'github' ? !work.repository.repository.trim() : !work.repository.url.trim()) return '请附加 Git 仓库，或选择其他工作方式。'
    if (work.repository.kind === 'url') { try { if (new URL(work.repository.url.trim()).protocol !== 'https:') throw new Error() } catch { return '请输入有效的 HTTPS 仓库地址。' } }
  }
  return ''
}

export function cleanWork(work: AgentWork): AgentWork {
  if (work.mode !== 'repository') return work
  if (work.repositories) return { mode: 'repository', repositories: work.repositories.map(parseAgentRepository) }
  return work.repository.kind === 'url' ? { mode: 'repository', repository: { kind: 'url', url: work.repository.url.trim() } } : work
}

export function CreateAgentDialog({ api, snapshot, selectedSpace, close, created, grok, fixedSpace = false }: {
  api: AssistantApi; snapshot: Snapshot; selectedSpace: string | null; close: () => void; created: (agent: AgentProfile, spaceId: string) => void
  grok?: GrokTemplatePreview; fixedSpace?: boolean
}) {
  const template = grok?.template
  const spaces = snapshot.workspace.spaces.filter(space => !space.archived && space.role && space.role !== 'guest' && (!fixedSpace || space.id === selectedSpace))
  const [profile, setProfile] = useState<ProfileFields>(template
    ? { name: template.name, description: template.description, avatar: template.avatar,
      ...(snapshot.workspace.supportsAgentRoleTitle && template.role ? { roleTitle: template.role } : {}) }
    : { name: '', description: '', avatar: 'bot' })
  const [spaceId, setSpaceId] = useState(spaces.find(space => space.id === selectedSpace)?.id ?? spaces[0]?.id ?? '')
  const [visibility, setVisibility] = useState<Visibility>('private')
  const [creating, setCreating] = useState(false)
  const [selectedSkills, setSelectedSkills] = useState(() => new Set(grok?.skills.map((_, index) => index)))
  const [instructionsOpen, setInstructionsOpen] = useState(false)
  const [instructions, setInstructions] = useState(template?.instructions ?? '')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [work, setWork] = useState<AgentWork>(grok ? { mode: 'none' } : { mode: 'repository', repositories: [] })
  const [runtime, setRuntime] = useState(defaultRuntimeOptions)
  const [templateRequestId] = useState(() => template ? crypto.randomUUID() : '')
  const [failure, setFailure] = useState<Extract<TemplateAgentResult, { status: 'failed' }>>()
  const formId = useId()
  const submitting = useRef(false)
  const failureNotice = useRef<HTMLDivElement>(null)
  const targetAvailable = spaces.some(space => space.id === spaceId)
  const lockDraft = failure?.next === 'retry' || failure?.next === 'check-agents'
  const closeWhenIdle = () => { if (!pending) close() }
  useEffect(() => { if (failure) failureNotice.current?.scrollIntoView({ block: 'nearest' }) }, [failure])

  async function create(event: FormEvent) {
    event.preventDefault()
    if (submitting.current || !profile.name.trim() || !targetAvailable || failure?.next === 'check-agents') return
    const workError = validWork(work, runtime)
    if (workError) { setError(workError); return }
    submitting.current = true
    setPending(true)
    setError('')
    setFailure(undefined)
    try {
      const draft = { ...profile, spaceId, visibility, instructions, runtime, work: cleanWork(work) }
      if (template) {
        const result = await api.createTemplateAgent(template.id, templateRequestId, { ...draft, selectedSkillIndices: [...selectedSkills] })
        if (result.status === 'created') created(result.agent, spaceId)
        else setFailure(result)
      } else {
        created(await api.saveAgent(null, { ...draft, machineId: 'local', skillPaths: [], mcpConnectionNames: [] }), spaceId)
      }
    } catch (error) {
      if (template) setFailure({
        status: 'failed', message: formatError(error), preparedSkills: failure?.preparedSkills ?? [],
        next: snapshot.workspace.supportsAgentTemplateCreateReceipts ? 'retry' : 'check-agents',
      })
      else setError(formatError(error))
    } finally {
      submitting.current = false
      setPending(false)
    }
  }

  const patchProfile = (fields: Partial<ProfileFields>) => setProfile(previous => ({ ...previous, ...fields }))
  const spaceField = <label className="agent-field">所属空间<Select value={spaceId} disabled={fixedSpace} onChange={event => setSpaceId(event.target.value)}>
    {!spaces.length && <option value="">没有可创建 Agent 的空间</option>}
    {spaces.map(space => <option key={space.id} value={space.id}>{space.name}</option>)}
    {!!spaceId && !targetAvailable && <option value={spaceId} disabled>所选空间当前不可写</option>}
  </Select></label>
  const workField = <WorkEditor api={api} snapshot={snapshot} spaceId={spaceId} work={work} runtime={runtime}
    change={(next, options) => { setWork(next); setRuntime(options) }} setError={setError} compact />
  const instructionField = <div className="agent-field">
    <span>Agent 指令</span>
    <Button type="button" variant="outline" size="sm" className="agent-instruction-toggle"
      aria-label={instructionsOpen ? '收起 Agent 指令' : '展开 Agent 指令'} aria-expanded={instructionsOpen}
      onClick={() => setInstructionsOpen(!instructionsOpen)}>
      <span>{instructions.trim().replace(/\s+/g, ' ') || (grok ? '添加 Agent 指令' : '点击配置指令，可选')}</span>
      {instructionsOpen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
    </Button>
    {instructionsOpen && <Textarea aria-label="Agent 指令" rows={6} maxLength={24_000} value={instructions}
      onChange={event => setInstructions(event.target.value)} />}
  </div>
  const creationStatus = <>
    {error && <p className="agent-form-error" role="alert" data-feedback="error">{error}</p>}
    {failure && <div ref={failureNotice} className="agent-form-error agent-template-create-status" role="alert" data-feedback="error">
      <p>{failure.message}</p>
      {!!failure.preparedSkills.length && <p>目标空间已就绪 {failure.preparedSkills.length} 个模板技能。重试会复用已有文件。</p>}
      {failure.next === 'retry' && <p>点击重试保存继续同一次创建。</p>}
      {failure.next === 'check-agents' && <p>团队服务尚未确认创建结果。请先到 Agent 列表查看，再决定是否新建。</p>}
    </div>}
  </>
  const submit = <Button key="submit-agent" type="submit" form={formId} variant="mono"
    disabled={pending || !profile.name.trim() || !targetAvailable || failure?.next === 'check-agents'}>
    {pending ? '正在创建…' : failure?.next === 'retry' ? '重试保存' : grok ? '创建 Agent' : '创建'}
  </Button>

  const runtimes = (['codex', 'copilot', 'pi'] as const).map(id => {
    const provider = localRuntime(snapshot, id)
    return { value: id, label: `${provider.name}　${snapshot.runtime.machine}（本机）`,
      description: provider.label, leading: <RuntimeBrandIcon id={id} size={16} /> }
  })
  const selectedRuntime = localRuntime(snapshot, runtime.runtimeId)
  const runtimeField = <div className="agent-field">Runtime<SelectField value={runtime.runtimeId}
    aria-label={grok ? 'Runtime' : `Runtime，${selectedRuntime.label}`} options={runtimes}
    trailing={!grok && <WifiSignal online={selectedRuntime.status?.state === 'ready'} />}
    disabled={pending || lockDraft} onValueChange={value => setRuntime(previous => switchRuntime(previous, value as RuntimeId))} /></div>

  if (grok) {
    const back = () => { if (!submitting.current) setCreating(false) }
    return <AgentTemplateDialog title={creating ? '使用该模板创建 Agent' : grok.listing.name} preview={grok}
      onClose={closeWhenIdle} onBack={creating ? back : undefined} pending={pending}
      footer={creating ? submit : <Button key="open-template-form" type="button" variant="mono" disabled={!spaces.length}
        onClick={event => {
          // The click that opens the form must never activate the new submit button.
          event.preventDefault()
          setCreating(true)
        }}>使用该模板创建 Agent</Button>}>
      {creating ? <form id={formId} onSubmit={create} className="agent-template-create-form">
        <fieldset className="agent-fields" disabled={pending || lockDraft}>
          <fieldset className="agent-template-name-fields">
            <legend>名称</legend>
            <div>
              {snapshot.workspace.supportsAgentRoleTitle && <>
                <Input aria-label="职位或角色" maxLength={maxAgentRoleTitleLength} value={profile.roleTitle ?? ''}
                  placeholder="职位或角色（选填）" onChange={event => patchProfile({ roleTitle: event.target.value })} />
                <span aria-hidden="true">-</span>
              </>}
              <Input aria-label="Agent 名称" required maxLength={agentNameLimit} value={profile.name}
                onChange={event => patchProfile({ name: event.target.value })} />
            </div>
          </fieldset>
          <div className="agent-template-target-fields">
            {spaceField}
            <div className="agent-field">可见性<SelectField value="private" aria-label="可见性" disabled onValueChange={() => {}}
              options={[{ value: 'private', label: '私有', leading: <LockKeyhole size={15} /> }]} /></div>
          </div>
          {runtimeField}
          {workField}
          {instructionField}
          <AgentTemplateSkills skills={grok.skills} selection={{
            indices: selectedSkills, disabled: pending || lockDraft,
            toggle: (index, checked) => setSelectedSkills(previous => {
              const next = new Set(previous)
              if (checked) next.add(index)
              else next.delete(index)
              return next
            }),
          }} />
        </fieldset>
        {creationStatus}
      </form> : <>
        <section>
          <h3>Agent 指令</h3>
          <p className="agent-template-instructions">{template?.instructions || '该模板未附带人设指令。'}</p>
        </section>
        {!!grok.omittedSkills.length && <p className="ecosystem-note" data-feedback="error">以下技能无法导入：{grok.omittedSkills.join('、')}</p>}
        {!spaces.length && <p className="team-muted">当前组织没有你可创建 Agent 的空间。</p>}
      </>}
    </AgentTemplateDialog>
  }

  const spaceOptions = spaces.map(space => ({ value: space.id, label: space.name,
    leading: <SpaceMark icon={space.icon} visibility={space.visibility} /> }))
  return <Modal title="创建 Agent" className="agent-create-dialog" onClose={closeWhenIdle}>
    <form id={formId} onSubmit={create}>
      <div className="agent-create-body">
        <fieldset className="agent-fields" disabled={pending || lockDraft}>
          <div className="agent-create-avatar">
            <Popover>
              <PopoverTrigger asChild><Button type="button" variant="ghost" aria-label="编辑头像和简介" title="编辑头像和简介">
                <AgentIcon agent={{ id: 'preview', name: profile.name, avatar: profile.avatar }} size={32} />
              </Button></PopoverTrigger>
              <PopoverContent className="agent-create-profile" aria-label="头像和简介">
                <AgentAvatarPicker value={profile.avatar} label="头像" change={avatar => patchProfile({ avatar })} />
                <label className="agent-field">简介（选填）<Input maxLength={240} value={profile.description}
                  placeholder="这个 Agent 擅长什么？" onChange={event => patchProfile({ description: event.target.value })} /></label>
              </PopoverContent>
            </Popover>
          </div>
          <div className="agent-field">
            <span>名称</span>
            <div className="agent-create-name">
              <Input aria-label="名称" data-initial-focus required maxLength={agentNameLimit} value={profile.name}
                placeholder="示例：段小誉" onChange={event => patchProfile({ name: event.target.value })} />
              {snapshot.workspace.supportsAgentRoleTitle && <>
                <span aria-hidden="true">-</span>
                <Input aria-label="职位或角色" maxLength={maxAgentRoleTitleLength} value={profile.roleTitle ?? ''}
                  placeholder="职位或角色" onChange={event => patchProfile({ roleTitle: event.target.value })} />
              </>}
            </div>
          </div>
          <div className="agent-create-target">
            <div className="agent-field">所属空间<SelectField aria-label="所属空间" value={spaceId} options={spaceOptions}
              disabled={fixedSpace || pending || !spaces.length} onValueChange={setSpaceId}
              placeholder={spaceId ? '所选空间当前不可写' : '没有可创建 Agent 的空间'} /></div>
            <div className="agent-field">可见性<SelectField aria-label="可见性" value={visibility}
              options={[
                { value: 'private', label: '私有', description: '仅授权成员', leading: <LockKeyhole size={15} /> },
                { value: 'public', label: '公开', description: '所有空间成员可用', leading: <Globe2 size={15} /> },
              ]} onValueChange={value => setVisibility(value as Visibility)} /></div>
          </div>
          {runtimeField}
          {instructionField}
          {workField}
        </fieldset>
        {creationStatus}
      </div>
      <footer className="agent-dialog-actions">
        <Button type="button" variant="outline" disabled={pending} onClick={closeWhenIdle}>取消</Button>
        {submit}
      </footer>
    </form>
  </Modal>
}

export function AgentAutomations({ api, snapshot, rules, write, create, open }: {
  api: AssistantApi; snapshot: Snapshot; rules: Automation[]; write: boolean; create?: () => void
  open?: (id: string, spaceId: string) => void
}) {
  const [change, setChange] = useState<AutomationStateChange>()
  const [notice, setNotice] = useState('')
  const menuTransfersFocus = useRef(false)
  const active = change && rules.find(rule => rule.id === change.id)
  const writable = (rule: Automation) => write && rule.ownerId === snapshot.account.current?.id
  function request(rule: Automation, enabled: boolean) {
    setNotice('')
    setChange({ id: rule.id, enabled })
  }
  return <div className="agent-automation-rules">
    {rules.length ? <ul>{rules.map(rule => <li key={rule.id}>
      <Button type="button" variant="ghost" className="agent-history-item" disabled={!open}
        onClick={() => open?.(rule.id, rule.spaceId)}><strong>{rule.name}</strong>
        <small><AutomationTriggerSummary rule={rule} snapshot={snapshot} />{rule.enabled ? '' : ' · 已暂停'}</small>
      </Button>
      <Switch size="sm" aria-label={`启用自动化 ${rule.name}`} checked={rule.enabled} disabled={!writable(rule)}
        onCheckedChange={enabled => request(rule, enabled)} />
      {(open || writable(rule)) && <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild><Button type="button" size="sm" variant="ghost" mode="icon" aria-label={`${rule.name}的操作`}><Ellipsis size={16} /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" onCloseAutoFocus={event => {
          if (menuTransfersFocus.current) event.preventDefault()
          menuTransfersFocus.current = false
        }}>
          {open && <DropdownMenuItem onSelect={() => open(rule.id, rule.spaceId)}>查看详情</DropdownMenuItem>}
          {writable(rule) && <DropdownMenuItem onSelect={() => { menuTransfersFocus.current = true; request(rule, !rule.enabled) }}>{rule.enabled ? '暂停' : '恢复'}</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>}
    </li>)}</ul> : <p className="team-muted">暂无自动化规则。</p>}
    {create && <Button type="button" size="sm" variant="outline" onClick={create}><Plus size={15} aria-hidden="true" />创建自动化</Button>}
    {notice && <FeedbackNotice message={notice} />}
    {change && <AutomationStateDialog key={change.id} api={api} change={change} rule={active} writable={!!active && writable(active)}
      close={() => setChange(undefined)} complete={(rule, enabled) => {
        setChange(undefined)
        setNotice(`「${rule.name}」已${enabled ? '恢复' : '暂停'}。`)
      }} />}
  </div>
}

const agentEntryOptions = [
  { id: 'assignment', label: '被指派任务', description: '允许将任务指派给此 Agent。' },
  { id: 'autoAssignment', label: '指派后自动启动', description: '指派者为执行机器授权后，新指派的任务进入「待开始」或「进行中」时以只读权限启动。' },
  { id: 'directChat', label: '私聊', description: '允许成员直接与此 Agent 对话。' },
  { id: 'crew', label: '加入小队', description: '允许此 Agent 加入小队并参与协作。' },
  { id: 'mention', label: '被 @ 提到', description: '允许成员在任务评论中明确请求此 Agent。' },
  { id: 'workflow', label: '被自动化调用', description: '允许自动化规则调用此 Agent。' },
] as const satisfies readonly { id: AgentEntry; label: string; description: string }[]

function AgentEntryControl({ api, agentId, option, enabled, blocked, channelMentions }: {
  api: AssistantApi; agentId: string; option: typeof agentEntryOptions[number]; enabled: boolean; blocked?: boolean; channelMentions?: boolean
}) {
  const [checked, setChecked] = useState(enabled)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const descriptionId = useId()
  const running = useRef(false)
  useEffect(() => { setChecked(enabled) }, [enabled])

  async function change(value: boolean) {
    if (running.current || (blocked && value)) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      await api.workspaceCommand({ type: 'agent.entryControl', id: agentId, entry: option.id, enabled: value })
      setChecked(value)
    } catch (cause) {
      setError(formatError(cause))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return <div className="agent-entry-control">
    <div className="agent-entry-control-copy"><strong>{option.label}</strong><p id={descriptionId}>{option.id === 'mention' && channelMentions
      ? '允许成员在任务评论或频道中明确请求此 Agent。' : option.description}</p>
      {blocked && <p>请先启用“被指派任务”。</p>}{error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}</div>
    <Switch aria-label={option.label} aria-describedby={descriptionId} aria-busy={busy} aria-disabled={busy || (blocked && !checked)}
      checked={checked} onCheckedChange={value => void change(value)} />
  </div>
}

function GrokTemplateSettings({ api, agent, pending, perform }: {
  api: AssistantApi; agent: AgentProfile; pending: boolean; perform: (action: () => Promise<void>) => Promise<void>
}) {
  const [notice, setNotice] = useState('')
  const source = agent.grokTemplate
  if (!source) return null

  return <AgentSection icon={<FileText size={17} />} title="Grok Bot 模板" summary="更新指令与技能">
    <label className="agent-field">模板更新方式<Select value={source.updateMode ?? 'manual'} disabled={pending}
      onChange={event => {
        const mode = event.target.value === 'automatic' ? 'automatic' : 'manual'
        setNotice('')
        void perform(() => api.setGrokTemplateUpdateMode(agent.id, mode))
      }}>
      <option value="manual">手动更新</option>
      <option value="automatic">自动更新</option>
    </Select></label>
    {source.updateMode === 'automatic' && <p className="team-muted">运行 CrewMesh 时自动检查并应用指令和技能更新。</p>}
    {agent.grokTemplateUpdateError && <p className="team-error" role="status" data-feedback="error">自动更新待处理。{agent.grokTemplateUpdateError}</p>}
    <Button type="button" variant="outline" disabled={pending} onClick={() => void perform(async () => {
      setNotice('')
      const preview = await api.previewGrokTemplate(source.slug)
      if (preview.version === source.version) {
        setNotice('已是最新版本')
        return
      }
      await api.updateGrokTemplate(agent.id, preview.template.id, source.version)
      setNotice('已更新到最新模板')
    })}>{pending ? '处理中…' : '更新模板指令和技能'}</Button>
    {notice && <FeedbackNotice message={notice} />}
  </AgentSection>
}

export function AgentEditor({ api, snapshot, agent, close, expanded, toggleExpanded, openPermissions, cloneAgent, createVariant, openConversation, openTask, openAutomation, createAutomation, openConnections, favorite, toggleFavorite, startChat, chatDisabled }: {
  api: AssistantApi
  snapshot: Snapshot
  agent: Snapshot['agents'][number]
  close: () => void
  expanded?: boolean
  toggleExpanded?: () => void
  openPermissions: () => void
  cloneAgent?: () => void
  createVariant: () => void
  openConversation: (id: string) => void
  openTask?: (id: string, spaceId: string) => void
  openAutomation?: (id: string, spaceId: string) => void
  createAutomation?: (agentId: string, spaceId: string) => void
  openConnections?: (spaceId: string) => void
  favorite: boolean
  toggleFavorite: () => void
  startChat?: (id: string) => void
  chatDisabled?: boolean
}) {
  const { t, language } = useUiLanguage()
  const statusLocale = useTaskStatusLanguage()
  const space = snapshot.workspace.spaces.find(item => item.id === agent.authorization.spaceId)
  const canManage = agent.authorization.permission === 'manage' && !agent.authorization.archived && !!space && !space.archived
  const organizationRole = snapshot.workspace.organizations.find(item => item.id === snapshot.workspace.organizationId)?.role
  const canManageSharedSkills = canManage && !!space?.role && space.role !== 'guest' && !!organizationRole && organizationRole !== 'guest'
  const sharedSkillBinding = snapshot.workspace.supportsSharedSpaceSkills ? agent.authorization.sharedSkills : undefined
  const isUnbound = agent.authorization.machineBinding === 'unbound'
  const variantSource = agent.authorization.variantSource ?? agent.authorization.skillSource
  const [tab, setTab] = useState<'settings' | 'history' | 'tasks'>(canManage ? 'settings' : 'tasks')
  const [taskQuery, setTaskQuery] = useState('')
  const [taskScope, setTaskScope] = useState<'assigned' | 'created'>('assigned')
  const [taskStatus, setTaskStatus] = useState('all')
  const taskDisplayKey = `crewmesh.agent-task-display.v1.${JSON.stringify([snapshot.account.server, snapshot.account.current?.id, snapshot.workspace.organizationId, agent.id])}`
  const storedTaskDisplay = useMemo(() => readAgentTaskDisplay(taskDisplayKey), [taskDisplayKey])
  const [taskDisplayOverride, setTaskDisplayOverride] = useState<{ key: string; value: AgentTaskDisplay }>()
  const taskDisplay = taskDisplayOverride?.key === taskDisplayKey ? taskDisplayOverride.value : storedTaskDisplay
  const [creatingTask, setCreatingTask] = useState<false | true | { statusId: string; typeId: string; statusName: string; typeName: string }>(false)
  const [assigningTask, setAssigningTask] = useState(false)
  const [slackAgentOpen, setSlackAgentOpen] = useState(false)
  const project = snapshot.workspace.project
  const allTasks = project?.tasks.filter(task => !task.archived && task.deletedAt === undefined) ?? []
  const assigned = allTasks.filter(task => task.spaceId === agent.authorization.spaceId && taskHasAssignee(task, 'agent', agent.id))
  const created = allTasks.filter(task => task.origin?.type === 'agent-draft' && task.origin.agentId === agent.id)
  const taskCount = new Set([...assigned, ...created].map(task => task.id)).size
  const tasks = taskScope === 'assigned' ? assigned : created
  const taskSpaceIds = [...new Set(tasks.map(task => task.spaceId))]
  const taskConfigs = new Map(taskSpaceIds.map(id => [id, project ? configFor(project, id) : defaultProjectConfig(id)]))
  const statusOptions = [...taskConfigs].flatMap(([spaceId, config]) =>
    config.statuses.map(status => ({
      value: JSON.stringify([spaceId, status.id]), statusId: status.id, name: taskStatusLabel(status, statusLocale), spaceId,
    })))
  const normalizedTaskQuery = taskQuery.trim().toLowerCase()
  const visibleTasks = tasks.filter(task => (taskStatus === 'all' || JSON.stringify([task.spaceId, task.status]) === taskStatus) && `${task.key} ${task.title} ${task.description}`.toLowerCase().includes(normalizedTaskQuery))
  const taskGroups = new Map<string, { spaceId: string; statusId: string; name: string; tasks: typeof visibleTasks }>(
    statusOptions.map(({ value, ...option }) => [value, { ...option, tasks: [] }]),
  )
  for (const task of visibleTasks) {
    const key = JSON.stringify([task.spaceId, task.status])
    const existing = taskGroups.get(key)
    if (existing) existing.tasks.push(task)
    else taskGroups.set(key, { spaceId: task.spaceId, statusId: task.status, name: task.status, tasks: [task] })
  }
  const automations = snapshot.workspace.operations?.automations.filter(rule => rule.agentId === agent.id) ?? []
  const canCreateTask = !!space && !space.archived && !!space.role && space.role !== 'guest' && agent.authorization.canStart
  const allowsAssignment = agent.authorization.entryControls?.assignment !== false
  const canEditAutomations = !!space?.role && space.role !== 'guest' && !space.archived
  const canCreateAutomation = canEditAutomations && agent.authorization.entryControls?.workflow !== false && !agent.authorization.archived && (agent.authorization.canStart ||
    (snapshot.workspace.supportsRemoteAutomation && agent.authorization.ownerId === snapshot.account.current?.id && !!agent.authorization.remoteMachine))
  const openAutomationEditor = canCreateAutomation && createAutomation ? () => createAutomation(agent.id, agent.authorization.spaceId) : undefined
  const runsByConversation = new Map((snapshot.workspace.operations?.runs ?? []).filter(run => run.agentId === agent.id).map(run => [run.conversationId, run]))
  const history = snapshot.conversations.filter(chat => chat.agent?.id === agent.id && (chat.turns.length > 0 || runsByConversation.has(chat.id))).sort((a, b) => b.updatedAt - a.updatedAt)
  const canChat = !chatDisabled && agent.authorization.entryControls?.directChat !== false && (agent.authorization.canStart || (!!agent.authorization.remoteMachine?.available && agent.authorization.ownerId === snapshot.account.current?.id && !agent.authorization.archived))
  const [form, setForm] = useState<AgentProfile>(agent)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [instructionSaved, setInstructionSaved] = useState(false)
  const [leaveForConnections, setLeaveForConnections] = useState(false)
  const [confirmSkillInheritance, setConfirmSkillInheritance] = useState(false)
  const instructionBase = useRef({ value: agent.instructions, revision: agent.authorization.instructionRevision, viewRevision: snapshot.revision })
  const savedForm = useRef<AgentProfile>(agent)
  const skillBaseline = useRef(JSON.stringify(agent.skills))
  const formRef = useRef(form)
  formRef.current = form
  const [skillConflict, setSkillConflict] = useState(false)
  const isVariant = agent.authorization.isVariant
  const runtimeTargetInherited = agent.authorization.runtimeTargetInherited === true
  const runtimeTargetBaseline = useRef({ provider: agent.runtime.runtimeId, inherited: runtimeTargetInherited })
  const inheritedSkills = isVariant && (agent.skillInheritance === 'parent' || agent.skillInheritance === 'unavailable')
  const inheritedMcp = isVariant && (agent.mcpInheritance === 'parent' || agent.mcpInheritance === 'unavailable')
  const inheritedWork = isVariant && (agent.workInheritance === 'parent' || agent.workInheritance === 'unavailable')
  const [modelInheritance, setModelInheritance] = useState<'preserve' | 'parent' | 'local'>('preserve')
  const modelInherited = modelInheritance === 'parent' || (modelInheritance === 'preserve' && !!agent.authorization.policy?.inherited?.includes('modelId'))
  useEffect(() => {
    const previous = runtimeTargetBaseline.current
    runtimeTargetBaseline.current = { provider: agent.runtime.runtimeId, inherited: runtimeTargetInherited }
    if (previous.provider === agent.runtime.runtimeId && (previous.inherited === runtimeTargetInherited ||
      formRef.current.runtime.runtimeId === agent.runtime.runtimeId)) return
    const applyTarget = (profile: AgentProfile): AgentProfile => ({
      ...profile,
      runtime: { ...agent.runtime, workspaceOverride: profile.runtime.workspaceOverride, workspaceMode: profile.runtime.workspaceMode },
    })
    setForm(applyTarget)
    savedForm.current = applyTarget(savedForm.current)
    setModelInheritance('preserve')
  }, [agent.runtime, runtimeTargetInherited])
  useEffect(() => {
    if (modelInheritance !== 'preserve' || !isVariant || !agent.authorization.policy?.inherited?.includes('modelId')) return
    setForm(previous => ({ ...previous, runtime: { ...previous.runtime, modelId: agent.runtime.modelId } }))
    savedForm.current = { ...savedForm.current, runtime: { ...savedForm.current.runtime, modelId: agent.runtime.modelId } }
  }, [agent.runtime.modelId, agent.authorization.policy?.inherited, isVariant, modelInheritance])
  const instructionInherited = agent.authorization.policy?.inherited?.includes('instructions')
  const canEditVariantInstructions = snapshot.workspace.supportsAgentInstructionEdits === true
  const hasInstructionHistory = snapshot.workspace.supportsAgentInstructionHistory === true
  const instructionTranslation = snapshot.workspace.supportsAgentInstructionTranslation ? agent.authorization.instructionTranslation : undefined
  const canSaveInstructions = hasInstructionHistory || (isVariant && canEditVariantInstructions)
  const instructionDirty = form.instructions !== instructionBase.current.value
  const instructionStale = instructionDirty && snapshot.revision >= instructionBase.current.viewRevision && (hasInstructionHistory
    ? instructionBase.current.revision !== agent.authorization.instructionRevision : instructionBase.current.value !== agent.instructions)
  useEffect(() => {
    if (snapshot.revision < instructionBase.current.viewRevision || form.instructions !== instructionBase.current.value) return
    instructionBase.current = { value: agent.instructions, revision: agent.authorization.instructionRevision, viewRevision: snapshot.revision }
    if (form.instructions !== agent.instructions) setForm(previous => ({ ...previous, instructions: agent.instructions }))
  }, [agent.instructions, agent.authorization.instructionRevision, form.instructions, snapshot.revision])
  useEffect(() => {
    setForm(previous => ({ ...previous,
      ...(inheritedMcp ? { mcpConnections: agent.mcpConnections } : {}),
      ...(inheritedWork ? { work: agent.work, gitAuthor: agent.gitAuthor, runtime: { ...previous.runtime, workspaceOverride: agent.runtime.workspaceOverride, workspaceMode: agent.runtime.workspaceMode } } : {}),
    }))
  }, [agent.skills, agent.mcpConnections, agent.work, agent.gitAuthor, agent.runtime.workspaceOverride, agent.runtime.workspaceMode, inheritedSkills, inheritedMcp, inheritedWork])
  useEffect(() => {
    const incoming = JSON.stringify(agent.skills)
    if (incoming === skillBaseline.current) return
    const clean = JSON.stringify(formRef.current.skills) === skillBaseline.current
    if (!inheritedSkills && !clean) { setSkillConflict(true); return }
    skillBaseline.current = incoming
    savedForm.current = { ...savedForm.current, skills: agent.skills }
    setForm(previous => ({ ...previous, skills: agent.skills }))
    setSkillConflict(false)
  }, [agent.skills, inheritedSkills])
  const { mcpConnections, runtime, skills } = form
  function patch(fields: Partial<typeof form>) {
    if (fields.instructions !== undefined) setInstructionSaved(false)
    setForm(previous => ({ ...previous, ...fields }))
  }

  const canChangeMachine = snapshot.workspace.supportsAgentMachineTarget && agent.authorization.ownerId === snapshot.account.current?.id

  async function perform(action: () => Promise<void>) {
    setPending(true)
    setError('')
    try {
      await action()
    } catch (error) {
      setError(formatError(error))
    } finally {
      setPending(false)
    }
  }

  async function changeInheritance(field: 'mcp' | 'work', inherit: boolean) {
    await api.setVariantInheritance(agent.id, field, inherit)
    const refreshed = (await api.snapshot()).agents.find(item => item.id === agent.id)
    if (!refreshed) return
    setForm(previous => field === 'mcp'
      ? { ...previous, mcpConnections: refreshed.mcpConnections }
      : { ...previous, work: refreshed.work, gitAuthor: refreshed.gitAuthor, runtime: { ...previous.runtime, workspaceOverride: refreshed.runtime.workspaceOverride, workspaceMode: refreshed.runtime.workspaceMode } })
    savedForm.current = field === 'mcp'
      ? { ...savedForm.current, mcpConnections: refreshed.mcpConnections }
      : { ...savedForm.current, work: refreshed.work, gitAuthor: refreshed.gitAuthor, runtime: { ...savedForm.current.runtime, workspaceOverride: refreshed.runtime.workspaceOverride, workspaceMode: refreshed.runtime.workspaceMode } }
  }

  async function changeSkillInheritance(inherit: boolean) {
    await api.setVariantInheritance(agent.id, 'skills', inherit)
    const refreshed = (await api.snapshot()).agents.find(item => item.id === agent.id)
    if (!refreshed) throw new Error('分身已不可访问，请重新打开。')
    setForm(previous => ({ ...previous, skills: refreshed.skills }))
    savedForm.current = { ...savedForm.current, skills: refreshed.skills }
    skillBaseline.current = JSON.stringify(refreshed.skills)
    setSkillConflict(false)
  }

  function addSkills(chosen: AgentSkill[]) {
    const entries = new Map([...skills, ...chosen].map(skill => [skill.path, skill]))
    if (entries.size > maxAgentSkills) {
      setError(`一个 Agent 最多可配置 ${maxAgentSkills} 个技能。`)
      return
    }
    patch({ skills: [...entries.values()] })
  }

  function chooseSkillFile() {
    void perform(async () => {
      const chosen = await api.chooseAgentSkills()
      if (chosen?.length) addSkills(chosen)
    })
  }

  function chooseWorkspace() {
    void perform(async () => {
      const path = await api.chooseWorkspace('conversation')
      if (path) patch({ work: { mode: 'manual' }, runtime: { ...runtime, workspaceOverride: path, workspaceMode: undefined } })
    })
  }

  const settingsSignature = (value: AgentProfile) => JSON.stringify({
    roleTitle: snapshot.workspace.supportsAgentRoleTitle ? value.roleTitle ?? '' : undefined, description: value.description, machineId: value.machineId,
    runtime: value.runtime, work: value.work, gitAuthor: value.gitAuthor, skills: inheritedSkills ? [] : value.skills, mcpConnections: value.mcpConnections,
  })

  function openConnectionDirectory() {
    const dirty = instructionDirty || modelInheritance !== 'preserve' || settingsSignature(form) !== settingsSignature(savedForm.current)
    if (dirty) setLeaveForConnections(true)
    else openConnections?.(agent.authorization.spaceId)
  }

  function applyCurrentInstruction({ current, viewRevision }: { current: Snapshot['agents'][number]; viewRevision: number }, value = current.instructions) {
    instructionBase.current = { value: current.instructions, revision: current.authorization.instructionRevision, viewRevision }
    setForm(previous => ({ ...previous, instructions: value }))
  }

  async function currentAgent() {
    const currentSnapshot = await api.snapshot()
    const current = currentSnapshot.agents.find(item => item.id === agent.id)
    if (!current || current.authorization.permission !== 'manage') throw new Error('Agent 已不可访问，请重新打开。')
    return { current, viewRevision: currentSnapshot.revision }
  }

  function currentInstructionRevision() {
    const revision = instructionBase.current.revision
    if (hasInstructionHistory && !revision) throw new Error('指令版本不可用，请重新打开 Agent。')
    return revision
  }

  async function persistInstruction() {
    await api.workspaceCommand({ type: 'agent.instructions', id: agent.id, instructions: form.instructions,
      ifRevision: currentInstructionRevision() })
    const current = await currentAgent()
    applyCurrentInstruction(current)
    setInstructionSaved(true)
    return current
  }

  async function inheritInstructions() {
    await api.workspaceCommand({ type: 'agent.inherit', id: agent.id, fields: ['instructions'],
      ifInstructionRevision: currentInstructionRevision() })
    applyCurrentInstruction(await currentAgent())
    setInstructionSaved(false)
  }

  const autoSaveTimer = useRef<number | null>(null)
  const commitChanges = useRef<() => Promise<void>>(async () => {})
  commitChanges.current = async () => {
    if (pending || skillConflict) return
    if (instructionStale) { setError('指令已在其他位置修改。请先核对指令草稿。'); return }
    const workError = !inheritedWork && form.work ? validWork(form.work, runtime) : ''
    if (workError) { setError(workError); return }
    await perform(async () => {
      const latest = (await api.snapshot()).agents.find(item => item.id === agent.id)
      if (!latest) throw new Error('Agent 已不可访问，请重新打开。')
      const remoteSkills = JSON.stringify(latest.skills)
      const dirtySkills = JSON.stringify(skills) !== skillBaseline.current
      if (!inheritedSkills && dirtySkills && remoteSkills !== skillBaseline.current) {
        setSkillConflict(true)
        throw new Error('技能已在其他位置更改，请先重新载入技能。')
      }
      const skillsToSave = !inheritedSkills && !dirtySkills ? latest.skills : skills
      const otherChanged = settingsSignature(form) !== settingsSignature(savedForm.current)
      const saveSettings = !canSaveInstructions || otherChanged || modelInheritance !== 'preserve'
      const saveTogether = saveSettings && hasInstructionHistory && instructionDirty
      if (saveSettings) {
        const preserveInstructions = canSaveInstructions && !saveTogether
        const result = await api.saveAgent(agent.id, {
          name: latest.name, ...(snapshot.workspace.supportsAgentRoleTitle && (form.roleTitle ?? '') !== (savedForm.current.roleTitle ?? '') ? { roleTitle: form.roleTitle ?? '' } : {}), description: form.description, avatar: latest.avatar, instructions: preserveInstructions ? latest.instructions : form.instructions, machineId: form.machineId,
          preserveIdentity: true,
          ...(preserveInstructions ? { preserveInstructions: true } : {}),
          ...(saveTogether ? { expectedInstructionRevision: currentInstructionRevision() } : {}),
          ...(!inheritedSkills ? { expectedLocalSkillPaths: latest.skills.map(skill => skill.path) } : {}),
          runtime, ...(isVariant && snapshot.workspace.supportsAgentModelInheritance ? { modelInheritance } : {}), work: form.work && cleanWork(form.work), gitAuthor: form.gitAuthor, skillPaths: skillsToSave.map(skill => skill.path), mcpConnectionNames: mcpConnections.map(connection => connection.name),
        })
        savedForm.current = result
      }
      const synced = canSaveInstructions && instructionDirty && !saveTogether ? await persistInstruction() : await currentAgent()
      const refreshed = synced.current
      setForm(refreshed)
      setModelInheritance('preserve')
      savedForm.current = refreshed
      skillBaseline.current = JSON.stringify(refreshed.skills)
      setSkillConflict(false)
      instructionBase.current = { value: refreshed.instructions, revision: refreshed.authorization.instructionRevision, viewRevision: synced.viewRevision }
      if (saveTogether) setInstructionSaved(true)
    })
  }

  const formDirty = instructionDirty || modelInheritance !== 'preserve' || settingsSignature(form) !== settingsSignature(savedForm.current)
  useEffect(() => {
    if (!canManage || !formDirty || pending || skillConflict || instructionStale) return
    if (autoSaveTimer.current !== null) window.clearTimeout(autoSaveTimer.current)
    autoSaveTimer.current = window.setTimeout(() => {
      autoSaveTimer.current = null
      void commitChanges.current()
    }, 450)
    return () => {
      if (autoSaveTimer.current !== null) {
        window.clearTimeout(autoSaveTimer.current)
        autoSaveTimer.current = null
      }
    }
  }, [canManage, formDirty, pending, skillConflict, instructionStale, form, modelInheritance])

  function save(event: FormEvent) {
    event.preventDefault()
    void commitChanges.current()
  }

  function updateTaskDisplay(value: AgentTaskDisplay) {
    setTaskDisplayOverride({ key: taskDisplayKey, value })
    try { localStorage.setItem(taskDisplayKey, JSON.stringify(value)) } catch { /* The choices still apply in this panel. */ }
  }

  function renderTaskRow(task: ProjectTask, status: string) {
    const taskSpace = snapshot.workspace.spaces.find(item => item.id === task.spaceId)
    return <div key={task.id} className="agent-task-group-row">
      <Button type="button" className="agent-history-item" disabled={!openTask} onClick={() => openTask?.(task.id, task.spaceId)}>
        <strong>{taskDisplay.showKey && <span className="agent-task-key">{task.key} · </span>}{task.title}</strong>
        <small>{status}{taskScope === 'created' ? ` · ${taskSpace?.name ?? t('空间', 'Space')}` : ''}</small>
      </Button>
      {project && openTask && <TaskCardMenu api={api} task={task} snapshot={snapshot} project={project} pending={pending} open={() => openTask(task.id, task.spaceId)} />}
    </div>
  }

  const ownerMember = snapshot.workspace.members.find(member => member.id === agent.authorization.ownerId)
  const ownerName = ownerMember?.name
  const runtimeLabel = localRuntime(snapshot, runtime.runtimeId).name
  const expandLabel = expanded ? t('恢复默认宽度', 'Restore default width') : t('全屏展开', 'Expand panel')

  return <aside className="agent-editor" aria-label={t(`配置 ${agent.name}`, `Configure ${agent.name}`)}>
    <form onSubmit={save}>
      <div className="agent-editor-topbar">
        <Button type="button" className="icon-button" aria-label={t('关闭 Agent 配置', 'Close agent settings')} disabled={pending} onClick={close}><X size={17} /></Button>
        {toggleExpanded && <Button type="button" className="icon-button" aria-label={expandLabel} title={expandLabel} onClick={toggleExpanded}>{expanded ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}</Button>}
      </div>
      <div className="agent-editor-scroll">
        <div className="agent-editor-inner">
          <header className="agent-editor-identity">
            <AgentIdentityEditor agent={agent} roleTitle={agent.roleTitle} nameLimit={agentNameLimit}
              subtitle={ownerName ? `${runtimeLabel} · ${ownerName}` : runtimeLabel}
              save={canManage ? async change => { await api.workspaceCommand({ type: 'agent.identity', id: agent.id, ...change }) } : undefined} />
            <p className="agent-editor-identity-desc">{agent.description?.trim() || t('暂无描述', 'No description')}</p>
            {canManage ? <Button type="button" variant="ghost" className="agent-editor-identity-meta" onClick={openPermissions}>
              {space && <SpaceMark icon={space.icon} visibility={space.visibility} size={14} />}
              <span>{space?.name ?? t('空间不可访问', 'Space unavailable')}</span>
              <span className="agent-meta-sep" aria-hidden="true">·</span>
              <span>{agent.authorization.visibility === 'private' ? t('私有', 'Private') : t('公开', 'Public')}</span>
              {ownerMember && <><span className="agent-meta-sep" aria-hidden="true">·</span><AccountAvatar api={api} snapshot={snapshot} person={ownerMember} size={18} /><span>{ownerMember.name}</span></>}
              <ChevronRight size={14} aria-hidden="true" />
            </Button> : <div className="agent-editor-identity-meta">
              {space && <SpaceMark icon={space.icon} visibility={space.visibility} size={14} />}
              <span>{space?.name ?? t('空间不可访问', 'Space unavailable')}</span>
              <span className="agent-meta-sep" aria-hidden="true">·</span>
              <span>{agent.authorization.visibility === 'private' ? t('私有', 'Private') : t('公开', 'Public')}</span>
              {ownerMember && <><span className="agent-meta-sep" aria-hidden="true">·</span><AccountAvatar api={api} snapshot={snapshot} person={ownerMember} size={18} /><span>{ownerMember.name}</span></>}
            </div>}
          </header>
          <div className="agent-editor-sticky">
            <div className="agent-detail-actions">
              {canCreateTask ? <DropdownMenu><DropdownMenuTrigger asChild><Button type="button" variant="primary" size="md" className="agent-detail-action-primary" disabled={!allowsAssignment}><Plus size={15} />{t('新建或指派任务', 'Create or assign task')}</Button></DropdownMenuTrigger>
                <DropdownMenuContent align="start" matchTriggerWidth><DropdownMenuItem onSelect={() => setTimeout(() => setCreatingTask(true), 0)}>{t('创建新任务', 'Create task')}</DropdownMenuItem><DropdownMenuItem onSelect={() => setTimeout(() => setAssigningTask(true), 0)}>{t('指派已有任务', 'Assign existing task')}</DropdownMenuItem></DropdownMenuContent>
              </DropdownMenu> : <Button type="button" variant="primary" size="md" className="agent-detail-action-primary" disabled><Plus size={15} />{t('新建或指派任务', 'Create or assign task')}</Button>}
              <Button type="button" variant="outline" size="md" className="agent-detail-action-chat" disabled={!startChat || !canChat} title={agent.authorization.entryControls?.directChat === false ? '此 Agent 已关闭私聊' : undefined} onClick={() => startChat?.(agent.id)}>
                <MessageCircle size={15} />{t('对话', 'Chat')}
              </Button>
              <Button type="button" variant="outline" size="md" mode="icon" className="agent-detail-action-icon" aria-label={favorite ? '取消收藏 Agent' : '收藏 Agent'} aria-pressed={favorite} onClick={toggleFavorite}>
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
                  {agent.authorization.canClone && cloneAgent && <DropdownMenuItem onSelect={cloneAgent}><Copy size={15} />{t('克隆', 'Clone')}</DropdownMenuItem>}
                  {agent.authorization.canCreateVariant && <DropdownMenuItem onSelect={createVariant}><GitFork size={15} />{t('创建分身', 'Create variant')}</DropdownMenuItem>}
                  {canManage && <DropdownMenuItem onSelect={openPermissions}><Shield size={15} />{t('可见性和成员权限', 'Visibility & access')}</DropdownMenuItem>}
                  {canManage && <DropdownMenuItem onSelect={() => void perform(async () => { await api.workspaceCommand({ type: 'agent.archive', id: agent.id, archived: !agent.authorization.archived }); close() })}><Archive size={15} />{agent.authorization.archived ? t('恢复', 'Restore') : t('归档', 'Archive')}</DropdownMenuItem>}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            {!canManage && !!sharedSkillBinding?.skillIds.length && <div className="agent-shared-skill-summary">
              <SharedSkillBindings api={api} snapshot={snapshot} agentId={agent.id} spaceId={agent.authorization.spaceId}
                binding={sharedSkillBinding} writable={false} canCreate={false} />
            </div>}
            <nav className="agent-detail-tabs" aria-label={t('Agent 详情', 'Agent details')}>
              {canManage && <Button type="button" aria-pressed={tab === 'settings'} onClick={() => setTab('settings')}>{t('设置', 'Settings')}</Button>}
              <Button type="button" aria-pressed={tab === 'history'} onClick={() => setTab('history')}>{t('运行历史', 'Run history')} {history.length}</Button>
              <Button type="button" aria-pressed={tab === 'tasks'} onClick={() => setTab('tasks')}>{t('任务', 'Tasks')} {taskCount}</Button>
            </nav>
          </div>
          <div className="agent-editor-content">
            {error && <p className="agent-editor-inline-error" role="alert" data-feedback="error">{error}</p>}
        {!canManage && agent.authorization.machineBinding === 'remote' && <p className="team-muted">执行机器：{agent.authorization.remoteMachine ? `${agent.authorization.remoteMachine.name} · ${agent.authorization.remoteMachine.available ? '可用' : '不可用'}` : '远程机器'}</p>}
        {tab === 'tasks' ? <section className="agent-history" aria-label={t('Agent 任务', 'Agent tasks')}>
          <SegmentedToggle
            size="sm"
            className="agent-task-scope"
            ariaLabel={t('Agent 任务来源', 'Agent task source')}
            value={taskScope}
            onValueChange={next => { setTaskScope(next); setTaskStatus('all') }}
            options={[
              { value: 'assigned', label: t('被指派的', 'Assigned'), icon: <UserRound size={15} />, badge: assigned.length },
              { value: 'created', label: t('由该 Agent 创建的', 'Created by this agent'), icon: <Bot size={15} />, badge: created.length },
            ]}
          />
          <div className="agent-task-filters"><Input type="search" aria-label={t('搜索 Agent 任务', 'Search agent tasks')} placeholder={t('搜索任务', 'Search tasks')} value={taskQuery} onChange={event => setTaskQuery(event.target.value)} />
            <Select aria-label={t('筛选任务状态', 'Filter task status')} value={taskStatus} onChange={event => setTaskStatus(event.target.value)}><option value="all">{t('全部状态', 'All statuses')}</option>{statusOptions.map(status => <option key={status.value} value={status.value}>{status.name}{taskSpaceIds.length > 1 ? ` · ${snapshot.workspace.spaces.find(space => space.id === status.spaceId)?.name ?? t('空间', 'Space')}` : ''}</option>)}</Select>
            <AgentTaskDisplayOptions grouped={taskDisplay.grouped} showKey={taskDisplay.showKey}
              onGroupedChange={grouped => updateTaskDisplay({ ...taskDisplay, grouped })} onShowKeyChange={showKey => updateTaskDisplay({ ...taskDisplay, showKey })} />
            {canCreateTask && allowsAssignment && <Button type="button" className="secondary-button" onClick={() => setCreatingTask(true)}><Plus size={15} />{t('创建任务', 'Create task')}</Button>}</div>
          {!visibleTasks.length ? <p>{t('没有符合条件的任务。', 'No matching tasks.')}</p> : taskDisplay.grouped ? [...taskGroups.entries()].filter(([, group]) => group.tasks.length > 0).map(([key, group]) => {
            const groupName = `${group.name}${taskSpaceIds.length > 1 ? ` · ${snapshot.workspace.spaces.find(item => item.id === group.spaceId)?.name ?? t('空间', 'Space')}` : ''}`
            const config = taskConfigs.get(group.spaceId)
            const type = taskScope === 'assigned' && canCreateTask && allowsAssignment && group.spaceId === agent.authorization.spaceId && config
              ? defaultTaskType(config, group.statusId) : undefined
            return <Collapsible key={key} defaultOpen className="agent-task-group">
              <CollapsibleTrigger aria-label={t(`${groupName}，${group.tasks.length} 项任务`, `${groupName}, ${group.tasks.length} tasks`)}><ChevronDown size={14} aria-hidden="true" /><strong>{groupName}</strong><span>{group.tasks.length}</span></CollapsibleTrigger>
              <CollapsibleContent><div className="agent-task-group-items">
                {group.tasks.map(task => renderTaskRow(task, group.name))}
                {type && <Button type="button" variant="ghost" size="sm" className="agent-task-group-add" onClick={() => setCreatingTask({ statusId: group.statusId, typeId: type.id, statusName: group.name, typeName: type.name })}><Plus size={14} aria-hidden="true" />{t('添加任务', 'Add task')}</Button>}
              </div></CollapsibleContent>
            </Collapsible>
          }) : <div className="agent-task-flat-list">{visibleTasks.map(task => renderTaskRow(task, taskGroups.get(JSON.stringify([task.spaceId, task.status]))?.name ?? task.status))}</div>}
        </section> : tab === 'history' ? <section aria-label={t('运行历史', 'Run history')} className="agent-history">
          <p>{t('显示当前账号可访问的对话，按最近更新排序。', 'Conversations accessible to this account, ordered by recent activity.')}</p>
          {history.length ? history.map(chat => {
            const operation = runsByConversation.get(chat.id)
            const linkedTaskId = chat.sharing.taskId ?? operation?.taskId
            const linkedTask = snapshot.workspace.project?.tasks.find(task => task.id === linkedTaskId)
            const automation = operation && snapshot.workspace.operations?.automations.find(rule => rule.id === operation.operationId)
            const crew = operation && snapshot.workspace.operations?.crews.find(value => value.id === operation.operationId)
            const source = operation?.source ? ({ manual: '手动触发', daily: '定时触发', 'task-status': '任务状态触发', 'task-comment': '任务评论触发', webhook: 'Webhook 触发' } as const)[operation.source] : undefined
            const turn = chat.turns.at(-1)
            const state = operation?.state ?? turn?.state
            const startedAt = operation?.startedAt ?? turn?.execution?.startedAt ?? chat.updatedAt
            const summary = turn?.prompt?.replace(/\s+/g, ' ').trim().slice(0, 240)
            const origin = crew ? `小队 · ${crew.name}` : automation ? `自动化 · ${automation.name}` : operation?.source ? '自动化运行'
              : operation ? '协作运行' : chat.sharing.channelAgentMention ? '频道提及' : linkedTaskId ? '任务' : '对话'
            return <article className="agent-history-record" key={chat.id}>
              <Button type="button" className="agent-history-item" onClick={() => openConversation(chat.id)}>
                <strong>{chat.title}</strong>
                <small>{origin}{source ? ` · ${source}` : ''}</small>
                {summary && <span>{summary}</span>}
                <small><time dateTime={new Date(startedAt).toISOString()}>{new Date(startedAt).toLocaleString(language === 'en' ? 'en-US' : 'zh-CN')}</time>{state ? ` · ${{ starting: '准备中', running: '运行中', stopping: '正在停止', completed: '已完成', stopped: '已停止', failed: '失败' }[state]}` : ''}</small>
              </Button>
              {automation && openAutomation && <Button type="button" className="agent-history-task" onClick={() => openAutomation(automation.id, automation.spaceId)}>查看自动化：{automation.name}</Button>}
              {linkedTask && <Button type="button" className="agent-history-task" disabled={!openTask} onClick={() => openTask?.(linkedTask.id, linkedTask.spaceId)}>关联任务：{linkedTask.key} · {linkedTask.title}</Button>}
              {linkedTaskId && !linkedTask && <span className="agent-history-unavailable" data-feedback="warning">关联任务不可访问</span>}
            </article>
          }) : <p>暂无可访问的运行记录。</p>}
        </section> : canManage ? <fieldset disabled={pending} className="agent-fields">

          <AgentSection icon={<FileText size={17} />} title="指令" summary={form.instructions.trim() ? '已配置' : '设置职责、工作方式与约束'}>
            <AgentInstructionEditor value={form.instructions} dirty={instructionDirty} stale={instructionStale} pending={pending} saved={instructionSaved} error={error}
              source={isVariant ? instructionInherited ? '指令来自原 Agent' : '使用分身的指令' : undefined}
              translation={instructionTranslation && { settings: instructionTranslation, available: snapshot.codex.state === 'ready',
                change: action => void perform(async () => {
                  await api.workspaceCommand({ type: 'agent.instructionTranslation', id: agent.id, action, ifRequest: instructionTranslation.requestId ?? null })
                }) }}
              change={value => patch({ instructions: value })}
              save={canSaveInstructions ? () => void perform(async () => { await persistInstruction() }) : undefined}
              reload={() => void perform(async () => { applyCurrentInstruction(await currentAgent()); setInstructionSaved(false) })}
              inherit={isVariant && !instructionInherited ? () => void perform(inheritInstructions) : undefined}
              history={hasInstructionHistory ? async () => {
                const result = await api.workspaceCommand({ type: 'agent.instructionHistory', id: agent.id })
                if (!result.instructionHistory) throw new Error('指令历史不可用。')
                return result.instructionHistory
              } : undefined}
              load={value => void perform(async () => { applyCurrentInstruction(await currentAgent(), value); setInstructionSaved(false) })} />
          </AgentSection>

          {agent.grokTemplate && <GrokTemplateSettings key={agent.id} api={api} agent={agent} pending={pending} perform={perform} />}

          {snapshot.workspace.supportsAgentEntryControls && <AgentSection icon={<MessageCircle size={17} />} title="触发器与消息" summary="管理此 Agent 的触发方式和消息平台">
            <div className="agent-entry-controls">{agentEntryOptions.filter(option => (option.id !== 'mention' || snapshot.workspace.supportsAgentMentions || snapshot.workspace.supportsChannelAgentMentions) && (option.id !== 'autoAssignment' || snapshot.workspace.supportsAgentAssignmentRuns)).map(option => <AgentEntryControl key={option.id} api={api} agentId={agent.id}
              option={option} channelMentions={snapshot.workspace.supportsChannelAgentMentions} blocked={option.id === 'autoAssignment' && agent.authorization.entryControls?.assignment === false}
              enabled={option.id === 'autoAssignment' ? agent.authorization.entryControls?.autoAssignment === true : agent.authorization.entryControls?.[option.id] !== false} />)}</div>
            {snapshot.workspace.supportsSlackAgentBindings && <div className="agent-entry-platform">
              <Button type="button" size="sm" variant="outline" disabled={space?.role !== 'admin' || !agent.authorization.canStart} onClick={() => setSlackAgentOpen(true)}><Plug size={15} aria-hidden="true" />连接消息平台</Button>
              {space?.role !== 'admin' || !agent.authorization.canStart ? <small>由空间管理员连接本机 Agent</small>
                : snapshot.workspace.slackAgentBindings?.some(binding => binding.agentId === agent.id && binding.enabled) && <small>Slack 已启用</small>}
            </div>}
          </AgentSection>}

          <AgentSection icon={<Plug size={17} />} title="工具与 MCP" summary="查看 Agent 可使用的工具连接">
            {isVariant && agent.mcpInheritance && <div className="team-inline"><span>{inheritedMcp ? (agent.mcpInheritance === 'unavailable' ? '原 Agent 不可用，无法显示继承的连接。' : `继承中 · 连接来自 ${agent.authorization.skillSource?.name ?? '原 Agent'}`) : '已覆盖 · 使用此分身的连接'}</span>
              <Button type="button" className="secondary-button" onClick={() => void perform(async () => { await changeInheritance('mcp', !inheritedMcp) })}>{inheritedMcp ? '自定义连接' : '恢复继承'}</Button></div>}
            <AgentConnections api={api} snapshot={snapshot} runtime={runtime} agent={agent} connections={mcpConnections}
              inheritedFromAgent={inheritedMcp} openDirectory={openConnections ? openConnectionDirectory : undefined}
              remove={inheritedMcp ? undefined : name => patch({ mcpConnections: mcpConnections.filter(item => item.name !== name) })} />
          </AgentSection>

          <AgentSection icon={<BookOpen size={17} />} title="技能" summary={sharedSkillBinding ? `本机 ${skills.length} 项 · 共享 ${sharedSkillBinding.skillIds.length} 项` : skills.length ? `已添加 ${skills.length} 项技能` : '选择 Agent 可用的技能'}>
            {sharedSkillBinding && <SharedSkillBindings
              key={`${snapshot.account.current?.id}:${snapshot.workspace.organizationId}:${agent.id}:${agent.authorization.spaceId}:${canManageSharedSkills}`}
              api={api} snapshot={snapshot} agentId={agent.id} spaceId={agent.authorization.spaceId}
              binding={sharedSkillBinding} writable={canManageSharedSkills} canCreate={canManageSharedSkills} />}
            {skillConflict && <div role="alert" className="agent-skill-conflict" data-feedback="error"><span>技能已在其他位置更改。重新载入会放弃此处未保存的技能修改，其他草稿保留。</span>
              <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => void perform(async () => {
                const latest = (await api.snapshot()).agents.find(item => item.id === agent.id)
                if (!latest) throw new Error('Agent 已不可访问，请重新打开。')
                skillBaseline.current = JSON.stringify(latest.skills)
                savedForm.current = { ...savedForm.current, skills: latest.skills }
                setForm(previous => ({ ...previous, skills: latest.skills }))
                setSkillConflict(false)
              })}>重新载入技能</Button></div>}
            {isVariant && snapshot.workspace.supportsVariantLocalInheritance && snapshot.workspace.supportsAgentSkillInheritance && agent.skillInheritance && <div className="team-inline">
              <span>{inheritedSkills ? '技能跟随原 Agent。' : '使用此分身的本机技能。'}</span>
              <Button type="button" className="secondary-button" disabled={pending} onClick={() => {
                if (inheritedSkills) void perform(() => changeSkillInheritance(false))
                else if (skills.length || agent.skills.length || savedForm.current.skills.length) setConfirmSkillInheritance(true)
                else void perform(() => changeSkillInheritance(true))
              }}>{inheritedSkills ? '自定义技能' : '恢复技能继承'}</Button>
            </div>}
            {inheritedSkills ? <div aria-label="继承的技能">
              <p>{agent.authorization.skillSource ? `继承自 ${agent.authorization.skillSource.name}，请在原 Agent 中管理技能。` : '原 Agent 在此设备上不可用或你无权访问，无法显示其技能来源。'}</p>
              {agent.skills.length ? <ul className="agent-resource-list">{agent.skills.map(skill => <li key={skill.path}>
                <span className="skill-resource-icon"><BookOpen size={16} /></span><span className="skill-resource-name" title={skill.path}><strong>{skill.name}</strong><small>{skill.description || (skill.source === 'runtime' ? '来自 Codex' : '本地文件')}</small></span>
              </li>)}</ul> : <p>{agent.authorization.skillSource ? '原 Agent 没有可用技能。' : '此设备没有可用的继承技能。'}</p>}
            </div> : <>{agent.skillInheritance === 'local' && <p>{skills.length ? '此分身使用自己的本机技能。' : '此分身尚未配置技能，可从下方空间技能库或本机添加。'}</p>}<AgentSkills api={api} snapshot={snapshot} runtime={runtime} skills={skills} spaceId={agent.authorization.spaceId} add={addSkills} chooseFile={chooseSkillFile}
              remove={path => patch({ skills: skills.filter(item => item.path !== path) })} /></>}
          </AgentSection>

          <AgentSection icon={<Monitor size={17} />} title="机器、Runtime 与工作目录" summary={`${isUnbound ? (runtimeTargetInherited ? '继承目标不可用' : '未绑定机器') : agent.authorization.remoteMachine?.name ?? snapshot.runtime.machine} · ${localRuntime(snapshot, runtime.runtimeId).name}`}>
            {!canChangeMachine && isUnbound && !runtimeTargetInherited && <div className="team-inline" aria-label="执行机器">
              <strong>执行机器</strong><span>{isUnbound ? '未绑定' : agent.authorization.remoteMachine?.name ?? (agent.authorization.machineBinding === 'remote' ? '远程机器' : snapshot.runtime.machine)}</span>
              {isUnbound && <Button type="button" className="secondary-button" onClick={() => void perform(async () => {
                await api.workspaceCommand({ type: 'agent.machineBinding', ids: [agent.id], binding: 'local' })
              })}>绑定本机</Button>}
            </div>}
            <AgentRuntimeSettings api={api} snapshot={snapshot} runtime={runtime} agentId={agent.id} agent={agent} machinePending={pending}
              changeMachine={canChangeMachine ? machineId => void perform(async () => {
                await api.workspaceCommand({ type: 'agent.remoteMachine', id: agent.id, machineId })
              }) : undefined}
              changeRuntimeTargetInheritance={isVariant && canChangeMachine && snapshot.workspace.supportsAgentRuntimeTargetInheritance &&
                (runtimeTargetInherited || agent.authorization.canInheritRuntimeTarget) ? inherit => void perform(async () => {
                  await api.workspaceCommand({ type: 'agent.runtimeTargetInheritance', id: agent.id, inherit })
                }) : undefined}
              change={value => { if (isVariant && value.modelId !== runtime.modelId) setModelInheritance('local'); patch({ runtime: value }) }}
              modelPendingRestore={modelInheritance === 'parent' && !agent.authorization.policy?.inherited?.includes('modelId')}
              modelInheritance={isVariant && snapshot.workspace.supportsAgentModelInheritance ? modelInherited : undefined}
              changeModelInheritance={isVariant && snapshot.workspace.supportsAgentModelInheritance ? inherited => setModelInheritance(inherited ? 'parent' : 'local') : undefined}
              source={variantSource?.name} />
            <AgentLocalRuntimeSettings api={api} agent={agent} machineCapacity={snapshot.localExecution.capacity} timeoutMinutes={runtime.timeoutMinutes}
              changeTimeout={timeoutMinutes => patch({ runtime: { ...runtime, timeoutMinutes } })}
              workspace={<AgentWorkspaceSettings runtime={runtime} runtimeWorkspace={snapshot.runtime.workspace} locked={inheritedWork} chooseWorkspace={chooseWorkspace}
                change={value => patch({ runtime: value, work: undefined })} />} />
          </AgentSection>

          <AgentSection icon={<FolderGit2 size={17} />} title="Git 仓库与设置" summary={form.work?.mode === 'repository' ? '已连接仓库' : form.work?.mode === 'manual' ? '手动选择目录' : form.work?.mode === 'space' ? '使用空间默认仓库' : '未配置'}>
            {isVariant && agent.workInheritance && <div className="team-inline"><span>{inheritedWork ? (agent.workInheritance === 'unavailable' ? '原 Agent 不可用，无法显示继承的 Git 设置。' : `继承中 · Git 设置来自 ${agent.authorization.skillSource?.name ?? '原 Agent'}`) : '已覆盖 · 使用此分身的 Git 设置'}</span>
              <Button type="button" className="secondary-button" onClick={() => void perform(async () => { await changeInheritance('work', !inheritedWork) })}>{inheritedWork ? '自定义 Git 设置' : '恢复继承'}</Button></div>}
            {inheritedWork ? agent.workInheritance === 'parent' && <div aria-label="继承的 Git 设置">
              <p>工作方式：{form.work?.mode === 'repository' ? 'Agent 自行克隆 Git 仓库' : form.work?.mode === 'manual' ? '手动指定代码目录' : '无需仓库'}</p>
              {form.work?.mode === 'repository' && (form.work.repositories
                ? form.work.repositories.map(repository => <p key={repository.url}>仓库：{repository.url}</p>)
                : <p>仓库：{repositorySourceLabel(form.work.repository)}</p>)}
              {form.work?.mode === 'manual' && <p>工作目录：{agent.inheritedWorkDirectory || '未指定'}</p>}
              {(['name', 'email', 'coauthor'] as const).map((key, index) => form.gitAuthor?.[key] && <p key={key}>{['提交者名称', '提交者邮箱', 'Co-authored-by 签名'][index]}：{form.gitAuthor[key]}</p>)}
              {!form.gitAuthor?.name && !form.gitAuthor?.email && !form.gitAuthor?.coauthor && <p>作者设置跟随空间或全局设置。</p>}
            </div> : <><WorkEditor api={api} snapshot={snapshot} spaceId={agent.authorization.spaceId} work={form.work ?? (runtime.workspaceOverride ? { mode: 'manual' } : isVariant || runtime.workspaceMode ? { mode: 'none' } : { mode: 'space' })} runtime={runtime} allowSpaceDefault={!isVariant} change={(work, options) => patch({ work, runtime: options })} setError={setError} />
            <p>Agent 作者设置（留空继承空间或全局设置）</p>
            {(['name', 'email', 'coauthor'] as const).map((key, index) => <label className="agent-field" key={key}>{['提交者名称', '提交者邮箱', 'Co-authored-by 签名'][index]}<Input value={form.gitAuthor?.[key] ?? ''} onChange={event => patch({ gitAuthor: { ...emptyGitAuthor(), ...form.gitAuthor, [key]: event.target.value } })} /></label>)}</>}
          </AgentSection>
          <AgentSection icon={<Zap size={17} />} title="自动化" summary={automations.length ? `${automations.length} 条规则` : '为此 Agent 创建触发规则'}>
            <AgentAutomations api={api} snapshot={snapshot} rules={automations} write={canEditAutomations} create={openAutomationEditor} open={openAutomation} />
          </AgentSection>
          <div className="agent-archive-card">
            <span className="agent-section-icon"><Archive size={17} aria-hidden="true" /></span>
            <div>
              <strong>{agent.authorization.archived ? t('恢复', 'Restore') : t('归档', 'Archive')}</strong>
              <span data-feedback="warning">{t('已归档 Agent 无法被指派或提及。历史会被保留，可以稍后恢复。', 'Archived agents cannot be assigned or mentioned. History is preserved and can be restored later.')}</span>
            </div>
            <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => void perform(async () => {
              await api.workspaceCommand({ type: 'agent.archive', id: agent.id, archived: !agent.authorization.archived })
              close()
            })}>{agent.authorization.archived ? t('恢复', 'Restore') : t('归档', 'Archive')}</Button>
          </div>
        </fieldset> : <p>无权管理此 Agent 的设置。</p>}
          </div>
        </div>
      </div>
    </form>
    {confirmSkillInheritance && <Modal title="恢复技能继承" onClose={() => { if (!pending) setConfirmSkillInheritance(false) }}>
      <div className="team-form"><p>恢复后将清除此分身已保存和未保存的本机技能，改为使用原 Agent 的技能。其他未保存的修改会保留。</p>
        <div className="team-actions"><Button type="button" variant="outline" disabled={pending} onClick={() => setConfirmSkillInheritance(false)}>取消</Button>
          <Button type="button" variant="primary" disabled={pending} onClick={() => void perform(async () => { await changeSkillInheritance(true); setConfirmSkillInheritance(false) })}>恢复继承</Button></div>
        {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      </div>
    </Modal>}
    {slackAgentOpen && <SlackAgentConnections api={api} snapshot={snapshot} initialAgentId={agent.id} close={() => setSlackAgentOpen(false)} openTask={openTask} openConversation={openConversation} />}
    {creatingTask && <AssignedTaskDialog api={api} spaceId={agent.authorization.spaceId} agentId={agent.id} preset={typeof creatingTask === 'object' ? creatingTask : undefined} close={() => setCreatingTask(false)} saved={id => { setCreatingTask(false); openTask?.(id, agent.authorization.spaceId) }} />}
    {assigningTask && <AssignExistingTaskDialog api={api} snapshot={snapshot} spaceId={agent.authorization.spaceId} agentId={agent.id} close={() => setAssigningTask(false)} saved={id => { setAssigningTask(false); openTask?.(id, agent.authorization.spaceId) }} />}
    {leaveForConnections && <Modal title="打开外部应用集成" onClose={() => setLeaveForConnections(false)}>
      <div className="team-form"><p>当前 Agent 有未保存的修改。离开后将丢弃这些修改。</p>
        <div className="team-actions"><Button type="button" variant="outline" onClick={() => setLeaveForConnections(false)}>继续编辑</Button>
          <Button type="button" variant="primary" onClick={() => { setLeaveForConnections(false); openConnections?.(agent.authorization.spaceId) }}>打开外部应用集成</Button></div>
      </div>
    </Modal>}
  </aside>
}

export function WorkspaceAgentDrawer({ api, snapshot, agent, close, onAgentDuplicated, openConversation, openTask, openAutomation, openConnections }: {
  api: AssistantApi
  snapshot: Snapshot
  agent: Snapshot['agents'][number]
  close: () => void
  onAgentDuplicated: (receipt: AgentDuplicationReceipt) => void
  openConversation: (id: string) => void
  openTask: (id: string, spaceId: string) => void
  openAutomation: (id: string, spaceId: string) => void
  openConnections?: (spaceId: string) => void
}) {
  const [dialog, setDialog] = useState<'access' | 'clone' | 'variant'>()
  const [favorites, toggleFavorite] = useFavorites(snapshot, 'agents')
  return <>
    <WorkspaceDrawer title={`配置 ${agent.name}`} onClose={close} frameless>
      {({ close: animatedClose, expanded, toggleExpanded }) => (
        <AgentEditor
          api={api}
          snapshot={snapshot}
          agent={agent}
          close={animatedClose}
          expanded={expanded}
          toggleExpanded={toggleExpanded}
          openPermissions={() => setDialog('access')}
          cloneAgent={() => setDialog('clone')}
          createVariant={() => setDialog('variant')}
          openConversation={id => { close(); openConversation(id) }}
          openTask={(id, spaceId) => { close(); openTask(id, spaceId) }}
          openAutomation={(id, spaceId) => { close(); openAutomation(id, spaceId) }}
          openConnections={openConnections ? spaceId => { close(); openConnections(spaceId) } : undefined}
          favorite={favorites.includes(agent.id)}
          toggleFavorite={() => toggleFavorite(agent.id)}
        />
      )}
    </WorkspaceDrawer>
    {dialog === 'access' && agent.authorization.policy && <AgentAccessDialog api={api} snapshot={snapshot} agent={agent}
      close={() => setDialog(undefined)} />}
    {(dialog === 'clone' && agent.authorization.canClone || dialog === 'variant' && agent.authorization.canCreateVariant) && <DuplicateAgentDialog api={api} snapshot={snapshot} agent={agent} variant={dialog === 'variant'}
      close={() => setDialog(undefined)} created={receipt => { setDialog(undefined); close(); onAgentDuplicated(receipt) }} />}
  </>
}

export function MachineAgentEditor({ api, snapshot, agent, close, onAgentDuplicated, openConversation, openTask, openAutomation }: {
  api: AssistantApi
  snapshot: Snapshot
  agent: Snapshot['agents'][number]
  close: () => void
  onAgentDuplicated: (receipt: AgentDuplicationReceipt) => void
  openConversation: (id: string) => void
  openTask: (id: string, spaceId: string) => void
  openAutomation: (id: string, spaceId: string) => void
}) {
  const [dialog, setDialog] = useState<'access' | 'variant'>()
  const [favorites, toggleFavorite] = useFavorites(snapshot, 'agents')
  return <>
    <Modal title={`配置 ${agent.name}`} className="machine-agent-detail" onClose={close}>
      <AgentEditor api={api} snapshot={snapshot} agent={agent} close={close} openPermissions={() => setDialog('access')}
        createVariant={() => setDialog('variant')} openConversation={openConversation} openTask={openTask} openAutomation={openAutomation}
        favorite={favorites.includes(agent.id)} toggleFavorite={() => toggleFavorite(agent.id)} />
    </Modal>
    {dialog === 'access' && agent.authorization.policy && <AgentAccessDialog api={api} snapshot={snapshot} agent={agent}
      close={() => setDialog(undefined)} />}
    {dialog === 'variant' && agent.authorization.canCreateVariant && <DuplicateAgentDialog api={api} snapshot={snapshot} agent={agent} variant
      close={() => setDialog(undefined)} created={onAgentDuplicated} />}
  </>
}

export function AssignExistingTaskDialog({ api, snapshot, spaceId, agentId, close, saved }: { api: AssistantApi; snapshot: Snapshot; spaceId: string; agentId: string; close: () => void; saved: (id: string) => void }) {
  const [selection, setSelection] = useState<{ id: string; revision: number }>()
  const { pending, error, run } = useWorkspaceAction()
  const tasks = (snapshot.workspace.project?.tasks ?? []).filter(task => task.spaceId === spaceId && !task.archived && task.deletedAt === undefined)
  const selected = tasks.find(task => task.id === selection?.id)
  const stale = !!selection && (!selected || selected.updatedAt !== selection.revision)
  function submit(event: FormEvent) {
    event.preventDefault()
    event.stopPropagation()
    if (!selection || !selected || stale || pending) return
    if (!agentId) {
      saved(selection.id)
      return
    }
    void run(async () => {
      const multiple = snapshot.workspace.supportsMultipleTaskAssignees && snapshot.workspace.project?.configs.find(config => config.spaceId === spaceId)?.allowMultipleAssignees
      await api.workspaceCommand({ type: 'task.update', id: selection.id, ifUpdatedAt: selection.revision, patch: addTaskAssignee(multiple, { kind: 'agent', id: agentId }) })
      saved(selection.id)
    })
  }
  return <Modal title="指派已有任务" onClose={() => { if (!pending) close() }}>
    <form className="team-form" onSubmit={submit}><label>选择任务<Combobox label="选择已有任务" value={selection?.id ?? ''} placeholder="搜索并选择任务" searchPlaceholder="搜索任务标题或编号" disabled={pending}
      groups={[{ options: tasks.map(task => ({ value: task.id, label: `${task.key} · ${task.title}` })) }]} onValueChange={id => { const task = tasks.find(item => item.id === id); setSelection(task ? { id: task.id, revision: task.updatedAt } : undefined) }} /></label>
      {stale && <p className="team-error" role="alert" data-feedback="error">任务已变更或不可用，请重新选择。</p>}
      <TeamError error={error} /><div className="team-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={close}>取消</Button><Button type="submit" className="team-primary" disabled={pending || !selected || stale}>确认指派</Button></div>
    </form>
  </Modal>
}

export function AssignedTaskDialog({ api, spaceId, agentId, crewId, preset, close, saved }: { api: AssistantApi; spaceId: string; agentId: string; crewId?: string; preset?: { statusId: string; typeId: string; statusName: string; typeName: string }; close: () => void; saved: (id: string) => void }) {
  const { t } = useUiLanguage()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const { pending, error, run } = useWorkspaceAction()
  function submit(event: FormEvent) {
    event.preventDefault()
    event.stopPropagation()
    if (!title.trim()) return
    void run(async () => {
      const assignee = crewId ? { kind: 'crew' as const, id: crewId } : agentId ? { kind: 'agent' as const, id: agentId } : undefined
      const result = await api.workspaceCommand({ type: 'task.create', spaceId, input: { title, description, ...(assignee ? { assignee } : {}), ...(preset ? { status: preset.statusId, typeId: preset.typeId } : {}) } })
      if (result.id) saved(result.id)
    })
  }
  return <Modal title="创建任务" onClose={() => { if (!pending) close() }}>
    <form className="team-form" onSubmit={submit}>{preset && <p className="team-muted">{t(`目标状态：${preset.statusName} · 任务类型：${preset.typeName}`, `Target status: ${preset.statusName} · Task type: ${preset.typeName}`)}</p>}<label>任务标题<Input data-initial-focus required maxLength={200} value={title} onChange={event => setTitle(event.target.value)} /></label>
      <label>描述<Textarea rows={4} maxLength={24000} value={description} onChange={event => setDescription(event.target.value)} /></label>
      <TeamError error={error} /><div className="team-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={close}>取消</Button><Button type="submit" className="team-primary" disabled={pending || !title.trim()}>创建任务</Button></div>
    </form>
  </Modal>
}
