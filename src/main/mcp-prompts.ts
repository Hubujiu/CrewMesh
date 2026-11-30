import { createHash } from 'node:crypto'
import { createInterface } from 'node:readline'
import spawn from 'cross-spawn'
import type { McpServer } from '../shared/codex-acp'
import type { SlashCommandArgument } from '../shared/slash-commands'

export interface DiscoveredMcpPrompt {
  server: string
  name: string
  title?: string
  description: string
  arguments: SlashCommandArgument[]
}

const protocolVersion = '2025-06-18'
const maxPromptsPerServer = 100
const maxPages = 3
const maxRenderedPromptChars = 32_000
const defaultCacheTtlMs = 5 * 60_000

function asObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function normalizePromptList(serverName: string, raw: unknown): DiscoveredMcpPrompt[] {
  if (!Array.isArray(raw)) return []
  const result: DiscoveredMcpPrompt[] = []
  for (const item of raw) {
    const entry = asObject(item)
    const name = asString(entry?.name)?.trim()
    if (!name || /[\s\0\r\n]/.test(name)) continue
    const title = asString(entry?.title)?.trim()
    const description = (asString(entry?.description) ?? title ?? '').trim().slice(0, 240)
    const argsRaw = Array.isArray(entry?.arguments) ? entry.arguments : []
    const args: SlashCommandArgument[] = []
    for (const argItem of argsRaw) {
      const arg = asObject(argItem)
      const argName = asString(arg?.name)?.trim()
      if (!argName || /[\0\r\n]/.test(argName)) continue
      const argDesc = asString(arg?.description)?.trim().slice(0, 160)
      args.push({
        name: argName,
        ...(argDesc ? { description: argDesc } : {}),
        ...(arg?.required === true ? { required: true } : {}),
      })
    }
    result.push({
      server: serverName,
      name,
      ...(title ? { title } : {}),
      description,
      arguments: args,
    })
    if (result.length >= maxPromptsPerServer) break
  }
  return result
}

function renderPromptContentBlock(block: unknown): string {
  const item = asObject(block)
  if (!item) return ''
  const type = asString(item.type)
  if (type === 'text') return asString(item.text) ?? ''
  if (type === 'resource') {
    const resource = asObject(item.resource)
    const uri = asString(resource?.uri) ?? ''
    const text = asString(resource?.text)
    if (text) return uri ? `[Resource: ${uri}]\n${text}` : text
    return uri ? `[Resource: ${uri}]` : ''
  }
  if (type === 'resource_link') {
    const uri = asString(item.uri) ?? ''
    const name = asString(item.name) ?? uri
    return uri ? `[Resource: ${name} (${uri})]` : ''
  }
  return ''
}

export function renderMcpPromptMessages(result: unknown): string {
  const obj = asObject(result)
  const messages = Array.isArray(obj?.messages) ? obj.messages : []
  const rendered: string[] = []
  for (const raw of messages) {
    const message = asObject(raw)
    const role = asString(message?.role) ?? 'user'
    const content = message?.content
    let text = ''
    if (typeof content === 'string') text = content
    else if (Array.isArray(content)) text = content.map(renderPromptContentBlock).filter(Boolean).join('\n')
    else text = renderPromptContentBlock(content)
    text = text.trim()
    if (!text) continue
    rendered.push(messages.length > 1 ? `[${role}]\n${text}` : text)
  }
  const combined = rendered.join('\n\n').trim()
  return combined.slice(0, maxRenderedPromptChars)
}

async function parseHttpRpcPayload(response: Response, expectedId: number): Promise<Record<string, unknown> | undefined> {
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  if (contentType.includes('text/event-stream')) {
    const text = await response.text()
    let matched: Record<string, unknown> | undefined
    for (const line of text.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (!payload || payload === '[DONE]') continue
      try {
        const parsed = asObject(JSON.parse(payload))
        if (parsed && (parsed.id === expectedId || matched === undefined)) {
          matched = parsed
          if (parsed.id === expectedId) break
        }
      } catch {
        // Ignore non-JSON SSE lines
      }
    }
    return matched
  }
  const text = await response.text()
  if (!text.trim()) return undefined
  const parsed: unknown = JSON.parse(text)
  if (Array.isArray(parsed)) {
    return parsed.map(asObject).find(item => item?.id === expectedId)
  }
  return asObject(parsed)
}

