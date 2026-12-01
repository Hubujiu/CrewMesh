import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useUiLanguage } from './ui-language'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AtSign, Ellipsis, Hash, PenLine, Pin, Send, X } from './ui-kit/icons'
import { submitsMessage } from '../../shared/shortcuts'
import type { SendKey } from '../../shared/shortcuts'
import type { ReactNode } from 'react'
import type { ChannelSummary, DirectMessage, DirectPage, DirectThreadSummary } from '../../shared/workspace'
import { AccountAvatar } from './AccountAvatar'
import { Modal } from './Modal'
import { shortDateTime } from './project-ui'
import { Button } from './ui-kit/Button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Input } from './ui-kit/Input'
import { Combobox } from './ui-kit/Combobox'
import { Textarea } from './ui-kit/Textarea'
import { formatError, useWorkspaceAction } from './workspace-ui'
import './direct-messages.css'

type Peer = NonNullable<Snapshot['workspace']['directPeers']>[number]

export function DirectMessagePicker({ api, snapshot, peers, close, choose }: { api: AssistantApi; snapshot: Snapshot; peers: Peer[]; close: () => void; choose: (id: string) => void }) {
  const { t } = useUiLanguage()
  const [search, setSearch] = useState('')
  const members = new Map(snapshot.workspace.members.map(member => [member.id, member]))
  const visible = peers.filter(peer => !peer.retired && peer.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  return <Modal title={t('新建私信', 'New message')} onClose={close}>
    <div className="team-form"><Input type="search" data-initial-focus aria-label={t('搜索可联系的成员', 'Search available members')} placeholder={t('搜索成员', 'Search members')} value={search}
      onChange={event => setSearch(event.target.value)} /></div>
    <ul className="dm-picker-results" aria-label={t('可联系的成员', 'Available members')}>{visible.map(peer => <li key={peer.id}>
      <Button type="button" variant="ghost" size="sm" onClick={() => choose(peer.id)}><AccountAvatar api={api} snapshot={snapshot} person={members.get(peer.id) ?? peer} size={20} />{peer.name}</Button>
    </li>)}</ul>
    {!visible.length && <p className="team-muted">{search.trim() ? t('没有匹配的成员。', 'No matching members.') : t('当前没有可联系的成员。', 'No available members.')}</p>}
  </Modal>
}

export function DirectMessageDirectory({ api, snapshot, peers, threads, active, open, create }: {
  api: AssistantApi; snapshot: Snapshot; peers: Peer[]; threads: DirectThreadSummary[]; active?: string; open: (peerId: string) => void; create: () => void
}) {
  const { t } = useUiLanguage()
  const [showHidden, setShowHidden] = useState(false)
  const contacts = new Map(peers.map(peer => [peer.id, peer]))
  const members = new Map(snapshot.workspace.members.map(member => [member.id, member]))
  const visible = threads.flatMap(thread => {
    const peer = contacts.get(thread.otherId)
    return peer && (!thread.hidden || showHidden || thread.otherId === active) ? [{ thread, peer }] : []
  })
  return <section className="dm-directory" aria-label={t('私信', 'Direct messages')}>
    <div className="dm-directory-heading"><h3>{t('直接对话', 'Direct messages')}</h3><Button type="button" className="icon-button" title={t('新建私信', 'New message')}
      aria-label={t('新建私信', 'New message')} onClick={create}><PenLine size={15} aria-hidden="true" /></Button></div>
    {visible.length ? <ul className="conversation-list">{visible.map(({ thread, peer }) => <li key={thread.id}>
      <Button type="button" className={`history-button dm-directory-item${thread.otherId === active ? ' selected' : ''}`} onClick={() => open(thread.otherId)} title={thread.preview || peer.name}
        aria-current={thread.otherId === active ? 'page' : undefined}>
        <AccountAvatar api={api} snapshot={snapshot} person={members.get(peer.id) ?? peer} size={20} />
        <span><strong>{peer.name}</strong></span>
        {thread.pinned && <Pin size={13} aria-label={t('已置顶', 'Pinned')} />}
        {thread.unreadCount > 0 && <span className="team-count" aria-label={t(`${thread.unreadCount} 条未读消息`, `${thread.unreadCount} unread messages`)}>{thread.unreadCount}</span>}
      </Button>
    </li>)}</ul> : <p className="history-empty">{t('暂无私信', 'No direct messages')}</p>}
    {threads.some(thread => thread.hidden) && <Button type="button" className="sidebar-more" aria-pressed={showHidden}
      onClick={() => setShowHidden(!showHidden)}>{showHidden ? t('收起隐藏的私信', 'Hide hidden conversations') : t('显示隐藏的私信', 'Show hidden conversations')}</Button>}
  </section>
}

function mergePage(current: DirectPage | undefined, page: DirectPage): DirectPage {
  if (!current || current.threadId !== page.threadId || !current.messages.length) return page
  const first = page.messages[0], last = current.messages.at(-1)
  if (first && last && first.seq > last.seq + 1) return page
  const messages = new Map(current.messages.map(message => [message.seq, message]))
  for (const message of page.messages) messages.set(message.seq, message)
  const hasMore = first && first.seq <= current.messages[0].seq ? page.hasMore : current.hasMore
  return { ...page, messages: [...messages.values()].sort((a, b) => a.seq - b.seq), hasMore }
}

type MessagePaneProps = { api: AssistantApi; snapshot: Snapshot; actorId: string; sendKey: SendKey } & (
  { peer: Peer; thread?: DirectThreadSummary; closeHidden: () => void; channel?: undefined } |
  { channel: ChannelSummary; actions: ReactNode; channelAgentMentions?: { agents: Snapshot['agents']; start: (channelId: string, messageId: string, agentId: string) => Promise<string>; open: (id: string) => void }; peer?: undefined; thread?: undefined }
)

export function MessagePane(props: MessagePaneProps) {
  const { t } = useUiLanguage()
  const { api, snapshot, peer, thread, channel, actorId, sendKey } = props
  const kind = channel ? 'channel' : 'direct'
  const subject = channel ? t('频道', 'Channel') : t('私信', 'Direct message')
  const title = channel?.name ?? peer?.name
  const label = channel ? t(`频道 ${title}`, `Channel ${title}`) : t(`与${title}的私信`, `Direct message with ${title}`)
  const members = new Map(snapshot.workspace.members.map(member => [member.id, member]))
  const retired = peer?.retired === true
  const archived = channel?.archived === true || retired
  const [sentThread, setSentThread] = useState<string>()
  const [history, setHistory] = useState<DirectPage>()
  const [draft, setDraft] = useState('')
  const [older, setOlder] = useState(false)
  const [awayFromLatest, setAwayFromLatest] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [selectedAgent, setSelectedAgent] = useState('')
  const [review, setReview] = useState<{ body: string; agentId: string; agentName: string; channelId: string }>()
  const [mentionSending, setMentionSending] = useState(false)
  const [startingMessage, setStartingMessage] = useState<string>()
  const [mentionFeedback, setMentionFeedback] = useState('')
  const mentionLock = useRef(false)
  const currentChannel = useRef(channel?.id)
  const currentActor = useRef(actorId)
  currentChannel.current = channel?.id
  currentActor.current = actorId
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => { setDraft(''); setSelectedAgent(''); setReview(undefined); setMentionFeedback(''); request.current = undefined }, [channel?.id, actorId])
  const channelMentions = props.channel ? props.channelAgentMentions : undefined
  const mentionAgents = channelMentions?.agents.filter(agent => agent.authorization.canStart && !agent.authorization.archived &&
    agent.authorization.entryControls?.mention !== false && agent.runtime.runtimeId === 'codex' &&
    agent.authorization.machineBinding !== 'remote' && agent.authorization.machineBinding !== 'unbound' && !agent.authorization.remoteMachine) ?? []

  const scroll = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const request = useRef<{ id: string; body: string; signature: string } | undefined>(undefined)
  const offset = useRef<number | undefined>(undefined)
  const follow = useRef(true)
  const readThrough = useRef(0)
  const { pending, error, run } = useWorkspaceAction()
  const threadId = channel?.id ?? thread?.id ?? sentThread
  const latest = channel?.lastSeq ?? thread?.lastSeq
  const current = history?.threadId === threadId ? history : undefined
  const messages = current?.messages ?? []
  const lastSeq = messages.at(-1)?.seq ?? 0
  const lastSent = messages.findLast(message => message.authorId === actorId)?.seq
  const unread = channel?.unreadCount ?? thread?.unreadCount ?? 0

  useEffect(() => { composer.current?.focus() }, [])
  useEffect(() => {
    if (threadId === undefined) return
    let canceled = false
    setLoadError('')
    void api.workspaceCommand({ type: `${kind}.page`, id: threadId }).then(result => {
      if (canceled) return
      if (result.directPage?.threadId !== threadId) throw new Error(t(`无法读取${subject}。`, `Could not load ${subject}.`))
      const page = result.directPage
      setHistory(previous => mergePage(previous, page))
    }).catch(reason => { if (!canceled) setLoadError(formatError(reason)) })
    return () => { canceled = true }
  }, [api, kind, subject, threadId, latest, refresh])

  useLayoutEffect(() => {
    const container = scroll.current
    if (!container) return
    if (offset.current !== undefined) { container.scrollTop = container.scrollHeight - offset.current; offset.current = undefined }
    else if (follow.current) container.scrollTop = container.scrollHeight
  }, [current])

  function markRead() {
    if (!threadId || !unread || !lastSeq || !follow.current || readThrough.current >= lastSeq || document.visibilityState !== 'visible' || !document.hasFocus()) return
    const previous = readThrough.current
    readThrough.current = lastSeq
    void api.workspaceCommand({ type: `${kind}.markRead`, id: threadId, through: lastSeq }).catch(() => {
      if (readThrough.current === lastSeq) readThrough.current = previous
    })
  }

  useEffect(() => {
    markRead()
    window.addEventListener('focus', markRead)
    document.addEventListener('visibilitychange', markRead)
    return () => { window.removeEventListener('focus', markRead); document.removeEventListener('visibilitychange', markRead) }
  }, [api, kind, threadId, lastSeq, unread])

  function loadOlder() {
    const first = messages[0]
    if (!threadId || !first || !current?.hasMore || older) return
    setOlder(true); setLoadError('')
    void api.workspaceCommand({ type: `${kind}.page`, id: threadId, before: first.seq }).then(result => {
      if (result.directPage?.threadId !== threadId) throw new Error(t('无法读取更早的消息。', 'Could not load earlier messages.'))
      const page = result.directPage
      const container = scroll.current
      if (container) offset.current = container.scrollHeight - container.scrollTop
      setHistory(previous => mergePage(previous, page))
    }).catch(reason => setLoadError(formatError(reason))).finally(() => setOlder(false))
  }

  function revealLatest() {
    const container = scroll.current
    if (!container) return
    follow.current = true
    container.scrollTop = container.scrollHeight
    setAwayFromLatest(false)
    markRead()
  }

  function send() {
    const body = draft.trim()
    if (!body || pending || mentionSending || archived || (!channel && !peer)) return
    if (channel && selectedAgent) {
      if (mentionLock.current) { setMentionFeedback(t('已有 Agent 请求正在启动，请稍后再试。', 'An Agent request is already starting. Please wait.')); return }
      const agent = mentionAgents.find(item => item.id === selectedAgent)
      if (!agent) { setMentionFeedback(t('所选 Agent 已不可用，请重新选择。', 'The selected Agent is unavailable. Choose another.')); return }
      setReview({ body, agentId: agent.id, agentName: agent.name, channelId: channel.id }); return
    }
    const signature = JSON.stringify([channel?.id ?? peer?.id, body, null])
    if (request.current?.signature !== signature) request.current = { id: crypto.randomUUID(), body, signature }
    const { id } = request.current
    void run(async () => {
      const result = await api.workspaceCommand(channel ? { type: 'channel.send', id: channel.id, body, requestId: id }
        : { type: 'direct.send', recipientId: peer.id, body, requestId: id })
      if (!result.id) throw new Error(t('未收到消息发送确认。请重试。', 'Message was not confirmed. Please retry.'))
      request.current = undefined
      follow.current = true
      setSentThread(result.id); setDraft(''); setRefresh(value => value + 1)
      requestAnimationFrame(() => composer.current?.focus())
    })
  }

  async function startMention(channelId: string, messageId: string, agentId: string) {
    if (!channelMentions || mentionLock.current) return
    mentionLock.current = true; setStartingMessage(messageId); setMentionFeedback('')
    try {
      await channelMentions.start(channelId, messageId, agentId)
      if (mounted.current && currentChannel.current === channelId && currentActor.current === actorId) setRefresh(value => value + 1)
    } catch (reason) {
      if (mounted.current && currentChannel.current === channelId && currentActor.current === actorId) { setMentionFeedback(t(`消息已发送，Agent 尚未启动：${formatError(reason)}。可在消息中重试。`, `Message sent, but Agent did not start: ${formatError(reason)}. Retry from the message.`)); setRefresh(value => value + 1) }
    } finally { mentionLock.current = false; if (mounted.current) setStartingMessage(undefined) }
  }

  async function confirmMention() {
    if (!review || !channel || !channelMentions || pending || mentionSending || mentionLock.current || review.channelId !== channel.id) return
    if (!mentionAgents.some(agent => agent.id === review.agentId)) { setMentionFeedback(t('所选 Agent 已不可用，请重新选择。', 'The selected Agent is unavailable. Choose another.')); setReview(undefined); return }
    const { body, agentId, channelId } = review
    const signature = JSON.stringify([channelId, body, agentId])
    if (request.current?.signature !== signature) request.current = { id: crypto.randomUUID(), body, signature }
    mentionLock.current = true; setMentionSending(true); setMentionFeedback('')
    try {
      const result = await api.workspaceCommand({ type: 'channel.send', id: channelId, body, requestId: request.current.id, agentMention: { agentId } })
      if (!result.id || !result.channelMessageId) throw new Error(t('未收到消息确认，请重试。', 'Message was not confirmed. Please retry.'))
      request.current = undefined
      if (mounted.current && currentChannel.current === channelId && currentActor.current === actorId) { setDraft(''); setSelectedAgent(''); setReview(undefined); setRefresh(value => value + 1); follow.current = true }
      mentionLock.current = false
      if (mounted.current) setMentionSending(false)
      if (mounted.current && currentChannel.current === channelId && currentActor.current === actorId) await startMention(channelId, result.channelMessageId, agentId)
    } catch (reason) {
      if (mounted.current && currentChannel.current === channelId && currentActor.current === actorId) setMentionFeedback(t(`发送失败：${formatError(reason)}。请重试。`, `Could not send: ${formatError(reason)}. Please retry.`))
    } finally { mentionLock.current = false; if (mounted.current) setMentionSending(false) }
  }

  function changeVisibility(patch: { hidden?: boolean; pinned?: boolean }) {
    if (!threadId || pending) return
    void run(async () => {
      await api.workspaceCommand({ type: 'direct.setVisibility', id: threadId, ...patch })
      if (patch.hidden === true && !props.channel) props.closeHidden()
    })
  }

  return <section className="dm-page" aria-label={label}>
    <header className="dm-header">{peer ? <AccountAvatar api={api} snapshot={snapshot} person={members.get(peer.id) ?? peer} size={28} />
      : <Hash size={20} aria-hidden="true" />}<div className="dm-heading"><h1>{title}</h1>
      {channel && <p>{channel.description || t('私人频道', 'Private channel')}</p>}</div>
      {archived && <span className="team-tag">{retired ? t('账号已注销', 'Account deleted') : t('已归档', 'Archived')}</span>}
      {thread?.hidden && <span className="team-tag">{t('已隐藏', 'Hidden')}</span>}
      {props.channel ? props.actions : threadId && <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild><Button type="button" className="icon-button" aria-label={t('私信设置', 'Message settings')}><Ellipsis size={18} /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" aria-label={t('私信设置', 'Message settings')}>
          <DropdownMenuItem disabled={pending} onSelect={() => changeVisibility({ pinned: !thread?.pinned })}>{thread?.pinned ? t('取消置顶', 'Unpin') : t('置顶', 'Pin')}</DropdownMenuItem>
          <DropdownMenuItem disabled={pending} onSelect={() => changeVisibility({ hidden: !thread?.hidden })}>{thread?.hidden ? t('恢复显示', 'Show') : t('不显示', 'Hide')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>}
    </header>
    <div ref={scroll} className="dm-history" onScroll={event => {
      const container = event.currentTarget
      follow.current = container.scrollHeight - container.scrollTop - container.clientHeight < 72
      setAwayFromLatest(!follow.current)
      if (follow.current) markRead()
    }} tabIndex={0} aria-label={t(`${subject}历史`, `${subject} history`)}>
      <Button type="button" className="dm-earlier" size="sm" variant="outline" data-layout-hidden={!current?.hasMore || undefined}
        disabled={older || !current?.hasMore} onClick={loadOlder}>{older ? t('正在读取…', 'Loading…') : t('加载更早消息', 'Load earlier messages')}</Button>
      {loadError && <div className="dm-history-error"><p role="alert" className="team-error" data-feedback="error">{loadError}</p><Button type="button" variant="outline" size="sm" onClick={() => setRefresh(value => value + 1)}>{t('重试读取', 'Retry')}</Button></div>}
      {threadId && !loadError && !current && <LoadingSkeleton label={t(`正在读取${subject}…`, `Loading ${subject}…`)} />}
      {(!threadId || (channel && current && !messages.length)) && <p className="team-empty">{t('还没有消息。', 'No messages yet.')}</p>}
      {messages.length > 0 && <ol className="dm-messages" aria-label={t('消息', 'Messages')} aria-live="polite" aria-relevant="additions">{messages.map(message => {
        const own = message.authorId === actorId
        const author = channel && members.get(message.authorId)
        const canRetryMention = own && !archived && message.agentMention?.canStart &&
          mentionAgents.some(agent => agent.id === message.agentMention?.agentId)
        return <MessageRow key={message.id} message={message} own={own} author={channel ? author?.name ?? t('成员', 'Member') : undefined}
          authorAvatar={!own && author ? <AccountAvatar api={api} snapshot={snapshot} person={author} size={17} /> : undefined}
          receipt={!channel && !retired && lastSent === message.seq ? (thread?.peerReadThrough ?? 0) >= message.seq ? t('已读', 'Read') : t('未读', 'Unread') : undefined}
          starting={startingMessage === message.id} mention={channel ? message.agentMention : undefined}
          mentionBusy={!!startingMessage} openMention={own ? channelMentions?.open : undefined}
          retryMention={channel && canRetryMention ? agentId => void startMention(channel.id, message.id, agentId) : undefined} />
      })}</ol>}
    </div>
    <form className="dm-composer" onSubmit={event => { event.preventDefault(); send() }}>
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      {mentionFeedback && <p className="team-error" role="status" data-feedback="error">{mentionFeedback}</p>}
      {awayFromLatest && unread > 0 && <Button className="dm-jump" type="button" variant="outline" size="sm"
        onClick={revealLatest}>{t(`查看 ${unread} 条未读消息`, `View ${unread} unread messages`)}</Button>}
      {archived ? <p className="dm-archived team-muted">{retired ? t('此会话已转为历史记录。', 'This conversation is read-only history.') : t('已归档的频道仅供查看。', 'Archived channels are read-only.')}</p>
        : <div><Textarea ref={composer} aria-label={t(`${subject}消息`, `${subject} message`)} placeholder={channel ? t(`发消息到 #${title}…`, `Message #${title}…`) : t('写一条私信…', 'Write a message…')} rows={2}
          value={draft} disabled={pending} maxLength={8000}
        onChange={event => setDraft(event.target.value)} onKeyDown={event => {
          if (submitsMessage(event.nativeEvent, sendKey)) { event.preventDefault(); send() }
        }} />
        {channelMentions && <div className="dm-agent-picker"><Combobox label={t('提及 Agent', 'Mention Agent')} triggerLabel="@ Agent" value={selectedAgent}
          disabled={pending || mentionSending || !!startingMessage} searchPlaceholder={t('搜索 Agent', 'Search Agents')} emptyText={t('没有可用 Agent', 'No Agents available')}
          groups={[{ options: mentionAgents.map(agent => ({ value: agent.id, label: agent.name })) }]} onValueChange={setSelectedAgent} />
          {selectedAgent && <Button type="button" variant="ghost" size="sm" aria-label={t('移除 Agent 提及', 'Remove Agent mention')} disabled={mentionSending}
            onClick={() => setSelectedAgent('')}><X size={14} />{mentionAgents.find(agent => agent.id === selectedAgent)?.name ?? 'Agent'}</Button>}
        </div>}
        <Button type="submit" variant="primary" size="sm" aria-label={channel ? t('发送频道消息', 'Send channel message') : t('发送私信', 'Send message')}
          disabled={pending || mentionSending || !draft.trim()}><Send size={15} aria-hidden="true" />{t('发送', 'Send')}</Button>
      </div>}
    </form>
    {review && <Modal title={t('确认请求 Agent', 'Confirm Agent request')} onClose={() => { if (!mentionSending) setReview(undefined) }}><div className="team-form"><p>向 {review.agentName} 发送频道消息并请求处理。Agent 将以只读方式运行，只有你可以打开运行会话。</p><p className="dm-agent-review">{review.body}</p>{mentionFeedback && <p className="team-error" role="alert" data-feedback="error">{mentionFeedback}</p>}
      <div className="team-inline"><Button type="button" variant="outline" disabled={mentionSending} onClick={() => setReview(undefined)}>{t('取消', 'Cancel')}</Button><Button type="button" variant="primary" disabled={mentionSending} onClick={() => void confirmMention()}>{mentionSending ? t('正在发送…', 'Sending…') : t('确认发送并启动', 'Send and start')}</Button></div></div></Modal>}
  </section>
}

function MessageRow({ message, own, receipt, author, authorAvatar, mention, mentionBusy, starting, openMention, retryMention }: { message: DirectMessage; own: boolean; receipt?: string; author?: string; authorAvatar?: ReactNode; mention?: DirectMessage['agentMention']; mentionBusy: boolean; starting?: boolean; openMention?: (id: string) => void; retryMention?: (id: string) => void }) {
  const { t } = useUiLanguage()
  return <li className="dm-message" data-own={own || undefined}>
    {!own && author && <span className="dm-message-author">{authorAvatar}{author}</span>}
    <p>{message.body}</p>{mention && <div className="dm-agent-status"><span><AtSign size={12} aria-hidden="true" /> {mention.agentName}</span>{starting ? <span role="status" data-feedback="info">{t('正在启动…', 'Starting…')}</span> : mention.conversationId && openMention ? <Button type="button" variant="ghost" size="sm" onClick={() => openMention(mention.conversationId!)}>{t('打开 Agent 会话', 'Open Agent chat')}</Button> : mention.canStart && retryMention ? <Button type="button" variant="ghost" size="sm" disabled={mentionBusy} onClick={() => retryMention(mention.agentId)}>{t('重试启动 Agent', 'Retry Agent')}</Button> : null}</div>}<div><time dateTime={new Date(message.createdAt).toISOString()}>{shortDateTime.format(message.createdAt)}</time>{receipt && <span>{receipt}</span>}</div>
  </li>
}
