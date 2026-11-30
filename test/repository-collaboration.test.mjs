import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import test, { after } from 'node:test'
import { createServer } from 'vite'
import { writeMachineRuntimeCli } from './fixtures/machine-runtime-cli.mjs'

const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { RepositoryCoordinator } = await vite.ssrLoadModule('/src/main/repository-collaboration.ts')
const { RepositoryCollaborationStore } = await vite.ssrLoadModule('/src/main/repository-collaboration-store.ts')
const { identifyRepository } = await vite.ssrLoadModule('/src/main/repository-git.ts')
const { verifyRepositoryCombination } = await vite.ssrLoadModule('/src/main/repository-verification.ts')
const { openRuntimeMcp } = await vite.ssrLoadModule('/src/cli/crew-workspace-mcp.ts')
const { Assistant } = await vite.ssrLoadModule('/src/main/assistant.ts')
const { History } = await vite.ssrLoadModule('/src/main/history.ts')
const { SkillLibrary } = await vite.ssrLoadModule('/src/main/ecosystem.ts')
const { TeamStore } = await vite.ssrLoadModule('/test/fixtures/source-team-store.mjs')
const run = promisify(execFile)
const git = async (cwd, ...args) => (await run('git', ['--no-optional-locks', '-c', 'core.longpaths=true', '-C', cwd, ...args], { windowsHide: true })).stdout.trimEnd()

const spec = field => `openapi: 3.0.3
paths:
  /members:
    get:
      responses:
        '200':
          description: Member list
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/Members'
components:
  schemas:
    Members:
      type: object
      properties:
        items:
          type: array
          items:
            type: object
            properties:
              ${field}:
                type: string
`
const consumer = (field, route = '/members') => `export async function names() {
  const response = await fetch('${route}');
  const { items } = await response.json();
  return items.filter(member => member.${field}.length).map(member => member.${field});
}
`
const checkScript = `import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { members } from './api.mjs'
assert.equal(members().items.length, 1)
if (existsSync('labels.mjs')) {
  const { names } = await import('./labels.mjs')
  assert.deepEqual(names(members()), ['Ada'], 'member label contract')
}
if (['alpha', 'beta', 'gamma'].every(file => existsSync(file))) throw new Error('three-session contract')
if (existsSync('single-failure')) throw new Error('individual check failure')
`

async function repoFixture(t) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'crewmesh collaboration ')))
  const shutdown = []
  t.after(async () => {
    for (const close of shutdown.reverse()) await close()
    await rm(home, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 })
  })
  const root = join(home, '仓库 Main')
  await mkdir(root)
  await git(root, 'init', '-b', 'main', '--template=')
  await git(root, 'config', 'user.name', 'Acceptance Tests')
  await git(root, 'config', 'user.email', 'acceptance@example.test')
  await git(root, 'config', 'core.autocrlf', 'false')
  await Promise.all([writeFile(join(root, 'openapi.yaml'), spec('name')), writeFile(join(root, 'api.mjs'), "export const members = () => ({ items: [{ name: 'Ada' }] })\n"),
    writeFile(join(root, 'shared.txt'), 'first\nunchanged\nlast\n'), writeFile(join(root, 'check.mjs'), checkScript), writeFile(join(root, '.gitignore'), 'ignored/\n')])
  await git(root, 'add', '--all')
  await git(root, 'commit', '-m', 'baseline')
  const base = await git(root, 'rev-parse', 'HEAD')
  return { home, root, base, info: await identifyRepository(root), shutdown }
}

function member(id, scope = 'same account/workspace') {
  return { id, scope, title: id, runtime: id === 'B' ? 'copilot' : 'codex' }
}

function call(coordinator, id, name, args = {}) {
  return coordinator.tools(id, () => {}).find(tool => tool.name === name).invoke(args)
}

async function until(predicate, timeout = 25_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const result = await predicate()
    if (result) return result
    await delay(30)
  }
  assert.fail('Timed out waiting for the acceptance condition')
}

