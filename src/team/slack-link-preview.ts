import type { SlackLinkShare, SlackPreviewTask, SlackTaskLinkRef } from '../shared/slack-link-preview.js'
import { formatSlackTaskLink, isSlackComposerUnfurlId } from '../shared/slack-link-preview.js'
import { createSlackAgentReplyProvider } from './slack-agent-replies.js'

const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}'
const uuidPattern = new RegExp(`^${uuid}$`)
const tsPattern = /^\d{1,20}\.\d{1,12}$/
const channelPattern = /^[CDG][A-Z0-9]{5,63}$/
const userPattern = /^[UW][A-Z0-9]{5,63}$/
const ignored = { kind: 'ignored' } as const
function originUrl(value: string): string | undefined {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash ? url.origin : undefined } catch { return undefined }
}
function taskLink(value: unknown, origin: string): SlackTaskLinkRef | undefined {
  if (typeof value !== 'string' || value.length > 1024) return undefined
  const prefix = `${origin}/task/`
  if (!value.startsWith(prefix)) return undefined
  const match = new RegExp(`^(${uuid})\\?organization=(${uuid})$`).exec(value.slice(prefix.length))
  return match ? { taskId: match[1], organizationId: match[2] } : undefined
}

export function parseSlackLinkEvent(rawBody: Buffer, appId: string, origin: string): { kind: 'challenge'; challenge: string } | { kind: 'event'; event: SlackLinkShare } | { kind: 'ignored' } {
  const base = originUrl(origin)
  if (!base || !Buffer.isBuffer(rawBody) || rawBody.length > 256 * 1024 || !/^A[A-Z0-9]{5,63}$/.test(appId)) return ignored
  try {
    const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBody))
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return ignored
    if (payload.type === 'url_verification' && typeof payload.challenge === 'string' && payload.challenge.length > 0 && payload.challenge.length <= 1024) return { kind: 'challenge', challenge: payload.challenge }
    const event = payload.event
    const composer = event?.source === 'composer'
    if (payload.type !== 'event_callback' || payload.api_app_id !== appId || typeof payload.event_id !== 'string' || !/^Ev[A-Za-z0-9]{1,62}$/.test(payload.event_id) ||
      typeof payload.team_id !== 'string' || !/^T[A-Z0-9]{5,63}$/.test(payload.team_id) || !event || typeof event !== 'object' || Array.isArray(event) || event.type !== 'link_shared' ||
      (composer ? (event.channel !== undefined && event.channel !== 'COMPOSER' || event.channel_id !== undefined && event.channel_id !== 'COMPOSER' ||
        !isSlackComposerUnfurlId(event.unfurl_id) || event.message_ts !== undefined && event.message_ts !== event.unfurl_id || event.thread_ts !== undefined)
        : (typeof event.channel !== 'string' || event.channel === 'COMPOSER' || !channelPattern.test(event.channel) || event.channel_id !== undefined && event.channel_id !== event.channel || event.source !== undefined && event.source !== 'conversations_history')) || typeof event.user !== 'string' ||
      !userPattern.test(event.user) || event.is_bot_user_member === false ||
      event.is_unfurl_refresh === true || event.bot_id !== undefined || event.bot_profile !== undefined ||
      event.thread_ts !== undefined && (typeof event.thread_ts !== 'string' || !tsPattern.test(event.thread_ts)) || !Array.isArray(event.links) || event.links.length > 100) return ignored
    const tasks: SlackTaskLinkRef[] = [], seen = new Set<string>()
    for (const link of event.links) {
      const task = taskLink(link?.url, base)
      if (!task) continue
      const key = `${task.organizationId}:${task.taskId}`
      if (!seen.has(key)) { seen.add(key); tasks.push(task); if (tasks.length === 3) break }
    }
    if (!tasks.length) return ignored
    return { kind: 'event', event: { eventId: payload.event_id, workspaceId: payload.team_id, channelId: composer ? 'COMPOSER' : event.channel, userId: event.user,
      ...(composer ? { unfurlId: event.unfurl_id } : {}),
      ...(event.thread_ts ? { threadTs: event.thread_ts } : {}), tasks } }
  } catch { return ignored }
}

export interface SlackLinkPreviewProvider {
  open(credential: string, scope: string): string
  post(token: string, input: { channelId: string; userId: string; threadTs?: string; tasks: SlackPreviewTask[] }): Promise<'sent' | 'failed' | 'uncertain'>
  unfurl?(token: string, input: { unfurlId: string; tasks: SlackTaskLinkRef[] }): Promise<'sent' | 'failed' | 'uncertain'>
}

