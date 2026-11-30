import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { crewFileTool } from '../runtime/crew-file-tool.js'
import type { ReadCrewText, RuntimeCrewTool } from '../runtime/crew-file-tool.js'
import type { McpServer } from '../shared/codex-acp.js'

const versions = new Set(['2025-11-25', '2025-06-18', '2025-03-26'])

export async function openCrewWorkspaceMcp(readText: ReadCrewText | undefined, signal: AbortSignal, extraTools: RuntimeCrewTool[] = []) {
  const tools = [...(readText ? [{ ...crewFileTool, invoke: readText }] : []), ...extraTools]
  return openRuntimeMcp('crewmesh_crew', 'CrewMesh Crew Workspace', tools, signal, extraTools.length ? 150_000 : 8_192)
}

export async function openRuntimeMcp(name: string, label: string, tools: RuntimeCrewTool[], signal: AbortSignal, maxBytes = 150_000) {
  signal.throwIfAborted()
  const definitions = tools.map(({ invoke: _invoke, ...definition }) => definition)
  const handlers = new Map(tools.map(tool => [tool.name, tool.invoke]))
  const token = randomBytes(32).toString('base64url')
  let origin: string
  const server = createServer(async (request, response) => {
    if (request.headers.origin !== undefined && request.headers.origin !== origin) { response.writeHead(403).end(); return }
    if (signal.aborted || request.url !== '/mcp' || request.headers.authorization !== `Bearer ${token}`) { response.writeHead(404).end(); return }
    if (request.method !== 'POST') { response.writeHead(405, { Allow: 'POST' }).end(); return }
    if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') { response.writeHead(415).end(); return }
    const version = request.headers['mcp-protocol-version']
    if (version !== undefined && (typeof version !== 'string' || !versions.has(version))) { response.writeHead(400).end(); return }
    try {
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of request) {
        size += chunk.length
        if (size > maxBytes) { response.writeHead(413).end(); return }
        chunks.push(chunk)
      }
      const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
      if (!data || data.jsonrpc !== '2.0' || typeof data.method !== 'string') { response.writeHead(400).end(); return }
      if (data.id === undefined) { response.writeHead(202).end(); return }
      if (typeof data.id !== 'string' && typeof data.id !== 'number') { response.writeHead(400).end(); return }
      const reply = (body: { result: unknown } | { error: { code: number; message: string } }) => {
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
          .end(JSON.stringify({ jsonrpc: '2.0', id: data.id, ...body }))
      }
      if (data.method === 'initialize') {
        const requested = data.params?.protocolVersion
        reply({ result: { protocolVersion: versions.has(requested) ? requested : '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: label, version: '1.0.0' } } })
      } else if (data.method === 'tools/list') reply({ result: { tools: definitions } })
      else if (data.method === 'ping') reply({ result: {} })
      else if (data.method === 'tools/call' && handlers.has(data.params?.name)) {
        try {
          const text = await handlers.get(data.params.name)!(data.params.arguments)
          reply({ result: { content: [{ type: 'text', text: JSON.stringify(text) }] } })
        } catch (error) {
          const text = data.params.name === crewFileTool.name ? '无法读取该小队文件。请检查文件 ID、文本格式、读取位置和当前运行授权。'
            : error instanceof Error ? error.message.slice(0, 300) : '工具调用未完成。'
          reply({ result: { isError: true, content: [{ type: 'text', text }] } })
        }
      } else reply({ error: { code: -32601, message: 'Method or tool not available' } })
    } catch { if (!response.headersSent) response.writeHead(400).end() }
  })
  server.requestTimeout = 20_000
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') { server.close(); throw new Error('本地 MCP 端口不可用。') }
  origin = `http://127.0.0.1:${address.port}`
  const mcp: Extract<McpServer, { type: 'http' }> = { type: 'http', name, url: origin + '/mcp', headers: { Authorization: `Bearer ${token}` } }
  function close() {
    signal.removeEventListener('abort', close)
    server.close()
    server.closeAllConnections()
  }
  signal.addEventListener('abort', close, { once: true })
  if (signal.aborted) { close(); signal.throwIfAborted() }
  return { mcp, toolNames: tools.map(tool => tool.name), close }
}
