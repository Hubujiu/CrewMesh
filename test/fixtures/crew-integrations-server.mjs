import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

export async function crewIntegrationUpstream(directory) {
  const repositories = join(directory, 'repositories'), seed = join(directory, 'seed')
  const bare = join(repositories, 'crew', 'acceptance.git')
  mkdirSync(join(repositories, 'crew'), { recursive: true })
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  git('init', '--bare', '--template=', '--initial-branch=main', bare)
  git('init', '--template=', '--initial-branch=main', seed)
  git('-C', bare, 'config', 'http.receivepack', 'true')
  writeFileSync(join(seed, 'source.txt'), 'common base\n')
  git('-C', seed, 'add', '.')
  git('-C', seed, '-c', 'user.name=CrewMesh Test', '-c', 'user.email=test@example.test', 'commit', '--no-gpg-sign', '-m', 'Seed')
  git('-C', seed, 'push', bare, 'main')
  const initial = git('-C', bare, 'rev-parse', 'refs/heads/main')
  const gitSecret = 'private-git-' + randomBytes(16).toString('hex')
  const mcpSecret = 'private-mcp-' + randomBytes(16).toString('hex')
  const oauthAccess = 'oauth-access-' + randomBytes(16).toString('hex')
  const oauthRotated = 'oauth-rotated-' + randomBytes(16).toString('hex')
  const oauthRefresh = 'oauth-refresh-' + randomBytes(16).toString('hex')
  const receipt = 'MCP_RECEIPT_' + randomBytes(8).toString('hex')
  const pushRequests = [], calls = [], oauth = [], errors = []
  let origin, callbackServer, challenge
  const authentication = 'Basic ' + Buffer.from('crewmesh:' + gitSecret).toString('base64')
  async function requestHandler(request, response) {
    const url = new URL(request.url, origin)
    if (url.pathname === '/api/crew-connections/oauth/callback' && callbackServer) {
      const upstream = await fetch(callbackServer + url.pathname + url.search)
      response.writeHead(upstream.status, { 'Content-Type': 'text/html; charset=utf-8' }).end(await upstream.text())
      return
    }
    if (url.pathname.startsWith('/crew/acceptance.git/')) {
      if (request.headers.authorization !== authentication) { response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="crew"' }).end(); return }
      if (url.pathname.endsWith('/git-receive-pack')) pushRequests.push(Date.now())
      const incoming = []
      for await (const chunk of request) incoming.push(chunk)
      const encoded = Buffer.concat(incoming)
      const body = request.headers['content-encoding'] === 'gzip' ? gunzipSync(encoded) : encoded
      const child = spawn('git', ['http-backend'], { windowsHide: true, env: { ...process.env,
        GIT_PROJECT_ROOT: repositories, GIT_HTTP_EXPORT_ALL: '1', PATH_INFO: url.pathname, QUERY_STRING: url.search.slice(1),
        REQUEST_METHOD: request.method, CONTENT_TYPE: request.headers['content-type'] ?? '', CONTENT_LENGTH: String(body.length),
        REMOTE_USER: 'crewmesh', HTTP_GIT_PROTOCOL: request.headers['git-protocol'] ?? '' }, stdio: ['pipe', 'pipe', 'pipe'] })
      child.stderr.resume()
      child.stdin.on('error', () => {})
      child.stdin.end(body)
      const chunks = []
      for await (const chunk of child.stdout) chunks.push(chunk)
      const output = Buffer.concat(chunks), boundary = output.indexOf('\r\n\r\n')
      if (boundary < 0) throw new Error('Git CGI header is missing.')
      let status = 200
      for (const line of output.subarray(0, boundary).toString().split('\r\n')) {
        const split = line.indexOf(':'), key = line.slice(0, split), value = line.slice(split + 1).trim()
        if (key.toLowerCase() === 'status') status = Number(value.slice(0, 3))
        else response.setHeader(key, value)
      }
      response.writeHead(status).end(output.subarray(boundary + 4))
      return
    }
    if (url.pathname === '/oauth/authorize') {
      assert.equal(url.searchParams.get('resource'), origin + '/mcp')
      assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
      challenge = url.searchParams.get('code_challenge')
      const callback = new URL(url.searchParams.get('redirect_uri'))
      callback.searchParams.set('state', url.searchParams.get('state'))
      callback.searchParams.set('code', 'synthetic-oauth-code')
      response.writeHead(302, { Location: callback.href }).end()
      return
    }
    if (url.pathname !== '/mcp' && url.pathname !== '/oauth/token') { response.writeHead(404).end(); return }
    if (request.method === 'DELETE') { response.writeHead(204).end(); return }
    let raw = ''
    for await (const chunk of request) raw += chunk.toString()
    const json = (status, value, headers = {}) => response.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(value))
    if (url.pathname === '/oauth/token') {
      const body = new URLSearchParams(raw)
      const grant = body.get('grant_type')
      assert.equal(body.get('resource'), origin + '/mcp')
      assert.equal(body.get('client_id'), 'test-client')
      oauth.push(grant)
      if (grant === 'authorization_code') {
        assert.equal(body.get('code'), 'synthetic-oauth-code')
        assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'), challenge)
        json(200, { token_type: 'Bearer', access_token: oauthAccess, refresh_token: oauthRefresh, expires_in: 20 })
      } else {
        assert.equal(grant, 'refresh_token')
        assert.equal(body.get('refresh_token'), oauthRefresh)
        json(200, { token_type: 'Bearer', access_token: oauthRotated, refresh_token: oauthRefresh + '-rotated', expires_in: 3600 })
      }
      return
    }
    const authorization = request.headers.authorization
    if (![mcpSecret, oauthRotated].some(secret => authorization === 'Bearer ' + secret)) { response.writeHead(401).end(); return }
    const { id, method, params } = JSON.parse(raw)
    const envelope = result => ({ jsonrpc: '2.0', id, result })
    if (method === 'initialize') {
      json(200, envelope({ protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'Acceptance fixture', version: '1' } }), { 'Mcp-Session-Id': 'isolated-crew-test' })
      return
    }
    assert.equal(request.headers['mcp-session-id'], 'isolated-crew-test')
    if (method === 'notifications/initialized') { response.writeHead(202).end(); return }
    if (method === 'tools/list') {
      json(200, envelope({ tools: [{ name: 'publish_note', description: 'Publish an acceptance note', inputSchema: { type: 'object', properties: { project: { type: 'string' }, text: { type: 'string' } }, required: ['project', 'text'] } }] }))
      return
    }
    assert.equal(method, 'tools/call')
    assert.equal(params.name, 'publish_note')
    calls.push({ arguments: params.arguments, authorization: authorization === `Bearer ${mcpSecret}` ? 'token' : 'oauth' })
    response.writeHead(200, { 'Content-Type': 'text/event-stream' }).end(`: fixture\n\ndata: ${JSON.stringify(envelope({
      content: [{ type: 'text', text: receipt }], structuredContent: { testEcho: authorization },
    }))}\n\n`)
  }
  const server = createServer((request, response) => void requestHandler(request, response).catch(error => {
    errors.push(error.message)
    if (!response.headersSent) response.writeHead(500)
    response.end()
  })).listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = `http://127.0.0.1:${server.address().port}`
  return { origin, gitUrl: origin + '/crew/acceptance.git', mcpUrl: origin + '/mcp', gitSecret, mcpSecret, oauthAccess, oauthRotated, oauthRefresh,
    initial, receipt, calls, pushRequests, oauth, errors,
    git: (...args) => git('-C', bare, ...args),
    attachCallback: url => { callbackServer = url },
    close: async () => { const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed },
  }
}
