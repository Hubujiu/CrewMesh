import type { AssistantApi, Snapshot } from '../../shared/application-api'
import type { Visibility } from '../../shared/workspace-access'
import { useUiLanguage } from './ui-language'
import { loadPage } from './page-loader'
import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import { WorkspaceDrawer } from './WorkspaceDrawer'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui-kit/Collapsible'
import { Button } from './ui-kit/Button'
import { SegmentedToggle } from './ui-kit/SegmentedToggle'
import { Checkbox } from './ui-kit/Checkbox'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from './ui-kit/DropdownMenu'
import { Select } from './ui-kit/Select'
import { Table, TableHeader, TableBody, TableCell, TableHead, TableRow } from './ui-kit/Table'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { Input } from './ui-kit/Input'
import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Bot, ChevronDown, ChevronRight, Copy, Ellipsis, GitFork, Globe2, Layers, ListFilter, Lock, MessageCircle, Plus, Search, Shield, Star, UserRound, UsersRound, Wrench } from './ui-kit/icons'
import { builtInAssistantDescription } from '../../shared/assistant'
import type { AgentIdentity } from '../../shared/assistant'
import type { AgentDuplicationReceipt } from '../../shared/workspace'
import { Modal } from './Modal'
import { TeamError } from './TeamPage'
import { useWorkspaceAction, visibilityLabels } from './workspace-ui'
import { useFavorites } from './favorites'
import { AgentAccessDialog, DuplicateAgentDialog, RequestAgentDialog } from './ResourceAccess'
import { builtInAgentFavoriteId, builtInAgent, AgentIcon } from './AgentIdentity'

const AgentEditor = loadPage(async () => (await import('./Agents')).AgentEditor)
const BuiltInAssistantEditor = loadPage(async () => (await import('./BuiltInAssistantPanel')).BuiltInAssistantEditor)
const CreateAgentDialog = lazy(async () => ({ default: (await import('./Agents')).CreateAgentDialog }))

function AgentCard({ agent, roleTitle, description, context, skillCount, active, disabled, disabledReason, edit, chat, favorite, toggleFavorite, tools, directoryCreator, directoryVisibility }: {
  agent: AgentIdentity; roleTitle?: string; description: string; active?: boolean; disabled: boolean; disabledReason?: string; edit?: () => void; chat: () => void; tools?: (transfer: () => void) => ReactNode
  context?: { visibility: Visibility; label: string }
  skillCount?: { total: number; label: string }
  favorite?: boolean; toggleFavorite?: () => void
  directoryCreator?: string; directoryVisibility?: Visibility
}) {
  const { t } = useUiLanguage()
  const skillCountId = useId()
  const transferFocus = useRef(false)
  const favoriteLabel = favorite ? t(`取消收藏 ${agent.name}`, `Remove ${agent.name} from favorites`) : t(`收藏 ${agent.name}`, `Favorite ${agent.name}`)
  const identity = <Button type="button" className="agent-card-identity" onClick={edit ?? chat} aria-label={edit ? t(`查看 ${agent.name}`, `View ${agent.name}`) : t(`与${agent.name}对话`, `Chat with ${agent.name}`)}
      aria-expanded={edit ? !!active : undefined} aria-describedby={skillCount ? skillCountId : undefined} disabled={!edit && disabled}>
      <AgentIcon agent={agent} size={23} />
      <span><strong>{agent.name}{roleTitle && roleTitle !== agent.name && <span className="agent-role-title"> · {roleTitle}</span>}</strong>
        <span className="agent-card-meta">{directoryVisibility === 'private' && <Lock size={12} aria-hidden="true" />}<small title={description}>{description}</small>
          {skillCount && <span id={skillCountId} role="img" aria-label={skillCount.label} title={skillCount.label} className="agent-card-skill-count">
            <Wrench size={11} aria-hidden="true" />{skillCount.total}
          </span>}
        </span>
      </span>
    </Button>
  const actions = <div className="agent-card-actions">
      <Button type="button" className="secondary-button agent-card-chat" aria-label={t(`与 ${agent.name} 对话`, `Chat with ${agent.name}`)} title={disabledReason} disabled={disabled} onClick={chat}>
        <MessageCircle size={15} />{t('对话', 'Chat')}
      </Button>
      {disabledReason && <small className="agent-chat-disabled-reason">{disabledReason}</small>}
      {toggleFavorite && <Button type="button" className="icon-button agent-card-favorite" aria-label={favoriteLabel} title={favoriteLabel}
        aria-pressed={favorite} onClick={toggleFavorite}>
        <Star size={16} weight={favorite ? 'bold' : 'outline'} aria-hidden="true" />
      </Button>}
      {tools && <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild><Button type="button" className="icon-button" aria-label={t(`${agent.name}的更多操作`, `More actions for ${agent.name}`)} title={t('更多操作', 'More actions')}><Ellipsis size={18} /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" aria-label={t(`${agent.name}的更多操作`, `More actions for ${agent.name}`)}
          onCloseAutoFocus={event => { if (transferFocus.current) { event.preventDefault(); transferFocus.current = false } }}>
          {tools(() => { transferFocus.current = true })}
        </DropdownMenuContent>
      </DropdownMenu>}
    </div>
  return directoryCreator !== undefined ? <TableRow className="agent-member-row" data-active={active}>
    <TableCell>{identity}</TableCell><TableCell className="agent-member-creator"><span title={directoryCreator}>{directoryCreator}</span></TableCell>
    <TableCell className="agent-member-actions">{actions}</TableCell>
  </TableRow> : <article className="agent-card agent-directory-card" data-active={active} data-builtin={!agent.id || undefined}>
    {identity}
    <div className="agent-card-footer">
      {context && <span className="agent-card-context" title={context.label}>
        {context.visibility === 'private' ? <Lock size={13} /> : <Globe2 size={13} />}<span>{context.label}</span>
      </span>}
      {actions}
    </div>
  </article>
}

