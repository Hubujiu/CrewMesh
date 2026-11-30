import { appendFileSync } from 'node:fs'
import { Buffer } from 'node:buffer'

const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('GitHub Copilot CLI 1.0.114.')
  process.exit(0)
}

const log = entry => {
  if (process.env.COPILOT_FIXTURE_LOG) appendFileSync(process.env.COPILOT_FIXTURE_LOG, JSON.stringify(entry) + '\n')
}
log({ kind: 'process', args, setting: process.env.DEMO_COPILOT_SETTING, modelEnv: process.env.COPILOT_MODEL,
  unsafeFlag: !!process.env.COPILOT_ALLOW_ALL, machineSecret: !!process.env.CREWMESH_MACHINE_CODE })

let buffer = Buffer.alloc(0)
let active
let pendingApproval
const calls = new Map()
const sessionMcp = new Map()
const write = packet => {
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...packet }))
  process.stdout.write('Content-Length: ' + body.length + '\r\n')
  process.stdout.write(Buffer.concat([Buffer.from('\r\n'), body]))
}
const answer = (id, result) => write({ id, result })
const event = (sessionId, type, data = {}) => write({ method: 'session.event', params: { sessionId, event: { type, data } } })

function finish(request, sessionId, text) {
  event(sessionId, 'assistant.message_delta', { messageId: 'fixture-message', deltaContent: text.slice(0, 12) })
  event(sessionId, 'assistant.message_delta', { messageId: 'fixture-message', deltaContent: text.slice(12) })
  event(sessionId, 'assistant.message', { messageId: 'fixture-message', content: text })
  event(sessionId, 'session.idle')
  if (request !== undefined) answer(request, { response: { type: 'assistant.message', data: { content: text } } })
}

function handle(packet) {
  const { id, method, params } = packet
  if (method) log({ kind: 'request', method, params })
  if (method === 'connect') answer(id, { protocolVersion: Number(process.env.COPILOT_FIXTURE_PROTOCOL ?? 4), version: '1.0.114' })
  else if (method === 'auth.getStatus') answer(id, { isAuthenticated: process.env.COPILOT_FIXTURE_SIGNED_OUT !== '1' })
  else if (method === 'models.list') answer(id, { models: [{ id: 'fixture-fast', name: 'Fixture Fast' }, { id: 'fixture-deep', name: 'Fixture Deep' }, { id: 'fixture-fast', name: 'Duplicate' }] })
  else if (method === 'session.create' || method === 'session.resume') {
    calls.set(params.sessionId, (calls.get(params.sessionId) ?? 0) + 1)
    sessionMcp.set(params.sessionId, params.mcpServers)
    answer(id, { sessionId: params.sessionId })
  } else if (method === 'session.sendAndWait' && process.env.COPILOT_FIXTURE_LEGACY === '1') {
    write({ id, error: { code: -32601, message: 'The older CLI expects session.send' } })
  } else if ((method === 'session.sendAndWait' || method === 'session.send') && calls.has(params.sessionId)) {
    if (method === 'session.send') answer(id, { messageId: 'fixture-user-message' })
    active = { id: method === 'session.send' ? undefined : id, sessionId: params.sessionId }
    event(params.sessionId, 'user.message')
    if (params.prompt.includes('fixture-wait')) return
    if (params.prompt.includes('fixture-approval')) {
      pendingApproval = active
      event(params.sessionId, 'permission.requested', { requestId: 'fixture-request', permissionRequest: { kind: 'shell', fullCommandText: 'Get-Location', intention: 'Print the fixture workspace' } })
      return
    }
    const repositoryCall = /repository-mcp-fixture:([a-z_]+):([A-Za-z0-9_-]+)/.exec(params.prompt.split('\n', 1)[0])
    if (repositoryCall) {
      const [, toolName, encoded] = repositoryCall
      const serverName = 'crewmesh_repository'
      const args = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
      const readOnly = ['list_sessions', 'check_overlap'].includes(toolName)
      pendingApproval = { ...active, serverName, toolName, args, readOnly }
      event(params.sessionId, 'permission.requested', { requestId: 'fixture-repository-request', permissionRequest: { kind: 'mcp', serverName, toolName, readOnly } })
      return
    }
    if (params.prompt.startsWith('crew-mcp-fixture:')) {
      const [, toolName, fileId] = params.prompt.split(':')
      const readOnly = toolName !== 'commit_crew_repository'
      const args = readOnly ? { id: fileId } : JSON.parse(Buffer.from(fileId, 'base64url').toString('utf8'))
      pendingApproval = { ...active, toolName, args, readOnly }
      event(params.sessionId, 'permission.requested', { requestId: 'fixture-mcp-request', permissionRequest: {
        kind: 'mcp', serverName: 'crewmesh_crew', toolName, readOnly,
      } })
      return
    }
    event(params.sessionId, 'tool.execution_start', { toolCallId: 'fixture-tool', toolName: 'view', arguments: { path: 'fixture.txt' } })
    event(params.sessionId, 'tool.execution_complete', { toolCallId: 'fixture-tool', success: true, result: { content: 'Fixture workspace observed' } })
    finish(active.id, params.sessionId, `Copilot 回复已完成 · ${params.prompt}`)
  } else if (method === 'session.permissions.handlePendingPermissionRequest') {
    answer(id, {})
    if (pendingApproval) {
      const request = pendingApproval
      pendingApproval = undefined
      if (request.toolName && params.result.kind === (request.readOnly ? 'approved' : 'approve-once')) {
        const config = sessionMcp.get(request.sessionId)[request.serverName ?? 'crewmesh_crew']
        void fetch(config.url, { method: 'POST', headers: { ...config.headers, 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 'crew-tool', method: 'tools/call', params: { name: request.toolName, arguments: request.args } }) })
          .then(response => response.json())
          .then(data => finish(request.id, request.sessionId, data.result?.content?.[0]?.text ?? 'MCP response missing'))
          .catch(() => finish(request.id, request.sessionId, 'MCP connection failure'))
        return
      }
      finish(request.id, request.sessionId, `Copilot 权限决定 · ${params.result.kind}`)
    }
  } else if (method === 'session.abort') {
    if (active) { answer(active.id, { aborted: true }); active = undefined }
    answer(id, { success: true })
  } else if (method === 'session.detach') answer(id, { success: true })
  else if (id !== undefined) write({ id, error: { code: -32601, message: 'Unknown fixture request' } })
}

process.stdin.on('data', chunk => {
  buffer = Buffer.concat([buffer, chunk])
  while (buffer.length) {
    const header = buffer.indexOf('\r\n\r\n')
    if (header < 0) return
    const length = Number(/Content-Length:\s*(\d+)/i.exec(buffer.subarray(0, header).toString())?.[1])
    if (!length || buffer.length < header + 4 + length) return
    handle(JSON.parse(buffer.subarray(header + 4, header + 4 + length).toString('utf8')))
    buffer = buffer.subarray(header + 4 + length)
  }
})
