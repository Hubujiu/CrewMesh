import type { Snapshot } from './application-api.js'
import { isClosedTaskStatusGroup, taskHasAssignee, taskStatusGroups } from './project.js'
import type { TaskStatusGroup } from './project.js'
import type { ForwardResource, InboxDisposition } from './inbox.js'
import type { NotificationCategory } from './notification-preferences.js'

export type InboxState = 'active' | InboxDisposition['state']

type InboxItem = {
  id: string
  title: string
  detail: string
  category: NotificationCategory
  important: boolean
  invite?: { type: 'chat.decide' | 'agent.decide'; id: string }
  resource?: ForwardResource
  date?: number
}

function inboxItems(snapshot: Snapshot): InboxItem[] {
  const { chatInvitations, agentRequests, project, forwards, taskNotifications } = snapshot.workspace
  const accountId = snapshot.account.current?.id
  const english = snapshot.account.current?.uiLanguage === 'en'
  const automationNotifications = snapshot.workspace.operations?.notifications ?? []
  const notificationChats = new Map(automationNotifications.length ? snapshot.conversations.filter(chat => !chat.sharing.archived).map(chat => [chat.id, chat]) : [])
  const notificationTasks = new Map(automationNotifications.length ? (project?.tasks ?? []).filter(task => !task.archived).map(task => [task.id, task]) : [])
  const automationStates = english
    ? { completed: 'Run completed', failed: 'Run failed', stopped: 'Run stopped' }
    : { completed: '运行已完成', failed: '运行失败', stopped: '运行已停止' }
  const items: InboxItem[] = [
    ...chatInvitations.map(item => ({ id: `invite:${item.id}`, title: item.title, detail: [`${item.from} 邀请你参与会话`, item.note].filter(Boolean).join(' · '), invite: { type: 'chat.decide' as const, id: item.id }, category: 'invite' as const, important: true })),
    ...agentRequests.map(item => ({ id: `access:${item.id}`, title: item.agentName, detail: `${item.accountName} 申请使用 Agent`, invite: { type: 'agent.decide' as const, id: item.id }, category: 'invite' as const, important: true })),
    ...automationNotifications.map((item): InboxItem => {
      const chat = item.conversationId ? notificationChats.get(item.conversationId) : undefined
      const task = chat?.sharing.taskId ? notificationTasks.get(chat.sharing.taskId) : undefined
      return {
        id: item.id, title: chat?.title || (english ? 'Automation result' : '自动化运行结果'),
        detail: [automationStates[item.state], task && `${task.key} ${task.title}`].filter(Boolean).join(' · '),
        category: 'run', important: item.state === 'failed',
        resource: item.conversationId ? { kind: 'conversation', id: item.conversationId } : undefined, date: item.createdAt,
      }
    }),
    ...(forwards ?? []).map(item => ({
      id: `forward:${item.id}`, title: item.title,
      detail: [`${item.from} ${item.action === 'transfer' ? '转让给你' : item.resource.kind === 'task-comment' ? '分享了评论' : '转发'}`, item.note].filter(Boolean).join(' · '),
      category: 'forward' as const, important: item.action === 'transfer', resource: item.resource, date: item.createdAt,
    })),
    ...(taskNotifications ?? []).map((item): InboxItem => ({
      id: item.id, title: item.title, detail: item.detail, category: 'task-update', important: false, date: item.createdAt,
      resource: item.commentId ? { kind: 'task-comment', id: item.taskId, commentId: item.commentId } : { kind: 'task', id: item.taskId },
    })),
  ]
  if (!accountId) return items
  for (const task of project?.tasks ?? []) {
    if (task.archived || !taskHasAssignee(task, 'member', accountId)) continue
    const config = project?.configs.find(item => item.spaceId === task.spaceId)
    const group = config?.statuses.find(item => item.id === task.status)?.group ?? task.status
    if (Object.hasOwn(taskStatusGroups, group) && isClosedTaskStatusGroup(group as TaskStatusGroup)) continue
    items.push({ id: `assignment:${task.id}`, title: `${task.key} ${task.title}`, detail: '指派给我的任务', resource: { kind: 'task', id: task.id }, category: 'assign', important: true, date: task.updatedAt })
  }
  for (const conversation of snapshot.conversations) {
    if (conversation.sharing.archived || conversation.sharing.ownerId !== accountId || !conversation.sharing.taskId) continue
    const task = project?.tasks.find(item => item.id === conversation.sharing.taskId && !item.archived)
    const turn = conversation.turns.at(-1)
    if (!task || !turn || !['completed', 'failed', 'stopped'].includes(turn.state) || items.some(item => item.resource?.id === conversation.id)) continue
    const label = turn.state === 'completed' ? '运行已完成' : turn.state === 'failed' ? '运行失败' : '运行已停止'
    items.push({ id: `run:${turn.id}`, title: `${task.key} ${task.title}`, detail: label, resource: { kind: 'conversation', id: conversation.id },
      category: 'run', important: turn.state === 'failed', date: conversation.updatedAt })
  }
  for (const run of snapshot.workspace.operations?.runs ?? []) {
    const chat = snapshot.conversations.find(item => !item.sharing.archived && item.id === run.conversationId && item.sharing.ownerId === accountId)
    if (!chat || !['completed', 'failed', 'stopped'].includes(run.state) || items.some(item => item.resource?.id === chat.id)) continue
    const label = run.state === 'completed' ? '运行已完成' : run.state === 'failed' ? '运行失败' : '运行已停止'
    items.push({ id: `operation:${chat.id}:${run.startedAt}`, title: run.title, detail: label, resource: { kind: 'conversation', id: chat.id },
      category: 'run', important: run.state === 'failed', date: chat.updatedAt })
  }
  return items
}

export function categorizeInbox(snapshot: Snapshot, now: number) {
  const disposition = new Map(snapshot.workspace.inbox?.map(item => [item.id, item]))
  return inboxItems(snapshot).map(item => {
    const status = disposition.get(item.id)
    const state: InboxState = status?.state === 'cleared' ? 'cleared' : status?.until && status.until > now ? 'later' : 'active'
    return { ...item, state, until: status?.until }
  }).sort((left, right) => (right.date ?? 0) - (left.date ?? 0))
}

