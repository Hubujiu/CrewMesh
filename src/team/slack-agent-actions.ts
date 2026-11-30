import { verifySlackRequest } from './slack-events.js'
import { slackAgentActionId } from '../shared/slack-agent-app.js'
import { WebhookRequestError } from './webhook-request.js'

export const maxSlackAgentActionBytes = 256 * 1024

export interface SlackAgentAction {
  workspaceId: string; channelId: string; userId: string; appId?: string; messageTs: string; threadTs: string; text: string; responseUrl?: string
}

/** Call with the binding's signing secret; only returns authenticated message content. */
export function parseSlackAgentAction(signingSecret: string, request: { rawBody: Buffer; timestamp: string; signature: string }): SlackAgentAction {
  const invalid = () => new WebhookRequestError(400, 'Slack 消息操作无效。')
  if (!request || !Buffer.isBuffer(request.rawBody) || request.rawBody.length > maxSlackAgentActionBytes ||
    !verifySlackRequest({ ...request, signingSecret })) throw new WebhookRequestError(401, 'Slack 签名无效或已过期。')
  try {
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(request.rawBody)
    const parts = raw.split('&'); let payload: string | undefined
    for (const part of parts) {
      const i = part.indexOf('=')
      const decode = (value: string) => decodeURIComponent(value.replace(/\+/g, ' '))
      const key = decode(i < 0 ? part : part.slice(0, i)), value = decode(i < 0 ? '' : part.slice(i + 1))
      if (key === 'payload') { if (payload !== undefined) throw invalid(); payload = value }
    }
    if (!payload) throw invalid()
    const body = JSON.parse(payload), message = body?.message
    const object = (value: unknown) => !!value && typeof value === 'object' && !Array.isArray(value)
    const valid = (value: unknown, regex: RegExp): value is string => typeof value === 'string' && regex.test(value)
    const ts = /^\d{1,16}\.\d{6}$/
    if (!object(body) || body.type !== 'message_action' || body.callback_id !== slackAgentActionId ||
      !object(body.team) || !valid(body.team.id, /^T[A-Z0-9]{5,63}$/) || body.is_enterprise_install !== undefined && body.is_enterprise_install !== false ||
      body.team_id !== undefined && body.team_id !== body.team.id ||
      !object(body.channel) || !valid(body.channel.id, /^[CG][A-Z0-9]{5,63}$/) || !object(body.user) ||
      !valid(body.user.id, /^[UW][A-Z0-9]{5,63}$/) || body.user.team_id !== undefined && body.user.team_id !== body.team.id ||
      body.api_app_id !== undefined && !valid(body.api_app_id, /^A[A-Z0-9]{5,63}$/) || !object(message) || message.type !== 'message' ||
      !valid(message.user, /^[UW][A-Z0-9]{5,63}$/) || message.bot_id !== undefined || message.bot_profile !== undefined || message.app_id !== undefined ||
      message.subtype !== undefined || message.team !== undefined && message.team !== body.team.id || !valid(message.ts, ts) || body.message_ts !== undefined && body.message_ts !== message.ts ||
      message.thread_ts !== undefined && !valid(message.thread_ts, ts) || typeof message.text !== 'string' || !message.text.trim() ||
      message.text.length > 24000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(message.text)) throw invalid()
    const responseUrl = valid(body.response_url, /^https:\/\/hooks\.slack\.com\/actions\/T[A-Z0-9]{5,63}\/[0-9A-Za-z_-]{1,80}\/[0-9A-Za-z_-]{1,160}$/) &&
      body.response_url.startsWith(`https://hooks.slack.com/actions/${body.team.id}/`) ? body.response_url : undefined
    return { workspaceId: body.team.id, channelId: body.channel.id, userId: body.user.id, ...(body.api_app_id ? { appId: body.api_app_id } : {}),
      messageTs: message.ts, threadTs: message.thread_ts ?? message.ts, text: message.text, ...(responseUrl ? { responseUrl } : {}) }
  } catch { throw invalid() }
}

export async function sendSlackAgentActionReceipt(action: { accepted: boolean; duplicate?: boolean; responseUrl?: string }, request: typeof fetch = fetch) {
  if (!action.responseUrl) return
  const text = !action.accepted ? '无法提交这条消息。请确认你已连接 Slack 账号，并且是此频道的 Agent 绑定所有者。'
    : action.duplicate ? '这条消息已提交过。' : '消息已加入 CrewMesh 的 Slack 任务助手。返回桌面即可审阅并生成任务。'
  try {
    const response = await request(action.responseUrl, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(4_000),
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ response_type: 'ephemeral', text, replace_original: false, unfurl_links: false }) })
    await response.body?.cancel()
  } catch { /* The inbox remains available when Slack cannot display the receipt. */ }
}