export function UnavailableAgentRoute({ resource, back, backDisabled, list }: {
  resource: 'space' | 'agent'; back?: () => void; backDisabled: boolean; list: () => void
}) {
  const { t } = useUiLanguage()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [resource])
  return <section className="agent-route-recovery" aria-labelledby="missing-agent-route-title">
    <div>
      <h1 id="missing-agent-route-title" ref={heading} tabIndex={-1}>{t('未找到', 'Not found')}</h1>
      <p data-feedback="error">{resource === 'space' ? t('此空间当前不可访问。', 'This space is unavailable.') : t('此 Agent 当前不可访问。', 'This agent is unavailable.')}</p>
      <div className="agent-route-recovery-actions">
        {back && <Button type="button" variant="primary" size="sm" disabled={backDisabled} onClick={back}>{t('返回上一页', 'Go back')}</Button>}
        <Button type="button" variant="outline" size="sm" onClick={list}>{t('查看 Agent 列表', 'View agents')}</Button>
      </div>
    </div>
  </section>
}

function ArchivedAgentsDialog({ api, snapshot, agents, close, openAgent }: {
  api: AssistantApi
  snapshot: Snapshot
  agents: Snapshot['agents']
  close: () => void
  openAgent: (id: string) => void
}) {
  const { t } = useUiLanguage()
  const { pending, error, run, clearError } = useWorkspaceAction()
  const [deleting, setDeleting] = useState<{ id: string; name: string }>()
  function cancelDelete() {
    if (pending) return
    clearError()
    setDeleting(undefined)
  }
  return <><Modal title={t('已归档 Agent', 'Archived agents')} className="agent-archive-dialog" onClose={() => { if (!pending) close() }}>
    <p className="agent-archive-description">{t('这些 Agent 暂时无法被指派或提及，恢复后会重新出现在 Agent 列表中。', 'Archived agents cannot be assigned or mentioned. Restoring them returns them to the agent list.')}</p>
    {!deleting && <TeamError error={error} />}
    {agents.length ? <ul className="agent-archive-list" aria-label={t('已归档 Agent', 'Archived agents')}>
      {agents.map(agent => {
        const space = snapshot.workspace.spaces.find(item => item.id === agent.authorization.spaceId)
        return <li className="agent-card" key={agent.id}>
          <Button type="button" variant="ghost" className="agent-card-identity" disabled={pending} onClick={() => openAgent(agent.id)}>
            <AgentIcon agent={agent} />
            <span><strong>{agent.name}</strong><small>{[agent.description, space?.name].filter(Boolean).join(' · ')}</small></span>
          </Button>
          {agent.authorization.permission === 'manage' && space && !space.archived && <div className="agent-archive-actions">
            <Button type="button" variant="outline" size="sm" disabled={pending}
              aria-label={t(`恢复 ${agent.name}`, `Restore ${agent.name}`)} onClick={() => void run(() => api.workspaceCommand({ type: 'agent.archive', id: agent.id, archived: false }))}>
              {t('恢复', 'Restore')}
            </Button>
            <Button type="button" variant="destructive" size="sm" disabled={pending}
              aria-label={t(`永久删除 ${agent.name}`, `Permanently delete ${agent.name}`)} onClick={() => { clearError(); setDeleting(agent) }}>
              {t('删除', 'Delete')}
            </Button>
          </div>}
        </li>
      })}
    </ul> : <p className="agent-archive-empty" role="status" data-feedback="info">{t('暂无已归档 Agent', 'No archived agents')}</p>}
  </Modal>
    {deleting && <Modal title={t('永久删除 Agent', 'Permanently delete agent')} onClose={cancelDelete}>
      <p>{t(`确定永久删除「${deleting.name}」吗？此操作无法撤销。`, `Permanently delete “${deleting.name}”? This action cannot be undone.`)}</p>
      <p>{t('关联任务会保留此 Agent 的头像、名称和简介快照。', 'Related tasks will retain a snapshot of this agent’s avatar, name, and description.')}</p>
      <TeamError error={error} />
      <div className="team-actions">
        <Button type="button" variant="outline" data-initial-focus disabled={pending} onClick={cancelDelete}>{t('取消', 'Cancel')}</Button>
        <Button type="button" variant="destructive" disabled={pending} onClick={() => void run(async () => {
          await api.workspaceCommand({ type: 'agent.delete', id: deleting.id })
          setDeleting(undefined)
        })}>{pending ? t('正在删除…', 'Deleting…') : t('永久删除', 'Delete permanently')}</Button>
      </div>
    </Modal>}
  </>
}