async function withHttpMcpSession<T>(
  server: Extract<McpServer, { type: 'http' }>,
  timeoutMs: number,
  transport: typeof fetch,
  run: (request: (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown> | undefined>, capabilities: Record<string, unknown>) => Promise<T>,
): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let nextId = 0
  let sessionId: string | undefined

  const baseHeaders = (): Record<string, string> => ({
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'MCP-Protocol-Version': protocolVersion,
    ...(server.headers ?? {}),
    ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
  })

  async function request(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
    const id = ++nextId
    const response = await transport(server.url, {
      method: 'POST',
      headers: baseHeaders(),
      body: JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }),
      signal: controller.signal,
    })
    const sid = response.headers.get('mcp-session-id')
    if (sid) sessionId = sid
    if (!response.ok) throw new Error(`MCP HTTP ${response.status}`)
    const payload = await parseHttpRpcPayload(response, id)
    const err = asObject(payload?.error)
    if (err) throw new Error(asString(err.message) ?? 'MCP request failed')
    return asObject(payload?.result)
  }

  async function notify(method: string): Promise<void> {
    await transport(server.url, {
      method: 'POST',
      headers: baseHeaders(),
      body: JSON.stringify({ jsonrpc: '2.0', method }),
      signal: controller.signal,
    }).catch(() => undefined)
  }

  try {
    const init = await request('initialize', {
      protocolVersion,
      capabilities: {},
      clientInfo: { name: 'CrewMesh', version: '1.0.0' },
    })
    const capabilities = asObject(init?.capabilities) ?? {}
    await notify('notifications/initialized')
    return await run(request, capabilities)
  } finally {
    clearTimeout(timer)
  }
}

async function withStdioMcpSession<T>(
  server: Exclude<McpServer, { type: 'http' }>,
  cwd: string | undefined,
  timeoutMs: number,
  run: (request: (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown> | undefined>, capabilities: Record<string, unknown>) => Promise<T>,
): Promise<T> {
  const child = spawn(server.command, server.args ?? [], {
    cwd: cwd || process.cwd(),
    env: { ...process.env, ...(server.env ?? {}) },
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  })

  let nextId = 0
  let closed = false
  const pending = new Map<number, { resolve: (value: Record<string, unknown> | undefined) => void; reject: (error: Error) => void }>()

  const failAll = (error: Error) => {
    if (closed) return
    closed = true
    for (const item of pending.values()) item.reject(error)
    pending.clear()
  }

  const lines = createInterface({ input: child.stdout!, crlfDelay: Infinity })
  lines.on('line', line => {
    const trimmed = line.trim()
    if (!trimmed) return
    let parsed: Record<string, unknown> | undefined
    try { parsed = asObject(JSON.parse(trimmed)) } catch { return }
    if (!parsed || typeof parsed.id !== 'number') return
    const waiter = pending.get(parsed.id)
    if (!waiter) return
    pending.delete(parsed.id)
    const err = asObject(parsed.error)
    if (err) waiter.reject(new Error(asString(err.message) ?? 'MCP stdio request failed'))
    else waiter.resolve(asObject(parsed.result))
  })
  child.once('error', error => failAll(error))
  child.once('close', () => failAll(new Error('MCP stdio process closed')))

  const timer = setTimeout(() => {
    failAll(new Error('MCP stdio request timed out'))
    try { child.kill() } catch { /* ignore */ }
  }, timeoutMs)

  function request(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
    if (closed || !child.stdin || child.stdin.destroyed) return Promise.reject(new Error('MCP stdio closed'))
    const id = ++nextId
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) })}\n`)
    })
  }

  function notify(method: string): void {
    if (closed || !child.stdin || child.stdin.destroyed) return
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`)
  }

  try {
    const init = await request('initialize', {
      protocolVersion,
      capabilities: {},
      clientInfo: { name: 'CrewMesh', version: '1.0.0' },
    })
    const capabilities = asObject(init?.capabilities) ?? {}
    notify('notifications/initialized')
    return await run(request, capabilities)
  } finally {
    clearTimeout(timer)
    lines.close()
    try { child.stdin?.end() } catch { /* ignore */ }
    if (child.exitCode === null && !child.killed) {
      try { child.kill() } catch { /* ignore */ }
      await new Promise<void>(resolve => {
        const done = () => { clearTimeout(waitTimer); resolve() }
        const waitTimer = setTimeout(done, 200)
        child.once('close', done)
      })
    }
  }
}

