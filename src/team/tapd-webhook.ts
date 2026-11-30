import { json } from './http-response.js'
import { createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isTapdProjectId, isTapdWorkId, tapdWebhookPath } from '../shared/tapd.js'
import type { TapdKind } from '../shared/tapd.js'
import { readWebhookBody, WebhookRequestError } from './webhook-request.js'

export interface TapdWebhookEvent {
  projectId: string
  itemId: string
  kind: TapdKind
  action: 'create' | 'update' | 'status_change' | 'delete'
  createdAt: number
  receipt: string
}
type Endpoint = { projectId: string; secret: string }

const digest = (value: string) => createHash('sha256').update(value).digest()
const fields = ['event', 'workspace_id', 'id', 'event_id', 'created', 'secret']

function readTapdEvent(text: string, format: string) {
  if (format === 'application/x-www-form-urlencoded') {
    const params = new URLSearchParams(text)
    if (fields.some(key => params.getAll(key).length > 1)) throw new SyntaxError()
    return Object.fromEntries(fields.map(key => [key, params.get(key)]))
  }
  const parsed: unknown = JSON.parse(text, (key: string, value: unknown, context?: { source?: string }) =>
    ['id', 'workspace_id', 'event_id'].includes(key) && typeof value === 'number' &&
    /^\d+$/.test(context?.source ?? '') ? context!.source : value)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new SyntaxError()
  return parsed as Record<string, unknown>
}

function parseTapdEvent(value: Record<string, unknown>): TapdWebhookEvent | undefined {
  const type = typeof value.event === 'string' && /^(story|bug)::(create|update|status_change|delete)$/.exec(value.event)
  if (!type) return
  const projectId = value.workspace_id
  const itemId = value.id
  const date = typeof value.created === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value.created)
    ? Date.parse(value.created.replace(' ', 'T') + '+08:00') : NaN
  if (!isTapdProjectId(projectId) || !isTapdWorkId(itemId) || !Number.isFinite(date) || date > Date.now() + 600_000) {
    throw new WebhookRequestError(400, 'TAPD 事件缺少有效的项目、工作项或时间。')
  }
  const natural = [type[0], projectId, itemId, date].join(':')
  const receipt = typeof value.event_id === 'string' && /^\d{1,24}$/.test(value.event_id) ? value.event_id + ':' + natural : natural
  return { projectId, itemId, kind: type[1] as TapdKind, action: type[2] as TapdWebhookEvent['action'], createdAt: date, receipt }
}

export async function handleTapdWebhook(request: IncomingMessage, response: ServerResponse, store: {
  tapdWebhook(id: string): Endpoint | undefined
  ingestTapdWebhook(id: string, event: TapdWebhookEvent): boolean
}, pathname: string) {
  const id = pathname.slice(tapdWebhookPath.length)
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) { json(response, 404, { error: '接口不存在。' }); return }
  if (request.method !== 'POST') { json(response, 405, { error: '请使用 POST。' }); return }
  if (!store.tapdWebhook(id)) { json(response, 401, { error: 'TAPD Webhook 认证失败。' }); return }
  const contentType = request.headers['content-type']?.split(';')[0].trim().toLowerCase()
  if (contentType !== 'application/json' && contentType !== 'application/x-www-form-urlencoded') {
    json(response, 415, { error: '请发送 JSON 或表单事件。' })
    return
  }
  try {
    const raw = await readWebhookBody(request, 128 * 1024)
    let payload: Record<string, unknown>
    try { payload = readTapdEvent(new TextDecoder('utf-8', { fatal: true }).decode(raw), contentType) }
    catch { throw new WebhookRequestError(400, 'TAPD 事件格式无效。') }
    const endpoint = store.tapdWebhook(id)
    if (!endpoint || typeof payload.secret !== 'string' || payload.secret.length > 128 ||
      !timingSafeEqual(digest(endpoint.secret), digest(payload.secret))) {
      throw new WebhookRequestError(401, 'TAPD Webhook 认证失败。')
    }
    const event = parseTapdEvent(payload)
    if (event && (event.projectId !== endpoint.projectId || !store.ingestTapdWebhook(id, event))) {
      throw new WebhookRequestError(403, 'TAPD 事件与链路绑定的项目不符。')
    }
    json(response, 200, { accepted: !!event })
  } catch (error) {
    if (error instanceof WebhookRequestError) json(response, error.status, { error: error.message })
    else json(response, 503, { error: 'TAPD 事件暂时无法接收，请重试。' })
  }
}