test('concurrent worktrees preserve the existing index and detect only linked OpenAPI consumers', async t => {
  const { home, root, info, base, shutdown } = await repoFixture(t)
  const coordinator = new RepositoryCoordinator(join(home, 'coordination.sqlite'), () => 'working')
  shutdown.push(() => coordinator.close())
  await writeFile(join(root, 'shared.txt'), 'already staged\nunchanged\nlast\n')
  await git(root, 'add', 'shared.txt')
  const originalIndex = await readFile(join(root, '.git', 'index'))
  await coordinator.register(member('A'), info)
  const [b, c] = await Promise.all(['B', 'C'].map(id => coordinator.reserve(id, member(id).scope, info, join(home, `worktree ${id}`), true)))
  assert.notEqual(b, c)
  assert.notEqual(b, root)
  assert.equal(await git(b, 'rev-parse', 'HEAD'), base)
  assert.equal(await git(b, 'status', '--porcelain'), '')
  assert.deepEqual(await readFile(join(root, '.git', 'index')), originalIndex)
  await coordinator.register(member('B'), await identifyRepository(b), { origin: info })
  await coordinator.register(member('C'), await identifyRepository(c), { origin: info })
  await coordinator.register(member('isolated', 'other-workspace'), info)
  await writeFile(join(root, 'openapi.yaml'), spec('displayName'))
  await writeFile(join(b, 'new-filter.ts'), consumer('name'))
  await writeFile(join(c, 'other-route.ts'), consumer('name', '/organizations'))
  await call(coordinator, 'A', 'publish_intent', { intents: [{ kind: 'symbol', resource: 'log', action: 'read' }] })
  await call(coordinator, 'C', 'publish_intent', { intents: [{ kind: 'symbol', resource: 'log', action: 'read' }] })
  const { sessions } = await call(coordinator, 'B', 'list_sessions')
  assert.deepEqual(sessions.map(peer => peer.id).sort(), ['A', 'C'])
  const existing = sessions.find(peer => peer.id === 'A').changes.find(change => change.path === 'shared.txt')
  assert.equal(existing.attribution, 'existing')
  assert.equal(existing.staged, true)
  const { findings } = await call(coordinator, 'B', 'check_overlap')
  const relation = findings.find(item => item.kind === 'contract')
  assert.equal(relation?.resource, 'GET /members 200 items[].name')
  assert.equal(relation.first.path, 'openapi.yaml')
  assert.equal(relation.second.path, 'new-filter.ts')
  assert.ok(relation.first.line > 1 && relation.second.line > 1)
  const reverse = await call(coordinator, 'A', 'check_overlap')
  assert.equal(reverse.findings.find(item => item.kind === 'contract')?.id, relation.id)
  assert.deepEqual((await call(coordinator, 'C', 'check_overlap')).findings, [])
  await coordinator.register(member('shared-checkout'), info)
  await writeFile(join(root, 'external.txt'), 'unattributed user edit\n')
  await call(coordinator, 'B', 'check_overlap')
  assert.equal((await coordinator.view('B')).peers.find(peer => peer.id === 'A').changes.find(change => change.path === 'external.txt')?.attribution, 'shared')
  await assert.rejects(coordinator.openPath('B', 'isolated', 'openapi.yaml'), /unavailable/)
  await assert.rejects(coordinator.openPath('B', 'A', '../coordination.sqlite'), /unavailable/)
})

