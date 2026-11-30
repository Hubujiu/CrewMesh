import { json } from './http-response.js'
import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { buglyIssueStatuses } from '../shared/bugly.js'
import type { BuglyBindingInput, BuglyIssueStatus, BuglyMappings, BuglyReceiptView, BuglyWritebackView } from '../shared/bugly.js'
import { taskPriorities } from '../shared/project.js'
import type { TaskInput, TaskStatus } from '../shared/project.js'
import { readWebhookBody, WebhookRequestError } from './webhook-request.js'

export interface BuglyBinding extends BuglyBindingInput {
  id: string
  ownerId: string
  productKey?: string
  mappings: BuglyMappings
}

export interface BuglyReceipt extends BuglyReceiptView {
  bindingId: string
  issueType: string
}

export interface BuglyWriteback extends BuglyWritebackView {
  bindingId: string
  statusId: string
  operator: string
  attempts: number
  dueAt: number
}

export interface BuglyConfiguration {
  hook?: { id: string; ownerId: string; secret: string }
  credentials?: { apiId: string; apiKey: string }
  defaults: BuglyMappings
  bindings: BuglyBinding[]
  receipts: BuglyReceipt[]
  writebacks: BuglyWriteback[]
}

export const emptyBuglyMappings = (): BuglyMappings => ({ statuses: [], priorities: [] })

export class BuglyWebhookError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export class BuglyWritebackError extends Error {
  constructor(message: string, readonly retryable = false) { super(message) }
}

export interface BuglyTicket {
  productId: string
  projectName: string
  issueKey: string
  issueType: string
  fields: Record<string, unknown>
}

export interface BuglyProvider {
  setStatus(input: {
    credentials: NonNullable<BuglyConfiguration['credentials']>
    productId: string
    productKey: string
    issueKey: string
    issueType: string
    issueStatus: BuglyIssueStatus
    operator: string
  }): Promise<void>
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function buglyIdentifier(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9_.-]{1,128}$/i.test(value)
}

function field(value: unknown, max: number) {
  return typeof value === 'string' ? value.replaceAll('\0', '').trim().slice(0, max) : ''
}

export function parseBuglyTicket(value: unknown): BuglyTicket {
  if (!object(value) || !buglyIdentifier(value.ProductID) || !buglyIdentifier(value.IssueKey) || !buglyIdentifier(value.IssueType) ||
      typeof value.ProjectName !== 'string' || !value.ProjectName.trim() || value.ProjectName.trim().length > 120 || !object(value.FieldValues)) {
    throw new BuglyWebhookError(400, 'Bugly 提单格式无效。')
  }
  return { productId: value.ProductID, projectName: value.ProjectName.trim(), issueKey: value.IssueKey, issueType: value.IssueType, fields: value.FieldValues }
}

