import { json } from './http-response.js'
import { createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http'
import { repositoryWebhookPaths } from '../shared/gitlab.js'
import type { RepositoryWebhookKind } from '../shared/gitlab.js'
import type { GitLabEvent } from './gitlab-webhook.js'
import { parseGongfengWebhook } from './repository-gongfeng-webhook.js'
import { parseRepositoryV5Webhook } from './repository-v5-webhook.js'
import { readWebhookBody, WebhookRequestError } from './webhook-request.js'

const digest = (value: string) => createHash('sha256').update(value).digest()

function providerHeader(headers: IncomingHttpHeaders, kind: RepositoryWebhookKind, field: 'token' | 'event') {
  if (kind === 'gitee') return headers[`x-gitee-${field}`]
  if (kind === 'gitcode') return headers[`x-gitcode-${field}`]
  const primary = headers[`x-${field}`]
  const compatible = headers[`x-gitlab-${field}`]
  if (primary !== undefined && compatible !== undefined && primary !== compatible) return
  return primary ?? compatible
}

export async function handleRepositoryWebhook(request: IncomingMessage, response: ServerResponse, store: {
  repositoryWebhookSecret(id: string, kind: RepositoryWebhookKind): string | undefined
  ingestRepositoryWebhook(id: string, kind: RepositoryWebhookKind, event: GitLabEvent): number | Promise<number>
}, pathname: string, kind: RepositoryWebhookKind) {
  const prefix = repositoryWebhookPaths[kind]
  const id = pathname.startsWith(prefix) && /^[a-f0-9-]{36}$/i.test(pathname.slice(prefix.length)) ? pathname.slice(prefix.length) : undefined
  const token = providerHeader(request.headers, kind, 'token')
  const valid = () => {
    const secret = id && store.repositoryWebhookSecret(id, kind)
    return typeof token === 'string' && /^[a-z0-9_-]{43}$/i.test(token) && !!secret && timingSafeEqual(digest(token), digest(secret))
  }
  if (request.method !== 'POST') { json(response, 405, { error: '请使用 POST。' }); return }
  if (!id || !valid()) { json(response, 401, { error: 'Webhook 认证失败。' }); return }
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') { json(response, 415, { error: '请发送 JSON 事件。' }); return }
  const eventHeader = providerHeader(request.headers, kind, 'event')
  if (kind === 'gongfeng' && request.headers['x-event'] !== undefined && eventHeader === undefined) {
    json(response, 400, { error: 'Webhook 事件头互相冲突。' })
    return
  }
  try {
    const raw = await readWebhookBody(request, 2 * 1024 * 1024)
    let body: unknown
    try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)) }
    catch { throw new WebhookRequestError(400, 'Webhook 事件格式无效。') }
    if (!valid()) throw new WebhookRequestError(401, 'Webhook 认证失败。')
    const name = typeof eventHeader === 'string' ? eventHeader : ''
    const event = kind === 'gongfeng' ? parseGongfengWebhook(name, body) : parseRepositoryV5Webhook(kind, name, body)
    json(response, 200, { applied: event ? await store.ingestRepositoryWebhook(id, kind, event) : 0 })
  } catch (error) {
    if (error instanceof WebhookRequestError) json(response, error.status, { error: error.message })
    else json(response, 500, { error: 'Webhook 事件处理失败。' })
  }
}