async function listPromptsForServer(
  server: McpServer,
  options: { cwd?: string; timeoutMs?: number; transport?: typeof fetch } = {},
): Promise<DiscoveredMcpPrompt[]> {
  const timeoutMs = options.timeoutMs ?? 3_000
  const transport = options.transport ?? fetch
  const run = async (
    request: (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown> | undefined>,
    capabilities: Record<string, unknown>,
  ): Promise<DiscoveredMcpPrompt[]> => {
    if (!Object.hasOwn(capabilities, 'prompts')) return []
    const collected: DiscoveredMcpPrompt[] = []
    let cursor: string | undefined
    for (let page = 0; page < maxPages && collected.length < maxPromptsPerServer; page++) {
      const result = await request('prompts/list', cursor ? { cursor } : undefined)
      const batch = normalizePromptList(server.name, result?.prompts)
      collected.push(...batch)
      const nextCursor = asString(result?.nextCursor)
      if (!nextCursor || !batch.length) break
      cursor = nextCursor
    }
    return collected.slice(0, maxPromptsPerServer)
  }

  try {
    if ('url' in server) {
      return await withHttpMcpSession(server, timeoutMs, transport, run)
    }
    return await withStdioMcpSession(server, options.cwd, timeoutMs, run)
  } catch {
    return []
  }
}

export async function getMcpServerPrompt(
  server: McpServer,
  promptName: string,
  args: Record<string, string> = {},
  options: { cwd?: string; timeoutMs?: number; transport?: typeof fetch } = {},
): Promise<string> {
  const timeoutMs = options.timeoutMs ?? 8_000
  const transport = options.transport ?? fetch
  const cleanedArgs = Object.fromEntries(
    Object.entries(args).filter(([, value]) => typeof value === 'string' && value.length > 0),
  )
  const run = async (
    request: (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown> | undefined>,
  ): Promise<string> => {
    const result = await request('prompts/get', {
      name: promptName,
      ...(Object.keys(cleanedArgs).length ? { arguments: cleanedArgs } : {}),
    })
    return renderMcpPromptMessages(result)
  }

  if ('url' in server) {
    return await withHttpMcpSession(server, timeoutMs, transport, run)
  }
  return await withStdioMcpSession(server, options.cwd, timeoutMs, run)
}

function serverFingerprint(server: McpServer, cwd?: string): string {
  const key = 'url' in server
    ? ['http', server.name, server.url, Object.keys(server.headers ?? {}).sort()]
    : ['stdio', server.name, server.command, server.args ?? [], Object.keys(server.env ?? {}).sort(), cwd ?? '']
  return createHash('sha256').update(JSON.stringify(key)).digest('hex')
}

export class McpPromptRegistry {
  private readonly cache = new Map<string, { prompts: DiscoveredMcpPrompt[]; expiresAt: number }>()
  private readonly inflight = new Map<string, Promise<DiscoveredMcpPrompt[]>>()

  constructor(private readonly ttlMs = defaultCacheTtlMs) {}

  clear(): void {
    this.cache.clear()
  }

  async discover(
    servers: readonly McpServer[],
    options: { cwd?: string; force?: boolean; timeoutMs?: number; transport?: typeof fetch; concurrency?: number } = {},
  ): Promise<DiscoveredMcpPrompt[]> {
    if (!servers.length) return []
    const concurrency = Math.max(1, Math.min(4, options.concurrency ?? 4))
    const queue = [...servers]
    const output: DiscoveredMcpPrompt[] = []

    const probeOne = async (server: McpServer): Promise<DiscoveredMcpPrompt[]> => {
      const fingerprint = serverFingerprint(server, options.cwd)
      if (!options.force) {
        const cached = this.cache.get(fingerprint)
        if (cached && cached.expiresAt > Date.now()) return cached.prompts
        const active = this.inflight.get(fingerprint)
        if (active) return active
      }
      const task = listPromptsForServer(server, {
        cwd: options.cwd,
        timeoutMs: options.timeoutMs,
        transport: options.transport,
      }).then(prompts => {
        this.cache.set(fingerprint, { prompts, expiresAt: Date.now() + this.ttlMs })
        return prompts
      }).finally(() => {
        if (this.inflight.get(fingerprint) === task) this.inflight.delete(fingerprint)
      })
      this.inflight.set(fingerprint, task)
      return task
    }

    const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (queue.length > 0) {
        const next = queue.shift()
        if (!next) break
        const prompts = await probeOne(next)
        output.push(...prompts)
      }
    })
    await Promise.all(workers)
    return output
  }
}
