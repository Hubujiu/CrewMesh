import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

const cli = new URL('../out/team-server/cli/main.js', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')
function run(args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--experimental-strip-types', cli, ...args], { env: { ...process.env, CREWMESH_SERVER: '', CREWMESH_TOKEN: '', CREWMESH_ORGANIZATION: '', CREWMESH_SPACE: '', ...env } })
    let stdout = '', stderr = ''
    child.stdout.on('data', data => stdout += data)
    child.stderr.on('data', data => stderr += data)
    child.on('error', reject)
    child.on('close', code => resolve({ code, stdout, stderr }))
  })
}
const directory = { organizations: [{ id: 'org1', name: 'Org', spaces: [{ id: 'space1', key: 'DEV', name: 'Development', canCreate: true, types: [{ id: 'type1', name: 'Bug' }], statuses: [{ id: 'status1', name: 'Todo' }] }] }] }
test('creates and lists tasks using discovery and bearer authentication', async t => {
  const requests = []
  const terminalTitle = 'Hello\u001b[31m\u009b0m'
  const server = http.createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push({ url: req.url, method: req.method, auth: req.headers.authorization, body: body && JSON.parse(body) })
    res.setHeader('content-type', 'application/json')
    if (req.url === '/api/cli/spaces') res.end(JSON.stringify(directory))
    else if (req.method === 'POST') res.end(JSON.stringify({ task: { id: 'task1', key: 'DEV-1', title: 'Hello', description: 'World', typeId: 'type1', status: 'status1', spaceId: 'space1' }, replayed: false }))
    else res.end(JSON.stringify({ tasks: [{ id: 'task1', key: 'DEV-1', title: terminalTitle }], nextCursor: null, truncated: false }))
  })
  await listenForTestHttp(server)
  t.after(() => server.close())
  const env = { CREWMESH_SERVER: `http://127.0.0.1:${server.address().port}`, CREWMESH_TOKEN: 'pat_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }
  const create = await run(['task', 'create', '--title', 'Hello', '--body', 'World', '--space', 'DEV', '--type', 'Bug', '--status', 'Todo', '--request-id', 'abc', '--output', 'json'], env)
  assert.equal(create.code, 0, create.stderr)
  assert.equal(JSON.parse(create.stdout).task.key, 'DEV-1')
  assert.deepEqual(requests[1].body, { organizationId: 'org1', spaceId: 'space1', title: 'Hello', description: 'World', type: 'type1', status: 'status1', requestId: 'abc' })
  assert.equal(requests[1].auth, 'Bearer pat_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
  const list = await run(['task', 'list', '--output', 'json'], env)
  assert.equal(list.code, 0, list.stderr)
  assert.equal(JSON.parse(list.stdout).tasks[0].key, 'DEV-1')
  assert.equal(JSON.parse(list.stdout).tasks[0].title, terminalTitle)
  assert.doesNotMatch(list.stdout, /[\u001b\u009b]/)
  assert.match(requests[3].url, /organizationId=org1&spaceId=space1/)
  const text = await run(['task', 'list'], env)
  assert.equal(text.code, 0)
  assert.doesNotMatch(text.stdout, /[\u001b\u009b]/)
  const spaces = await run(['space', 'list', '--output', 'json'], env)
  assert.equal(JSON.parse(spaces.stdout).organizations[0].spaces[0].key, 'DEV')
})
test('rejects unsafe URLs and hides credentials', async () => {
  const result = await run(['space', 'list', '--server', 'http://example.com'], { CREWMESH_TOKEN: 'pat_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' })
  assert.equal(result.code, 1)
  assert.match(result.stderr, /HTTPS/)
  assert.doesNotMatch(result.stderr + result.stdout, /pat_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/)
  const profile = await mkdtemp(join(tmpdir(), 'crewmesh-unsigned-cli-'))
  try {
    const missing = await run(['space', 'list', '--server', 'http://localhost:1234'], { CREWMESH_PROFILE_DIR: profile })
    assert.match(missing.stderr, /请先登录/)
  } finally { await rm(profile, { recursive: true, force: true, maxRetries: 30, retryDelay: 100 }) }
})
test('rejects redirects, authentication failures and malformed responses', async t => {
  let mode = 'redirect'
  const server = http.createServer((req, res) => {
    if (mode === 'redirect') { res.writeHead(302, { location: 'http://example.com' }); res.end() }
    else if (mode === 'auth') { res.writeHead(401); res.end() }
    else res.end('not json')
  })
  await listenForTestHttp(server)
  t.after(() => server.close())
  const env = { CREWMESH_SERVER: `http://127.0.0.1:${server.address().port}`, CREWMESH_TOKEN: 'run_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }
  for (const [next, expected] of [['redirect', /redirects/], ['auth', /Authentication/], ['malformed', /invalid JSON/]]) {
    mode = next
    const result = await run(['space', 'list'], env)
    assert.equal(result.code, 1)
    assert.match(result.stderr, expected)
    assert.doesNotMatch(result.stderr, /run_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/)
  }
})
test('help works without configuration', async () => {
  const result = await run(['task', 'create', '--help'])
  assert.equal(result.code, 0)
  assert.match(result.stdout, /--title/)
})


test('run credentials are restricted to the configured loopback broker', async () => {
  const token = `run_${'b'.repeat(43)}`
  for (const [args, server] of [
    [['space', 'list'], 'https://example.com'],
    [['space', 'list'], 'http://localhost:1234'],
    [['space', 'list'], 'http://127.0.0.1:1234/path'],
    [['space', 'list', '--server', 'http://127.0.0.1:1234'], 'http://127.0.0.1:1234'],
  ]) {
    const result = await run(args, { CREWMESH_SERVER: server, CREWMESH_TOKEN: token })
    assert.equal(result.code, 1)
    assert.doesNotMatch(result.stderr, new RegExp(token))
    assert.match(result.stderr, /broker|origin/)
  }
  const invalid = await run(['space', 'list'], { CREWMESH_SERVER: 'http://127.0.0.1:1234', CREWMESH_TOKEN: 'pat_short' })
  assert.match(invalid.stderr, /valid personal or agent token/)
})
