export { slackWorkspaceEventsPath as slackLinkPreviewPath } from './slack-assistant.js'

export function isSlackComposerUnfurlId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._:-]{1,512}$/.test(value)
}

export interface SlackTaskLinkRef {
  organizationId: string
  taskId: string
}

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export function formatSlackTaskLink(origin: string, task: SlackTaskLinkRef): string | undefined {
  const base = URL.parse(origin)
  if (!base || base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/' || base.search || base.hash ||
    !task || typeof task.taskId !== 'string' || !uuid.test(task.taskId) || typeof task.organizationId !== 'string' || !uuid.test(task.organizationId)) return undefined
  return `${base.origin}/task/${task.taskId}?organization=${task.organizationId}`
}

export interface SlackLinkShare {
  eventId: string
  workspaceId: string
  channelId: string
  userId: string
  threadTs?: string
  unfurlId?: string
  tasks: SlackTaskLinkRef[]
}

export interface SlackPreviewTask {
  id: string
  organizationId: string
  key: string
  title: string
  status: string
}