export function createSlackLinkPreviewProvider(publicOrigin: string, env: NodeJS.ProcessEnv = process.env, request: typeof fetch = fetch): SlackLinkPreviewProvider | undefined {
  const origin = originUrl(publicOrigin), replies = createSlackAgentReplyProvider(env, request)
  if (!origin || !replies) return undefined
  async function send(method: 'chat.unfurl' | 'chat.postEphemeral', token: string, body: object): Promise<'sent' | 'failed' | 'uncertain'> {
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error()) }, 8_000) })
      return await Promise.race([(async (): Promise<'sent' | 'failed' | 'uncertain'> => {
        const response = await request(`https://slack.com/api/${method}`, { method: 'POST', redirect: 'error', signal: controller.signal,
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
        if (controller.signal.aborted || response.status >= 500 || response.status >= 300 && response.status < 400) { void response.body?.cancel().catch(() => undefined); return 'uncertain' }
        if (response.status === 429) { void response.body?.cancel().catch(() => undefined); return 'failed' }
        const reader = response.body?.getReader(); if (!reader) return 'uncertain'
        let size = 0; const chunks: Uint8Array[] = []
        while (true) { const part = await reader.read(); if (part.done) break; size += part.value.length
          if (size > 65536) { void reader.cancel().catch(() => undefined); return 'uncertain' } chunks.push(part.value) }
        const data = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { ok?: unknown; message_ts?: unknown; error?: unknown }
        if (response.status === 200 && data.ok === true && (method === 'chat.unfurl' || typeof data.message_ts === 'string' && tsPattern.test(data.message_ts))) return 'sent'
        const rejected = method === 'chat.unfurl'
          ? ['invalid_auth', 'token_revoked', 'token_expired', 'missing_scope', 'not_in_channel', 'channel_not_found', 'ratelimited']
          : ['invalid_auth', 'token_revoked', 'token_expired', 'missing_scope', 'not_in_channel', 'user_not_in_channel', 'channel_not_found', 'is_archived', 'cannot_reply_to_message', 'ratelimited']
        if (data.ok === false && typeof data.error === 'string' && rejected.includes(data.error)) return 'failed'
        return 'uncertain'
      })(), timeout])
    } catch { return 'uncertain' } finally { if (timer) clearTimeout(timer) }
  }
  return {
    open: (credential, scope) => replies.open(credential, scope),
    async unfurl(token, input) {
      if (typeof token !== 'string' || !/^xoxb-[A-Za-z0-9-]{10,240}$/.test(token) || !input || !isSlackComposerUnfurlId(input.unfurlId) ||
        !Array.isArray(input.tasks) || !input.tasks.length || input.tasks.length > 3 || input.tasks.some(task => !task || typeof task.taskId !== 'string' || !uuidPattern.test(task.taskId) || typeof task.organizationId !== 'string' || !uuidPattern.test(task.organizationId))) return 'failed'
      const urls = input.tasks.map(task => formatSlackTaskLink(origin, task))
      if (urls.some(url => !url)) return 'failed'
      if (new Set(urls).size !== urls.length) return 'failed'
      const unfurls = Object.fromEntries(urls.map(url => [url!, { preview: { type: 'preview', elements: [{ type: 'mrkdwn', text: 'CrewMesh 任务' }] },
        blocks: [{ type: 'section', text: { type: 'plain_text', emoji: false, text: 'CrewMesh 任务' } }] }]))
      return send('chat.unfurl', token, { unfurl_id: input.unfurlId, source: 'composer', unfurls })
    },
    async post(token, input) {
      if (!/^xoxb-[A-Za-z0-9-]{10,240}$/.test(token) || !input || !channelPattern.test(input.channelId) || !userPattern.test(input.userId) ||
        input.threadTs !== undefined && !tsPattern.test(input.threadTs) || !Array.isArray(input.tasks) || !input.tasks.length || input.tasks.length > 3 ||
        input.tasks.some(task => !uuidPattern.test(task.id) || !uuidPattern.test(task.organizationId) || typeof task.key !== 'string' || !/^[A-Z0-9]{2,7}-[1-9][0-9]{0,9}$/.test(task.key) ||
          typeof task.title !== 'string' || !task.title.trim() || task.title.length > 200 || typeof task.status !== 'string' || task.status.length > 100)) return 'failed'
      const plain = (value: string) => value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
      const escaped = (value: string) => plain(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      const blocks = input.tasks.flatMap(task => [{ type: 'section', text: { type: 'plain_text', emoji: false, text: `${task.key} · ${plain(task.title)}\n状态：${plain(task.status)}` } },
        { type: 'context', elements: [{ type: 'mrkdwn', text: `<${formatSlackTaskLink(origin, { taskId: task.id, organizationId: task.organizationId })}|在 CrewMesh 打开>` }] }])
      const body = { channel: input.channelId, user: input.userId, ...(input.threadTs ? { thread_ts: input.threadTs } : {}),
        text: input.tasks.map(task => `${task.key} · ${escaped(task.title)} · ${escaped(task.status)}`).join('\n'), blocks, parse: 'none', mrkdwn: false, link_names: false, unfurl_links: false, unfurl_media: false }
      return send('chat.postEphemeral', token, body)
    },
  }
}
