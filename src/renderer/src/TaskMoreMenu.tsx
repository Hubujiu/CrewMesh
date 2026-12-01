import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Archive, ArrowRightLeft, ArrowUpRight, Check, Circle, Clipboard, Copy, Ellipsis, ExternalLink, GitBranch, GitCommitHorizontal, Link2, Plus, Star, Trash2, UserRound } from './ui-kit/icons'
import { formatBranchName } from '../../shared/git-branch'
import { formatTaskCommitMessage, taskExecutionPrompt, taskPriorityOptions, taskStatusesForType, taskStatusLabel } from '../../shared/project'
import type { ProjectTask, ProjectView, TaskInput, TaskPriority } from '../../shared/project'
import { formatTaskDeepLink } from '../../shared/task-deep-link'
import { formatSlackTaskLink, slackLinkPreviewPath } from '../../shared/slack-link-preview'
import { chordLabel, pressedChord, sameChord, type Chord } from '../../shared/shortcuts'
import { configFor, statusName } from './project-ui'
import { planningPriorityLabel } from './planning-language'
import { TaskStatusMark } from './TaskStatusPicker'
import { useTaskStatusLanguage } from './task-status-language'
import { useUiLanguage } from './ui-language'
import { Button } from './ui-kit/Button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { useWorkspaceAction } from './workspace-ui'

type TaskMenuContext = { task: ProjectTask; snapshot: Snapshot; project: ProjectView; pending: boolean }
type ChangeTask = (patch: Partial<TaskInput>) => void

