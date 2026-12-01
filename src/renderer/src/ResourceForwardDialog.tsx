import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { Button, ButtonArrow } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Input } from './ui-kit/Input'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { Select } from './ui-kit/Select'
import { Textarea } from './ui-kit/Textarea'
import { useId, useState } from 'react'
import type { FormEvent } from 'react'
import { Search } from './ui-kit/icons'
import type { ForwardResource } from '../../shared/inbox'
import { formatTaskDeepLink } from '../../shared/task-deep-link'
import { Modal } from './Modal'
import { useWorkspaceAction } from './workspace-ui'
import { useUiLanguage } from './ui-language'

function membersWithAccess(snapshot: Snapshot, resource: ForwardResource) {
  if (resource.kind === 'conversation') {
    const chat = snapshot.conversations.find(item => item.id === resource.id && !item.sharing.archived)
    if (!chat) return []
    const ids = new Set([chat.sharing.ownerId, ...chat.sharing.participants])
    const space = snapshot.workspace.spaces.find(item => item.id === chat.sharing.spaceId && !item.archived)
    const allowed = chat.sharing.spaceId ? space?.members ?? [] : snapshot.workspace.members
    return allowed.filter(member => ids.has(member.id))
  }
  const spaceId = resource.kind === 'document'
    ? snapshot.workspace.documents?.find(item => item.id === resource.id)?.spaceId
    : snapshot.workspace.project?.tasks.find(item => item.id === resource.id && !item.archived)?.spaceId
  return snapshot.workspace.spaces.find(item => item.id === spaceId && !item.archived)?.members ?? []
}

