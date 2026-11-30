import { randomUUID } from 'node:crypto'
import type { CrewArguments, CrewJson } from '../shared/crew-integrations.js'
import type { OAuthCrewSecret } from './crew-vault.js'

const defaultVersion = '2025-11-25'
const versions = new Set([defaultVersion, '2025-06-18', '2025-03-26'])
const decoder = new TextDecoder('utf-8', { fatal: true })

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

async function jsonBody(response: Response, limit: number): Promise<unknown> {
  if (!response.body) throw new Error('连接器响应为空。')
  const reader = response.body.getReader(), chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      size += next.value.length
      if (size > limit) throw new Error('连接器响应超过大小限制。')
      chunks.push(next.value)
    }
    return JSON.parse(decoder.decode(Buffer.concat(chunks)))
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock() }
}

async function rpcBody(response: Response, id: string): Promise<Record<string, unknown>> {
  const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()
  if (type === 'application/json') {
    const answer = record(await jsonBody(response, 512 * 1024))
    if (answer?.jsonrpc === '2.0' && answer.id === id) return answer
  } else if (type === 'text/event-stream' && response.body) {
    const reader = response.body.getReader(), utf8 = new TextDecoder('utf-8', { fatal: true })
    let pending = '', size = 0
    try {
      for (;;) {
        const next = await reader.read()
        if (next.done) break
        size += next.value.byteLength
        if (size > 512 * 1024) throw new Error('MCP 事件响应超过大小限制。')
        pending += utf8.decode(next.value, { stream: true })
        let frame: RegExpExecArray | null
        while ((frame = /\r?\n\r?\n/.exec(pending))) {
          const data = pending.slice(0, frame.index).split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n')
          pending = pending.slice(frame.index + frame[0].length)
          if (!data) continue
          const answer = record(JSON.parse(data))
          if (answer?.jsonrpc === '2.0' && answer.id === id) return answer
        }
      }
    } finally { await reader.cancel().catch(() => undefined); reader.releaseLock() }
  } else await response.body?.cancel().catch(() => undefined)
  throw new Error('第三方 MCP 返回无效的协议响应。')
}

export async function useCrewMcp<T>(url: string, authorization: string | undefined, signal: AbortSignal, operation: (request: (method: string, params: unknown) => Promise<Record<string, unknown>>) => Promise<T>): Promise<T> {
  let version: string | undefined, sessionId: string | undefined
  const headers = () => ({ 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
    ...(authorization ? { Authorization: authorization } : {}), ...(version ? { 'MCP-Protocol-Version': version } : {}),
    ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}) })
  const post = async (payload: object, activeSignal: AbortSignal) => {
    const response = await fetch(url, { method: 'POST', headers: headers(), redirect: 'error', signal: activeSignal, body: JSON.stringify(payload) })
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      throw new Error(`第三方 MCP 返回 HTTP ${response.status}。`)
    }
    return response
  }
  const request = async (method: string, params: unknown) => {
    const id = randomUUID(), activeSignal = AbortSignal.any([signal, AbortSignal.timeout(20_000)])
    const response = await post({ jsonrpc: '2.0', id, method, params }, activeSignal)
    const session = response.headers.get('Mcp-Session-Id')
    const responseValue = await rpcBody(response, id)
    if (method === 'initialize' && session) {
      if (!/^[\x21-\x7e]{1,256}$/.test(session)) throw new Error('第三方 MCP 会话标识无效。')
      sessionId = session
    }
    if (responseValue.error) throw new Error('第三方 MCP 未接受此请求。')
    const result = record(responseValue.result)
    if (!result) throw new Error('第三方 MCP 返回无效的结果。')
    return result
  }
  try {
    const initialized = await request('initialize', { protocolVersion: defaultVersion, capabilities: {}, clientInfo: { name: 'CrewMesh', version: '1.0.0' } })
    if (typeof initialized.protocolVersion !== 'string' || !versions.has(initialized.protocolVersion) || !record(initialized.capabilities)?.tools) {
      throw new Error('第三方 MCP 未提供受支持的工具协议。')
    }
    version = initialized.protocolVersion
    const ack = await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, AbortSignal.any([signal, AbortSignal.timeout(5_000)]))
    await ack.body?.cancel().catch(() => undefined)
    return await operation(request)
  } finally {
    if (sessionId) {
      const response = await fetch(url, { method: 'DELETE', headers: headers(), redirect: 'error', signal: AbortSignal.timeout(1_500) }).catch(() => undefined)
      await response?.body?.cancel().catch(() => undefined)
    }
  }
}

