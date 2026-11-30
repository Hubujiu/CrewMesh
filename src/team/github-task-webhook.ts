import { json } from './http-response.js'
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

export type GitHubTaskEvent = {
  repository: string
  private?: boolean
  kind: 'pull_request' | 'commit'
  action: string
  items: Array<{ id: string; url: string; title: string; text: string; observedAt?: number; state?: 'open' | 'draft' | 'closed' | 'merged' }>
}

export type GitHubIssueEvent = {
  kind: 'issue'
  repository: string
  private?: boolean
  action: 'opened' | 'reopened' | 'closed' | 'edited' | 'assigned' | 'unassigned'
  issue: { number: number; title: string; body: string; state: 'open' | 'closed'; updatedAt: number; assignees?: { id: number; login: string }[] }
}

type WebhookStore = {
  githubTaskWebhookSecret(id: string): string | undefined
  ingestGitHubTaskWebhook(id: string, event: GitHubTaskEvent | GitHubIssueEvent): { linked: number; synced?: number }
  recordGitHubTaskWebhookPing?(id: string): void
}

const limit = 5 * 1024 * 1024
const route = /^\/api\/webhooks\/github\/([A-Za-z0-9_-]{32})$/
const object = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value)
const str = (value: unknown, max = 65536): value is string => typeof value === 'string' && value.length <= max

function normalize(event: string, payload: unknown): GitHubTaskEvent | GitHubIssueEvent | undefined {
  if (event !== 'pull_request' && event !== 'push' && event !== 'issues') return undefined
  if (event === 'issues' && object(payload) && !['opened', 'reopened', 'closed', 'edited', 'assigned', 'unassigned'].includes(payload.action)) return undefined
  if (!object(payload) || !object(payload.repository) || !str(payload.repository.full_name, 201) || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(payload.repository.full_name)) throw new Error('invalid')
  const repository = payload.repository.full_name.toLowerCase()
  if (repository.split('/').some(name => name === '.' || name === '..')) throw new Error('invalid')
  const privacy = typeof payload.repository.private === 'boolean' ? { private: payload.repository.private } : {}
  if (event === 'issues') {
    const issue = payload.issue
    if (object(issue) && 'pull_request' in issue) return undefined
    if (!object(issue) || !Number.isSafeInteger(issue.number) || issue.number < 1 || !str(issue.title, 4096) || !(issue.body === null || str(issue.body)) || !['open', 'closed'].includes(issue.state)) throw new Error('invalid')
    const updatedAt = typeof issue.updated_at === 'string' ? Date.parse(issue.updated_at) : NaN
    if (!Number.isFinite(updatedAt)) throw new Error('invalid')
    if (issue.assignees !== undefined && (!Array.isArray(issue.assignees) || issue.assignees.some((a: unknown) => !object(a) || !Number.isSafeInteger(a.id) || a.id < 1 || typeof a.login !== 'string' || !/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(a.login)))) throw new Error('invalid')
    return { kind: 'issue', repository, ...privacy, action: payload.action, issue: { number: issue.number, title: issue.title, body: issue.body ?? '', state: issue.state, updatedAt, ...(issue.assignees === undefined ? {} : { assignees: issue.assignees.map((a: any) => ({ id: a.id, login: a.login })) }) } }
  }
  const base = `https://github.com/${repository}`
  if (event === 'pull_request') {
    const pr = payload.pull_request
    if (!object(pr) || !Number.isSafeInteger(pr.number) || pr.number < 1 || !str(pr.title, 4096) || !(pr.body === null || str(pr.body)) || !str(payload.action, 100) || typeof pr.merged !== 'boolean' || !object(pr.head) || !str(pr.head.ref, 1024)) throw new Error('invalid')
    const observedAt = typeof pr.updated_at === 'string' ? Date.parse(pr.updated_at) : NaN
    if (!['open', 'closed'].includes(pr.state) || typeof pr.draft !== 'boolean') throw new Error('invalid')
    const state = pr.merged ? 'merged' : pr.state === 'closed' ? 'closed' : pr.draft ? 'draft' : 'open'
    return { repository, ...privacy, kind: 'pull_request', action: payload.action === 'closed' && pr.merged ? 'merged' : payload.action, items: [{ id: String(pr.number), url: `${base}/pull/${pr.number}`, title: pr.title, text: `${pr.title}\n${pr.body ?? ''}\n${pr.head.ref}`, state, ...(Number.isFinite(observedAt) ? { observedAt } : {}) }] }
  }
  if (!Array.isArray(payload.commits) || payload.commits.length > 2048) throw new Error('invalid')
  const items = payload.commits.map((commit: unknown) => {
    if (!object(commit) || !str(commit.id, 40) || !/^[a-fA-F0-9]{40}$/.test(commit.id) || !str(commit.message)) throw new Error('invalid')
    return { id: commit.id.toLowerCase(), url: `${base}/commit/${commit.id.toLowerCase()}`, title: commit.message.split('\n')[0].slice(0, 4096), text: commit.message }
  })
  return { repository, ...privacy, kind: 'commit', action: 'push', items }
}

export async function handleGitHubTaskWebhook(request: IncomingMessage, response: ServerResponse, store: WebhookStore, path: string) {
  const match = route.exec(path)
  if (!match || request.method !== 'POST') { json(response, 404, { error: '接口不存在。' }); return }
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') { json(response, 415, { error: '请求格式无效。' }); return }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += bytes.length
    if (size > limit) { json(response, 413, { error: '请求过大。' }); return }
    chunks.push(bytes)
  }
  const raw = Buffer.concat(chunks)
  const secret = store.githubTaskWebhookSecret(match[1])
  const signature = request.headers['x-hub-signature-256']
  const validFormat = typeof signature === 'string' && /^sha256=[0-9a-f]{64}$/.test(signature)
  const expected = createHmac('sha256', secret || 'invalid webhook secret').update(raw).digest()
  const actual = validFormat ? Buffer.from(signature.slice(7), 'hex') : Buffer.alloc(32)
  if (!timingSafeEqual(expected, actual) || !secret || !validFormat) { json(response, 401, { error: '请求认证失败。' }); return }
  let event: GitHubTaskEvent | GitHubIssueEvent | undefined
  const eventName = request.headers['x-github-event']
  try {
    const payload: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw))
    if (!object(payload)) throw new Error('invalid')
    if (typeof eventName !== 'string' || !eventName) throw new Error('invalid')
    event = normalize(eventName, payload)
  } catch {
    json(response, 400, { error: '请求格式无效。' })
    return
  }
  try {
    if (eventName === 'ping') store.recordGitHubTaskWebhookPing?.(match[1])
    json(response, 200, event ? store.ingestGitHubTaskWebhook(match[1], event) : { linked: 0 })
  } catch {
    json(response, 503, { error: '暂时无法保存 GitHub 事件。' })
  }
}