test('inbox credentials, durable claim and explicit reply survive restart and replay', async t => {
  const { home, info, shutdown } = await repoFixture(t)
  const file = join(home, 'coordination.sqlite')
  const states = new Map([['A', 'working'], ['B', 'idle'], ['C', 'paused']])
  const coordinator = new RepositoryCoordinator(file, item => states.get(item.id) ?? 'offline')
  const restarted = new RepositoryCoordinator(file, () => 'offline')
  shutdown.push(() => coordinator.close(), () => restarted.close())
  const agent = { id: 'member-list-agent', name: 'Member list agent', avatar: 'compass' }
  for (const participant of [member('A'), { ...member('B'), agent }, member('C', 'outside')]) await coordinator.register(participant, info)
  const controller = new AbortController()
  const endpoint = await openRuntimeMcp('crewmesh_repository', 'Acceptance fixture', coordinator.tools('B', () => {}), controller.signal)
  shutdown.push(() => endpoint.close())
  const rpc = (verb, params, headers = endpoint.mcp.headers) => fetch(endpoint.mcp.url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: verb, params }) })
  assert.equal((await rpc('tools/list', {}, {})).status, 404)
  const tools = (await (await rpc('tools/list')).json()).result.tools.map(tool => tool.name)
  assert.deepEqual(tools, ['list_sessions', 'publish_intent', 'check_overlap', 'send_message', 'read_inbox', 'ack_message'])
  const payload = { to: 'A', text: 'Will name remain available?', requestId: 'first-question' }
  const send = args => rpc('tools/call', { name: 'send_message', arguments: args }).then(response => response.json()).then(data => data.result)
  assert.equal((await send({ ...payload, from: 'C' })).isError, true)
  assert.equal((await send({ ...payload, agent: { ...agent, name: 'Spoofed' } })).isError, true)
  assert.equal((await send({ ...payload, to: 'C' })).isError, true)
  const question = JSON.parse((await send(payload)).content[0].text)
  assert.equal(question.from, 'B')
  assert.equal(question.state, 'queued')
  const transcript = { id: question.id, from: 'B', text: payload.text, createdAt: question.createdAt, agent }
  assert.deepEqual(coordinator.transcript('A'), [transcript])
  assert.deepEqual(coordinator.transcript('B'), [])
  assert.equal(JSON.parse((await send(payload)).content[0].text).id, question.id)
  assert.equal((await send({ ...payload, text: 'Different content' })).isError, true)
  assert.equal(coordinator.claim('A')[0].id, question.id)
  assert.deepEqual(restarted.claim('A'), [])
  coordinator.close()
  assert.deepEqual(restarted.transcript('A'), [transcript])
  assert.equal((await restarted.view('A')).messages[0].state, 'unconfirmed')
  const inbox = await call(restarted, 'A', 'read_inbox')
  assert.equal(inbox.messages[0].id, question.id)
  assert.equal(inbox.messages[0].state, 'delivered')
  assert.deepEqual((await call(restarted, 'A', 'read_inbox', { cursor: inbox.cursor })).messages, [])
  await assert.rejects(call(restarted, 'B', 'ack_message', { id: question.id }), /unavailable/)
  const ack = await call(restarted, 'A', 'ack_message', { id: question.id, agreement: 'Retain name for this release.' })
  assert.equal(ack.state, 'acknowledged')
  assert.deepEqual(await call(restarted, 'A', 'ack_message', { id: question.id, agreement: ack.agreement }), ack)
  const reply = await call(restarted, 'A', 'send_message', { to: 'B', text: ack.agreement, replyTo: question.id, requestId: 'answer' })
  const received = await call(restarted, 'B', 'read_inbox')
  assert.equal(received.messages[0].id, reply.id)
  assert.equal((await restarted.view('B')).messages.find(item => item.id === question.id).state, 'replied')
  const secondHandle = new RepositoryCollaborationStore(file)
  try { assert.deepEqual(secondHandle.pending('B'), []) } finally { secondHandle.close() }
  restarted.sendMessage('B', { to: 'A', text: 'Written by the human operator', requestId: 'manual-message' })
  assert.deepEqual(restarted.transcript('A'), [transcript])
})

