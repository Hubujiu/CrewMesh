import { pageIntent } from './workspace-pages'
import type { Snapshot } from '../../shared/application-api'
import { orderedSpaces } from './space-order'
import { useUiLanguage } from './ui-language'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui-kit/Collapsible'
import { Button } from './ui-kit/Button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import {
  ArrowLeftRight, BookOpen, Bot, Building2, CalendarDays, ChevronDown, ClipboardList, Database,
  CircleDot, Ellipsis, GitBranch, Globe2, Layers3, Link2, ListTodo, Lock, Monitor, Pin, PinOff, Plug, Plus,
  Bell, Info, Keyboard, KeyRound, Rocket, Settings, Star, Tag, TextCursorInput, UserRound, UsersRound, Wrench, Zap,
} from './ui-kit/icons'
import { emptyProject, isSpaceModuleEnabled, isTriageEnabled } from '../../shared/project'
import type { HomePage, MemberView, ProjectPage, Route, SettingsPage } from './workspace-navigation'
import './workspace-navigation.css'
import { SpaceMark } from './SpaceMark'

const navigationEnglish: Record<string, string> = { '管理': 'Management', '组织设置': 'Organization settings', '空间': 'Spaces', '成员': 'Members', '外部应用集成': 'Integrations', '导入与导出': 'Import and export', 'Agent 与资源': 'Agents and resources', 'Agents': 'Agents', '小队': 'Crews', '机器': 'Machines', '任务标签': 'Task labels', '任务状态': 'Task statuses', '任务关联类型': 'Task relation types', '自定义字段': 'Custom fields', 'Git 仓库与设置': 'Git repositories and settings', '迭代': 'Iterations', '分拣台': 'Triage', '视图': 'Views', '专项': 'Epics', 'Agent 自动化': 'Agent automation', '文档库': 'Documents', '技能': 'Skills' }

type Navigate = (route: Route) => void

function Item({ icon: Icon, iconNode, indicator, active, page, label, description, onClick, children }: {
  page?: HomePage | MemberView | SettingsPage; icon?: typeof Settings; iconNode?: ReactNode; indicator?: ReactNode; active?: boolean; label?: string; description?: string; onClick: () => void; children: ReactNode
}) {
  return <Button type="button" className="home-nav-item" {...pageIntent(page)} aria-current={active ? 'page' : undefined} aria-label={label} aria-description={description} onClick={onClick}>
    {iconNode ?? (Icon && <Icon size={15} aria-hidden="true" />)}<span>{children}</span>{indicator}
  </Button>
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <section className="destination-group" aria-label={title}><h3>{title}</h3>{children}</section>
}

const settingsGroups = [
  { name: '管理', items: [
    { page: 'organization', label: '组织设置', icon: Building2 },
    { page: 'spaces', label: '空间', icon: Globe2 },
    { page: 'members', label: '成员', icon: UsersRound },
    { page: 'integrations', label: '外部应用集成', icon: Plug },
    { page: 'transfer', label: '导入与导出', icon: Database },
  ] },
  { name: 'Agent 与资源', items: [
    { page: 'agents', label: 'Agents', icon: Bot },
    { page: 'crews', label: '小队', icon: UsersRound },
    { page: 'runtime', label: '机器', icon: Monitor },
  ] },
] satisfies { name: string; items: { page: SettingsPage; label: string; icon: typeof Settings }[] }[]

const taskDefaults = [
  { page: 'labels', label: '任务标签', icon: Tag },
  { page: 'statuses', label: '任务状态', icon: CircleDot },
  { page: 'relationTypes', label: '任务关联类型', icon: Link2 },
  { page: 'fields', label: '自定义字段', icon: TextCursorInput },
  { page: 'git', label: 'Git 仓库与设置', icon: GitBranch },
] satisfies { page: SettingsPage; label: string; icon: typeof Settings }[]

