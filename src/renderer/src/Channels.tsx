import type { AssistantApi } from '../../shared/application-api'
import type { Member } from '../../shared/workspace-access'
import { useUiLanguage } from './ui-language'
import { useRef, useState } from 'react'
import { Archive, Ellipsis, Hash, LogOut, Pencil, Plus, RotateCcw, UsersRound } from './ui-kit/icons'
import type { ChannelSummary } from '../../shared/workspace'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Input } from './ui-kit/Input'
import { Textarea } from './ui-kit/Textarea'
import { useWorkspaceAction } from './workspace-ui'
import './channels.css'

export function ChannelDirectory({ channels, active, open, create }: {
  channels: ChannelSummary[]; active?: string; open: (id: string) => void; create?: () => void
}) {
  const { t } = useUiLanguage()
  const [showArchived, setShowArchived] = useState(false)
  const visible = channels.filter(channel => !channel.archived || showArchived || channel.id === active)
  return <section className="dm-directory channel-directory" aria-label={t('频道列表', 'Channels')}>
    <div className="dm-directory-heading"><h3>{t('频道', 'Channels')}</h3>
      {create && <Button type="button" variant="ghost" size="sm" mode="icon" title={t('新建频道', 'New channel')} aria-label={t('新建频道', 'New channel')} onClick={create}>
        <Plus size={16} aria-hidden="true" />
      </Button>}
    </div>
    {visible.length ? <ul className="conversation-list">{visible.map(channel => <li key={channel.id}>
      <Button type="button" className={`history-button dm-directory-item${channel.id === active ? ' selected' : ''}`}
        aria-current={channel.id === active ? 'page' : undefined} onClick={() => open(channel.id)}>
        <Hash size={15} aria-hidden="true" />
        <span><strong>{channel.name}</strong>{(channel.archived || channel.preview) &&
          <small>{channel.archived ? t('已归档', 'Archived') : channel.preview}</small>}</span>
        {channel.unreadCount > 0 && <span className="team-count" aria-label={t(`${channel.unreadCount} 条未读消息`, `${channel.unreadCount} unread messages`)}>{channel.unreadCount}</span>}
      </Button>
    </li>)}</ul> : <p className="history-empty">{t('暂无频道', 'No channels')}</p>}
    {channels.some(channel => channel.archived) && <Button type="button" className="sidebar-more" aria-pressed={showArchived}
      onClick={() => setShowArchived(value => !value)}>{showArchived ? t('隐藏已归档频道', 'Hide archived channels') : t('显示已归档频道', 'Show archived channels')}</Button>}
  </section>
}