function scrub(value: unknown, secrets: readonly string[]): CrewJson {
  if (typeof value === 'string') return secrets.reduce((text, secret) => secret ? text.split(secret).join('[已隐藏凭据]') : text, value)
  if (Array.isArray(value)) return value.map(item => scrub(item, secrets))
  const object = record(value)
  if (object) return Object.fromEntries(Object.entries(object).map(([key, item]) => [scrub(key, secrets) as string, scrub(item, secrets)]))
  return typeof value === 'number' || typeof value === 'boolean' ? value : null
}

export function boundedCrewMcpResult(result: unknown, authorization?: string): CrewJson {
  const secret = authorization?.slice(authorization.indexOf(' ') + 1) ?? ''
  const decoded = authorization?.startsWith('Basic ') ? Buffer.from(secret, 'base64').toString('utf8') : ''
  const scrubbed = scrub(result, [authorization ?? '', secret, decoded, decoded.slice(decoded.indexOf(':') + 1)])
  const content = JSON.stringify(scrubbed)
  if (Buffer.byteLength(content) <= 24_000) return scrubbed
  return { excerpt: content.slice(0, 6_000), truncated: true }
}

export async function describeCrewMcpTool(url: string, authorization: string | undefined, tool: string, signal: AbortSignal) {
  return useCrewMcp(url, authorization, signal, async request => {
    let cursor: string | undefined
    for (let attempt = 0; attempt < 8; attempt++) {
      const result = await request('tools/list', cursor ? { cursor } : {})
      const entry = Array.isArray(result.tools) && result.tools.map(record).find(item => item?.name === tool)
      if (entry) return boundedCrewMcpResult({ name: entry.name, description: entry.description, inputSchema: entry.inputSchema }, authorization)
      if (typeof result.nextCursor !== 'string' || !result.nextCursor || result.nextCursor === cursor || result.nextCursor.length > 512) break
      cursor = result.nextCursor
    }
    throw new Error('连接器没有公开这个已授权的工具。')
  })
}

export function callCrewMcpTool(url: string, authorization: string | undefined, tool: string, args: CrewArguments, signal: AbortSignal) {
  return useCrewMcp(url, authorization, signal, async request => {
    const result = await request('tools/call', { name: tool, arguments: args })
    return { isError: result.isError === true, result: boundedCrewMcpResult(result, authorization) }
  })
}

export async function exchangeCrewOAuth(input: {
  tokenUrl: string; clientId: string; clientSecret?: string; resource: string; fields: Record<string, string>; previousRefresh?: string;
}, signal: AbortSignal): Promise<OAuthCrewSecret> {
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }
  const body = new URLSearchParams({ ...input.fields, resource: input.resource })
  if (input.clientSecret) {
    const encode = (value: string) => new URLSearchParams({ value }).toString().slice(6)
    headers.Authorization = 'Basic ' + Buffer.from(`${encode(input.clientId)}:${encode(input.clientSecret)}`).toString('base64')
  } else body.set('client_id', input.clientId)
  const response = await fetch(input.tokenUrl, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) })
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error('第三方 OAuth 未授予访问权限。请重新连接。')
  }
  const result = record(await jsonBody(response, 32_768))
  const valid = (value: unknown): value is string => typeof value === 'string' && /^[\x21-\x7e]{1,16384}$/.test(value)
  if (!result || !valid(result.access_token) || typeof result.token_type !== 'string' || result.token_type.toLowerCase() !== 'bearer' ||
    (result.refresh_token !== undefined && !valid(result.refresh_token))) throw new Error('第三方 OAuth 返回无效的凭据。')
  const expires = result.expires_in
  if (expires !== undefined && (typeof expires !== 'number' || !Number.isFinite(expires) || expires <= 0 || expires > 31536000)) throw new Error('第三方 OAuth 返回无效的过期时间。')
  return { type: 'oauth', tokenUrl: input.tokenUrl, clientId: input.clientId, clientSecret: input.clientSecret,
    accessToken: result.access_token, refreshToken: result.refresh_token ?? input.previousRefresh, expiresAt: expires === undefined ? 0 : Date.now() + expires * 1000 }
}
