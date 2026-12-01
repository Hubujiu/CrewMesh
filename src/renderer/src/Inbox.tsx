import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useUiLanguage } from './ui-language'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Select } from './ui-kit/Select'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Bell, BellRing, Check, CheckCheck, Clock3, Forward, Inbox, ListFilter, ListTodo, MailCheck, MessageSquare, Search, X } from './ui-kit/icons'
import { categorizeInbox } from '../../shared/inbox-items'
import type { InboxState } from '../../shared/inbox-items'
import { notificationCategories as categories, notificationDefaults } from '../../shared/notification-preferences'
import type { NotificationCategory as Category } from '../../shared/notification-preferences'
import { formatError, useWorkspaceAction } from './workspace-ui'

const reminderOptions = [
  { hours: 1, label: '1 小时后' },
  { hours: 4, label: '4 小时后' },
  { hours: 24, label: '24 小时后' },
  { hours: 168, label: '一周后' },
]

function visibleInbox(snapshot: Snapshot, now: number) {
  const enabled = snapshot.notificationSettings?.channels.inbox ?? notificationDefaults().inbox
  return categorizeInbox(snapshot, now).filter(item => enabled.includes(item.category))
}

const inboxTabs = [
  { id: 'active', zh: '收件箱', en: 'Inbox', icon: Inbox },
  { id: 'later', zh: '稍后', en: 'Later', icon: Clock3 },
  { id: 'cleared', zh: '已清理', en: 'Cleared', icon: CheckCheck },
] as const

type InboxItems = ReturnType<typeof visibleInbox>

export function useInboxItems(snapshot: Snapshot): InboxItems {
  const deadlines = snapshot.workspace.inbox
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!deadlines?.some(item => item.state === 'later')) return
    let timer: number | undefined
    function refresh() {
      window.clearTimeout(timer)
      const current = Date.now()
      setNow(current)
      let next = Infinity
      for (const item of deadlines ?? []) {
        if (item.state === 'later' && item.until && item.until > current) next = Math.min(next, item.until)
      }
      if (Number.isFinite(next)) timer = window.setTimeout(refresh, Math.min(next - current, 30_000))
    }
    function onVisibilityChange() {
      if (document.visibilityState === 'visible') refresh()
    }
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', refresh)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('pageshow', refresh)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [deadlines])
  return useMemo(() => visibleInbox(snapshot, now), [snapshot, now])
}