export function ChannelEditor({ channel, members, actorId, api, close, saved }: {
  channel?: ChannelSummary; members: Member[]; actorId: string; api: AssistantApi; close: () => void; saved: (id: string) => void
}) {
  const { t } = useUiLanguage()
  const [name, setName] = useState(channel?.name ?? '')
  const [description, setDescription] = useState(channel?.description ?? '')
  const [revision] = useState(channel?.revision)
  const [selected, setSelected] = useState(() => new Set(channel?.memberIds.filter(id => id !== actorId)))
  const [search, setSearch] = useState('')
  const createRequest = useRef<{ id: string; payload: string } | undefined>(undefined)
  const { run, pending, error } = useWorkspaceAction()
  const eligible = members.filter(member => member.role !== 'guest' && member.id !== actorId)
  const eligibleIds = new Set(eligible.map(member => member.id))
  const memberIds = [actorId, ...[...selected].filter(id => eligibleIds.has(id))]
  const query = search.trim().toLocaleLowerCase()
  const visible = eligible.filter(member => `${member.name} ${member.email ?? ''}`.toLocaleLowerCase().includes(query))
  const stale = channel && (channel.revision !== revision || channel.archived)
  const title = channel ? t('编辑频道', 'Edit channel') : t('新建频道', 'New channel')
  const blocked = pending || !name.trim() || (!channel && memberIds.length < 2) || !!stale

  function select(id: string, checked: boolean) {
    setSelected(previous => {
      const next = new Set(previous)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  return <Modal title={title} className="channel-dialog" onClose={() => { if (!pending) close() }}>
    <form className="team-form" onSubmit={event => {
      event.preventDefault()
      if (blocked) return
      void run(async () => {
        const fields = { name: name.trim(), description: description.trim(), memberIds }
        const payload = JSON.stringify([fields.name, fields.description, [...memberIds].sort()])
        if (!channel && createRequest.current?.payload !== payload) createRequest.current = { id: crypto.randomUUID(), payload }
        const result = await api.workspaceCommand(channel && revision !== undefined
          ? { type: 'channel.update', id: channel.id, ifRevision: revision, ...fields }
          : { type: 'channel.create', requestId: createRequest.current?.id, ...fields })
        if (!result.id) throw new Error(t('未收到频道保存确认。请重试。', 'Channel save was not confirmed. Please retry.'))
        saved(result.id)
      })
    }}>
      <label>{t('频道名称', 'Channel name')}<Input data-initial-focus required maxLength={80} value={name} disabled={pending}
        onChange={event => setName(event.target.value)} /></label>
      <label>{t('频道简介', 'Channel description')}<Textarea rows={2} maxLength={240} value={description} disabled={pending}
        onChange={event => setDescription(event.target.value)} /></label>
      <fieldset className="channel-member-field">
        <legend>{t('频道成员', 'Channel members')} <span>{memberIds.length}/100</span></legend>
        <p className="team-muted">{channel ? t('频道创建者始终保留在成员列表中。', 'The channel creator always remains a member.') : t('邀请至少一位组织成员。只有频道成员可以查看和发送消息。', 'Invite at least one organization member. Only channel members can read and send messages.')}</p>
        <Input type="search" aria-label={t('搜索成员', 'Search members')} placeholder={t('搜索成员', 'Search members')} value={search} onChange={event => setSearch(event.target.value)} />
        <ul className="channel-member-list">
          {visible.map(member => <li key={member.id}><label className="team-checkbox">
            <Checkbox checked={selected.has(member.id)} disabled={pending || (memberIds.length >= 100 && !selected.has(member.id))}
              onCheckedChange={checked => select(member.id, checked === true)} />
            <span>{member.name}{member.email && <small>{member.email}</small>}</span>
          </label></li>)}
          {!visible.length && <li className="team-muted">{query ? t('没有匹配的成员。', 'No matching members.') : t('暂无其他可邀请的组织成员。', 'No other organization members to invite.')}</li>}
        </ul>
      </fieldset>
      {stale && <p className="team-error" role="alert" data-feedback="error">{t('频道已更新，请关闭后重新打开编辑。', 'The channel changed. Close and reopen the editor.')}</p>}
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="team-actions">
        <Button type="button" variant="outline" disabled={pending} onClick={close}>{t('取消', 'Cancel')}</Button>
        <Button type="submit" variant="primary" disabled={blocked}>{channel ? t('保存频道', 'Save channel') : t('创建频道', 'Create channel')}</Button>
      </div>
    </form>
  </Modal>
}

export function ChannelControls({ channel, members, actorId, api, left }: {
  channel: ChannelSummary; members: Member[]; actorId: string; api: AssistantApi; left: () => void
}) {
  const { t } = useUiLanguage()
  const [dialog, setDialog] = useState<'people' | 'edit' | 'archive' | 'leave'>()
  const menuTrigger = useRef<HTMLButtonElement>(null)
  const membersTrigger = useRef<HTMLButtonElement>(null)
  const menuOpensDialog = useRef(false)
  const { run, pending, error } = useWorkspaceAction()
  const owner = actorId === channel.ownerId
  const names = new Map(members.map(member => [member.id, member.name]))
  const close = () => {
    const trigger = dialog === 'people' ? membersTrigger.current : menuTrigger.current
    setDialog(undefined)
    requestAnimationFrame(() => { if (trigger?.isConnected) trigger.focus() })
  }

  function showDialog(next: 'edit' | 'archive' | 'leave') {
    menuOpensDialog.current = true
    setDialog(next)
  }

  function change(command: 'archive' | 'leave') {
    void run(async () => {
      if (command === 'leave') {
        await api.workspaceCommand({ type: 'channel.leave', id: channel.id })
        left()
      } else {
        await api.workspaceCommand({ type: 'channel.archive', id: channel.id, archived: !channel.archived, ifRevision: channel.revision })
      }
      close()
    })
  }

  return <div className="channel-controls">
    <Button ref={membersTrigger} type="button" variant="ghost" size="sm" aria-label={t('频道成员', 'Channel members')} onClick={() => setDialog('people')}>
      <UsersRound size={15} aria-hidden="true" />{channel.memberIds.length}
    </Button>
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild><Button ref={menuTrigger} type="button" variant="ghost" size="sm" mode="icon" aria-label={t('频道设置', 'Channel settings')}>
        <Ellipsis size={18} aria-hidden="true" />
      </Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={t('频道设置', 'Channel settings')} onCloseAutoFocus={event => {
        if (menuOpensDialog.current) {
          event.preventDefault()
          menuOpensDialog.current = false
        }
      }}>
        {owner && !channel.archived && <DropdownMenuItem onSelect={() => showDialog('edit')}><Pencil size={15} aria-hidden="true" />{t('编辑频道', 'Edit channel')}</DropdownMenuItem>}
        {owner && (channel.archived
          ? <DropdownMenuItem disabled={pending} onSelect={() => change('archive')}><RotateCcw size={15} aria-hidden="true" />{t('恢复频道', 'Restore channel')}</DropdownMenuItem>
          : <DropdownMenuItem onSelect={() => showDialog('archive')}><Archive size={15} aria-hidden="true" />{t('归档频道', 'Archive channel')}</DropdownMenuItem>)}
        {!owner && <DropdownMenuItem onSelect={() => showDialog('leave')}><LogOut size={15} aria-hidden="true" />{t('退出频道', 'Leave channel')}</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
    {!dialog && error && <p className="team-inline-error channel-control-error" role="alert" data-feedback="error">{error}</p>}
    {dialog === 'people' && <Modal title={t('频道成员', 'Channel members')} className="channel-dialog" onClose={close}>
      <ul className="channel-member-list channel-member-roster">{channel.memberIds.map(id =>
        <li key={id}><span>{names.get(id) ?? t('组织成员', 'Organization member')}</span>{id === channel.ownerId && <small className="team-muted">{t('创建者', 'Creator')}</small>}</li>)}</ul>
    </Modal>}
    {dialog === 'edit' && <ChannelEditor channel={channel} members={members} actorId={actorId} api={api} close={close} saved={close} />}
    {(dialog === 'archive' || dialog === 'leave') && <Modal title={dialog === 'archive' ? t('归档频道', 'Archive channel') : t('退出频道', 'Leave channel')}
      onClose={() => { if (!pending) close() }}>
      <p>{dialog === 'archive'
        ? t(`归档「${channel.name}」后，成员可以查看历史消息。恢复频道后可继续发送。`, `Members can read the history of ${channel.name} after archiving. Restore it to send messages again.`)
        : t(`退出「${channel.name}」后，你将无法访问频道及其消息。`, `After leaving ${channel.name}, you will no longer have access to the channel or its messages.`)}</p>
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="team-actions">
        <Button type="button" variant="outline" data-initial-focus disabled={pending} onClick={close}>{t('取消', 'Cancel')}</Button>
        <Button type="button" variant="primary" disabled={pending} onClick={() => change(dialog)}>{dialog === 'archive' ? t('归档频道', 'Archive channel') : t('退出频道', 'Leave channel')}</Button>
      </div>
    </Modal>}
  </div>
}
