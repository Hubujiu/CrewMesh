import type { SlackAssistantMessageState } from '../shared/slack-assistant.js'

export const slackAssistantLifetime = 60 * 60_000
export const slackAssistantReceiptLifetime = 24 * 60 * 60_000
export const maxSlackAssistantBodyBytes = 64 * 1024

export interface SlackAssistantConfiguration {
  appId: string
  publicOrigin: string
}

export interface SlackAssistantEvent {
  appId: string
  workspaceId: string
  userId: string
  channelId: string
  eventId: string
  messageTs: string
  threadTs: string
  text: string
}

export interface SlackAssistantBinding {
  id: string
  organizationId: string
  ownerId: string
  workspaceId: string
  userId: string
  appId: string
  spaceId: string
  boundAt: number
}

export interface SlackAssistantMessage extends Omit<SlackAssistantEvent, 'text'> {
  id: string
  bindingId: string
  organizationId: string
  ownerId: string
  spaceId: string
  receivedAt: number
  state: SlackAssistantMessageState
  text?: string
  conversationId?: string
  turnId?: string
  error?: string
  replyAfter?: number
  replyAttempts?: number
}

type ParsedEvent = { kind: 'challenge'; challenge: string } | { kind: 'message'; message: SlackAssistantEvent } | { kind: 'ignored' }

const ts = (value: unknown): value is string => typeof value === 'string' && /^\d{1,16}\.\d{6}$/.test(value)

/** The caller verifies the Slack signature against the raw request before parsing. */
export function parseSlackAssistantEvent(body: Buffer, appId: string): ParsedEvent {
  if (body.length > maxSlackAssistantBodyBytes) return { kind: 'ignored' }
  let payload
  try { payload = JSON.parse(body.toString('utf8')) } catch { return { kind: 'ignored' } }
  if (payload?.type === 'url_verification' && typeof payload.challenge === 'string' && payload.challenge.length > 0 && payload.challenge.length <= 1024) {
    return { kind: 'challenge', challenge: payload.challenge }
  }
  const event = payload?.event
  if (payload?.type !== 'event_callback' || payload.api_app_id !== appId || !event || event.type !== 'message' || event.channel_type !== 'im' ||
    payload.is_ext_shared_channel === true || event.is_ext_shared_channel === true || event.subtype !== undefined ||
    event.bot_id !== undefined || event.bot_profile !== undefined || event.app_id !== undefined || event.hidden === true ||
    typeof payload.team_id !== 'string' || !/^T[A-Z0-9]{5,63}$/.test(payload.team_id) ||
    typeof payload.event_id !== 'string' || !/^[A-Za-z0-9]{1,64}$/.test(payload.event_id) ||
    typeof event.user !== 'string' || !/^[UW][A-Z0-9]{5,63}$/.test(event.user) ||
    typeof event.channel !== 'string' || !/^D[A-Z0-9]{5,63}$/.test(event.channel) ||
    (event.user_team !== undefined && event.user_team !== payload.team_id) ||
    (event.source_team !== undefined && event.source_team !== payload.team_id) ||
    !ts(event.ts) || (event.thread_ts !== undefined && !ts(event.thread_ts)) || typeof event.text !== 'string') return { kind: 'ignored' }
  const text = event.text.replace(/\0/g, '').trim().slice(0, 12000).replace(/[\uD800-\uDBFF]$/, '')
  if (!text) return { kind: 'ignored' }
  return { kind: 'message', message: {
    appId, workspaceId: payload.team_id, userId: event.user, channelId: event.channel,
    eventId: payload.event_id, messageTs: event.ts, threadTs: event.thread_ts ?? event.ts, text,
  } }
}

export function activeSlackAssistantMessage(message: SlackAssistantMessage) {
  return message.state === 'queued' || message.state === 'running' || message.state === 'reply-pending' || message.state === 'sending'
}
