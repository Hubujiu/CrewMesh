import assert from 'node:assert/strict'
import { createServer as createHttpServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { createServer as createViteServer } from 'vite'
import { createTeamServer } from '../out/team-server/team/server.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

let vite
let connections
before(async () => {
  vite = await createViteServer({ configFile: false, appType: 'custom',
    server: { middlewareMode: true, ws: false, watch: null }, optimizeDeps: { noDiscovery: true } })
  connections = await vite.ssrLoadModule('/src/main/workspace-connections.ts')
})
after(async () => { await vite?.close() })

function fixtureFile(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-connections-'))
  const file = join(directory, 'connections.json')
  t.after(() => {
    rmSync(file, { force: true })
    rmdirSync(directory)
  })
  return file
}

test('normalizes a domain and binds invitation codes to their declared server', () => {
  const { parseWorkspaceConnection } = connections
  assert.deepEqual(parseWorkspaceConnection(null), { server: 'http://127.0.0.1:4718' })
  assert.deepEqual(parseWorkspaceConnection(' Team.Example.test:443 '), { server: 'https://team.example.test' })
  assert.deepEqual(parseWorkspaceConnection('http://127.0.0.1:4718'), { server: 'http://127.0.0.1:4718' })
  const inviteCode = 'i'.repeat(32)
  const server = 'https://team.example.test'
  assert.deepEqual(parseWorkspaceConnection('crewmesh://invite/' + inviteCode + '?server=' + encodeURIComponent(server)),
    { server, invitation: { inviteCode, server } })
  for (const input of [undefined, 'http://team.example.test', 'https://user@team.example.test', 'https://team.example.test/api/..',
    'https://team.example.test#', 'team.example.test?token=value', 'crewmesh://invite/' + inviteCode]) {
    assert.throws(() => parseWorkspaceConnection(input), /HTTPS 根地址/)
  }
})

test('restores the active workspace and preserves ordered server history after switching to local', t => {
  const file = fixtureFile(t)
  const { readWorkspaceConnections, saveWorkspaceConnection } = connections
  const firstLaunch = readWorkspaceConnections(file)
  assert.equal(firstLaunch.current, undefined)
  const first = 'https://team.example.test'
  const second = 'http://127.0.0.1:4718'
  saveWorkspaceConnection(file, firstLaunch, first)
  saveWorkspaceConnection(file, readWorkspaceConnections(file), second)
  saveWorkspaceConnection(file, readWorkspaceConnections(file), first)
  assert.deepEqual(readWorkspaceConnections(file), { current: first, servers: [first, second] })
  saveWorkspaceConnection(file, readWorkspaceConnections(file), null)
  assert.deepEqual(readWorkspaceConnections(file), { current: null, servers: [first, second] })
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { current: null, servers: [first, second] })

  writeFileSync(file, JSON.stringify({ current: 1, servers: [first, 'http://remote.example.test', first] }))
  assert.deepEqual(readWorkspaceConnections(file), { current: undefined, servers: [first] })
  writeFileSync(file, '{')
  assert.equal(readWorkspaceConnections(file).current, undefined)
})

test('a launch server initializes a new profile and leaves later workspace choices in effect', t => {
  const file = fixtureFile(t)
  const { openWorkspaceConnections, saveWorkspaceConnection } = connections
  const first = 'https://team.example.test'
  const second = 'http://127.0.0.1:4718'
  assert.equal(openWorkspaceConnections(file, undefined).current, undefined)
  assert.throws(() => openWorkspaceConnections(file, 'http://team.example.test'), /HTTPS 根地址/)
  assert.deepEqual(openWorkspaceConnections(file, first), { current: first, servers: [first] })
  assert.equal(openWorkspaceConnections(file, undefined).current, first)
  assert.equal(openWorkspaceConnections(file, second).current, first)
  saveWorkspaceConnection(file, openWorkspaceConnections(file, undefined), second)
  assert.equal(openWorkspaceConnections(file, first).current, second)
  saveWorkspaceConnection(file, openWorkspaceConnections(file, undefined), null)
  assert.equal(openWorkspaceConnections(file, first).current, null)
})

test('checks the existing team service without a login and rejects unrelated auth responses', async t => {
  const team = await listenForTestHttp(createTeamServer(new TeamStore(fixtureFile(t))))
  t.after(() => new Promise(resolve => team.close(resolve)))
  const unrelated = await listenForTestHttp(createHttpServer((_request, response) => {
    response.writeHead(401, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ error: 'Authentication required' }))
  }))
  t.after(() => new Promise(resolve => unrelated.close(resolve)))

  const { verifyWorkspaceConnection } = connections
  await verifyWorkspaceConnection('http://127.0.0.1:' + team.address().port, fetch)
  await assert.rejects(verifyWorkspaceConnection('http://127.0.0.1:' + unrelated.address().port, fetch), /登录响应/)
  let probe
  await assert.rejects(verifyWorkspaceConnection('https://team.example.test', async (_url, init) => {
    probe = init
    throw new Error('connection refused')
  }), /无法连接团队服务/)
  assert.equal(probe.redirect, 'error')
  assert.equal(probe.credentials, 'omit')
  assert.equal(new Headers(probe.headers).has('Authorization'), false)
})