function TaskWorkflowMenuItems({ task, snapshot, project, pending, change }: TaskMenuContext & { change: ChangeTask }) {
  const { t, language } = useUiLanguage()
  const locale = useTaskStatusLanguage()
  const statuses = taskStatusesForType(configFor(project, task.spaceId), task.typeId)
  return <>
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={pending || !statuses.length}><Circle size={14} aria-hidden="true" />{t('状态', 'Status')}</DropdownMenuSubTrigger>
      <DropdownMenuSubContent aria-label={t('状态', 'Status')}>
        <DropdownMenuRadioGroup value={task.status} onValueChange={status => { if (status !== task.status) change({ status }) }}>
          {statuses.map(status => <DropdownMenuRadioItem key={status.id} value={status.id}><TaskStatusMark status={status} />{taskStatusLabel(status, locale)}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={pending}><Ellipsis size={14} aria-hidden="true" />{t('优先级', 'Priority')}</DropdownMenuSubTrigger>
      <DropdownMenuSubContent aria-label={t('优先级', 'Priority')}>
        <DropdownMenuRadioGroup value={task.priority} onValueChange={priority => { if (priority !== task.priority) change({ priority: priority as TaskPriority }) }}>
          {taskPriorityOptions(snapshot.workspace.organizationTaskDefaults?.priorityLevels, task.priority).map(([value]) =>
            <DropdownMenuRadioItem key={value} value={value}>{planningPriorityLabel(value, language)}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  </>
}

export function TaskCardMenu({ api, task, snapshot, project, pending, open, change, favorite, children }: TaskMenuContext & {
  api: AssistantApi; open: () => void; change?: ChangeTask; favorite?: () => void; children?: ReactNode
}) {
  const { t } = useUiLanguage()
  const action = useWorkspaceAction()
  const [copied, setCopied] = useState(false)
  const organizationId = snapshot.workspace.organizationId
  const label = t(`${task.key}更多操作`, `More actions for ${task.key}`)
  const copiedLabel = t('已复制任务链接', 'Task link copied')
  const isFavorite = snapshot.workspace.favoriteTaskIds?.includes(task.id)

  return <>
    <DropdownMenu modal={false} onOpenChange={open => { if (open) { setCopied(false); action.clearError() } }}>
      <DropdownMenuTrigger asChild><Button type="button" variant="ghost" mode="icon" size="xs" aria-label={label} title={copied ? copiedLabel : label}>
        {copied ? <Check size={15} aria-hidden="true" /> : <Ellipsis size={15} aria-hidden="true" />}
      </Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={label} hideWhenDetached>
        <DropdownMenuItem onSelect={open}><ArrowUpRight size={15} aria-hidden="true" />{t('打开任务', 'Open task')}</DropdownMenuItem>
        <DropdownMenuItem disabled={!organizationId || action.pending} onSelect={() => {
          if (organizationId) void action.run(async () => {
            await api.copyText(formatTaskDeepLink({ taskId: task.id, organizationId }))
            setCopied(true)
          })
        }}><Link2 size={15} aria-hidden="true" />{t('复制链接', 'Copy link')}</DropdownMenuItem>
        {favorite && <DropdownMenuItem disabled={pending} onSelect={favorite}><Star size={15} aria-hidden="true" />{isFavorite ? t('取消收藏', 'Remove from favorites') : t('添加到收藏', 'Add to favorites')}</DropdownMenuItem>}
        {change && <><DropdownMenuSeparator /><TaskWorkflowMenuItems task={task} snapshot={snapshot} project={project} pending={pending} change={change} /></>}
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
    <FeedbackNotice tone="success" message={copied ? copiedLabel : ''} />
    {action.error && <span className="team-error" role="alert" data-feedback="error">{action.error}</span>}
  </>
}

export function TaskMoreMenu({ api, task, snapshot, project, writable, canArchive, pending, change, favorite, addLink, link, createRelated, assign, move, archive, remove, branchShortcut }: {
  api: AssistantApi; task: ProjectTask; snapshot: Snapshot; project: ProjectView; writable: boolean; canArchive: boolean; pending: boolean
  change: (patch: Partial<TaskInput>) => void; favorite?: () => void
  addLink: () => void; link: () => void; createRelated?: () => void; assign: () => void; move?: () => void; archive: () => void
  remove?: () => void
  branchShortcut?: Chord
}) {
  const { t, language } = useUiLanguage()
  const action = useWorkspaceAction()
  const locale = useTaskStatusLanguage()
  const [message, setMessage] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const afterMenuClose = useRef<(() => void) | null>(null)
  const id = snapshot.workspace.organizationId
  const url = id ? formatTaskDeepLink({ taskId: task.id, organizationId: id }) : ''
  const slackEventsUrl = snapshot.workspace.slackLinkPreviews?.eventUrl
  const slackEvents = slackEventsUrl ? URL.parse(slackEventsUrl) : null
  const slackUrl = id && !task.archived && slackEvents?.pathname === slackLinkPreviewPath
    ? formatSlackTaskLink(slackEvents.origin, { taskId: task.id, organizationId: id }) : undefined
  const branchName = formatBranchName(snapshot.workspace.githubTasks?.branchFormat, {
    username: snapshot.githubConnection?.login || snapshot.accountName,
    identifier: task.key,
    title: task.title,
  })
  const favoriteLabel = snapshot.workspace.favoriteTaskIds?.includes(task.id) ? t('取消收藏', 'Remove from favorites') : t('添加到收藏', 'Add to favorites')
  const state = statusName(task, project, locale)
  const config = configFor(project, task.spaceId)
  const type = config.types.find(item => item.id === task.typeId)
  const apple = /Mac/.test(navigator.platform)
  const branchShortcutKeys = branchShortcut && [apple ? 'Meta' : 'Control', ...(branchShortcut.alt ? ['Alt'] : []),
    ...(branchShortcut.shift ? ['Shift'] : []), branchShortcut.key.toUpperCase()].join('+')
  const branchCopied = t('已复制 Git 分支名', 'Git branch name copied')
  const actionLabel = t('更多操作', 'More task actions')

  const copy = useCallback((value: string, feedback: string) => {
    setMessage('')
    void action.run(async () => { await api.copyText(value); setMessage(feedback) })
  }, [action.run, api])

  useEffect(() => {
    const binding = branchShortcut
    if (!binding) return
    const copyBranch = (event: KeyboardEvent) => {
      if (event.defaultPrevented || action.pending || document.querySelector('dialog:modal')) return
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input, textarea, select'))) return
      const chord = pressedChord(event, apple)
      if (!chord || !sameChord(chord, binding)) return
      event.preventDefault()
      copy(branchName, branchCopied)
    }
    window.addEventListener('keydown', copyBranch)
    return () => window.removeEventListener('keydown', copyBranch)
  }, [action.pending, apple, branchName, branchCopied, branchShortcut, copy])

  return <>
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild><Button ref={trigger} type="button" className="icon-button" aria-label={actionLabel} title={actionLabel}>
        <Ellipsis size={17} aria-hidden="true" />
      </Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={t('任务更多操作', 'Task actions')} className="task-more-menu"
        onCloseAutoFocus={event => {
          const open = afterMenuClose.current
          afterMenuClose.current = null
          if (!open) return
          event.preventDefault()
          trigger.current?.focus({ preventScroll: true })
          open()
        }}>
        <DropdownMenuGroup>
          <DropdownMenuItem disabled={action.pending} onSelect={() => copy(task.id, t('已复制任务 ID', 'Task ID copied'))}><Copy size={14} />{t('复制任务 ID', 'Copy task ID')}</DropdownMenuItem>
          <DropdownMenuItem disabled={action.pending} onSelect={() => copy(task.key, t('已复制任务编号', 'Task number copied'))}><Copy size={14} />{t('复制任务编号', 'Copy task number')}</DropdownMenuItem>
          <DropdownMenuItem disabled={!url || action.pending} onSelect={() => copy(url, t('已复制任务链接', 'Task link copied'))}><Link2 size={14} />{t('复制链接', 'Copy link')}</DropdownMenuItem>
          {slackUrl && <DropdownMenuItem disabled={action.pending} onSelect={() => copy(slackUrl, t('已复制 Slack 任务链接', 'Slack task link copied'))}><Link2 size={14} />{t('复制 Slack 任务链接', 'Copy Slack task link')}</DropdownMenuItem>}
          <DropdownMenuItem disabled={!url || action.pending} onSelect={() => copy(`${task.title}\n${url}`, t('已复制标题和链接', 'Title and link copied'))}><Copy size={14} />{t('复制标题和链接', 'Copy title and link')}</DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger disabled={action.pending}><Clipboard size={14} />{t('复制为 Prompt', 'Copy as prompt')}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent aria-label={t('复制为 Prompt', 'Copy as prompt')}>
              <DropdownMenuItem onSelect={() => copy([taskExecutionPrompt(task, undefined, language), url].filter(Boolean).join('\n\n'),
                t('已复制执行任务提示词', 'Execution prompt copied'))}>{t('执行任务', 'Execute task')}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => copy([
                `${task.key} · ${task.title}`, t(`状态：${state}`, `Status: ${state}`), task.description, url,
              ].filter(Boolean).join('\n\n'), t('已复制任务上下文', 'Task context copied'))}>{t('任务上下文', 'Task context')}</DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem disabled={action.pending} aria-keyshortcuts={branchShortcutKeys} onSelect={() => copy(branchName, branchCopied)}>
            <GitBranch size={14} />{t('复制 Git 分支名', 'Copy Git branch name')}{branchShortcut && <kbd className="task-more-shortcut" aria-hidden="true">{chordLabel(branchShortcut, apple)}</kbd>}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={action.pending} onSelect={() => copy(formatTaskCommitMessage(task, type), t('已复制 Git 提交信息', 'Git commit message copied'))}>
            <GitCommitHorizontal size={14} />{t('复制 Git 提交信息', 'Copy Git commit message')}</DropdownMenuItem>
        </DropdownMenuGroup>
        {writable && <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem disabled={pending} onSelect={() => { afterMenuClose.current = addLink }}><ExternalLink size={14} />{t('添加链接', 'Add link')}</DropdownMenuItem>
            {createRelated && <DropdownMenuItem disabled={pending} onSelect={() => { afterMenuClose.current = createRelated }}><Plus size={14} />{t('创建关联任务', 'Create related task')}</DropdownMenuItem>}
            <DropdownMenuItem disabled={pending} onSelect={() => { afterMenuClose.current = link }}><Link2 size={14} />{t('关联已有任务', 'Link existing task')}</DropdownMenuItem>
          </DropdownMenuGroup>
        </>}
        {(favorite || move) && <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            {favorite && <DropdownMenuItem disabled={pending} onSelect={favorite}><Star size={14} />{favoriteLabel}</DropdownMenuItem>}
            {move && <DropdownMenuItem disabled={pending} onSelect={() => { afterMenuClose.current = move }}><ArrowRightLeft size={14} />{t('移动到空间', 'Move to space')}</DropdownMenuItem>}
          </DropdownMenuGroup>
        </>}
        {(writable || canArchive) && <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            {writable && <>
              <DropdownMenuItem disabled={pending} onSelect={() => { afterMenuClose.current = assign }}><UserRound size={14} />{t('处理人', 'Assignee')}</DropdownMenuItem>
              <TaskWorkflowMenuItems task={task} snapshot={snapshot} project={project} pending={pending} change={change} />
            </>}
            {canArchive && <DropdownMenuItem disabled={pending} onSelect={() => { afterMenuClose.current = archive }}>
              <Archive size={14} />{task.archived ? t('恢复任务', 'Restore task') : t('归档任务', 'Archive task')}</DropdownMenuItem>}
            {remove && <DropdownMenuItem disabled={pending} className="task-menu-danger" onSelect={() => { afterMenuClose.current = remove }}>
              <Trash2 size={14} />{t('删除任务', 'Delete task')}</DropdownMenuItem>}
          </DropdownMenuGroup>
        </>}
      </DropdownMenuContent>
    </DropdownMenu>
    <FeedbackNotice message={message} />
    {action.error && <span role="alert" className="team-error" data-feedback="error">{action.error}</span>}
  </>
}
