import { createHmac, timingSafeEqual } from 'node:crypto'

export interface SlackTriageMessage {
  eventId: string
  teamId: string
  channelId: string
  userId: string
  text: string
  threadTs?: string
  eventType?: 'message' | 'app_mention'
  messageTs?: string
  appId?: string
}
export type SlackEvent = { kind: 'challenge'; challenge: string } | { kind: 'message'; message: SlackTriageMessage } | { kind: 'ignored' }

/** Authenticate the exact raw bytes before parsing or processing the body. */
export function verifySlackRequest(input: { rawBody: Buffer; timestamp: string; signature: string; signingSecret: string; now?: number }): boolean {
  if (!input.signingSecret || input.rawBody.length > 256 * 1024 || !/^\d{1,12}$/.test(input.timestamp) || !/^v0=[0-9a-f]{64}$/.test(input.signature)) return false
  const timestamp = Number(input.timestamp)
  if (!Number.isSafeInteger(timestamp) || Math.abs((input.now ?? Date.now()) / 1000 - timestamp) > 300) return false
  const expected = createHmac('sha256', input.signingSecret).update(`v0:${input.timestamp}:`).update(input.rawBody).digest()
  return timingSafeEqual(expected, Buffer.from(input.signature.slice(3), 'hex'))
}

/** Call only after signature verification. Bot events are ignored. */
export function parseSlackEvent(rawBody: Buffer, channelId: string, allowAppMentions = false): SlackEvent {
  if (rawBody.length > 256 * 1024 || !/^[A-Za-z0-9]{1,64}$/.test(channelId)) return { kind: 'ignored' }
  let payload: any
  try { payload = JSON.parse(rawBody.toString('utf8')) } catch { return { kind: 'ignored' } }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { kind: 'ignored' }
  if (payload.type === 'url_verification' && typeof payload.challenge === 'string' && payload.challenge.length > 0 && payload.challenge.length <= 1024) return { kind: 'challenge', challenge: payload.challenge }
  const event = payload.event
  const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9]{1,64}$/.test(value)
  if (payload.type !== 'event_callback' || !id(payload.event_id) || !id(payload.team_id) || !event || typeof event !== 'object' || Array.isArray(event) ||
      (event.type !== 'message' && !(allowAppMentions && event.type === 'app_mention')) || event.channel !== channelId || event.subtype !== undefined || event.bot_id !== undefined || event.bot_profile !== undefined || event.app_id !== undefined ||
      !id(event.user) || typeof event.text !== 'string' || !event.text.trim()) return { kind: 'ignored' }
  const messageText = event.text.replace(/\0/g, '').trim().slice(0, allowAppMentions ? 24000 : 4000)
  if (!messageText) return { kind: 'ignored' }
  const message: SlackTriageMessage = { eventId: payload.event_id, teamId: payload.team_id, channelId, userId: event.user, text: messageText }
  const threadTs = Object.hasOwn(event, 'thread_ts') ? event.thread_ts : event.ts
  if (allowAppMentions) {
    message.eventType = event.type
    if (typeof payload.api_app_id === 'string' && /^A[A-Z0-9]{5,63}$/.test(payload.api_app_id)) message.appId = payload.api_app_id
    if (typeof event.ts === 'string' && /^\d{1,16}\.\d{6}$/.test(event.ts)) message.messageTs = event.ts
    if (typeof threadTs === 'string' && /^\d{1,16}\.\d{6}$/.test(threadTs)) message.threadTs = threadTs
  }
  return { kind: 'message', message }
}