export function ResourceForwardDialog({ api, snapshot, resource, previewText, authorLabel, close, sent }: {
  api: AssistantApi; snapshot: Snapshot; resource: ForwardResource; previewText?: string; authorLabel?: string; close: () => void; sent?: () => void
}) {
  const { t } = useUiLanguage()
  const [search, setSearch] = useState('')
  const [selecting, setSelecting] = useState(false)
  const [selection, setSelection] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [copied, setCopied] = useState(false)
  const [copiedText, setCopiedText] = useState(false)
  const [shareVisibility, setShareVisibility] = useState<'organization' | 'link'>('organization')
  const [shareCode, setShareCode] = useState('')
  const [copiedShareCode, setCopiedShareCode] = useState(false)
  const { pending, error, run } = useWorkspaceAction()
  const selectionLabel = useId()
  const eligible = membersWithAccess(snapshot, resource).filter(item => item.id !== snapshot.account.current?.id)
  const visible = eligible.filter(item => item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  const recipients = selection.filter(id => eligible.some(item => item.id === id))
  const names = eligible.filter(member => recipients.includes(member.id)).map(member => member.name)
  const isMessage = resource.kind === 'conversation' && resource.turnId !== undefined
  const isPrompt = isMessage && resource.part === 'prompt'
  const sourceChat = resource.kind === 'conversation' ? snapshot.conversations.find(chat => chat.id === resource.id) : undefined
  const sourceTurn = isMessage ? sourceChat?.turns.find(turn => turn.id === resource.turnId) : undefined
  const messagePreview = isMessage
    ? (previewText?.trim() || (isPrompt ? sourceTurn?.prompt : sourceTurn?.reply)?.trim() || '')
    : undefined
  const title = isMessage
    ? (isPrompt ? t('分享消息', 'Share message') : t('分享回复', 'Share reply'))
    : {
        conversation: t('转发会话', 'Forward conversation'),
        task: t('转发任务', 'Forward task'),
        document: t('转发文档', 'Forward document'),
        'task-comment': t('分享评论', 'Share comment'),
      }[resource.kind]
  const canForward = isMessage
    ? snapshot.workspace.supportsConversationReplies === true && !!sourceChat && !sourceChat.sharing.archived &&
      (isPrompt ? !!sourceTurn?.prompt.trim() : sourceTurn?.state === 'completed' && !!sourceTurn.reply.trim())
    : resource.kind !== 'task-comment' || snapshot.workspace.supportsTaskCommentActions === true
  const canCreateSnapshot = isMessage && !!sourceChat && sourceChat.sharing.canManage && !sourceChat.builtInAssistantSpaceId &&
    sourceTurn?.state === 'completed'
  const server = snapshot.account.server
  const organizationId = snapshot.workspace.organizationId
  const link = resource.kind === 'task-comment' && organizationId
    ? formatTaskDeepLink({ taskId: resource.id, organizationId, commentId: resource.commentId }) : undefined
  const formattedShareText = isMessage && messagePreview
    ? [sourceChat?.title ? `${sourceChat.title}` : undefined, authorLabel ? `${authorLabel}:\n${messagePreview}` : messagePreview].filter(Boolean).join('\n\n')
    : ''
  const showForwardSection = canForward && (!isMessage || eligible.length > 0)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || !showForwardSection || !recipients.length) return
    void run(async () => {
      await api.workspaceCommand({ type: 'inbox.forward', resource, recipients, note })
      sent?.()
      close()
    })
  }

  return <Modal title={title} className="resource-forward-dialog" onClose={() => { if (!pending) close() }}>
    <form className="team-form" onSubmit={submit} onKeyDown={event => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
        event.preventDefault()
        event.currentTarget.requestSubmit()
      }
    }}>
      {link && <div className="team-form">
        <label>{t('评论链接', 'Comment link')}<Input data-initial-focus readOnly value={link} onFocus={event => event.target.select()} /></label>
        <div className="team-inline"><Button type="button" className="secondary-button" disabled={pending} onClick={() => void run(async () => {
          await api.copyText(link)
          setCopied(true)
        })}>{t('复制链接', 'Copy link')}</Button>{copied && <FeedbackNotice tone="success" message={t('已复制评论链接', 'Comment link copied')} />}</div>
      </div>}
      {isMessage && messagePreview && <div className="team-form">
        <blockquote className="conversation-reply-preview" aria-label={isPrompt ? t('消息预览', 'Message preview') : t('回复预览', 'Reply preview')}>{messagePreview}</blockquote>
        <div className="team-inline">
          <Button type="button" className="secondary-button" data-initial-focus={!showForwardSection && !link ? true : undefined} disabled={pending} onClick={() => void run(async () => {
            await api.copyText(formattedShareText)
            setCopiedText(true)
            sent?.()
          })}>{t('复制分享内容', 'Copy share text')}</Button>
          {copiedText && <FeedbackNotice tone="success" message={t('已复制分享内容', 'Share text copied')} />}
        </div>
      </div>}
      {canCreateSnapshot && sourceChat && sourceTurn && <div className="team-form">
        {shareCode ? <>
          <label>{shareVisibility === 'link' ? t('公开链接', 'Public link') : t('组织内分享码', 'Organization share code')}
            <Input readOnly value={shareCode} onFocus={event => event.currentTarget.select()} />
          </label>
          <div className="team-inline">
            <Button type="button" className="secondary-button" disabled={pending} onClick={() => void run(async () => {
              await api.copyText(shareCode)
              setCopiedShareCode(true)
              sent?.()
            })}>{copiedShareCode ? t('已复制', 'Copied') : t('复制分享码', 'Copy share code')}</Button>
          </div>
        </> : <>
          <label>{t('分享快照范围', 'Snapshot access')}<Select value={shareVisibility} onChange={event => setShareVisibility(event.target.value as typeof shareVisibility)}>
            <option value="organization">{t('仅组织成员', 'Organization members only')}</option>
            {server && <option value="link">{t('持有链接的任何人', 'Anyone with the link')}</option>}
          </Select></label>
          <div className="team-inline">
            <Button type="button" className="secondary-button" disabled={pending} onClick={() => void run(async () => {
              const result = await api.workspaceCommand({ type: 'chat.share', id: sourceChat.id, turnIds: [sourceTurn.id], visibility: shareVisibility })
              if (result.code) {
                setShareCode(shareVisibility === 'link' && server ? `${server}/share/${result.code}` : result.code)
                setCopiedShareCode(false)
              }
            })}>{shareVisibility === 'link' ? t('生成分享链接', 'Create share link') : t('生成分享码', 'Create share code')}</Button>
          </div>
        </>}
      </div>}
      {showForwardSection && <>
        <Popover open={selecting} onOpenChange={open => { setSelecting(open); if (!open) setSearch('') }}>
          <PopoverTrigger asChild><Button type="button" variant="outline" size="md" mode="input" placeholder={!names.length}
            data-initial-focus={!link || undefined} aria-label={t('选择成员', 'Choose members')}
            aria-describedby={names.length ? selectionLabel : undefined} disabled={pending} className="resource-recipients-trigger">
            <span id={selectionLabel}>{names.length ? names.join(t('、', ', ')) : t('选择成员', 'Choose members')}</span><ButtonArrow width={15} height={15} aria-hidden="true" />
          </Button></PopoverTrigger>
          <PopoverContent align="start" aria-label={t('接收成员', 'Recipients')} className="resource-recipients">
            <label className="resource-recipient-search"><Search size={15} aria-hidden="true" /><Input type="search" variant="sm" aria-label={t('搜索成员', 'Search members')} value={search}
              onChange={event => setSearch(event.target.value)} placeholder={t('按名称搜索', 'Search by name')} /></label>
            <div className="resource-recipient-options" role="group" aria-label={t(`接收成员 · 已选 ${recipients.length}`, `Recipients · ${recipients.length} selected`)}>
              {visible.map(member => <label className="team-checkbox" key={member.id}>
                <Checkbox checked={recipients.includes(member.id)} disabled={pending || (recipients.length >= 20 && !recipients.includes(member.id))}
                  onCheckedChange={checked => setSelection(current => checked === true ? [...new Set([...current, member.id])] : current.filter(id => id !== member.id))} />{member.name}
              </label>)}
              {!visible.length && <p className="team-muted" role="status">{eligible.length ? t('没有匹配的成员。', 'No matching members.') : t('没有可转发的成员。', 'No eligible recipients.')}</p>}
            </div>
          </PopoverContent>
        </Popover>
        <label>{t('留言', 'Message')}<Textarea placeholder={t('可选留言', 'Optional message')} value={note} maxLength={1000} rows={4} disabled={pending} onChange={event => setNote(event.target.value)} /></label>
        <p className="team-muted">{t('收件人可通过收件箱打开，资源访问权限沿用原设置。', 'Recipients can open this from their inbox using their existing access.')}</p>
      </>}
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="team-actions">
        <Button type="button" className="secondary-button" disabled={pending} onClick={close}>{showForwardSection ? t('取消', 'Cancel') : t('关闭', 'Close')}</Button>
        {showForwardSection && <Button type="submit" className="team-primary" aria-label={t('发送转发', 'Send to recipients')} aria-keyshortcuts="Control+Enter Meta+Enter" disabled={pending || !recipients.length}>{t('发送', 'Send')} <kbd>Ctrl+Enter</kbd></Button>}
      </div>
    </form>
  </Modal>
}