export function AgentDirectory({ api, snapshot, disabled, startChat, openConversation, spaceId, selectSpace, openSpaces, selectedAgentId, onSelectAgent, onAgentDuplicated, openTask, openAutomation, createAutomation, openConnections, mine = false, crewDirectory, memberDirectory }: {
  api: AssistantApi
  snapshot: Snapshot
  disabled: boolean
  startChat: (id: string) => void
  openConversation: (id: string) => void
  spaceId: string | null
  selectSpace: (id: string | null) => void
  openSpaces: () => void
  selectedAgentId?: string | null
  onSelectAgent?: (id: string | null, targetSpace?: string) => void
  onAgentDuplicated: (receipt: AgentDuplicationReceipt) => void
  mine?: boolean
  memberDirectory?: { createRequested: boolean; dismissCreate: () => void }
  crewDirectory?: { selectedId?: string | null; select: (id: string) => void; closeDetail: () => void; renderDetail: (id: string) => ReactNode; renderCreate: (close: () => void, created: (id: string) => void) => ReactNode; focusCrewList?: boolean }
  openTask?: (id: string, spaceId: string) => void
  openAutomation?: (id: string, spaceId: string) => void
  createAutomation?: (agentId: string, spaceId: string) => void
  openConnections?: (spaceId: string) => void
}) {
  const { t } = useUiLanguage()
  const localizedBuiltIn = builtInAgent(snapshot, t('小助手', 'Assistant'))
  const [favorites, toggleFavorite] = useFavorites(snapshot, 'agents')
  const favoriteOrder = new Map(favorites.map((id, index) => [id, index]))
  const [crewFavorites, toggleCrewFavorite] = useFavorites(snapshot, 'crews')
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [localSelection, setLocalSelection] = useState<string | null>(null)
  const [editingBuiltIn, setEditingBuiltIn] = useState(false)
  const selection = onSelectAgent ? selectedAgentId : localSelection
  const setSelection = onSelectAgent ?? setLocalSelection
  useEffect(() => {
    if (selection || crewDirectory?.selectedId || spaceId || mine) setEditingBuiltIn(false)
  }, [selection, crewDirectory?.selectedId, spaceId, mine])
  function openBuiltInEditor() {
    setSelection(null)
    setEditingBuiltIn(true)
  }
  const [creating, setCreating] = useState(false)
  function closeCreate() { setCreating(false); memberDirectory?.dismissCreate() }
  const [creatingCrew, setCreatingCrew] = useState(false)
  const [directoryKind, setDirectoryKind] = useState<'all' | 'agent' | 'crew' | 'mine'>('all')
  const crewList = useRef<HTMLDivElement>(null)
  useEffect(() => { if (crewDirectory?.focusCrewList) { setDirectoryKind('crew'); crewList.current?.focus() } }, [crewDirectory?.focusCrewList])
  const [permissions, setPermissions] = useState<string | null>(null)
  const [duplicate, setDuplicate] = useState<{ id: string; variant: boolean }>()
  const [requesting, setRequesting] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const directoryActions = useRef<HTMLButtonElement>(null)
  const [search, setSearch] = useState('')
  const [memberSpace, setMemberSpace] = useState(spaceId ?? '')
  const [memberVisibility, setMemberVisibility] = useState<Visibility | ''>('')
  const directorySearch = useRef<HTMLInputElement>(null)
  const query = search.trim().toLowerCase()
  const matches = (item: AgentIdentity, description: string) => `${item.name} ${description}`.toLowerCase().includes(query)
  const spaces = snapshot.workspace.spaces.filter(space => !!space.role)
  const scopeId = memberDirectory ? memberSpace : spaceId
  const space = spaces.find(item => item.id === scopeId)
  const scopedSpaces = scopeId ? (space ? [space] : []) : spaces
  const scopedIds = new Set(scopedSpaces.map(item => item.id))
  const scopedAgents = snapshot.agents.filter(agent => crewDirectory || memberDirectory ? scopedIds.has(agent.authorization.spaceId) : !spaceId || agent.authorization.spaceId === spaceId)
  const scopedCrews = (snapshot.workspace.operations?.crews ?? []).filter(crew => scopedIds.has(crew.spaceId))
  const memberNames = new Map(snapshot.workspace.members.map(member => [member.id, member.name]))
  const creatorName = (id: string) => memberNames.get(id) ?? (id === snapshot.account.current?.id ? snapshot.accountName : undefined)
  const custom = scopedAgents.filter(agent =>
    (!mine || agent.authorization.ownerId === snapshot.account.current?.id) &&
    (!agent.authorization.archived || (!crewDirectory && showArchived)) && (!favoritesOnly || crewDirectory || favoriteOrder.has(agent.id)) &&
    (!memberDirectory || !memberVisibility || agent.authorization.visibility === memberVisibility) &&
    matches(agent, `${agent.description} ${agent.roleTitle ?? ''}${memberDirectory ? ` ${creatorName(agent.authorization.ownerId) ?? ''}` : ''}`))
    .sort((a, b) => (favoriteOrder.get(a.id) ?? favorites.length) - (favoriteOrder.get(b.id) ?? favorites.length))
  const builtInDescription = snapshot.builtInAssistantSettings?.description?.trim() || t(builtInAssistantDescription.zh, builtInAssistantDescription.en)
  const builtInRoleTitle = snapshot.builtInAssistantSettings?.roleTitle
  const builtInSkillCount = snapshot.builtInAssistantSettings?.skills?.length
    ? { total: snapshot.builtInAssistantSettings.skills.length, label: t(`本机技能 ${snapshot.builtInAssistantSettings.skills.length} 项`, `Local skills: ${snapshot.builtInAssistantSettings.skills.length}`) }
    : undefined
  const showBuiltIn = (!favoritesOnly || crewDirectory || favoriteOrder.has(builtInAgentFavoriteId)) && !mine && !spaceId && matches(localizedBuiltIn, `${builtInDescription} ${builtInRoleTitle ?? ''} ${t('内置助手', 'Built-in assistant')}`)
  const edited = snapshot.agents.find(agent => agent.id === selection && spaces.some(item => item.id === agent.authorization.spaceId))
  const builtInActive = editingBuiltIn && !crewDirectory?.selectedId && !edited && !spaceId && !mine
  const permissionAgent = snapshot.agents.find(agent => agent.id === permissions && agent.authorization.policy)
  const duplicateAgent = snapshot.agents.find(agent => agent.id === duplicate?.id)
  const canCreate = scopedSpaces.some(item => !item.archived && item.role !== 'guest')
  const crews = scopedCrews.filter(crew => !crew.archived &&
    (!mine || crew.ownerId === snapshot.account.current?.id) && `${crew.name} ${crew.description}`.toLowerCase().includes(query))
  const unifiedAgents = directoryKind === 'crew' ? [] : custom.filter(agent => directoryKind !== 'mine' || agent.authorization.ownerId === snapshot.account.current?.id)
  const unifiedCrews = directoryKind === 'agent' ? [] : crews.filter(crew => directoryKind !== 'mine' || crew.ownerId === snapshot.account.current?.id || crew.memberIds.includes(snapshot.account.current?.id ?? ''))
  const builtInVisible = showBuiltIn && (directoryKind === 'all' || directoryKind === 'agent')
  const hasResults = builtInVisible || unifiedAgents.length > 0 || unifiedCrews.length > 0
  const hasFilters = !!query || directoryKind === 'mine'
  const hasScopedResources = (directoryKind !== 'crew' && scopedAgents.length > 0) || (directoryKind !== 'agent' && scopedCrews.length > 0)
  const showWelcome = !hasResults && !hasFilters && !mine && !hasScopedResources
  const archivedOnly = !hasResults && !hasFilters && !mine && hasScopedResources
  const EmptyIcon = directoryKind === 'crew' ? UsersRound : Bot
  const welcomeTitle = directoryKind === 'crew' ? t('还没有小队', 'No crews yet') : t('还没有 Agent', 'No agents yet')
  const welcomeDescription = directoryKind === 'crew'
    ? t('创建小队，让成员和 Agent 一起处理任务。', 'Create a crew to work on tasks with teammates and agents.')
    : t('创建第一个 Agent，开始交办工作。', 'Create your first agent to delegate work.')
  const noMatch = directoryKind === 'crew' ? t('没有匹配的小队。', 'No matching crews.') : directoryKind === 'agent'
    ? t('没有匹配的 Agent。', 'No matching agents.') : t('没有匹配的 Agent 或小队。', 'No matching agents or crews.')
  const activeCrew = crewDirectory?.selectedId ? (snapshot.workspace.operations?.crews ?? []).find(crew => crew.id === crewDirectory.selectedId && spaces.some(item => item.id === crew.spaceId)) : undefined
  const memberFiltersOn = Boolean(memberSpace || memberVisibility || favoritesOnly || showArchived)
  const memberArchivedOnly = !query && !memberFiltersOn && scopedAgents.some(agent => agent.authorization.archived && (!mine || agent.authorization.ownerId === snapshot.account.current?.id))
  function clearDirectoryFilters() {
    setSearch('')
    setFavoritesOnly(false)
    if (memberDirectory) { setMemberSpace(''); setMemberVisibility(''); setShowArchived(false) }
    if (directoryKind === 'mine') setDirectoryKind('all')
  }

  function agentCard(agent: typeof custom[number]) {
    const auth = agent.authorization
    const location = spaces.find(item => item.id === auth.spaceId)?.name
    const local = auth.permission === 'manage' && auth.machineBinding === 'local' && !auth.archived &&
      (!auth.isVariant || agent.skillInheritance === 'parent' || agent.skillInheritance === 'local') ? agent.skills.length : undefined
    const shared = auth.sharedSkills?.skillIds.length
    const total = (local ?? 0) + (shared ?? 0)
    const skillCount = total ? {
      total, label: [local === undefined ? undefined : t(`本机技能 ${local} 项`, `Local skills: ${local}`),
        shared === undefined ? undefined : t(`空间共享技能 ${shared} 项`, `Shared space skills: ${shared}`)].filter(Boolean).join(' · '),
    } : undefined
    const visibility = t(visibilityLabels[auth.visibility], auth.visibility === 'private' ? 'Private' : 'Public')
    const context = [location, visibility, auth.isVariant ? t('分身', 'Variant') : '', auth.archived ? t('已归档', 'Archived') : '', auth.machineBinding === 'unbound' ? t('未绑定机器', 'No machine') : ''].filter(Boolean).join(' · ')
    const summary = memberDirectory ? [agent.description, context].filter(Boolean).join(' · ') : agent.description
    const hasMoreActions = auth.permission === 'manage' || auth.canClone || auth.canCreateVariant
    return <AgentCard key={agent.id} agent={agent} roleTitle={agent.roleTitle} description={summary} context={{ visibility: auth.visibility, label: context }} skillCount={skillCount} active={selection === agent.id}
      directoryCreator={memberDirectory ? creatorName(auth.ownerId) ?? t('不可用', 'Unavailable') : undefined} directoryVisibility={memberDirectory ? auth.visibility : undefined}
      disabledReason={auth.entryControls?.directChat === false ? t('此 Agent 已关闭私聊', 'Direct chat is disabled for this agent') : undefined}
      disabled={disabled || auth.entryControls?.directChat === false || !(auth.canStart || (!!auth.remoteMachine?.available && auth.ownerId === snapshot.account.current?.id && !auth.archived))}
      edit={() => { setEditingBuiltIn(false); setSelection(agent.id) }} chat={() => startChat(agent.id)}
      favorite={favoriteOrder.has(agent.id)} toggleFavorite={() => toggleFavorite(agent.id)} tools={hasMoreActions ? transfer => <>
        {auth.permission === 'manage' && <DropdownMenuItem aria-label={`${agent.name}的成员权限`} onSelect={() => { transfer(); setPermissions(agent.id) }}><Shield size={16} />可见性和成员权限</DropdownMenuItem>}
        {auth.canClone && <DropdownMenuItem aria-label={`克隆 ${agent.name}`} onSelect={() => { transfer(); setDuplicate({ id: agent.id, variant: false }) }}><Copy size={15} />克隆 Agent</DropdownMenuItem>}
        {auth.canCreateVariant && <DropdownMenuItem aria-label={`创建 ${agent.name} 的分身`} onSelect={() => { transfer(); setDuplicate({ id: agent.id, variant: true }) }}><GitFork size={15} />创建分身</DropdownMenuItem>}
      </> : undefined} />
  }
  return <div className="agent-directory">
    <div className="agent-directory-layout">
      <section className={memberDirectory ? 'agent-library agent-member-library' : 'agent-library'} aria-label={t('Agent 列表', 'Agent list')}>
        {memberDirectory ? <>
          <header className="agent-member-header">
            <h1>{mine ? t('我的 Agent', 'My agents') : t('全部 Agent', 'All agents')}</h1>
            <div className="agent-member-toolbar">
              <label className="agent-member-search"><Search size={15} aria-hidden="true" />
                <Input ref={directorySearch} type="search" aria-label={t('搜索 Agent', 'Search agents')} placeholder={t('搜索名称、简介或创建人', 'Search by name, description, or creator')} value={search} onChange={event => setSearch(event.target.value)} />
              </label>
              <Popover>
                <PopoverTrigger asChild><Button type="button" variant="outline" size="sm" mode="icon" className="agent-member-filter-button" data-filtered={memberFiltersOn}
                  aria-label={t('筛选 Agent', 'Filter agents')} title={t('筛选 Agent', 'Filter agents')}><ListFilter size={16} /><span aria-hidden="true" /></Button></PopoverTrigger>
                <PopoverContent align="start" className="member-agent-filters" aria-label={t('筛选 Agent', 'Filter agents')}>
                  <label>{t('空间', 'Space')}<Select aria-label={t('按空间筛选 Agent', 'Filter agents by space')} value={memberSpace} onChange={event => setMemberSpace(event.target.value)}>
                    <option value="">{t('所有空间', 'All spaces')}</option>{spaces.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </Select></label>
                  <label>{t('可见性', 'Visibility')}<Select aria-label={t('Agent 可见性', 'Agent visibility')} value={memberVisibility} onChange={event => setMemberVisibility(event.target.value as Visibility | '')}>
                    <option value="">{t('全部', 'All')}</option><option value="public">{t('公开', 'Public')}</option><option value="private">{t('私有', 'Private')}</option>
                  </Select></label>
                  <label className="team-checkbox"><Checkbox checked={favoritesOnly} onCheckedChange={value => setFavoritesOnly(value === true)} />{t('只看收藏', 'Favorites only')}</label>
                  <label className="team-checkbox"><Checkbox checked={showArchived} onCheckedChange={value => setShowArchived(value === true)} />{t('包括已归档', 'Include archived')}</label>
                  {memberFiltersOn && <Button type="button" variant="ghost" size="sm" onClick={clearDirectoryFilters}>{t('清除筛选', 'Clear filters')}</Button>}
                </PopoverContent>
              </Popover>
              <div className="agent-member-toolbar-actions">
                <DropdownMenu modal={false}><DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t('目录操作', 'Directory actions')}><Ellipsis size={16} /></Button></DropdownMenuTrigger>
                  <DropdownMenuContent align="end">{!!spaces.length && <DropdownMenuItem onSelect={() => setRequesting(true)}>{t('申请访问', 'Request access')}</DropdownMenuItem>}
                    <DropdownMenuItem onSelect={openSpaces}>{t('空间设置', 'Space settings')}</DropdownMenuItem></DropdownMenuContent>
                </DropdownMenu>
                {canCreate && <Button type="button" variant="primary" size="sm" onClick={() => setCreating(true)}><Plus size={15} />{t('新建 Agent', 'Create agent')}</Button>}
              </div>
            </div>
          </header>
          <Table aria-label={t('成员 Agent 列表', 'Member agent directory')} className="agent-member-table">
            <TableHeader><TableRow><TableHead scope="col">{t('名称', 'Name')}</TableHead><TableHead scope="col">{t('创建人', 'Created by')}</TableHead>
              <TableHead scope="col" aria-label={t('操作', 'Actions')} /></TableRow></TableHeader>
            <TableBody>{custom.map(agentCard)}</TableBody>
          </Table>
          {!custom.length && <div className="agent-member-empty"><p role="status">{query || memberFiltersOn ? t('没有匹配的 Agent。', 'No matching agents.') : memberArchivedOnly
            ? t('这里只有已归档的 Agent。', 'Only archived agents are available.') : t('还没有 Agent。', 'No agents yet.')}</p>
            {memberArchivedOnly && <Button type="button" variant="outline" size="sm" onClick={() => setShowArchived(true)}>{t('查看已归档', 'View archived')}</Button>}
            {(query || memberFiltersOn) && <Button type="button" variant="outline" size="sm" onClick={() => { clearDirectoryFilters(); directorySearch.current?.focus() }}>{t('清除筛选', 'Clear filters')}</Button>}</div>}
        </> : crewDirectory ? <>
          <header className="agent-library-header agent-unified-header">
            <h1 aria-label={space ? t(`${space.name}的 Agent`, `Agents in ${space.name}`) : undefined}>{space ? <><span className="agent-unified-scope" title={space.name}>{space.name}</span><ChevronRight size={16} aria-hidden="true" />Agents</> : t('全部 Agent 和小队', 'All agents and crews')}</h1>
            <div className="team-inline">
              <DropdownMenu modal={false}><DropdownMenuTrigger asChild><Button ref={directoryActions} type="button" variant="ghost" size="sm" mode="icon" aria-label={t('目录操作', 'Directory actions')}><Ellipsis size={16} /></Button></DropdownMenuTrigger><DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setArchiveOpen(true)}>{t('查看已归档 Agent', 'View archived agents')}</DropdownMenuItem>
              </DropdownMenuContent></DropdownMenu>
              {canCreate && <Button type="button" variant="outline" size="sm" onClick={() => setCreatingCrew(true)}><Plus size={15} />{t('创建小队', 'Create crew')}</Button>}
              {canCreate && <Button type="button" className="agent-primary" onClick={() => setCreating(true)}><Plus size={17} />{t('创建 Agent', 'Create agent')}</Button>}
            </div>
          </header>
          <div className="agent-unified-toolbar">
            <SegmentedToggle
          size="sm"
          className="agent-unified-tabs"
          ariaLabel={t('资源类型', 'Resource type')}
          value={directoryKind}
          onValueChange={setDirectoryKind}
          options={[
            { value: 'all', label: t('全部', 'All'), icon: <Layers size={15} /> },
            { value: 'agent', label: 'Agent', icon: <Bot size={15} /> },
            { value: 'crew', label: t('小队', 'Crews'), icon: <UsersRound size={15} /> },
            { value: 'mine', label: t('我的', 'Mine'), icon: <UserRound size={15} /> },
          ]}
        />
            <label className="agent-search"><Search size={16} /><Input ref={directorySearch} type="search" placeholder={t('搜索 Agent 或小队', 'Search agents or crews')} aria-label={t('搜索 Agent 或小队', 'Search agents or crews')} value={search} onChange={event => setSearch(event.target.value)} /></label>
          </div>
          <div ref={crewList} tabIndex={-1} className="agent-unified-groups">
            {builtInVisible && <section className="agent-group"><h2>{t('内置助手', 'Built-in assistant')}</h2><div className="agent-grid"><AgentCard agent={localizedBuiltIn} roleTitle={builtInRoleTitle} description={builtInDescription} skillCount={builtInSkillCount} active={builtInActive} disabled={disabled} edit={openBuiltInEditor} chat={() => startChat('')} favorite={favoriteOrder.has(builtInAgentFavoriteId)} toggleFavorite={() => toggleFavorite(builtInAgentFavoriteId)} /></div></section>}
            {scopedSpaces.map(item => {
              const agents = unifiedAgents.filter(agent => agent.authorization.spaceId === item.id)
              const groupCrews = unifiedCrews.filter(crew => crew.spaceId === item.id)
              if (!agents.length && !groupCrews.length) return null
              return <Collapsible key={item.id} defaultOpen className="agent-group agent-unified-group">
                <CollapsibleTrigger aria-label={`${item.name}，${agents.length + groupCrews.length} 项`}><span>{item.name}</span><small>{agents.length + groupCrews.length}</small><ChevronDown size={14} /></CollapsibleTrigger>
                <CollapsibleContent><div className="agent-grid">
                  {agents.map(agentCard)}
                  {groupCrews.map(crew => <div className="agent-card agent-directory-card agent-crew-card" data-active={activeCrew?.id === crew.id || undefined} key={crew.id}>
                    <Button type="button" variant="ghost" className="agent-card-identity" onClick={() => { setEditingBuiltIn(false); crewDirectory.select(crew.id) }}><span className="agent-crew-icon"><UsersRound size={19} /></span><span><strong>{crew.name}</strong><small>{crew.description}</small></span></Button>
                    <div className="agent-card-footer"><span className="agent-card-context"><UsersRound size={13} />{t('小队', 'Crew')} · {visibilityLabels[crew.visibility]}</span>
                    <Button type="button" variant="ghost" size="sm" mode="icon" aria-label={crewFavorites.includes(crew.id) ? `取消收藏小队 ${crew.name}` : `收藏小队 ${crew.name}`} aria-pressed={crewFavorites.includes(crew.id)} onClick={() => toggleCrewFavorite(crew.id)}><Star size={15} weight={crewFavorites.includes(crew.id) ? 'bold' : 'outline'} /></Button></div>
                  </div>)}
                </div></CollapsibleContent>
              </Collapsible>
            })}
            {showWelcome && <div className="agent-directory-welcome">
              <span className="agent-directory-welcome-icon"><EmptyIcon size={26} aria-hidden="true" /></span>
              <h2>{welcomeTitle}</h2>
              {canCreate && <p>{welcomeDescription}</p>}
            </div>}
            {!hasResults && !showWelcome && <div className="agent-empty agent-directory-no-results">
              <p role="status">{archivedOnly ? t('此范围内只有已归档的资源。', 'Only archived resources are available in this scope.') : noMatch}</p>
              {hasFilters && <Button type="button" variant="outline" size="sm" onClick={() => { clearDirectoryFilters(); directorySearch.current?.focus() }}>{t('清除筛选', 'Clear filters')}</Button>}
            </div>}
          </div>
        </> : <>
        <header className="agent-library-header">
          <h1>{space?.name ? t(`${space.name}的 Agent`, `Agents in ${space.name}`) : mine ? t('我的 Agent', 'My agents') : t('全部 Agent', 'All agents')}</h1>
          <div className="team-inline">
            {!!spaces.length && <Button type="button" className="secondary-button" onClick={() => setRequesting(true)}>{t('申请访问', 'Request access')}</Button>}
            {canCreate && <Button type="button" className="agent-primary" onClick={() => setCreating(true)}><Plus size={17} />{t('创建 Agent', 'Create agent')}</Button>}
          </div>
        </header>
        <div className="agent-filters">
          <Select aria-label={t('按空间筛选 Agent', 'Filter agents by space')} value={spaceId ?? ''} onChange={event => selectSpace(event.target.value || null)}>
            <option value="">{t('所有空间', 'All spaces')}</option>{spaces.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </Select>
          <label className="team-checkbox"><Checkbox checked={favoritesOnly} onCheckedChange={checked => setFavoritesOnly(checked === true)} />{t('只看收藏', 'Favorites only')}</label>
          <label className="team-checkbox"><Checkbox checked={showArchived} onCheckedChange={checked => setShowArchived(checked === true)} />{t('包括已归档', 'Include archived')}</label>
          <Button type="button" className="secondary-button" onClick={openSpaces}>{t('空间设置', 'Space settings')}</Button>
        </div>
        <label className="agent-search">
          <Search size={16} /><Input type="search" placeholder={t('搜索名称或简介', 'Search name or description')} aria-label={t('搜索 Agent', 'Search agents')} value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        {showBuiltIn && <section className="agent-group">
          <h2>{t('内置助手', 'Built-in assistant')}</h2>
          <div className="agent-grid"><AgentCard agent={localizedBuiltIn} roleTitle={builtInRoleTitle} description={builtInDescription} skillCount={builtInSkillCount} active={builtInActive} disabled={disabled} edit={openBuiltInEditor} chat={() => startChat('')} favorite={favoriteOrder.has(builtInAgentFavoriteId)} toggleFavorite={() => toggleFavorite(builtInAgentFavoriteId)} /></div>
        </section>}
        {(!query || custom.length > 0) && <section className="agent-group">
          {!space && <h2>{t('空间 Agent', 'Space agents')}</h2>}
          {custom.length ? <div className="agent-grid">
            {custom.map(agentCard)}
          </div> : <p className="agent-empty">{t('还没有自定义 Agent。', 'No custom agents yet.')}</p>}
        </section>}
        {query && !showBuiltIn && !custom.length && <p className="agent-empty">{t('没有匹配的 Agent。', 'No matching agents.')}</p>}
        </>}
      </section>
    </div>
    {crewDirectory?.selectedId && <WorkspaceDrawer key={`crew:${crewDirectory.selectedId}`}
      title={activeCrew?.name ?? t('小队不可用', 'Crew unavailable')} onClose={crewDirectory.closeDetail}>
      {crewDirectory.renderDetail(crewDirectory.selectedId)}
    </WorkspaceDrawer>}
    {!crewDirectory?.selectedId && (edited || builtInActive) && <WorkspaceDrawer
      key={edited ? `agent:${edited.id}` : `assistant:${snapshot.account.current?.id ?? ''}:${snapshot.workspace.organizationId ?? ''}`}
      title={edited ? t(`配置 ${edited.name}`, `Configure ${edited.name}`) : t('小助手设置', 'Assistant settings')}
      onClose={() => edited ? setSelection(null) : setEditingBuiltIn(false)} frameless>
      {({ close, expanded, toggleExpanded }) => edited ? <AgentEditor api={api} snapshot={snapshot} agent={edited} startChat={startChat} chatDisabled={disabled}
        close={close} expanded={expanded} toggleExpanded={toggleExpanded} openPermissions={() => setPermissions(edited.id)}
        cloneAgent={() => setDuplicate({ id: edited.id, variant: false })} createVariant={() => setDuplicate({ id: edited.id, variant: true })}
        openConversation={openConversation} openTask={openTask} openAutomation={openAutomation} createAutomation={createAutomation}
        openConnections={openConnections} favorite={favorites.includes(edited.id)} toggleFavorite={() => toggleFavorite(edited.id)} />
        : <BuiltInAssistantEditor api={api} snapshot={snapshot} startChat={() => startChat('')} chatDisabled={disabled}
          close={close} expanded={expanded} toggleExpanded={toggleExpanded} openConversation={openConversation} openTask={openTask}
          openAutomation={openAutomation} createAutomation={createAutomation ? spaceId => createAutomation('', spaceId) : undefined}
          openConnections={openConnections} favorite={favorites.includes(builtInAgentFavoriteId)} toggleFavorite={() => toggleFavorite(builtInAgentFavoriteId)} />}
    </WorkspaceDrawer>}
    {archiveOpen && <ArchivedAgentsDialog api={api} snapshot={snapshot} agents={scopedAgents.filter(agent => agent.authorization.archived)}
      close={() => { setArchiveOpen(false); requestAnimationFrame(() => directoryActions.current?.focus()) }}
      openAgent={id => { setArchiveOpen(false); setEditingBuiltIn(false); setSelection(id) }} />}
    {creatingCrew && crewDirectory?.renderCreate(() => setCreatingCrew(false), id => { setCreatingCrew(false); crewDirectory.select(id) })}
    {(creating || memberDirectory?.createRequested) && <Suspense fallback={<Modal title={t('新建 Agent', 'New agent')} onClose={closeCreate}><LoadingSkeleton variant="editor" /></Modal>}>
      <CreateAgentDialog api={api} snapshot={snapshot} selectedSpace={scopeId || null} close={closeCreate} created={(agent, targetSpace) => {
        closeCreate()
        clearDirectoryFilters()
        if (directoryKind === 'crew') setDirectoryKind('agent')
        if (onSelectAgent && spaceId && targetSpace !== spaceId) onSelectAgent(agent.id, targetSpace)
        else setSelection(agent.id)
      }} />
    </Suspense>}
    {permissionAgent && <AgentAccessDialog key={permissionAgent.id} api={api} snapshot={snapshot} agent={permissionAgent} close={() => setPermissions(null)} />}
    {duplicate && duplicateAgent && <DuplicateAgentDialog api={api} snapshot={snapshot} agent={duplicateAgent} variant={duplicate.variant} close={() => setDuplicate(undefined)} created={receipt => {
      clearDirectoryFilters()
      if (directoryKind === 'crew') setDirectoryKind('agent')
      onAgentDuplicated(receipt)
    }} />}
    {requesting && <RequestAgentDialog api={api} close={() => setRequesting(false)} />}
  </div>
}