test('combination verification compares disk snapshots and preserves both real worktrees', async t => {
  const { home, root, info, base, shutdown } = await repoFixture(t)
  const coordinator = new RepositoryCoordinator(join(home, 'coordination.sqlite'), () => 'idle')
  shutdown.push(() => coordinator.close())
  await coordinator.register(member('A'), info)
  const b = await coordinator.reserve('B', member('B').scope, info, join(home, 'branch B'), true)
  await coordinator.register(member('B'), await identifyRepository(b), { origin: info })
  await writeFile(join(root, 'api.mjs'), "export const members = () => ({ items: [{ name: 'Ada', stage: true }] })\n")
  await git(root, 'add', 'api.mjs')
  await writeFile(join(root, 'api.mjs'), "export const members = () => ({ items: [{ displayName: 'Ada' }] })\n")
  await writeFile(join(b, 'labels.mjs'), 'export const names = members => members.items.map(member => member.name)\n')
  const snapshotState = async cwd => [await git(cwd, 'status', '--porcelain'), await git(cwd, 'diff', '--cached'), await git(cwd, 'rev-parse', 'HEAD')]
  const beforeA = await snapshotState(root), beforeB = await snapshotState(b)
  const options = { peers: ['B'], executable: process.execPath, args: ['check.mjs'] }
  const result = await coordinator.verify('A', options)
  assert.equal(result.target, base)
  assert.equal(result.state, 'combination-failure', JSON.stringify(result.groups))
  assert.deepEqual(result.groups.map(group => group.state), ['passed', 'passed', 'passed', 'failed'])
  assert.match(result.groups.at(-1).output, /member label contract/)
  assert.equal(result.groups.at(-1).repeated, true)
  assert.equal(result.stale, false)
  assert.equal((await coordinator.verify('A', options)).checkedAt, result.checkedAt)
  assert.deepEqual(await snapshotState(root), beforeA)
  assert.deepEqual(await snapshotState(b), beforeB)
  await writeFile(join(b, 'labels.mjs'), 'export const names = members => members.items.map(member => member.displayName ?? member.name)\n')
  await call(coordinator, 'A', 'check_overlap')
  assert.equal((await coordinator.view('A')).checks[0].stale, true)
  assert.equal((await coordinator.verify('A', options)).state, 'passed')
  const target = await git(root, 'commit-tree', `${base}^{tree}`, '-p', base, '-m', 'Move integration target')
  await git(root, 'update-ref', 'refs/heads/main', target, base)
  assert.equal((await coordinator.view('A')).checks[0].stale, true)
  assert.equal((await coordinator.verify('A', options)).target, target)
  await writeFile(join(root, 'shared.txt'), 'A\nunchanged\nlast\n')
  await writeFile(join(b, 'shared.txt'), 'first\nunchanged\nB\n')
  assert.equal((await coordinator.verify('A', options)).state, 'passed')
  await writeFile(join(b, 'shared.txt'), 'B\nunchanged\nlast\n')
  assert.equal((await coordinator.verify('A', options)).state, 'text-conflict')
})

test('verification covers every subset before calling a three-session failure reproducible', async t => {
  const { home, root, info, shutdown } = await repoFixture(t)
  const coordinator = new RepositoryCoordinator(join(home, 'coordination.sqlite'), () => 'idle')
  shutdown.push(() => coordinator.close())
  await coordinator.register(member('A'), info)
  const [b, c] = await Promise.all(['B', 'C'].map(id => coordinator.reserve(id, member(id).scope, info, join(home, `checkout ${id}`), true)))
  // The three private indexes all need the same new objects in the verification database.
  for (let i = 0; i < 12; i++) {
    const contents = ('common snapshot content ' + i).repeat(2000)
    await Promise.all([root, b, c].map(directory => writeFile(join(directory, 'common-' + i), contents)))
  }
  const sessions = await Promise.all([['A', root], ['B', b], ['C', c]].map(async ([id, cwd]) => ({ id, directory: await identifyRepository(cwd) })))
  const check = { peers: ['B', 'C'], executable: process.execPath, args: ['check.mjs'] }
  const signal = new AbortController().signal, cache = new Map()
  const verify = () => verifyRepositoryCombination(sessions, root, 'refs/heads/main', check, signal, cache)
  const identical = await verify()
  assert.equal(identical.state, 'passed')
  assert.equal(new Set(identical.snapshots.map(item => item.head)).size, 1)
  assert.equal(new Set(identical.snapshots.map(item => item.tree)).size, 1)

  await Promise.all([writeFile(join(root, 'alpha'), ''), writeFile(join(b, 'beta'), ''), writeFile(join(c, 'gamma'), '')])
  const verified = await verify()
  assert.equal(verified.state, 'combination-failure', JSON.stringify(verified.groups))
  assert.equal(verified.groups.length, 8)
  assert.equal(verified.groups.slice(0, 7).every(group => group.state === 'passed'), true)
  await writeFile(join(c, 'single-failure'), '')
  assert.equal((await verify()).state, 'individual-failure')
})

