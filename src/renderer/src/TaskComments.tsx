import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { CheckCircle2, Copy, FilePlus2, MessageSquare, MoreHorizontal, Pencil, Share2, SmilePlus, Trash2, Paperclip, Download, X } from './ui-kit/icons'
import { AccountAvatar } from './AccountAvatar'
import { maxTaskCommentAttachments, taskCommentReactions } from '../../shared/project'
import type { ProjectTask, TaskComment, TaskCommentReactionEmoji, TaskCommentAttachment } from '../../shared/project'
import { submitsMessage } from '../../shared/shortcuts'
import type { SendKey } from '../../shared/shortcuts'
import type { ProjectMutation } from './project-ui'
import { shortDateTime, taskAgentIdentity } from './project-ui'
import { MarkdownEditor, MarkdownPreview } from './MarkdownEditor'
import { QuickReplies } from './QuickReplies'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Select } from './ui-kit/Select'
import { Attachment, AttachmentAction, AttachmentActions, AttachmentContent, AttachmentDescription, AttachmentMedia, AttachmentTitle } from './ui-kit/Attachment'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { useUiLanguage } from './ui-language'
import './task-comments.css'

const englishReactions: Record<TaskCommentReactionEmoji, string> = {
  '👍': 'Like', '❤️': 'Love', '🎉': 'Celebrate', '👀': 'Watching', '🙌': 'Support', '😊': 'Smile',
}
const englishCommentDate = new Intl.DateTimeFormat('en', {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
})

function focusCommentEditor(form: HTMLFormElement | null) {
  form?.querySelector<HTMLElement>('.markdown-editor textarea, .markdown-visual-editor [contenteditable="true"]')?.focus()
}

export interface TaskCommentsProps {
  api: AssistantApi
  task: ProjectTask
  account: Snapshot['account']
  snapshot: Snapshot
  openChat?: (id: string) => void
  actorId?: string
  writable: boolean
  canModerate: boolean
  supportsCommentActions: boolean
  supportsReactions: boolean
  supportsAttachments: boolean
  canDownloadAttachments: boolean
  pending: boolean
  mutate: ProjectMutation
  error?: string
  initialCommentId?: string
  focusComment?: { id: string }
  sendKey?: SendKey
  onShare: (comment: TaskComment) => void
  onCreate: (comment: TaskComment, asChild: boolean) => void
}

