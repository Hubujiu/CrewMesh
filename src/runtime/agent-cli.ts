import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { CliTaskCreateInput } from '../shared/cli-tasks.js'

export interface AgentCliOperations {
  spaces(): Promise<unknown>
  list(organizationId: string, spaceId: string, after: number): Promise<unknown>
  create(input: CliTaskCreateInput): Promise<unknown>
}

// This listener is a turn-scoped capability, not a general proxy to the team service.
export async function openAgentCli(operations: AgentCliOperations,
  organizationId: string, spaceId: string, cliPath: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const token = `run_${randomBytes(32).toString('base64url')}`
  const expected = Buffer.from(`Bearer ${token}`)
  let closed = false
  const reply = (response: ServerResponse, status: number, body: unknown) => {
    if (response.destroyed || response.writableEnded) return
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
    response.end(JSON.stringify(body))
  }
  const body = async (request: IncomingMessage): Promise<unknown> => {
    let size = 0
    const chunks: Buffer[] = []
    for await (const chunk of request) {
      const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += part.length
      if (size > 128 * 1024) throw new Error('Request too large')
      chunks.push(part)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  }
  const server = createServer((request, response) => {
    void (async () => {
      const supplied = Buffer.from(request.headers.authorization ?? '')
      if (closed || signal.aborted || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
        reply(response, 401, { error: 'Unauthorized' }); return
      }
      const parsedUrl = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (request.method === 'GET' && parsedUrl.pathname === '/api/cli/spaces') {
        const result = await operations.spaces()
        if (!closed && !signal.aborted) reply(response, 200, result)
        return
      }
      if (request.method === 'GET' && parsedUrl.pathname === '/api/tasks') {
        const targetOrg = parsedUrl.searchParams.get('organizationId') ?? ''
        const targetSpace = parsedUrl.searchParams.get('spaceId') ?? ''
        const rawAfter = parsedUrl.searchParams.get('after')
        const after = rawAfter === null ? 0 : Number(rawAfter)
        if (targetOrg !== organizationId || !targetSpace || !Number.isSafeInteger(after) || after < 0) {
          reply(response, 403, { error: 'Scope denied' }); return
        }
        const result = await operations.list(targetOrg, targetSpace, after)
        if (!closed && !signal.aborted) reply(response, 200, result)
        return
      }
      if (request.method === 'POST' && parsedUrl.pathname === '/api/tasks') {
        const input = await body(request)
        if (!input || typeof input !== 'object' || Array.isArray(input) ||
          (input as CliTaskCreateInput).organizationId !== organizationId || typeof (input as CliTaskCreateInput).spaceId !== 'string' || !(input as CliTaskCreateInput).spaceId) {
          reply(response, 403, { error: 'Scope denied' }); return
        }
        signal.throwIfAborted()
        if (closed) return
        const result = await operations.create(input as CliTaskCreateInput)
        if (!closed && !signal.aborted) reply(response, 200, result)
        return
      }
      reply(response, 404, { error: 'Not found' })
    })().catch(() => reply(response, 400, { error: 'Request failed' }))
  })
  server.headersTimeout = 10_000
  server.requestTimeout = 30_000
  server.maxHeadersCount = 32
  // Some Windows dynamic ports are blocked by the CLI's HTTP client.
  for (let attempt = 0; attempt < 16; attempt++) {
    signal.throwIfAborted()
    try {
      server.listen(randomInt(49152, 65536), '127.0.0.1')
      await once(server, 'listening')
      break
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'EADDRINUSE' && code !== 'EACCES' || attempt === 15) throw error
    }
  }
  const close = () => {
    if (closed) return
    closed = true
    server.close()
    server.closeAllConnections()
    signal.removeEventListener('abort', close)
  }
  signal.addEventListener('abort', close, { once: true })
  if (signal.aborted) { close(); signal.throwIfAborted() }
  const address = server.address()
  if (!address || typeof address === 'string') { close(); throw new Error('CLI listener unavailable') }
  return { close, env: {
    CREWMESH_SERVER: `http://127.0.0.1:${address.port}`,
    CREWMESH_TOKEN: token,
    CREWMESH_ORGANIZATION: organizationId,
    CREWMESH_SPACE: spaceId,
    CREWMESH_CLI_PATH: cliPath,
  } }
}