export function SettingsSidebar({ snapshot, route, navigate, create, openNetworkProxy }: {
  snapshot: Snapshot; route: Extract<Route, {area:'settings'}>; navigate: Navigate; create: () => void; openNetworkProxy: () => void
}) {
  const { t } = useUiLanguage()
  const spaces = orderedSpaces(snapshot.workspace.spaces, snapshot.workspace.spaceOrder).filter(space => space.role && !space.archived)
  const canCreate = snapshot.workspace.organizations.some(org => org.id === snapshot.workspace.organizationId && org.role !== 'guest')
  return <nav className="home-nav sidebar-scroll destination-sidebar" aria-label={t('设置导航', 'Settings navigation')}>
    {settingsGroups.map(group => <Group title={t(group.name, navigationEnglish[group.name] ?? group.name)} key={group.name}>
      {group.items.map(item => <Item page={item.page} key={item.page} icon={item.icon}
        active={route.page === item.page && (item.page !== 'spaces' || !route.spaceId)}
        onClick={() => navigate({ area: 'settings', page: item.page })}>{t(item.label, navigationEnglish[item.label] ?? item.label)}</Item>)}
    </Group>)}
    {snapshot.workspace.organizationId && <Group title={t('你的空间', 'Your spaces')}>
      {spaces.map(space => <Item page="spaces" key={space.id} iconNode={<SpaceMark icon={space.icon} visibility={space.visibility} />}
        indicator={space.icon && space.visibility === 'private' && <Lock size={11} className="space-private-marker" role="img" aria-label={t('私有空间', 'Private space')} />}
        active={route.page === 'spaces' && route.spaceId === space.id}
        onClick={() => navigate({ area: 'settings', page: 'spaces', spaceId: space.id })}>{space.name}</Item>)}
      {canCreate && <Item icon={Plus} onClick={create}>{t('创建空间', 'Create space')}</Item>}
    </Group>}
    {snapshot.workspace.organizationId && <Group title={t('全局默认设置', 'Organization defaults')}>
      {taskDefaults.map(item => <Item page={item.page} key={item.page} icon={item.icon} active={route.page === item.page}
        onClick={() => navigate({ area: 'settings', page: item.page })}>{t(item.label, navigationEnglish[item.label] ?? item.label)}</Item>)}
    </Group>}
    <Group title={t('你的设置', 'Your settings')}>
      <Item page="profile" icon={UserRound} active={route.page === 'profile'} onClick={() => navigate({ area: 'settings', page: 'profile' })}>{t('个人资料', 'Profile')}</Item>
      <Item page="preferences" icon={Settings} active={route.page === 'preferences'} onClick={() => navigate({ area: 'settings', page: 'preferences' })}>{t('偏好设置', 'Preferences')}</Item>
      <Item page="getting-started" icon={Rocket} active={route.page === 'getting-started'} onClick={() => navigate({ area: 'settings', page: 'getting-started' })}>{t('开始使用', 'Getting started')}</Item>
      <Item page="shortcuts" icon={Keyboard} active={route.page === 'shortcuts'} onClick={() => navigate({ area: 'settings', page: 'shortcuts' })}>{t('快捷键', 'Keyboard shortcuts')}</Item>
      <Item page="notifications" icon={Bell} active={route.page === 'notifications'} onClick={() => navigate({ area: 'settings', page: 'notifications' })}>{t('通知', 'Notifications')}</Item>
      <Item page="personal-tokens" icon={KeyRound} active={route.page === 'personal-tokens'} onClick={() => navigate({ area: 'settings', page: 'personal-tokens' })}>{t('个人访问令牌', 'Personal access tokens')}</Item>
      <Item page="account-bindings" icon={Link2} active={route.page === 'account-bindings'} onClick={() => navigate({ area: 'settings', page: 'account-bindings' })}>{t('第三方账号绑定', 'Connected accounts')}</Item>
      <Item icon={Globe2} onClick={openNetworkProxy}>{t('网络代理', 'Network proxy')}</Item>
    </Group>
    <Group title={t('其他', 'Other')}>
      <Item page="about" icon={Info} active={route.page === 'about'} onClick={() => navigate({ area: 'settings', page: 'about' })}>{t('关于 CrewMesh', 'About CrewMesh')}</Item>
    </Group>
  </nav>
}