export function TaskComments({ api, task, account, snapshot, openChat, actorId, writable, canModerate, supportsCommentActions, supportsReactions, supportsAttachments, canDownloadAttachments, pending, mutate, error, initialCommentId, focusComment, sendKey = 'enter', onShare, onCreate }: TaskCommentsProps) {
  const { language, t } = useUiLanguage()
  const dateFormat = language === 'en' ? englishCommentDate : shortDateTime
  const reactionLabel = (emoji: TaskCommentReactionEmoji) => t(taskCommentReactions[emoji], englishReactions[emoji])
  const [body, setBody] = useState('')
  const [mentionSelection, setMentionSelection] = useState<Record<string, string>>({})
  const [mentionReview, setMentionReview] = useState<{ key: string; parentId?: string; body: string; agentId: string; agentName: string; attachmentIds: string[] }>()
  const [mentionBusy, setMentionBusy] = useState(false)
  const mentionRequest = useRef<{ signature: string; id: string } | undefined>(undefined)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const authors = new Map(snapshot.workspace.members.map(member => [member.id, member]))
  const mentionAgents = snapshot.workspace.supportsAgentMentions ? snapshot.agents.filter(agent => agent.authorization.spaceId === task.spaceId && agent.authorization.canStart && !agent.authorization.archived && agent.authorization.entryControls?.mention !== false) : []

  const [replyTo, setReplyTo] = useState<string>()
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const [menu, setMenu] = useState('')
  const [reactionMenu, setReactionMenu] = useState('')
  const [files, setFiles] = useState<Record<string, TaskCommentAttachment[]>>({})
  const [fileBusy, setFileBusy] = useState<string>()
  const [resolveDrafts, setResolveDrafts] = useState<Record<string, string>>({})
  const [edit, setEdit] = useState<{ comment: TaskComment; body: string }>()
  const [remove, setRemove] = useState<TaskComment>()
  const [resolving, setResolving] = useState<{ comment: TaskComment; body: string }>()
  const [topicId, setTopicId] = useState<string>()
  const [restoreTopic, setRestoreTopic] = useState<{ id: string; afterReopen?: boolean }>()
  const [feedback, setFeedback] = useState('')
  const [failure, setFailure] = useState('')
  const commentNodes = useRef(new Map<string, HTMLElement>())
  const summaryNodes = useRef(new Map<string, HTMLButtonElement>())
  const commentComposer = useRef<HTMLFormElement>(null)
  const replyComposer = useRef<HTMLFormElement>(null)
  const transferred = useRef(false)
  const focusedComment = useRef<{ id: string; request?: { id: string } }>(undefined)
  const targetCommentId = focusComment?.id ?? initialCommentId
  const currentTaskId = useRef(task.id)
  currentTaskId.current = task.id
  useEffect(() => {
    focusedComment.current = undefined
    setBody(''); setMentionSelection({}); setMentionReview(undefined); mentionRequest.current = undefined; setReplyTo(undefined); setReplyDrafts({}); setFiles({}); setResolveDrafts({}); setEdit(undefined); setRemove(undefined); setResolving(undefined); setTopicId(undefined); setRestoreTopic(undefined)
  }, [task.id])
  useEffect(() => {
    if (!targetCommentId || (focusedComment.current?.id === targetCommentId && focusedComment.current.request === focusComment)) return
    const comment = task.comments.find(item => item.id === targetCommentId)
    const root = comment && (comment.parentId ? task.comments.find(item => item.id === comment.parentId) : comment)
    if (root?.resolved && topicId !== root.id) { setTopicId(root.id); return }
    const node = commentNodes.current.get(targetCommentId)
    if (!node) return
    const frame = requestAnimationFrame(() => { node.scrollIntoView({ block: 'center', behavior: 'auto' }); node.focus({ preventScroll: true }); focusedComment.current = { id: targetCommentId, request: focusComment } })
    return () => cancelAnimationFrame(frame)
  }, [focusComment, targetCommentId, task.comments, topicId])
  useEffect(() => {
    if (!restoreTopic || topicId) return
    const root = task.comments.find(item => item.id === restoreTopic.id)
    if (restoreTopic.afterReopen && root?.resolved) return
    const frame = requestAnimationFrame(() => {
      const node = summaryNodes.current.get(restoreTopic.id) ?? commentNodes.current.get(restoreTopic.id)
      node?.focus({ preventScroll: true })
      setRestoreTopic(undefined)
    })
    return () => cancelAnimationFrame(frame)
  }, [restoreTopic, topicId, task.comments])
  function closeTopic(id: string, afterReopen = false) {
    setTopicId(undefined)
    setRestoreTopic({ id, afterReopen })
  }
  function focusComposer(parentId: string) {
    setReplyTo(parentId)
    requestAnimationFrame(() => focusCommentEditor(replyComposer.current))
  }
  const fileList = (key: string) => files[key] ?? []
  function clearFiles(key: string) { setFiles(current => { const next = { ...current }; delete next[key]; return next }) }
  async function chooseFiles(key: string) {
    if (pending || fileBusy || fileList(key).length >= maxTaskCommentAttachments) return
    setFileBusy(key); setFailure('')
    try {
      const result = await api.chooseTaskCommentAttachments(task.id, maxTaskCommentAttachments - fileList(key).length)
      if (currentTaskId.current !== task.id) {
        await Promise.allSettled(result.attachments.map(file => api.workspaceCommand({ type: 'task.discardCommentAttachment', id: task.id, attachmentId: file.id })))
        return
      }
      setFiles(current => ({ ...current, [key]: [...(current[key] ?? []), ...result.attachments] }))
      if (result.errors.length) setFailure(t(`部分附件未添加：${result.errors.join('；')}。请重试或选择其他文件。`,
        `Some attachments could not be added. Try again or choose other files. ${result.errors.join(' · ')}`))
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason)
      setFailure(t(`添加附件失败：${message}。请重试。`, `Could not add attachments. Try again. ${message}`))
    }
    finally { setFileBusy(undefined) }
  }
  async function discardFile(key: string, file: TaskCommentAttachment) {
    if (fileBusy || pending) return
    setFileBusy(key); setFailure('')
    try { await api.workspaceCommand({ type: 'task.discardCommentAttachment', id: task.id, attachmentId: file.id }); setFiles(current => ({ ...current, [key]: (current[key] ?? []).filter(item => item.id !== file.id) })) }
    catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason)
      setFailure(t(`移除附件失败：${message}。请重试。`, `Could not remove the attachment. Try again. ${message}`))
    }
    finally { setFileBusy(undefined) }
  }
  function attachmentDraft(key: string) {
    if (!supportsAttachments) return null
    return <div className="task-comment-attachments"><Button type="button" variant="ghost" className="task-comment-attach" disabled={pending || !!fileBusy || fileList(key).length >= maxTaskCommentAttachments} onClick={() => void chooseFiles(key)}><Paperclip size={15} />{t('添加附件', 'Add attachment')}</Button>
      {fileList(key).map(file => <Attachment className="task-comment-file" key={file.id}><AttachmentMedia><Paperclip size={14} aria-hidden="true"/></AttachmentMedia><AttachmentContent><AttachmentTitle title={file.name}>{file.name}</AttachmentTitle></AttachmentContent><AttachmentActions><AttachmentAction aria-label={t(`移除附件 ${file.name}`, `Remove attachment ${file.name}`)} disabled={pending || !!fileBusy} onClick={() => void discardFile(key, file)}><X size={14}/></AttachmentAction></AttachmentActions></Attachment>)}
      {fileBusy === key && <span role="status" data-feedback="warning">{t('正在处理附件…', 'Processing attachments…')}</span>}
    </div>
  }
  async function downloadFile(comment: TaskComment, file: TaskCommentAttachment) {
    setFailure('')
    try { await api.downloadTaskCommentAttachment(task.id, comment.id, file.id) }
    catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason)
      setFailure(t(`下载 ${file.name} 失败：${message}。请重试。`, `Could not download ${file.name}. Try again. ${message}`))
    }
  }
  function mentionPicker(key: string) {
    if (!snapshot.workspace.supportsAgentMentions) return null
    const selected = mentionSelection[key] ?? ''
    return <label className="task-comment-mention-picker">{t('请求 Agent（选填）', 'Request an agent (optional)')}<Select
      aria-label={key === 'root' ? t('评论提及 Agent', 'Request an agent in the comment') : t('回复提及 Agent', 'Request an agent in the reply')} value={selected}
      disabled={mentionBusy} onChange={event => setMentionSelection(current => ({ ...current, [key]: event.target.value }))}>
      <option value="">{t('不请求 Agent', 'No agent request')}</option>{mentionAgents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
    </Select></label>
  }
  function reviewMention(key: string, body: string, parentId?: string) {
    if (!body.trim()) { setFailure(t('请为 Agent 写明评论请求。', 'Write a comment describing what the agent should do.')); return }
    const agent = mentionAgents.find(item => item.id === mentionSelection[key])
    if (!agent) { setFailure(t('所选 Agent 已不可用，请重新选择。', 'The selected agent is unavailable. Choose another agent.')); return }
    setFailure('')
    setMentionReview({ key, parentId, body, agentId: agent.id, agentName: agent.name, attachmentIds: supportsAttachments ? fileList(key).map(file => file.id) : [] })
  }
  async function startMention(id: string, agentId: string, taskId: string) {
    if (mentionBusy) return
    setMentionBusy(true); setFailure('')
    try {
      const conversationId = await api.send({ conversationId: null, agentId, taskId, agentMentionId: id, requestId: id,
        prompt: '处理任务评论中的 Agent 提及', attachmentIds: [] })
      if (mounted.current && currentTaskId.current === taskId) { setFeedback(t('Agent 请求已启动。', 'Agent run started.')); openChat?.(conversationId) }
    } catch (reason) {
      if (mounted.current && currentTaskId.current === taskId) {
        const message = reason instanceof Error ? reason.message : String(reason)
        setFailure(t(`评论已发布，Agent 尚未启动：${message}。可在评论中重试。`,
          `Comment posted. The agent could not start. Retry from the comment. ${message}`))
      }
    } finally { if (mounted.current) setMentionBusy(false) }
  }
  async function commitMention() {
    const review = mentionReview
    if (!review || mentionBusy || pending || currentTaskId.current !== task.id) return
    const taskId = task.id
    const signature = JSON.stringify([taskId, review.parentId, review.body, review.agentId, review.attachmentIds])
    if (mentionRequest.current?.signature !== signature) mentionRequest.current = { signature, id: crypto.randomUUID() }
    setMentionBusy(true); setFailure('')
    try {
      const result = await api.workspaceCommand({ type: 'task.comment', id: taskId, body: review.body, parentId: review.parentId,
        attachmentIds: review.attachmentIds, agentMention: { agentId: review.agentId, requestId: mentionRequest.current.id } })
      if (!result.agentMentionId) throw new Error(t('没有收到 Agent 请求确认，请重试。', 'The agent request was not confirmed. Try again.'))
      mentionRequest.current = undefined
      if (!mounted.current || currentTaskId.current !== taskId) return
      if (review.key === 'root') setBody('')
      else { setReplyDrafts(current => { const next = { ...current }; delete next[review.parentId!]; return next }); setReplyTo(undefined) }
      clearFiles(review.key)
      setMentionSelection(current => ({ ...current, [review.key]: '' }))
      setMentionReview(undefined)
      setMentionBusy(false)
      await startMention(result.agentMentionId, review.agentId, taskId)
    } catch (reason) {
      if (mounted.current && currentTaskId.current === taskId) {
        const message = reason instanceof Error ? reason.message : String(reason)
        setFailure(t(`发布失败：${message}。请重试。`, `Could not post the comment. Try again. ${message}`))
      }
    } finally { if (mounted.current) setMentionBusy(false) }
  }
  function submitComment(event: FormEvent) {
    event.preventDefault()
    if (!writable || pending || fileBusy || (!body.trim() && !fileList('root').length)) return
    if (mentionSelection.root) { reviewMention('root', body); return }
    mutate({ type: 'task.comment', id: task.id, body, ...(supportsAttachments ? { attachmentIds: fileList('root').map(file => file.id) } : {}) }, () => { setBody(''); clearFiles('root') })
  }
  function submitReply(event: FormEvent, root: TaskComment) {
    event.preventDefault()
    const reply = replyDrafts[root.id] ?? ''
    if (!writable || pending || fileBusy || (!reply.trim() && !fileList(`reply:${root.id}`).length) || root.deletedAt || root.resolved) return
    if (mentionSelection[`reply:${root.id}`]) { reviewMention(`reply:${root.id}`, reply, root.id); return }
    mutate({ type: 'task.comment', id: task.id, body: reply, parentId: root.id, ...(supportsAttachments ? { attachmentIds: fileList(`reply:${root.id}`).map(file => file.id) } : {}) }, () => {
      clearFiles(`reply:${root.id}`)
      setReplyDrafts(drafts => { const next = { ...drafts }; delete next[root.id]; return next })
      setReplyTo(undefined)
    })
  }
  function handleShortcut(event: React.KeyboardEvent<HTMLFormElement>) {
    if (!(event.target instanceof HTMLElement) || !event.target.closest('.markdown-editor textarea, .markdown-visual-editor [contenteditable="true"]') || !submitsMessage(event.nativeEvent, sendKey)) return
    event.preventDefault(); event.stopPropagation(); event.currentTarget.requestSubmit()
  }
  async function copy(comment: TaskComment, asPrompt: boolean) {
    setFailure(''); setFeedback('')
    const content = comment.body.trim() ? comment.body : (comment.attachments ?? []).map(file => t(`附件：${file.name}`, `Attachment: ${file.name}`)).join('\n')
    const context = t(`任务：${task.key} · ${task.title}\n评论（${comment.authorName}）：`, `Task: ${task.key} · ${task.title}\nComment by ${comment.authorName}:`)
    try { await api.copyText(asPrompt ? `${context}\n${content}` : content); setFeedback(asPrompt ? t('已复制为 Prompt。', 'Copied as a prompt.') : t('已复制评论。', 'Comment copied.')) }
    catch { setFailure(t('无法复制评论，请重试。', 'Could not copy the comment. Try again.')) }
  }
  const roots = task.comments.filter(comment => !comment.parentId)
  const topic = topicId ? roots.find(comment => comment.id === topicId) : undefined
  function renderComment(comment: TaskComment, root: TaskComment, isReply: boolean) {
    const deleted = !!comment.deletedAt
    const author = authors.get(comment.authorId)
    const commentActionsLabel = t(`${comment.authorName}的评论操作`, `Actions for ${comment.authorName}’s comment`)
    const replies = isReply ? [] : task.comments.filter(reply => reply.parentId === comment.id)
    const mayEdit = writable && supportsCommentActions && !deleted && !!actorId && comment.authorId === actorId
    const mayDelete = writable && supportsCommentActions && !deleted && !!actorId && (comment.authorId === actorId || canModerate)
    return <article key={comment.id} className={`task-comment${isReply ? ' task-comment-reply' : ''}${targetCommentId === comment.id ? ' task-comment-target' : ''}`}
      tabIndex={-1} ref={node => { if (node) commentNodes.current.set(comment.id, node); else commentNodes.current.delete(comment.id) }} aria-label={t(`${comment.authorName}的评论`, `Comment by ${comment.authorName}`)}>
      <header className="task-comment-header">{author && <AccountAvatar api={api} snapshot={snapshot} person={author} size={20} />}<strong>{comment.authorName}</strong><time dateTime={new Date(comment.createdAt).toISOString()}>{dateFormat.format(comment.createdAt)}</time>
        {comment.editedAt && !deleted && <small>{t('已编辑', 'Edited')}</small>}{!isReply && root.resolved && <span className="team-tag">{t('已解决', 'Resolved')}</span>}
        {!deleted && <DropdownMenu modal={false} open={menu === comment.id} onOpenChange={open => setMenu(open ? comment.id : '')}>
          <DropdownMenuTrigger asChild><Button type="button" className="icon-button" aria-label={commentActionsLabel} disabled={pending}><MoreHorizontal size={16} /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" aria-label={commentActionsLabel} onCloseAutoFocus={event => { if (transferred.current) event.preventDefault(); transferred.current = false }}>
            {mayEdit && <DropdownMenuItem onSelect={() => { transferred.current = true; setEdit({ comment, body: comment.body }) }}><Pencil size={15} />{t('编辑', 'Edit')}</DropdownMenuItem>}
            {!isReply && writable && supportsCommentActions && !root.resolved && <DropdownMenuItem onSelect={() => { transferred.current = true; setResolving({ comment: root, body: resolveDrafts[root.id] ?? '' }) }}><CheckCircle2 size={15} />{t('附带评论并解决话题', 'Resolve with a comment')}</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => void copy(comment, false)}><Copy size={15} />{t('复制', 'Copy')}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void copy(comment, true)}><Copy size={15} />{t('复制为 Prompt', 'Copy as prompt')}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => { transferred.current = true; onShare(comment) }}><Share2 size={15} />{t('分享', 'Share')}</DropdownMenuItem>
            {writable && <><DropdownMenuItem onSelect={() => { transferred.current = true; onCreate(comment, false) }}><FilePlus2 size={15} />{t('从评论创建任务', 'Create task from comment')}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => { transferred.current = true; onCreate(comment, true) }}><FilePlus2 size={15} />{t('从评论创建子任务', 'Create subtask from comment')}</DropdownMenuItem></>}
            {mayDelete && <><DropdownMenuSeparator /><DropdownMenuItem className="task-comment-danger" onSelect={() => { transferred.current = true; setRemove(comment) }}><Trash2 size={15} />{t('删除', 'Delete')}</DropdownMenuItem></>}
          </DropdownMenuContent>
        </DropdownMenu>}
      </header>
      {deleted ? <p className="task-comment-tombstone">{t('此评论已删除', 'This comment was deleted')}</p> : comment.body.trim() &&
        <div className="markdown task-comment-body"><MarkdownPreview value={comment.body} openLink={url => { void api.openLink(url).catch(() => setFailure(t('无法打开链接。', 'Could not open the link.'))) }} /></div>}
      {!deleted && snapshot.workspace.agentMentions?.filter(item => item.taskId === task.id && item.commentId === comment.id).map(item => <div className="task-comment-mention-status" key={item.id}>
        <span>{t('请求 Agent：', 'Requested agent: ')}{taskAgentIdentity(task, snapshot, item.agentId)?.name ?? 'Agent'}</span>
        {item.conversationId ? <Button type="button" variant="outline" size="sm" disabled={!openChat} onClick={() => openChat?.(item.conversationId!)}>{t('打开运行', 'Open run')}</Button>
          : item.canStart ? <Button type="button" variant="outline" size="sm" disabled={mentionBusy} onClick={() => void startMention(item.id, item.agentId, task.id)}>{t('启动 Agent', 'Start agent')}</Button>
          : <span data-feedback="warning">{t('当前不可启动', 'Unable to start')}</span>}
      </div>)}
      {!deleted && supportsAttachments && !!comment.attachments?.length && <div className="task-comment-attachments">{comment.attachments.map(file => <Attachment key={file.id} className="task-comment-file"><AttachmentMedia><Paperclip size={14} aria-hidden="true"/></AttachmentMedia><AttachmentContent><AttachmentTitle title={file.name}>{file.name}</AttachmentTitle>{!canDownloadAttachments && <AttachmentDescription>{t('归档后不可下载', 'Download unavailable while archived')}</AttachmentDescription>}</AttachmentContent>{canDownloadAttachments && <AttachmentActions><AttachmentAction onClick={() => void downloadFile(comment, file)} aria-label={t(`下载附件 ${file.name}`, `Download attachment ${file.name}`)}><Download size={14}/></AttachmentAction></AttachmentActions>}</Attachment>)}</div>}
      {!deleted && supportsReactions && <div className="task-comment-reactions" role="group" aria-label={t('评论回应', 'Comment reactions')}>
        {(comment.reactions ?? []).filter(reaction => reaction.memberIds.length > 0).map(reaction => {
          const active = !!actorId && reaction.memberIds.includes(actorId)
          const count = reaction.memberIds.length
          const label = reactionLabel(reaction.emoji)
          return <Button key={reaction.emoji} type="button" variant="ghost" className="task-comment-reaction" aria-label={t(`${label}，${count} 人`, `${label}, ${count} ${count === 1 ? 'person' : 'people'}`)} aria-pressed={active} disabled={!writable || !actorId || pending} onClick={() => mutate({ type: 'task.commentReaction', id: task.id, commentId: comment.id, emoji: reaction.emoji, active: !active })}>{reaction.emoji} <span>{count}</span></Button>
        })}
        {writable && actorId && <Popover open={reactionMenu === comment.id} onOpenChange={open => setReactionMenu(open ? comment.id : '')}>
          <PopoverTrigger asChild><Button type="button" variant="ghost" className="task-comment-reaction-add" aria-label={t('添加回应', 'Add reaction')} disabled={pending}><SmilePlus size={15} /></Button></PopoverTrigger>
          <PopoverContent align="start" className="task-comment-reaction-picker" aria-label={t('选择回应', 'Choose a reaction')}>{(Object.keys(taskCommentReactions) as TaskCommentReactionEmoji[]).map(emoji => {
            const active = !!comment.reactions?.find(reaction => reaction.emoji === emoji)?.memberIds.includes(actorId)
            return <Button key={emoji} type="button" variant="ghost" aria-label={reactionLabel(emoji)} aria-pressed={active} disabled={pending} onClick={() => { setReactionMenu(''); mutate({ type: 'task.commentReaction', id: task.id, commentId: comment.id, emoji, active: !active }) }}>{emoji}</Button>
          })}</PopoverContent>
        </Popover>}
      </div>}
      {!isReply && <>
        {replies.length > 0 && <p className="task-comment-reply-count">{t(`${replies.length} 条回复`, replies.length === 1 ? '1 reply' : `${replies.length} replies`)}</p>}
        {replies.map(reply => renderComment(reply, root, true))}
        {writable && !deleted && <footer className="task-comment-actions">
          {!root.resolved && replyTo !== root.id && <Button type="button" variant="ghost" disabled={pending} onClick={() => focusComposer(root.id)}><MessageSquare size={14} />{t('回复…', 'Reply…')}</Button>}
          <Button type="button" variant="ghost" disabled={pending} onClick={() => mutate({ type: 'task.resolveComment', id: task.id, commentId: root.id, resolved: !root.resolved, ...(supportsCommentActions ? { ifRevision: root.revision ?? 0 } : {}) }, root.resolved && topicId === root.id ? () => closeTopic(root.id, true) : undefined)}>{root.resolved ? t('重新打开话题', 'Reopen thread') : t('解决话题', 'Resolve thread')}</Button>
        </footer>}
        {writable && replyTo === root.id && <form ref={replyComposer} className="team-form task-comment-inline-reply" onSubmit={event => submitReply(event, root)} onKeyDownCapture={handleShortcut}>
          {(deleted || root.resolved) && <p className="team-muted">{t('话题已解决或删除，回复草稿已保留。', 'Your reply draft is saved. The thread was resolved or deleted.')}</p>}
          <MarkdownEditor label={t(`回复 ${root.authorName}`, `Reply to ${root.authorName}`)} rows={2} value={replyDrafts[root.id] ?? ''} placeholder={t('写下回复…', 'Write a reply…')} onChange={value => setReplyDrafts(drafts => ({ ...drafts, [root.id]: value }))} maxLength={8000} />
          {attachmentDraft(`reply:${root.id}`)}
          {mentionPicker(`reply:${root.id}`)}
          <div className="team-actions"><Button type="button" variant="ghost" disabled={pending} onClick={() => setReplyTo(undefined)}>{t('收起回复', 'Hide reply')}</Button>
            <QuickReplies account={account} draft={replyDrafts[root.id] ?? ''} focusComposer={() => focusCommentEditor(replyComposer.current)}
              insert={text => setReplyDrafts(drafts => ({ ...drafts, [root.id]: [(drafts[root.id] ?? '').trimEnd(), text].filter(Boolean).join('\n\n').slice(0, 8000) }))} />
            <Button type="submit" className="team-primary" disabled={pending || !!fileBusy || deleted || !!root.resolved || (!(replyDrafts[root.id] ?? '').trim() && !fileList(`reply:${root.id}`).length)}>{mentionSelection[`reply:${root.id}`] ? t('发布并请求 Agent', 'Post and request agent') : t('发送回复', 'Send reply')}</Button></div>
        </form>}
      </>}

    </article>
  }
  return <div className="task-comments">
    {failure && <p className="team-error" role="alert" data-feedback="error">{failure}</p>}{feedback && <FeedbackNotice message={feedback} />}
    {!roots.length && !writable && <p className="team-muted">{t('暂无评论', 'No comments yet')}</p>}
    {roots.map(comment => {
      if (!comment.resolved) return renderComment(comment, comment, false)
      const count = 1 + task.comments.filter(reply => reply.parentId === comment.id).length
      const countLabel = t(`${count} 条评论`, count === 1 ? '1 comment' : `${count} comments`)
      return <Button key={comment.id} type="button" className="task-topic-summary"
        ref={node => { if (node) summaryNodes.current.set(comment.id, node); else summaryNodes.current.delete(comment.id) }}
        onClick={() => { setRestoreTopic(undefined); setTopicId(comment.id) }}
        aria-label={t(`查看已解决话题，${comment.authorName}，共 ${countLabel}`, `View resolved thread by ${comment.authorName}, ${countLabel}`)}>
        <CheckCircle2 size={16} aria-hidden="true" /><span><strong>{t('已解决话题', 'Resolved thread')}</strong>
          <small>{comment.deletedAt ? t('原评论已删除', 'Original comment deleted') : comment.body} · {countLabel}</small></span><MoreHorizontal size={16} aria-hidden="true" />
      </Button>
    })}
    {topic && <Modal title={t('话题详情', 'Thread details')} className="task-topic-dialog" onClose={() => closeTopic(topic.id)}><div className="task-topic-body">{renderComment(topic, topic, false)}</div></Modal>}
    {writable && <form ref={commentComposer} className="team-form task-comment-composer" onSubmit={submitComment} onKeyDownCapture={handleShortcut}>
      <MarkdownEditor label={t('评论内容', 'Comment')} rows={2} value={body} placeholder={t('写下评论…', 'Write a comment…')} onChange={setBody} maxLength={8000} />
      {attachmentDraft('root')}
      {mentionPicker('root')}
      <div className="team-actions"><QuickReplies account={account} draft={body} focusComposer={() => focusCommentEditor(commentComposer.current)}
        insert={text => setBody(value => [value.trimEnd(), text].filter(Boolean).join('\n\n').slice(0, 8000))} />
        <Button type="submit" className="team-primary" disabled={pending || !!fileBusy || (!body.trim() && !fileList('root').length)}>{mentionSelection.root ? t('发布并请求 Agent', 'Post and request agent') : t('发表评论', 'Post comment')}</Button></div>
    </form>}
    {mentionReview && <Modal title={t('确认请求 Agent', 'Confirm agent request')} onClose={() => { if (!mentionBusy) setMentionReview(undefined) }}>
      <div className="team-form"><p>{t('发布评论并请求 ', 'Post the comment and ask ')}<strong>{mentionReview.agentName}</strong>{t(' 使用本机只读工作区处理此任务评论。', ' to handle it in a local read-only workspace.')}</p>
        <p className="task-comment-mention-preview">{mentionReview.body}</p>
        {mentionReview.attachmentIds.length > 0 && <p className="team-muted">{t('附件随评论保存。Agent 接收上方文字请求。', 'Attachments stay with the comment. The agent receives the text above.')}</p>}
        {failure && <p className="team-error" role="alert" data-feedback="error">{failure}</p>}
        <div className="team-actions"><Button type="button" variant="outline" disabled={mentionBusy} onClick={() => setMentionReview(undefined)}>{t('取消', 'Cancel')}</Button>
          <Button type="button" variant="primary" disabled={mentionBusy} onClick={() => void commitMention()}>{mentionBusy ? t('正在发布…', 'Posting…') : t('确认发布并请求', 'Post and request agent')}</Button></div></div>
    </Modal>}
    {edit && <Modal title={t('编辑评论', 'Edit comment')} className="task-comment-dialog" onClose={() => { if (!pending) setEdit(undefined) }}><form className="team-form" onSubmit={event => {
      event.preventDefault(); if ((!edit.body.trim() && !edit.comment.attachments?.length) || pending) return
      mutate({ type: 'task.commentEdit', id: task.id, commentId: edit.comment.id, ifRevision: edit.comment.revision ?? 0, body: edit.body }, () => setEdit(undefined))
    }}><MarkdownEditor label={t('编辑评论内容', 'Comment text')} rows={4} value={edit.body} onChange={body => setEdit({ ...edit, body })} maxLength={8000} />{error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}<div className="team-actions"><Button type="button" variant="outline" disabled={pending} onClick={() => setEdit(undefined)}>{t('取消', 'Cancel')}</Button><Button type="submit" variant="primary" disabled={pending || (!edit.body.trim() && !edit.comment.attachments?.length)}>{t('保存', 'Save')}</Button></div></form></Modal>}
    {resolving && <Modal title={t('评论并解决话题', 'Resolve with a comment')} className="task-comment-dialog" onClose={() => { if (!pending) setResolving(undefined) }}><form className="team-form" onSubmit={event => {
      event.preventDefault(); if ((!resolving.body.trim() && !fileList(`resolve:${resolving.comment.id}`).length) || pending || fileBusy) return
      mutate({ type: 'task.resolveComment', id: task.id, commentId: resolving.comment.id, resolved: true, ifRevision: resolving.comment.revision ?? 0, body: resolving.body, ...(supportsAttachments ? { attachmentIds: fileList(`resolve:${resolving.comment.id}`).map(file => file.id) } : {}) }, () => { clearFiles(`resolve:${resolving.comment.id}`); setResolveDrafts(drafts => { const next = { ...drafts }; delete next[resolving.comment.id]; return next }); setResolving(undefined) })
    }}><MarkdownEditor label={t('解决话题的评论', 'Resolution comment')} rows={4} value={resolving.body} onChange={body => { setResolving({ ...resolving, body }); setResolveDrafts(drafts => ({ ...drafts, [resolving.comment.id]: body })) }} maxLength={8000} />{attachmentDraft(`resolve:${resolving.comment.id}`)}{failure && <p className="team-error" role="alert" data-feedback="error">{failure}</p>}{error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}<div className="team-actions"><Button type="button" variant="outline" disabled={pending} onClick={() => setResolving(undefined)}>{t('取消', 'Cancel')}</Button><Button type="submit" variant="primary" disabled={pending || !!fileBusy || (!resolving.body.trim() && !fileList(`resolve:${resolving.comment.id}`).length)}>{t('评论并解决', 'Post and resolve')}</Button></div></form></Modal>}
    {remove && <Modal title={t('删除评论', 'Delete comment')} onClose={() => { if (!pending) setRemove(undefined) }}><p>{t('删除后评论内容将不可见，已有回复会保留。确定删除这条评论吗？', 'Delete this comment? Existing replies will remain.')}</p>{error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}<div className="team-actions"><Button type="button" variant="outline" disabled={pending} onClick={() => setRemove(undefined)}>{t('取消', 'Cancel')}</Button><Button type="button" variant="destructive" disabled={pending} onClick={() => mutate({ type: 'task.commentDelete', id: task.id, commentId: remove.id, ifRevision: remove.revision ?? 0 }, () => setRemove(undefined))}>{t('删除评论', 'Delete comment')}</Button></div></Modal>}
  </div>
}

