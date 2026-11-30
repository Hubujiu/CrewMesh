import { json } from './http-response.js'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { automationWebhookPath } from '../shared/webhook.js'
import type { TeamStore } from './store.js'
import { readWebhookBody, WebhookRequestError } from './webhook-request.js'

const maxBodyBytes = 4096
export async function handleAutomationWebhook(request: IncomingMessage, response: ServerResponse, store: TeamStore, path: string) {
  const id = path.slice(automationWebhookPath.length)
  if (request.method !== 'POST' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) throw new WebhookRequestError(404, '接口不存在。')
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') throw new WebhookRequestError(415, 'Webhook 需要 application/json。')
  const header = (name: string) => {
    const count = request.rawHeaders.filter((_, index) => index % 2 === 0 && request.rawHeaders[index].toLowerCase() === name).length
    const value = request.headers[name]
    return count === 1 && typeof value === 'string' ? value : ''
  }
  const signature = header('x-crewmesh-signature'), timestamp = header('x-crewmesh-timestamp'), delivery = header('x-crewmesh-delivery')
  if (!signature || !timestamp || !delivery) throw new WebhookRequestError(401, 'Webhook 签名无效或已过期。')
  const body = await readWebhookBody(request, maxBodyBytes)
  const result = store.ingestAutomationWebhook(id, { signature, timestamp, delivery, body })
  json(response, result.accepted ? 202 : 200, result, { 'Content-Type': 'application/json' })
}
