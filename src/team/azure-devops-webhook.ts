import { json } from './http-response.js'
import { createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { azureId, azureWebhookPath } from '../shared/azure-devops.js'
import { gitLabObject } from './gitlab-contract.js'
import { readWebhookBody, WebhookRequestError } from './webhook-request.js'

export type AzureWebhookEvent =
  | { projectId: string; deliveryId: string; kind: 'workItem'; id: number }
  | { projectId: string; deliveryId: string; kind: 'pullRequest'; repositoryId: string; id: number }
  | { projectId: string; deliveryId: string; kind: 'push'; repositoryId: string; pushId: number }

const guid = azureId
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
const hash = (value: string) => createHash('sha256').update(value).digest()

export function parseAzureDevOpsWebhook(payload: unknown): AzureWebhookEvent | undefined {
  const data = gitLabObject(payload), resource = gitLabObject(data?.resource)
  const container = gitLabObject(gitLabObject(data?.resourceContainers)?.project)
  if (!data || !resource || !guid(data.id) || !guid(container?.id) || data.publisherId !== 'tfs') return
  const projectId = container.id.toLowerCase(), deliveryId = data.id.toLowerCase()
  const repository = gitLabObject(resource.repository)
  const repoProject = gitLabObject(repository?.project)
  const projectCandidates = [resource.projectId, repoProject?.id].filter(value => value !== undefined && value !== null)
  if (projectCandidates.some(value => !guid(value) || value.toLowerCase() !== projectId)) return
  if (data.eventType === 'workitem.created' || data.eventType === 'workitem.updated') {
    const revision = gitLabObject(resource.revision)
    // Update-resource versions may use id for the update number and workItemId for the item.
    const id = resource.workItemId ?? revision?.id ?? resource.id
    if (!positive(id) || resource.workItemId !== undefined && revision?.id !== undefined && revision.id !== id) return
    return { kind: 'workItem', projectId, deliveryId, id }
  }
  if (!guid(repository?.id)) return
  const repositoryId = repository.id.toLowerCase()
  if (data.eventType === 'git.pullrequest.created' || data.eventType === 'git.pullrequest.updated' || data.eventType === 'git.pullrequest.merged') {
    if (!positive(resource.pullRequestId)) return
    return { kind: 'pullRequest', projectId, deliveryId, repositoryId, id: resource.pullRequestId }
  }
  if (data.eventType === 'git.push') {
    if (!positive(resource.pushId)) return
    return { kind: 'push', projectId, deliveryId, repositoryId, pushId: resource.pushId }
  }
}

export async function handleAzureDevOpsWebhook(request: IncomingMessage, response: ServerResponse, store: {
  azureWebhookSecret(id: string): string | undefined
  ingestAzureWebhook(id: string, event: AzureWebhookEvent): Promise<number>
}, pathname: string) {
  const id = pathname.startsWith(azureWebhookPath) ? pathname.slice(azureWebhookPath.length) : ''
  if (!guid(id)) { json(response, 404, { error: '接口不存在。' }); return }
  if (request.method !== 'POST') { json(response, 405, { error: '请使用 POST。' }); return }
  const authorization = request.headers.authorization
  const match = typeof authorization === 'string' ? /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(authorization) : null
  let token = ''
  if (match) {
    const decoded = Buffer.from(match[1], 'base64')
    if (decoded.toString('base64') === match[1]) {
      const credentials = decoded.toString('utf8')
      if (/^crewmesh:[a-z0-9_-]{43}$/i.test(credentials)) token = credentials.slice('crewmesh:'.length)
    }
  }
  const valid = () => {
    const secret = store.azureWebhookSecret(id)
    return !!token && !!secret && timingSafeEqual(hash(token), hash(secret))
  }
  if (!valid()) { json(response, 401, { error: 'Webhook 认证失败。' }); return }
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') { json(response, 415, { error: '请发送 JSON 事件。' }); return }
  try {
    const raw = await readWebhookBody(request, 2 * 1024 * 1024)
    let body: unknown
    try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)) }
    catch { throw new WebhookRequestError(400, 'Webhook 事件格式无效。') }
    if (!valid()) throw new WebhookRequestError(401, 'Webhook 认证失败。')
    const event = parseAzureDevOpsWebhook(body)
    json(response, 200, { applied: event ? await store.ingestAzureWebhook(id, event) : 0 })
  } catch (error) {
    if (error instanceof WebhookRequestError) json(response, error.status, { error: error.message })
    else json(response, 500, { error: 'Webhook 事件处理失败。' })
  }
}