const taskPages = [
  { page: 'iterations', label: '迭代', icon: CalendarDays },
  { page: 'triage', label: '分拣台', icon: ArrowLeftRight },
  { page: 'views', label: '视图', icon: Layers3 },
  { page: 'epics', label: '专项', icon: ClipboardList },
] as const

const resources = [
  { page: 'agents', label: 'Agents', icon: Bot },
  { page: 'automation', label: 'Agent 自动化', icon: Zap },
  { page: 'documents', label: '文档库', icon: BookOpen },
  { page: 'skills', label: '技能', icon: Wrench },
] satisfies { page: HomePage; label: string; icon: typeof Settings }[]

type SpaceSidebarProps = {
  snapshot: Snapshot; route: Extract<Route, {area:'home'}>; navigate: Navigate; favoriteTriageSpaces: readonly string[]
  triageCounts: ReadonlyMap<string, number>
}

export function SpaceSidebar(props: SpaceSidebarProps) {
  const { snapshot } = props
  const context = JSON.stringify([snapshot.account.server ?? '', snapshot.account.current?.id ?? '', snapshot.workspace.organizationId ?? ''])
  return <SpaceSidebarContent key={context} {...props} />
}

function SpaceSidebarContent({ snapshot, route, navigate, favoriteTriageSpaces, triageCounts }: SpaceSidebarProps) {
  const { t } = useUiLanguage()
  const spaces = orderedSpaces(snapshot.workspace.spaces, snapshot.workspace.spaceOrder).filter(space => space.role && !space.archived)
  const project = snapshot.workspace.project ?? emptyProject()
  const bookmarkedTriage = spaces.filter(space => favoriteTriageSpaces.includes(space.id) && isTriageEnabled(project, space.id))
  const [expandedSpaces, setExpandedSpaces] = useState<string[]>(() => spaces.slice(0, 1).map(space => space.id))
  const [expandedTasks, setExpandedTasks] = useState<string[]>(() => spaces.slice(0, 1).map(space => space.id))
  const legacyPinKey = `crewmesh.navigation.task-modules:${snapshot.account.current?.id ?? ''}:${snapshot.workspace.organizationId ?? ''}`
  const pinKey = `${legacyPinKey}:server:${encodeURIComponent(snapshot.account.server ?? 'local')}`
  const [pins, setPins] = useState<Record<string, ProjectPage[]>>(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(pinKey) ?? localStorage.getItem(legacyPinKey) ?? '{}')
      if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {}
      return Object.fromEntries(Object.entries(stored).flatMap(([id, pages]) => Array.isArray(pages)
        ? [[id, pages.filter(page => taskPages.some(item => item.page === page))]] : []))
    } catch { return {} }
  })
  const id = route.spaceId
  const page = route.page
  useEffect(() => {
    if (!id) return
    setExpandedSpaces(values => values.includes(id) ? values : [...values, id])
    if (page === 'tasks') setExpandedTasks(values => values.includes(id) ? values : [...values, id])
  }, [id, page])

  function toggle(values: string[], spaceId: string) {
    return values.includes(spaceId) ? values.filter(value => value !== spaceId) : [...values, spaceId]
  }

  function updatePins(spaceId: string, next: ProjectPage[]) {
    const updated = { ...pins, [spaceId]: next }
    setPins(updated)
    try { localStorage.setItem(pinKey, JSON.stringify(updated)) } catch { /* The current session still uses the selected links. */ }
  }

  function triageIndicator(spaceId: string) {
    const count = triageCounts.get(spaceId) ?? 0
    if (!count) return {}
    const description = t(`${count} 个待分拣任务`, count === 1 ? '1 task awaiting triage' : `${count} tasks awaiting triage`)
    return { description, indicator: <small className="triage-nav-count" title={description} aria-hidden="true">{count}</small> }
  }

  return <>
    {bookmarkedTriage.length > 0 && <Collapsible className="sidebar-conversations sidebar-spaces" defaultOpen>
      <CollapsibleTrigger>{t('收藏的分拣台', 'Favorite triage queues')}<ChevronDown size={12} /></CollapsibleTrigger>
      <CollapsibleContent>
        <nav className="home-nav" aria-label={t('收藏的分拣台', 'Favorite triage queues')}>
          {bookmarkedTriage.map(space => <Item page="tasks" key={space.id} icon={Star} {...triageIndicator(space.id)}
            active={id === space.id && page === 'tasks' && route.projectPage === 'triage'}
            onClick={() => navigate({ area: 'home', page: 'tasks', spaceId: space.id, projectPage: 'triage' })}>
            {space.name} · {t('分拣台', 'Triage')}
          </Item>)}
        </nav>
      </CollapsibleContent>
    </Collapsible>}
    <Collapsible className="sidebar-conversations sidebar-spaces" defaultOpen>
    <CollapsibleTrigger>{t('我的空间', 'My spaces')}<ChevronDown size={12} /></CollapsibleTrigger><CollapsibleContent>
    <nav className="home-nav" aria-label={t('我的空间', 'My spaces')}>
      {spaces.map(space => {
        const taskExpanded = expandedTasks.includes(space.id)
        const groupId = `task-destinations-${space.id}`
        const active = route.spaceId === space.id
        const pinned = pins[space.id] ?? ['iterations', 'triage', 'views']
        const visibleTaskPages = taskPages.filter(item => item.page !== 'views' && item.page !== 'epics' || isSpaceModuleEnabled(project, space.id, item.page))
        const activeTask = active && page === 'tasks' ? route.projectPage : undefined
        const pendingTriage = triageIndicator(space.id)
        const openTaskPage = (projectPage: ProjectPage) => navigate({ area: 'home', page: 'tasks', spaceId: space.id, projectPage })
        return <Collapsible key={space.id} className="product-space-heading" open={expandedSpaces.includes(space.id)} onOpenChange={() => setExpandedSpaces(values => toggle(values, space.id))}>
          <CollapsibleTrigger>
            <SpaceMark icon={space.icon} visibility={space.visibility} size={14} />
            <span>{space.name}</span>
            {space.icon && space.visibility === 'private' && <Lock size={11} className="space-private-marker" role="img" aria-label={t('私有空间', 'Private space')} />}
            <ChevronDown size={12} />
          </CollapsibleTrigger><CollapsibleContent>
          <div className="product-space-links">
            <div className="destination-task-root">
              <Item page="tasks" icon={ListTodo} active={active && page === 'tasks' && (!route.projectPage || route.projectPage === 'tasks')}
                onClick={() => navigate({ area: 'home', page: 'tasks', spaceId: space.id })}>{t('任务', 'Tasks')}</Item>
              <Button type="button" className="icon-button destination-task-toggle" aria-label={t(`${taskExpanded ? '收起' : '展开'}${space.name}任务模块`, `${taskExpanded ? 'Collapse' : 'Expand'} ${space.name} task modules`)}
                aria-expanded={taskExpanded} aria-controls={groupId} onClick={() => setExpandedTasks(values => toggle(values, space.id))}><ChevronDown size={13} /></Button>
            </div>
            <div className="destination-task-tree" id={groupId} hidden={!taskExpanded}>
              {visibleTaskPages.filter(item => pinned.includes(item.page)).map(item => <Item page="tasks" key={item.page} active={activeTask === item.page}
                icon={item.icon} {...(item.page === 'triage' ? pendingTriage : {})}
                onClick={() => openTaskPage(item.page)}>{t(item.label, navigationEnglish[item.label] ?? item.label)}</Item>)}
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild><Button type="button" className="home-nav-item destination-module-menu"><Ellipsis size={14} aria-hidden="true" /><span>{t('更多', 'More')}</span></Button></DropdownMenuTrigger>
                <DropdownMenuContent side="right" align="start" sideOffset={8} collisionPadding={8} className="destination-module-content" aria-label={t(`${space.name}任务模块`, `${space.name} task modules`)}>
                  {visibleTaskPages.map(item => {
                    const fixed = pinned.includes(item.page)
                    const Icon = fixed ? PinOff : Pin
                    return <div className="destination-module-row" key={item.page}>
                      <DropdownMenuItem className="destination-module-link" aria-current={activeTask === item.page ? 'page' : undefined}
                        aria-description={item.page === 'triage' ? pendingTriage.description : undefined}
                        onSelect={() => openTaskPage(item.page)}><item.icon size={15} aria-hidden="true" /><span>{t(item.label, navigationEnglish[item.label] ?? item.label)}</span>{item.page === 'triage' && pendingTriage.indicator}</DropdownMenuItem>
                      <DropdownMenuItem className="destination-module-pin" aria-label={t(`${fixed ? '取消固定' : '固定'}${item.label}`, `${fixed ? 'Unpin' : 'Pin'} ${navigationEnglish[item.label] ?? item.label}`)}
                        title={t(`${fixed ? '取消固定' : '固定'}${item.label}`, `${fixed ? 'Unpin' : 'Pin'} ${navigationEnglish[item.label] ?? item.label}`)} onSelect={event => { event.preventDefault(); updatePins(space.id, fixed ? pinned.filter(value => value !== item.page) : [...pinned, item.page]) }}>
                        <Icon size={15} aria-hidden="true" />
                      </DropdownMenuItem>
                    </div>
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            {resources.map(item => <Item page={item.page} key={item.page} active={active && (page === item.page || (page === 'crews' && item.page === 'agents'))} icon={item.icon}
              onClick={() => navigate({ area: 'home', page: item.page, spaceId: space.id })}>{t(item.label, navigationEnglish[item.label] ?? item.label)}</Item>)}
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild><Button type="button" className="home-nav-item destination-space-more" aria-label={t(`${space.name}更多空间设置`, `More ${space.name} settings`)}><Ellipsis size={14} aria-hidden="true" /><span>{t('更多', 'More')}</span></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="start" aria-label={t(`${space.name}空间设置快捷菜单`, `${space.name} settings menu`)} className="destination-space-menu">
                <div className="destination-space-menu-label">{t('空间设置', 'Space settings')}</div>
                <DropdownMenuItem onSelect={() => navigate({ area: 'settings', page: 'spaces', spaceId: space.id, section: 'labels' })}><Tag size={15} aria-hidden="true" />{t('任务标签', 'Task labels')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => navigate({ area: 'settings', page: 'spaces', spaceId: space.id, section: 'workflow' })}><ListTodo size={15} aria-hidden="true" />{t('任务类型与状态', 'Task types and statuses')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => navigate({ area: 'settings', page: 'spaces', spaceId: space.id })}><Settings size={15} aria-hidden="true" />{t('更多设置', 'More settings')}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Item page="spaces" icon={Settings} onClick={() => navigate({ area: 'settings', page: 'spaces', spaceId: space.id })}>{t('空间设置', 'Space settings')}</Item>
          </div>
        </CollapsibleContent></Collapsible>
      })}
      <Item page="spaces" icon={Globe2} onClick={() => navigate({ area: 'settings', page: 'spaces' })}>{t('浏览空间', 'Browse spaces')}</Item>
    </nav>
    </CollapsibleContent></Collapsible>
  </>
}

export function OrganizationSidebar({ navigate, personalDocuments }: { navigate: Navigate; personalDocuments: boolean }) {
  const { t } = useUiLanguage()
  return <nav className="home-nav destination-sidebar" aria-label={t('组织入口', 'Organization navigation')}><Group title={t('组织', 'Organization')}>
    {personalDocuments && <Item page="documents" icon={BookOpen} onClick={() => navigate({ area: 'home', page: 'documents' })}>{t('我的文档', 'My documents')}</Item>}
    <Item page="integrations" icon={Plug} onClick={() => navigate({ area: 'settings', page: 'integrations' })}>{t('外部应用集成', 'Integrations')}</Item>
    <Item page="organization" icon={Settings} onClick={() => navigate({ area: 'settings', page: 'organization' })}>{t('更多设置', 'More settings')}</Item>
  </Group></nav>
}

export function MembersSidebar({ page, navigate, snapshot }: { page: MemberView; navigate: Navigate; snapshot: Snapshot }) {
  const { t } = useUiLanguage()
  function choose(value: MemberView) { navigate({ area: 'members', page: value }) }
  const actor = snapshot.account.current?.id
  const joined = new Set(snapshot.workspace.spaces.filter(space => space.role).map(space => space.id))
  const agents = snapshot.agents.filter(agent => !agent.authorization.archived && joined.has(agent.authorization.spaceId))
  const crews = (snapshot.workspace.operations?.crews ?? []).filter(crew => !crew.archived && joined.has(crew.spaceId))
  const machines = snapshot.workspace.organizationId ? 1 + (snapshot.workspace.supportsTeamMachines ? snapshot.workspace.machines?.length ?? 0 : 0) : 0
  const groups = [
    { icon: Bot, title: 'Agent', all: 'agents', mine: 'my-agents', allLabel: t('全部 Agent', 'All agents'), mineLabel: t('我的 Agent', 'My agents'), allCount: agents.length, mineCount: agents.filter(agent => agent.authorization.ownerId === actor).length },
    { icon: UsersRound, title: t('小队', 'Crews'), all: 'crews', mine: 'my-crews', allLabel: t('全部小队', 'All crews'), mineLabel: t('我的小队', 'My crews'), allCount: crews.length, mineCount: crews.filter(crew => actor && (crew.ownerId === actor || crew.memberIds?.includes(actor))).length },
  ] as const
  const count = (value: number) => <small className="member-nav-count" aria-hidden="true">{value}</small>
  const description = (value: number) => t(`${value} 项`, `${value} items`)
  return <nav className="home-nav sidebar-scroll destination-sidebar member-resource-nav" aria-label={t('成员导航', 'Members navigation')}>
    {groups.map(({ icon: Icon, title, all, mine, allLabel, mineLabel, allCount, mineCount }) => <Collapsible key={all} defaultOpen className="member-resource-group">
      <CollapsibleTrigger aria-label={title}><Icon size={15} aria-hidden="true" /><span>{title}</span><ChevronDown size={13} aria-hidden="true" /></CollapsibleTrigger>
      <CollapsibleContent className="member-resource-items">
        <Item page={all} label={allLabel} description={description(allCount)} active={page === all} indicator={count(allCount)} onClick={() => choose(all)}>{t('全部', 'All')}</Item>
        <Item page={mine} label={mineLabel} description={description(mineCount)} active={page === mine} indicator={count(mineCount)} onClick={() => choose(mine)}>{t('我的', 'Mine')}</Item>
      </CollapsibleContent>
    </Collapsible>)}
    <Item page="people" icon={UsersRound} active={page === 'people'} label={t('真人同事', 'People')} description={description(snapshot.workspace.members.length)} indicator={count(snapshot.workspace.members.length)} onClick={() => choose('people')}>{t('真人同事', 'People')}</Item>
    <Item page="runtime" icon={Monitor} active={page === 'runtime'} label={t('机器', 'Machines')} description={description(machines)} indicator={count(machines)} onClick={() => choose('runtime')}>{t('机器', 'Machines')}</Item>
  </nav>
}