function plainMarkdown(value: string) {
  const entities: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: ' ' }
  return value.replace(/<br\s*\/?>|<\/(?:p|div|li|pre)>/gi, '\n').replace(/<\/?[a-z][^<>]*>/gi, '')
    .replace(/&(lt|gt|amp|quot|apos|nbsp);/g, (_, name: string) => entities[name])
    .replace(/[\\`*_{}[\]()#+.!|<>~-]/g, '\\$&')
}

export function buglyTaskInput(ticket: BuglyTicket, binding: BuglyBinding, defaults: BuglyMappings, levels?: number): TaskInput {
  const { fields } = ticket
  const source = field(fields.priority, 100).toLowerCase()
  const priority = (binding.mappings.priorities.find(item => item.source === source) ?? defaults.priorities.find(item => item.source === source))?.priority
  const details = plainMarkdown(field(fields.description, 22000)).trim()
  const identities = [ ['提单人', fields.reporter], ['处理人', fields.current_owner] ].flatMap(([label, value]) => {
    const name = field(value, 120)
    return name ? [`${label}（Bugly） ${plainMarkdown(name.replace(/\s+/g, ' '))}`] : []
  })
  const metadata = [`Bugly 缺陷 ${plainMarkdown(ticket.issueKey)}`, ...identities].join('\n\n')
  const title = field(fields.title, 200).replace(/\s+/g, ' ') || `Bugly ${ticket.issueType} ${ticket.issueKey}`.slice(0, 200)
  return {
    title, description: (details ? `${metadata}\n\n${details}` : metadata).slice(0, 24000), typeId: binding.typeId,
    priority: priority === 'lowest' && levels !== 5 ? undefined : priority,
  }
}

export function parseBuglyMappings(value: unknown, validStatusIds: ReadonlySet<string>, priorityLevels?: number): BuglyMappings {
  if (!object(value) || !Array.isArray(value.statuses) || value.statuses.length > 200 || !Array.isArray(value.priorities) || value.priorities.length > 40) {
    throw new Error('Bugly 映射格式无效。')
  }
  const statuses = new Map<string, BuglyIssueStatus>()
  for (const row of value.statuses) {
    if (!object(row) || typeof row.statusId !== 'string' || !validStatusIds.has(row.statusId) || statuses.has(row.statusId) ||
      typeof row.issueStatus !== 'string' || !Object.hasOwn(buglyIssueStatuses, row.issueStatus)) throw new Error('请选择有效且唯一的任务状态。')
    statuses.set(row.statusId, row.issueStatus as BuglyIssueStatus)
  }
  const priorities = new Map<string, keyof typeof taskPriorities>()
  for (const row of value.priorities) {
    const source = object(row) && typeof row.source === 'string' ? row.source.trim().toLowerCase() : ''
    if (!object(row) || !source || source.length > 100 || priorities.has(source) || typeof row.priority !== 'string' ||
      !Object.hasOwn(taskPriorities, row.priority) || (row.priority === 'lowest' && priorityLevels !== 5)) throw new Error('请选择有效且唯一的 Bugly 优先级。')
    priorities.set(source, row.priority as keyof typeof taskPriorities)
  }
  return { statuses: [...statuses].map(([statusId, issueStatus]) => ({ statusId, issueStatus })), priorities: [...priorities].map(([source, priority]) => ({ source, priority })) }
}

export function mappedBuglyStatus(binding: BuglyBinding, defaults: BuglyMappings, status: TaskStatus): BuglyIssueStatus | undefined {
  return (binding.mappings.statuses.find(item => item.statusId === status.id) ?? defaults.statuses.find(item => item.statusId === (status.organizationStatusId ?? status.id)))?.issueStatus
}

function authorize(expected: string, provided: string) {
  const hash = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(hash(expected), hash(provided))
}

export async function handleBuglyWebhook(request: IncomingMessage, response: ServerResponse, store: {
  buglyWebhookSecret(id: string): string | undefined
  ingestBuglyWebhook(id: string, key: string, ticket: BuglyTicket): string
}, url: URL) {
  const reply = (status: number, message: string, taskUrl?: string) => {
    const body = taskUrl ? { code: 0, message, url: taskUrl } : { code: status, message }
    json(response, status, body, { 'Referrer-Policy': 'no-referrer' })
  }
  if (request.method !== 'POST') { reply(405, '请使用 POST。'); return }
  const id = /^\/api\/webhooks\/bugly\/([a-z0-9_-]{32})$/i.exec(url.pathname)?.[1]
  const keys = url.searchParams.getAll('key')
  const key = keys.length === 1 && /^[a-z0-9_-]{43}$/i.test(keys[0]) ? keys[0] : undefined
  const expected = id && store.buglyWebhookSecret(id)
  if (!id || !key || !expected || !authorize(expected, key)) { reply(401, 'Webhook 认证失败。'); return }
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') { reply(415, '请发送 JSON 提单。'); return }
  try {
    const raw = await readWebhookBody(request, 384 * 1024)
    let input: unknown
    try { input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)) }
    catch { throw new BuglyWebhookError(400, 'Bugly 提单格式无效。') }
    // Check again after reading the body so a revoked URL cannot commit a task.
    const live = store.buglyWebhookSecret(id)
    if (!live || !authorize(live, key)) throw new BuglyWebhookError(401, 'Webhook 认证失败。')
    reply(200, 'success', store.ingestBuglyWebhook(id, key, parseBuglyTicket(input)))
  } catch (error) {
    if (error instanceof BuglyWebhookError || error instanceof WebhookRequestError) reply(error.status, error.message)
    else reply(500, '无法接收 Bugly 提单，请重试。')
  }
}

export const buglyOpenApiUrl = 'https://api.bugly.tds.qq.com/v1/issue/modify_issue_status'

export function buglyAuthorization(apiId: string, apiKey: string, body: string, timestamp: number, nonce: number) {
  const sign = (text: string) => encodeURIComponent(Buffer.from(createHmac('sha256', apiKey).update(text).digest('hex')).toString('base64'))
  const canonical = `apiID=${encodeURIComponent(apiId)}&hashedPayload=${sign(body)}&nonce=${nonce}&signMethod=HmacSHA256&timestamp=${timestamp}&version=202100`
  return `${canonical}&signature=${sign(canonical)}`
}

export function createBuglyProvider(fetchRequest: typeof fetch = fetch): BuglyProvider {
  return { async setStatus({ credentials, productId, productKey, issueKey, issueType, issueStatus, operator }) {
    const body = JSON.stringify({ product_id: productId, issue_key: issueKey, issue_type: issueType, operator, issue_status: issueStatus })
    const timestamp = Math.floor(Date.now() / 1000)
    let response: Response
    try {
      response = await fetchRequest(buglyOpenApiUrl, {
        method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: {
          'Content-Type': 'application/json', 'X-ProductId': productId, 'X-ProductKey': productKey,
          Authorization: buglyAuthorization(credentials.apiId, credentials.apiKey, body, timestamp, randomInt(100_000, 1_000_000_000)),
        },
      })
    } catch { throw new BuglyWritebackError('连接 Bugly 失败，无法确认本次回写。', true) }
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      throw new BuglyWritebackError(`Bugly 回写请求失败（HTTP ${response.status}）。`, response.status === 408 || response.status === 429 || response.status >= 500)
    }
    const reader = response.body?.getReader()
    let result: unknown
    try {
      const chunks: Uint8Array[] = []
      let bytes = 0
      if (!reader) throw new Error('empty response')
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        bytes += value.length
        if (bytes > 64 * 1024) throw new Error('response too large')
        chunks.push(value)
      }
      result = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      void reader?.cancel().catch(() => {})
      throw new BuglyWritebackError('Bugly 返回了无法确认的回写结果。', true)
    }
    finally { reader?.releaseLock() }
    const envelope = object(result) && object(result.baseRsp) ? result.baseRsp : result
    if (!object(envelope) || envelope.code !== 0) throw new BuglyWritebackError('Bugly 未确认回写成功，请检查接口权限和产品密钥。')
  } }
}
