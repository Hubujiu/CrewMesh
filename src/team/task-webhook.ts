import { json } from './http-response.js'
import { readWebhookBody, WebhookRequestError } from './webhook-request.js'
import { slackAgentWebhookPath, slackTaskWebhookPath, taskWebhookPath } from '../shared/webhook.js'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { TeamStore } from './store.js'

const maxBodyBytes = 24 * 1024

export async function handleTaskWebhook(request: IncomingMessage, response: ServerResponse, store: TeamStore, path: string) {
  const slackAgent = path.startsWith(slackAgentWebhookPath)
  const slack = slackAgent || path.startsWith(slackTaskWebhookPath)
  const id = path.slice(slackAgent ? slackAgentWebhookPath.length : slack ? slackTaskWebhookPath.length : taskWebhookPath.length)
  if (!/^[a-f0-9-]{36}$/.test(id) || request.method !== 'POST') throw new WebhookRequestError(404, '接口不存在。')
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new WebhookRequestError(415, 'Webhook 需要 application/json。')
  }
  const header = (name: string) => {
    const value = request.headers[name]
    return typeof value === 'string' ? value : ''
  }
  const signature = header(slack ? 'x-slack-signature' : 'x-crewmesh-signature')
  const timestamp = header(slack ? 'x-slack-request-timestamp' : 'x-crewmesh-timestamp')
  const delivery = header('x-crewmesh-delivery')
  if (!signature || !timestamp || (!slack && !delivery)) throw new WebhookRequestError(401, 'Webhook 签名无效或已过期。')
  const limit = slack ? 256 * 1024 : maxBodyBytes
  const body = await readWebhookBody(request, limit)
  const outcome = slackAgent ? store.ingestSlackAgentWebhook(id, { rawBody: body, signature, timestamp }) : slack ? store.ingestSlackWebhook(id, { rawBody: body, signature, timestamp }) : (() => {
    const accepted = store.ingestTaskWebhook(id, { signature, timestamp, delivery, body })
    return { accepted, duplicate: !accepted }
  })()
  const status = !slack && 'accepted' in outcome && outcome.accepted ? 201 : 200
  json(response, status, outcome, { 'Content-Type': 'application/json' })
}