function SnoozeMenu({ later, pending, choose }: { later: boolean; pending: boolean; choose: (hours: number) => void }) {
  const { t } = useUiLanguage()
  const label = later ? t('重设提醒', 'Reset reminder') : t('稍后提醒', 'Remind me later')
  return <DropdownMenu modal={false}>
    <DropdownMenuTrigger asChild><Button type="button" className="secondary-button product-inbox-snooze-trigger" disabled={pending}><Clock3 size={14} />{label}</Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end" aria-label={label}>
      {reminderOptions.map(option => <DropdownMenuItem disabled={pending} key={option.hours} onSelect={() => choose(option.hours)}>{t(option.label, option.hours === 168 ? 'In one week' : `In ${option.hours} ${option.hours === 1 ? 'hour' : 'hours'}`)}</DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>
}

export function InboxPage({ api, snapshot, all, openTask, openTaskComment, openDocument, openConversation, openConversationReply }: {
  api: AssistantApi; snapshot: Snapshot; all: InboxItems; openTask: (id: string) => void; openTaskComment: (taskId: string, commentId: string) => void;
  openDocument: (id: string) => void; openConversation: (id: string) => void; openConversationReply: (id: string, turnId: string) => void
}) {
  const { t, language } = useUiLanguage()
  const [tab, setTab] = useState<InboxState>('active')
  const tabId = useId()
  const [sort, setSort] = useState<'all' | 'important' | 'other'>('all')
  const [category, setCategory] = useState<Category | ''>('')
  const [search, setSearch] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [filterOpen, setFilterOpen] = useState(false)
  const searchInput = useRef<HTMLInputElement>(null)
  const searchButton = useRef<HTMLButtonElement>(null)
  const tabButtons = useRef(new Map<InboxState, HTMLButtonElement>())
  const { pending, error, run } = useWorkspaceAction()
  const query = search.trim().normalize('NFKC').toLocaleLowerCase()
  const filtered = Boolean(query || category || sort !== 'all')
  const empty = filtered
    ? { icon: Search, title: t('没有符合条件的通知', 'No matching notifications'), detail: t('清除筛选条件即可查看这个列表中的全部通知。', 'Clear the filters to see all notifications in this list.') }
    : tab === 'later'
      ? { icon: Clock3, title: t('没有待提醒的通知', 'No reminders scheduled'), detail: t('设为稍后的通知会在约定时间回到收件箱。', 'Snoozed notifications return to your inbox at the scheduled time.') }
      : tab === 'cleared'
        ? { icon: CheckCheck, title: t('暂无已清理的通知', 'No cleared notifications'), detail: t('从收件箱清理的通知可以在这里找回。', 'Find notifications you have cleared from the inbox here.') }
        : { icon: Inbox, title: t('收件箱已清空', 'You’re all caught up'), detail: t('任务分派、关注的更新和团队邀请会出现在这里。', 'Task assignments, updates you follow, and team invitations appear here.') }
  const EmptyIcon = empty.icon
  const categoryLabel: Record<Category, string> = {
    invite: t(categories.invite, 'Invitations and requests'),
    assign: t(categories.assign, 'Task assignments'),
    run: t(categories.run, 'Run results'),
    forward: t(categories.forward, 'Forwards'),
    'task-update': t(categories['task-update'], 'Followed task updates'),
  }
  const partition = all.filter(item => item.state === tab)
  const readable = new Set(snapshot.workspace.inboxReadableIds ?? [])
  const read = new Set(snapshot.workspace.inboxReadIds ?? [])
  const supportsRead = snapshot.workspace.supportsInboxReadState === true
  const groups = new Map<string, typeof partition>()
  for (const item of partition) {
    const resource = item.resource
    const taskId = resource?.kind === 'task' || resource?.kind === 'task-comment' ? resource.id : resource?.kind === 'conversation'
      ? snapshot.conversations.find(conversation => conversation.id === resource.id)?.sharing.taskId : undefined
    const key = taskId ? `task:${taskId}` : `item:${item.id}`
    const group = groups.get(key) ?? []
    group.push(item); groups.set(key, group)
  }
  const partitionGroups = [...groups.values()]
  const unreadGroupCount = (important: boolean) => partitionGroups.filter(group => group.some(item => item.important) === important && group.some(item => readable.has(item.id) && !read.has(item.id))).length
  // Keep task grouping for presentation, but operate only on the notifications that match
  // the active filters. A task can contain multiple unrelated notification categories.
  const grouped = partitionGroups.flatMap(group => {
    const important = group.some(item => item.important)
    if (sort !== 'all' && important !== (sort === 'important')) return []
    const matches = group.filter(item => (!category || item.category === category) &&
      `${item.title} ${item.detail}`.normalize('NFKC').toLocaleLowerCase().includes(query))
    return matches.length ? [{ matches, important }] : []
  })
  const items = grouped.flatMap(group => group.matches)
  const unreadIds = items.filter(item => readable.has(item.id) && !read.has(item.id)).map(item => item.id)
  const clearableItems = items.filter(item => !item.invite)
  const clearable = clearableItems.slice(0, 50)
  const open = { task: openTask, document: openDocument, conversation: openConversation }
  const resourceLabel = { task: t('打开任务', 'Open task'), document: t('打开文档', 'Open document'), conversation: t('打开会话', 'Open conversation'), 'task-comment': t('打开评论', 'Open comment') }

  function setRead(ids: string[], marked: boolean) {
    const eligible = [...new Set(ids.filter(id => readable.has(id)))]
    if (!eligible.length) return
    const local = new Set(snapshot.workspace.inboxLocalReadableIds ?? [])
    const groups = [eligible.filter(id => !local.has(id)), eligible.filter(id => local.has(id))]
    void run(async () => {
      let updated = 0
      try {
        for (const group of groups) {
          for (let offset = 0; offset < group.length; offset += 50) {
            const batch = group.slice(offset, offset + 50)
            await api.workspaceCommand({ type: 'inbox.read', ids: batch, read: marked })
            updated += batch.length
          }
        }
      } catch (error) {
        if (!updated) throw error
        throw new Error(`已更新 ${updated} 条通知，其余未更新。${formatError(error)}`)
      }
    })
  }
  function setStatus(ids: string[], state: InboxState, hours = 24) {
    const until = state === 'later' ? Date.now() + hours * 3_600_000 : undefined
    void run(async () => { for (let i = 0; i < ids.length; i += 50) await api.workspaceCommand({ type: 'inbox.set', ids: ids.slice(i, i + 50), state, until }) })
  }

  function clearSearch() {
    setSearch('')
    searchButton.current?.focus()
  }

  return <section className="team-page product-inbox-page" aria-label={t('收件箱', 'Inbox')}>
    <header className="team-page-heading"><h1>{t('收件箱', 'Inbox')}</h1></header>
    <div className="team-switch product-inbox-status" role="tablist" aria-label={t('收件箱状态', 'Inbox status')}>
      {inboxTabs.map(({ id, zh, en, icon: Icon }, index, tabs) =>
        <Button key={id} ref={node => { if (node) tabButtons.current.set(id, node); else tabButtons.current.delete(id) }} type="button" role="tab" id={`${tabId}-${id}`} aria-controls={`${tabId}-panel`} aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)} onKeyDown={event => {
          const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1
          if (next >= 0) { event.preventDefault(); const target = tabs[next].id; setTab(target); tabButtons.current.get(target)?.focus() }
        }}><Icon size={16} aria-hidden="true" /><span>{t(zh, en)} </span><small>{all.filter(item => item.state === id).length}</small></Button>)}
    </div>
    <div id={`${tabId}-panel`} role="tabpanel" aria-labelledby={`${tabId}-${tab}`} tabIndex={0} className="product-inbox-panel">
    <div className="product-inbox-tools">
      <div className="product-inbox-filters">
        <Popover open={filterOpen} onOpenChange={setFilterOpen}>
          <PopoverTrigger asChild><Button type="button" variant="outline" size="sm" aria-label={category || (tab !== 'active' && sort !== 'all') ? t('通知筛选，已启用', 'Notification filters active') : t('通知筛选', 'Notification filters')}><ListFilter size={15} />{category ? categoryLabel[category] : t('筛选', 'Filter')}{tab !== 'active' && sort !== 'all' ? t(' · 已启用', ' · Active') : ''}</Button></PopoverTrigger>
          <PopoverContent align="end" className="product-inbox-filter-menu" aria-label={t('通知筛选', 'Notification filters')}><label>{t('通知类型', 'Notification type')}<Select aria-label={t('通知类型', 'Notification type')} value={category} onChange={event => setCategory(event.target.value as Category | '')}>
            <option value="">{t('所有通知类型', 'All notification types')}</option>{Object.entries(categoryLabel).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </Select></label>{tab !== 'active' && <label>{t('通知重要性', 'Notification importance')}<Select aria-label={t('通知重要性', 'Notification importance')} value={sort} onChange={event => setSort(event.target.value as 'all' | 'important' | 'other')}>
            <option value="all">{t('全部', 'All')}</option><option value="important">{t('重要', 'Important')}</option><option value="other">{t('其他', 'Other')}</option>
          </Select></label>}
          <Button type="button" variant="outline" size="sm" disabled={!category && sort === 'all'} onClick={() => { setCategory(''); setSort('all') }}>{t('重置筛选', 'Reset filters')}</Button></PopoverContent>
        </Popover>
      {tab === 'active' && <div className="team-switch" role="group" aria-label={t('通知重要性', 'Notification importance')}>
        {([['all', '全部'], ['important', '重要'], ['other', '其他']] as const).map(([id, label]) =>
          <Button key={id} type="button" aria-pressed={sort === id} onClick={() => setSort(id)}>{t(label, id === 'all' ? 'All' : id === 'important' ? 'Important' : 'Other')}{supportsRead && id !== 'all' && <small aria-label={t(`${unreadGroupCount(id === 'important')} 组未读`, `${unreadGroupCount(id === 'important')} unread groups`)}> {unreadGroupCount(id === 'important')}</small>}</Button>)}
      </div>}</div>
      <div className="product-inbox-tool-actions">
        {searchOpen && <label className="search-field product-inbox-search"><Search size={15} aria-hidden="true" /><Input ref={searchInput} type="search" aria-label={t('搜索通知', 'Search notifications')} placeholder={t('搜索通知', 'Search notifications')} value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setSearchOpen(false); searchButton.current?.focus() } }} /></label>}
        <Button ref={searchButton} type="button" variant="outline" size="sm" aria-label={searchOpen ? t('收起搜索', 'Close search') : search ? t('展开搜索，筛选中', 'Open search, filter active') : t('展开搜索', 'Open search')} aria-expanded={searchOpen} onClick={() => { if (searchOpen) setSearchOpen(false); else { setSearchOpen(true); requestAnimationFrame(() => searchInput.current?.focus()) } }}>{searchOpen ? <X size={15} /> : <Search size={15} />}</Button>
        {!searchOpen && query && <Button type="button" variant="outline" size="sm" className="product-inbox-search-chip"
          aria-label={t(`清除搜索：${search.trim()}`, `Clear search: ${search.trim()}`)} title={search.trim()} onClick={clearSearch}><span>{search.trim()}</span><X size={13} aria-hidden="true" /></Button>}
        {supportsRead && <Button type="button" variant="outline" size="sm" disabled={pending || !unreadIds.length} title={t('标记当前状态和筛选结果中的可操作通知', 'Mark actionable notifications in the current view')} onClick={() => setRead(unreadIds, true)}><MailCheck size={14} />{t('全部标为已读', 'Mark all as read')}{unreadIds.length ? `（${unreadIds.length}）` : ''}</Button>}
        <Button className="secondary-button" type="button" disabled={tab === 'cleared' || pending || !clearable.length}
          title={tab === 'cleared' ? t('已清理内容不能再次清理', 'Already cleared') : t('清理当前状态及筛选结果中可清理的通知；邀请不包含在内', 'Clear matching notifications; invitations are excluded')}
          onClick={() => setStatus(clearable.map(item => item.id), 'cleared')}><Check size={14} />{clearableItems.length > 50 ? t(`清理前 50 条（共 ${clearableItems.length}）`, `Clear first 50 of ${clearableItems.length}`) : t(`清理筛选结果${clearable.length ? `（${clearable.length}）` : ''}`, `Clear results${clearable.length ? ` (${clearable.length})` : ''}`)}</Button>
      </div>
    </div>
    {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
    {grouped.length ? <div className="team-card team-list">{grouped.map(({ matches: group, important }) => {
      const item = group[0]
      const ids = group.map(entry => entry.id)
      const readIds = ids.filter(id => readable.has(id))
      const isUnread = readIds.some(id => !read.has(id))
      return <article className="team-row product-inbox-row" key={item.id}>
      <span className="team-row-icon" aria-hidden="true">{item.invite ? <Bell size={17} /> : item.category === 'forward' ? <Forward size={17} />
        : item.category === 'task-update' ? <BellRing size={17} /> : item.resource?.kind === 'task' ? <ListTodo size={17} /> : <MessageSquare size={17} />}</span>
      <div><strong>{supportsRead && !!readIds.length && <span className="product-inbox-read-state">{isUnread ? t('未读 · ', 'Unread · ') : readIds.length < ids.length ? t('可标记通知已读 · ', 'Actionable notifications read · ') : t('已读 · ', 'Read · ')}</span>}{item.title}{important && <span className="product-inbox-important">{t('重要', 'Important')}</span>}</strong><small>{item.detail}{group.length > 1 ? t(` · 共 ${group.length} 条通知`, ` · ${group.length} notifications`) : ''}{supportsRead && readIds.length > 0 && readIds.length < ids.length ? t(' · 部分通知不支持已读状态', ' · Some notifications do not support read status') : ''}{item.state === 'later' && item.until ? ` · ${new Date(item.until).toLocaleString(language === 'en' ? 'en-US' : 'zh-CN')}` : ''}</small></div>
      <div className="team-inline">
        {item.invite && item.state !== 'cleared' && <>
          <Button type="button" className="secondary-button" disabled={pending}
            onClick={() => void run(() => api.workspaceCommand({ ...item.invite!, accept: false }))}>{t('拒绝', 'Decline')}</Button>
          <Button type="button" className="team-primary" disabled={pending}
            onClick={() => void run(async () => {
              const result = await api.workspaceCommand({ ...item.invite!, accept: true })
              if (result.id && item.invite?.type === 'chat.decide') openConversation(result.id)
            })}>{t('接受', 'Accept')}</Button>
        </>}
        {supportsRead && !!readIds.length && <Button type="button" className="secondary-button" disabled={pending} onClick={() => setRead(readIds, isUnread)}>{isUnread ? t('标为已读', 'Mark as read') : t('标为未读', 'Mark as unread')}</Button>}
        {item.resource && <Button type="button" className="secondary-button" onClick={() => {
          if (supportsRead && isUnread && !pending) setRead(readIds.filter(id => !read.has(id)), true)
          const resource = item.resource!
          if (resource.kind === 'task-comment') openTaskComment(resource.id, resource.commentId)
          else if (resource.kind === 'conversation' && resource.turnId) openConversationReply(resource.id, resource.turnId)
          else open[resource.kind](resource.id)
        }}>{item.resource.kind === 'conversation' && item.resource.turnId ? t('打开回复', 'Open reply') : resourceLabel[item.resource.kind]}</Button>}
        {item.state !== 'cleared' && <SnoozeMenu later={item.state === 'later'} pending={pending} choose={hours => setStatus(ids, 'later', hours)} />}
        {item.state !== 'cleared' && !item.invite && <Button type="button" className="secondary-button" disabled={pending} onClick={() => setStatus(ids, 'cleared')}><Check size={14} />{t('清理', 'Clear')}</Button>}
        {item.state !== 'active' && <Button type="button" className="secondary-button" disabled={pending} onClick={() => setStatus(ids, 'active')}>{t('移回待处理', 'Move to inbox')}</Button>}
      </div>
    </article>})}</div> : <div className="team-empty product-inbox-empty">
      <span className="product-inbox-empty-icon" aria-hidden="true"><EmptyIcon size={23} /></span>
      <strong>{empty.title}</strong><p>{empty.detail}</p>
      {filtered && <Button type="button" size="sm" variant="outline" onClick={() => { setCategory(''); setSort('all'); clearSearch() }}>{t('清除筛选条件', 'Clear filters')}</Button>}
    </div>}
    </div>
  </section>
}