test('desktop send hooks run independent Codex and Copilot sessions, queue while busy and resume for delivery', async t => {
  const { home, root, base } = await repoFixture(t)
  const store = new TeamStore(join(home, 'team.json'), '验收')
  const owner = await store.registerFixtureOwner()
  const organization = store.snapshot(owner.token, null).organizationId
  const workspace = {
    // This transport exercises the direct beginTurn protocol.
    get view() { return { ...store.snapshot(owner.token, organization), requiresPairedConversationRuns: undefined } },
    get context() { return `${owner.account.id}:${organization}` },
    get account() { return { current: owner.account, remembered: [] } },
    async beginTurn(input) { return store.beginTurn(owner.token, organization, input) },
    async finishTurn(input) { return store.finishTurn(owner.token, input) },
    async checkRun(id, lease) { return store.checkRun(owner.token, id, lease) },
    async refresh() { return false },
  }
  const wire = join(home, 'codex-wire.jsonl')
  const codex = await writeMachineRuntimeCli(home, 'codex', wire)
  const source = join(home, 'codex.cjs'), gate = join(home, 'gate')
  const original = await readFile(source, 'utf8')
  await writeFile(source, original.replace('let id, count = 0', 'let id, count = 0, mcp')
    .replace('id = params.threadId', 'mcp = params.config?.mcp_servers?.crewmesh_repository; id = params.threadId')
    .replace("const item = { id: runtime + '-reply-' + count, type: 'agentMessage', text: 'Runtime 回执 ' + runtime }", `
    const finish = async () => {
    const prompt = params.input[0].text
    const incoming = /"id":"([a-z0-9-]+)","from":"([a-z0-9-]+)","text":"Will name remain/.exec(prompt)
    let content = 'fallback'
    if (mcp) {
      const invoke = (name, args) => fetch(mcp.url, { method: 'POST', headers: { ...mcp.http_headers, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then(res => res.json())
      content = (await invoke('list_sessions', {})).result.content[0].text
      if (incoming) {
        await invoke('ack_message', { id: incoming[1], agreement: 'Keep the old response field for this release.' })
        await invoke('send_message', { to: incoming[2], replyTo: incoming[1], text: 'Keep name for this release.', requestId: 'acceptance-answer' })
      }
    }
    const item = { id: runtime + '-reply-' + count, type: 'agentMessage', text: content }`)
    .replace("  } else if (requestId !== undefined)", `
    }
    if (params.input[0].text.includes('hold-for-peer')) {
      const interval = setInterval(() => { if (require('node:fs').existsSync(${JSON.stringify(gate)})) { clearInterval(interval); void finish() } }, 30)
    } else void finish()
  } else if (requestId !== undefined)`))
  const copilot = join(home, process.platform === 'win32' ? 'copilot.cmd' : 'copilot')
  const fixture = fileURLToPath(new URL('./fixtures/copilot-rpc-fixture.mjs', import.meta.url))
  await writeFile(copilot, process.platform === 'win32' ? `@"${process.execPath}" "${fixture}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${fixture}" "$@"\n`, { mode: 0o755 })
  const history = join(home, 'history.json')
  function start() {
    const app = new Assistant(new History(history), workspace, join(home, 'runtime'), new SkillLibrary(join(home, 'skills')), () => {})
    app.requireInstallation = async () => ({ kind: 'available', via: 'executable', command: codex, version: '0.169.1' })
    app.requireCopilot = async () => ({ executable: copilot, version: '1.0.114' })
    app.chosenWorkspaces.add(root)
    return app
  }
  let app = start()
  const send = (runtimeId, prompt, extra = {}) => app.send({ conversationId: null, prompt, attachmentIds: [], runtime: { runtimeId, access: 'runtime', workspaceOverride: root }, ...extra })
  const selected = id => app.snapshot().conversations.find(chat => chat.id === id)
  const finished = id => until(() => { const turn = selected(id)?.turns.at(-1); return turn?.execution?.finishedAt && turn })
  try {
    const a = await send('codex', 'hold-for-peer member API')
    await until(() => selected(a)?.turns.at(-1)?.state === 'running')
    await writeFile(join(root, 'shared.txt'), 'staged by A\nunchanged\nlast\n')
    await git(root, 'add', 'shared.txt')
    const staged = await git(root, 'diff', '--cached')
    const question = { to: a, requestId: randomUUID(), text: 'Will name remain available?' }
    const b = await send('copilot', `repository-mcp-fixture:send_message:${Buffer.from(JSON.stringify(question)).toString('base64url')}`)
    const peerTurn = await finished(b)
    assert.equal(peerTurn.state, 'completed', peerTurn.error)
    assert.equal(JSON.parse(peerTurn.reply).to, a)
    assert.notEqual(selected(b).cwd, root)
    assert.equal(await git(selected(b).cwd, 'rev-parse', 'HEAD'), base)
    assert.equal(await git(root, 'diff', '--cached'), staged)
    const view = await app.repositoryCollaboration(b)
    assert.equal(view.peers[0].state, 'working')
    assert.equal(view.messages[0].state, 'queued')
    assert.equal(selected(a).repositoryTranscript[0].text, question.text)
    assert.equal(selected(a).repositoryTranscript[0].agent.name, 'Copilot')
    app.repositoryAutoDeliver(a, true)
    await writeFile(gate, '')
    await until(async () => (await app.repositoryCollaboration(b))?.messages.find(item => item.replyTo === view.messages[0].id))
    const delivery = await finished(a)
    assert.equal(delivery.repositoryDelivery, true)
    assert.equal(selected(b).repositoryTranscript[0].agent.name, 'Codex')
    const turns = (await readFile(wire, 'utf8')).trim().split('\n').map(JSON.parse)
    const initialPrompt = turns.find(item => item.method === 'turn/start' && item.params.input[0].text.includes('hold-for-peer'))
    const created = turns.find(item => item.method === 'thread/start' && !item.params.ephemeral && item.pid === initialPrompt.pid)
    const resumed = turns.find(item => item.method === 'thread/resume' && item.params.config?.mcp_servers?.crewmesh_repository)
    assert.equal(await realpath(created.params.cwd), root)
    assert.equal(resumed.params.threadId, initialPrompt.params.threadId)
    assert.notEqual(created.params.config.mcp_servers.crewmesh_repository.http_headers.Authorization,
      resumed.params.config.mcp_servers.crewmesh_repository.http_headers.Authorization)
    const c = await send('copilot', 'Use the provider checkpoint', { runtime: { runtimeId: 'copilot', access: 'runtime' },
      repositoryCheckpoint: { conversationId: a, commit: base } })
    const checkpointTurn = await finished(c)
    assert.equal(checkpointTurn.state, 'completed', checkpointTurn.error)
    assert.equal(await git(selected(c).cwd, 'rev-parse', 'HEAD'), base)
    assert.deepEqual((await app.repositoryCollaboration(c)).self.dependsOn, { conversationId: a, commit: base })
    await app.close()
    app = start()
    const restored = await app.repositoryCollaboration(b)
    assert.deepEqual([...new Set(restored.peers.map(peer => peer.state))], ['offline'])
    assert.equal(restored.messages.filter(item => item.state === 'replied').length, 1)
    assert.equal(restored.messages.filter(item => item.replyTo).length, 1)
    assert.equal(selected(b).repositoryTranscript[0].text, 'Keep name for this release.')
  } finally { await writeFile(gate, ''); await app.close() }
})
