import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'
import { TeamStore } from './fixtures/team-store.mjs'
import { createTeamServer } from '../out/team-server/team/server.js'

const config = { name: 'Review', avatar: 'code', description: '', instructions: 'Review carefully.', runtime: { runtimeId: 'codex', access: 'read-only', modelId: 'test-model' } }
const metadata = { name: 'Host', platform: 'linux', architecture: 'x64', codexVersion: '1.2.3' }

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-preferred-'))
  const file = join(directory, 'state.json')
  let store = new TeamStore(file), server, base
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member'), outsider = await register('Outsider')
  const org = store.snapshot(owner.token, null).organizationId
  const command = (user, body) => store.command(user.token, org, body)
  const view = user => store.snapshot(user.token, org)
  const spaceId = view(owner).spaces.find(space => space.role).id
  const { code } = command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [spaceId] })
  command(member, { type: 'organization.join', code })
  const makeAgent = (name, visibility = 'public', targetSpace = spaceId) => store.saveAgent(owner.token, org, {
    id: null, config: { ...config, name }, spaceId: targetSpace, visibility,
  })
  const agent = makeAgent(config.name)
  async function start() {
    server = await listenForTestHttp(createTeamServer(store))
    base = `http://127.0.0.1:${server.address().port}`
  }
  await start()
  t.after(async () => { await new Promise(resolve => server.close(resolve)); rmSync(directory, { recursive: true, force: true }) })
  const post = async (path, body, token) => {
    const response = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
    return { status: response.status, body: await response.json() }
  }
  const enroll = async user => {
    const pair = command(user, { type: 'machine.pair' }).machinePair
    const response = await post('/api/machines/enroll', { ...metadata, code: pair.code })
    assert.equal(response.status, 201)
    return response.body
  }
  const presence = (machine, acceptsRuns = true) => post('/api/machines/presence', { acceptsRuns }, machine.token)
  const restart = async () => { await new Promise(resolve => server.close(resolve)); store = new TeamStore(file); await start() }
  const bind = machineId => command(owner, { type: 'agent.remoteMachine', id: agent, machineId })
  const send = (conversationId, prompt, requestId = randomUUID()) => command(owner, { type: 'chat.sendRemote', conversationId, ...(conversationId === null ? { agentId: agent } : {}), prompt, requestId })
  const chat = id => view(owner).conversations.find(item => item.id === id)
  const auth = () => view(owner).agents.find(item => item.id === agent).authorization
  const begin = input => store.beginTurn(owner.token, org, { conversationId: null, agentId: agent, prompt: 'Local', attachments: [], ...input })
  const save = (user, id, next, modelInheritance) => store.saveAgent(user.token, org, { id, config: next, modelInheritance })
  return { file, owner, member, outsider, org, agent, spaceId, command, view, post, enroll, presence, restart, bind, send, chat, auth, begin, makeAgent, save }
}
const claim = (f, token) => f.post('/api/machines/runs/claim', {}, token)
const renew = (f, token, job) => f.post('/api/machines/runs/renew', { id: job.id, lease: job.lease }, token)
const finish = (f, token, job, state = 'completed', output = 'Done') => f.post('/api/machines/runs/finish', { id: job.id, lease: job.lease, state, output }, token)

test('variant Runtime follows the original pairing, with an independent pinned override and no fallback', async t => {
  const f = await fixture(t)
  const first = await f.enroll(f.owner), second = await f.enroll(f.owner)
  await f.presence(first)
  const variant = f.command(f.owner, { type: 'agent.duplicate', id: f.agent, spaceId: f.spaceId, variant: true }).id
  const current = () => f.view(f.owner).agents.find(item => item.id === variant)
  const send = machineId => f.command(f.owner, { type: 'chat.sendRemote', conversationId: null, agentId: variant,
    machineId, prompt: 'Variant turn', requestId: randomUUID() }).id
  assert.equal(current().authorization.runtimeTargetInherited, true)
  assert.equal(current().authorization.machineBinding, 'local')
  f.bind(first.machineId)
  assert.equal(current().authorization.remoteMachine.id, first.machineId)
  assert.deepEqual(f.view(f.owner).machines.find(item => item.id === first.machineId).boundAgentIds, [f.agent, variant])
  const originalChat = send(first.machineId)
  const { job } = (await claim(f, first.token)).body
  assert.ok(job)
  assert.equal(job.modelId, config.runtime.modelId)

  f.bind(second.machineId)
  assert.equal(current().authorization.remoteMachine.id, second.machineId)
  assert.equal(current().authorization.remoteMachine.available, false)
  assert.equal(f.chat(originalChat).turns[0].state, 'failed')
  assert.throws(() => send(first.machineId))
  assert.throws(() => send(second.machineId), /远程设备不可用/)
  assert.throws(() => f.begin({ agentId: variant }))
  assert.throws(() => f.command(f.owner, { type: 'agent.machineBinding', ids: [variant], binding: 'unbound',
    ifBindings: [{ agentId: variant, machineId: first.machineId }] }), /机器绑定已更改/)
  assert.equal((await finish(f, first.token, job)).body.accepted, false)

  await f.presence(second)
  const nextChat = send(second.machineId)
  const nextJob = (await claim(f, second.token)).body.job
  assert.equal((await finish(f, second.token, nextJob)).body.accepted, true)
  assert.equal(f.chat(nextChat).turns[0].reply, 'Done')
  f.command(f.owner, { type: 'agent.runtimeTargetInheritance', id: variant, inherit: false })
  f.bind(null)
  await f.restart()
  assert.equal(current().authorization.runtimeTargetInherited, undefined)
  assert.equal(current().authorization.remoteMachine.id, second.machineId)
  f.command(f.owner, { type: 'agent.runtimeTargetInheritance', id: variant, inherit: true })
  assert.equal(current().authorization.canStart, true)
  assert.equal(f.begin({ agentId: variant }).chat.runtime.runtimeId, 'codex')
})

test('variant Runtime protects private pairings and keeps model inheritance independent', async t => {
  const f = await fixture(t)
  const machine = await f.enroll(f.owner)
  await f.presence(machine)
  const create = (user, name, variant = true) => f.command(user, { type: 'agent.duplicate', id: f.agent, spaceId: f.spaceId, variant, name }).id
  const movable = create(f.owner, 'Movable')
  const shared = create(f.member, 'Other account variant')
  const standalone = create(f.member, 'Copy', false)
  const auth = (user, id) => f.view(user).agents.find(item => item.id === id).authorization
  const current = () => f.view(f.owner).agents.find(item => item.id === movable)
  f.save(f.owner, movable, { ...config, name: 'Movable', runtime: { ...config.runtime, modelId: 'codex-override' } }, 'local')
  f.save(f.owner, f.agent, { ...config, runtime: { runtimeId: 'copilot', access: 'read-only', modelId: 'copilot-model' } })
  assert.equal(current().runtime.runtimeId, 'copilot')
  assert.equal(current().runtime.modelId, undefined)
  assert.throws(() => f.save(f.owner, movable, { ...config, name: 'Stale model form' }, 'local'), /Runtime 已更改/)
  f.save(f.owner, movable, { ...config, name: 'Stale profile form' }, 'preserve')
  assert.equal(current().runtime.runtimeId, 'copilot')
  f.save(f.owner, movable, { ...config, name: 'Fresh profile form', runtime: current().runtime }, 'preserve')
  f.save(f.owner, f.agent, { ...config, runtime: { ...config.runtime, modelId: 'new-codex-model' } })
  assert.equal(current().runtime.modelId, 'codex-override')
  assert.equal(auth(f.member, shared).canStart, true)
  f.bind(machine.machineId)
  const blocked = auth(f.member, shared)
  assert.equal(blocked.machineBinding, 'unbound')
  assert.equal(blocked.remoteMachine, undefined)
  assert.equal(blocked.canStart, false)
  assert.equal(auth(f.member, standalone).canStart, true)
  assert.throws(() => f.command(f.member, { type: 'agent.remoteMachine', id: shared, machineId: machine.machineId }))
  f.command(f.member, { type: 'agent.remoteMachine', id: shared, machineId: null })
  assert.equal(auth(f.member, shared).canStart, true)
  assert.equal(auth(f.member, shared).runtimeTargetInherited, undefined)

  f.command(f.owner, { type: 'agent.archive', id: f.agent, archived: true })
  assert.equal(current().authorization.machineBinding, 'unbound')
  assert.equal(current().authorization.canInheritRuntimeTarget, undefined)
  assert.throws(() => f.command(f.owner, { type: 'agent.runtimeTargetInheritance', id: movable, inherit: true }), /原 Agent 已不可访问/)
})

test('disabling private chat blocks new remote turns without disrupting claimed work', async t => {
  const f = await fixture(t), machine = await f.enroll(f.owner)
  await f.presence(machine)
  f.bind(machine.machineId)
  const active = f.send(null, 'Start a turn').id
  const job = (await claim(f, machine.token)).body.job
  const queued = f.send(null, 'Waiting to start').id
  const toggleChat = enabled => f.command(f.owner, { type: 'agent.entryControl', id: f.agent, entry: 'directChat', enabled })
  toggleChat(false)
  assert.equal(f.chat(active).sharing.canSend, false)
  assert.throws(() => f.send(null, 'Cannot start'), /停用私聊/)
  assert.throws(() => f.send(active, 'Cannot continue'))
  assert.equal(f.chat(queued).turns[0].state, 'failed')
  assert.deepEqual((await finish(f, machine.token, job)).body, { accepted: true })
  assert.deepEqual((await claim(f, machine.token)).body, { job: null })
  toggleChat(true)
  assert.equal(f.chat(active).turns[0].reply, 'Done')
  assert.equal(f.chat(active).sharing.canSend, true)
  assert.equal(f.send(active, 'Can continue').id, active)
})

test('shared machines project only visible active bindings without extending remote control', async t => {
  const f = await fixture(t), machine = await f.enroll(f.owner), other = await f.enroll(f.owner)
  const visible = user => f.view(user).machines.find(item => item.id === machine.machineId)
  const bind = (agentId, machineId = machine.machineId) => f.command(f.owner, { type: 'agent.remoteMachine', id: agentId, machineId })
  await f.presence(machine)
  const privateAgent = f.makeAgent('Private review', 'private')
  const archivedAgent = f.makeAgent('Archive example')
  const foreignDeviceAgent = f.makeAgent('Other device')
  const hiddenSpace = f.command(f.owner, { type: 'space.create', name: 'Hidden space', key: 'HIDD', visibility: 'private', description: '' }).id
  const hiddenAgent = f.makeAgent('Hidden space review', 'public', hiddenSpace)
  const retiredSpace = f.command(f.owner, { type: 'space.create', name: 'Retired space', key: 'RETD', visibility: 'public', description: '' }).id
  const retiredAgent = f.makeAgent('Retired space review', 'public', retiredSpace)
  bind(f.agent)
  bind(privateAgent)
  bind(archivedAgent)
  bind(hiddenAgent)
  bind(retiredAgent)
  bind(foreignDeviceAgent, other.machineId)
  f.command(f.owner, { type: 'agent.archive', id: archivedAgent, archived: true })
  f.command(f.owner, { type: 'space.archive', id: retiredSpace, archived: true })
  assert.deepEqual(visible(f.owner).boundAgentIds, [f.agent, privateAgent, hiddenAgent])
  assert.equal(visible(f.member), undefined)

  f.command(f.owner, { type: 'machine.update', id: machine.machineId, visibility: 'organization' })
  assert.deepEqual(visible(f.member).boundAgentIds, [f.agent])
  assert.equal(visible(f.member).canManage, false)
  assert.equal(visible(f.outsider), undefined)
  const auth = f.view(f.member).agents.find(agent => agent.id === f.agent).authorization
  assert.equal(auth.remoteMachine, undefined)
  assert.equal(auth.canStart, false)
  assert.throws(() => f.command(f.member, { type: 'agent.remoteMachine', id: f.agent, machineId: null }))
  f.command(f.owner, { type: 'agent.policy', id: privateAgent, spaceId: f.spaceId, visibility: 'private',
    grants: [{ accountId: f.member.account.id, permission: 'use' }], clone: 'manage', variant: 'manage' })
  assert.deepEqual(visible(f.member).boundAgentIds, [f.agent, privateAgent])

  await f.post('/api/machines/presence', { offline: true }, machine.token)
  assert.equal(visible(f.owner).status, 'offline')
  assert.deepEqual(visible(f.member).boundAgentIds, [f.agent, privateAgent])
  const ifBindings = [f.agent, privateAgent].map(agentId => ({ agentId, machineId: machine.machineId }))
  bind(f.agent, other.machineId)
  assert.throws(() => f.command(f.owner, { type: 'agent.machineBinding', ids: [f.agent, privateAgent], binding: 'unbound', ifBindings }), /机器绑定已更改/)
  assert.equal(f.auth().remoteMachine.id, other.machineId)
  assert.ok(visible(f.owner).boundAgentIds.includes(privateAgent))
  bind(f.agent)
  f.command(f.owner, { type: 'agent.machineBinding', ids: [f.agent], binding: 'unbound', ifBindings: [ifBindings[0]] })
  assert.deepEqual(visible(f.member).boundAgentIds, [privateAgent])
  assert.deepEqual(visible(f.owner).boundAgentIds, [privateAgent, hiddenAgent])
})

test('preferred machine is owned, scoped, persistent and never silently falls back to local', async t => {
  const f = await fixture(t), machine = await f.enroll(f.owner), other = await f.enroll(f.member)
  await f.presence(machine)
  await f.presence(other)
  f.command(f.member, { type: 'machine.update', id: other.machineId, visibility: 'organization' })
  assert.throws(() => f.bind(other.machineId))
  assert.throws(() => f.command(f.member, { type: 'agent.remoteMachine', id: f.agent, machineId: other.machineId }))
  assert.throws(() => f.command(f.outsider, { type: 'agent.remoteMachine', id: f.agent, machineId: machine.machineId }))
  f.bind(machine.machineId)
  f.command(f.owner, { type: 'agent.policy', id: f.agent, spaceId: f.spaceId, visibility: 'public', grants: [{ accountId: f.member.account.id, permission: 'manage' }], clone: 'manage', variant: 'manage' })
  assert.throws(() => f.command(f.member, { type: 'agent.machineBinding', ids: [f.agent], binding: 'unbound' }), /所有者/)
  assert.deepEqual(f.auth().remoteMachine, { id: machine.machineId, name: metadata.name, available: true })
  assert.equal(f.auth().canStart, false)
  assert.throws(() => f.begin({}))
  await f.presence(machine, false)
  assert.equal(f.auth().remoteMachine.available, false)
  assert.throws(() => f.send(null, 'Cannot run while opted out'))
  await f.restart()
  assert.equal(f.auth().remoteMachine.id, machine.machineId)
  assert.equal(f.auth().remoteMachine.available, false)
  assert.equal(f.auth().canStart, false)
  assert.throws(() => f.begin({}))
  await f.presence(machine)
  assert.equal(f.auth().remoteMachine.available, true)
  f.command(f.owner, { type: 'agent.machineBinding', ids: [f.agent], binding: 'unbound' })
  assert.equal(f.auth().machineBinding, 'unbound')
  assert.throws(() => f.begin({}))
  f.bind(machine.machineId)
  assert.equal(f.auth().machineBinding, 'remote')
  f.bind(null)
  assert.equal(f.auth().remoteMachine, undefined)
  assert.equal(f.auth().canStart, true)
  const ticket = f.begin({ prompt: 'Manual local runtime remains usable' })
  assert.ok(ticket.lease)
})

test('remote turns use ordinary conversations, idempotent requests, machine leases and prior history', async t => {
  const f = await fixture(t), machine = await f.enroll(f.owner), other = await f.enroll(f.member)
  await f.presence(machine)
  f.bind(machine.machineId)
  const requestId = randomUUID()
  const first = f.send(null, 'First question', requestId)
  const id = first.id
  assert.ok(id)
  assert.equal(f.send(null, 'First question', requestId).id, id)
  assert.throws(() => f.send(null, 'Changed question', requestId))
  let chat = f.chat(id)
  assert.equal(chat.turns.length, 1)
  assert.equal(chat.turns[0].prompt, 'First question')
  assert.equal(chat.sharing.remoteRun.state, 'queued')
  assert.throws(() => f.begin({ conversationId: id }))
  assert.equal((await claim(f)).status, 401)
  assert.deepEqual((await claim(f, other.token)).body, { job: null })
  const responses = await Promise.all(Array.from({ length: 4 }, () => claim(f, machine.token)))
  const jobs = responses.map(response => response.body.job).filter(Boolean)
  assert.equal(jobs.length, 1)
  const job = jobs[0]
  assert.equal(job.id, chat.sharing.remoteRun.id)
  assert.equal(job.prompt, 'First question')
  assert.equal(f.chat(id).sharing.remoteRun.state, 'running')
  assert.deepEqual((await renew(f, machine.token, job)).body, { proceed: true })
  assert.deepEqual((await finish(f, machine.token, job, 'completed', 'First answer')).body, { accepted: true })
  assert.deepEqual((await finish(f, machine.token, job, 'completed', 'First answer')).body, { accepted: true })
  chat = f.chat(id)
  assert.equal(chat.sharing.remoteRun, undefined)
  assert.equal(chat.turns[0].reply, 'First answer')
  assert.equal(chat.turns[0].state, 'completed')
  assert.equal(f.send(null, 'First question', requestId).id, id)
  f.send(id, 'Follow up')
  const followup = (await claim(f, machine.token)).body.job
  assert.match(followup.prompt, /First question/)
  assert.match(followup.prompt, /First answer/)
  assert.match(followup.prompt, /Follow up/)
  assert.deepEqual((await finish(f, machine.token, followup, 'completed', 'Second answer')).body, { accepted: true })
  assert.deepEqual(f.chat(id).turns.map(turn => [turn.prompt, turn.reply]), [['First question', 'First answer'], ['Follow up', 'Second answer']])
  const disk = readFileSync(f.file, 'utf8')
  assert.ok(!disk.includes(machine.token) && !disk.includes(job.lease) && !disk.includes(followup.lease))
})

test('stop, rebinding, disconnect and restart settle remote turns and revoke leases', async t => {
  const f = await fixture(t), machine = await f.enroll(f.owner), replacement = await f.enroll(f.owner)
  await f.presence(machine)
  await f.presence(replacement)
  f.bind(machine.machineId)
  const stopped = f.send(null, 'Stop this').id
  const stoppedJob = (await claim(f, machine.token)).body.job
  f.command(f.owner, { type: 'chat.stopRemote', id: stopped })
  assert.deepEqual((await renew(f, machine.token, stoppedJob)).body, { proceed: false })
  assert.deepEqual((await finish(f, machine.token, stoppedJob)).body, { accepted: false })
  assert.equal(f.chat(stopped).sharing.remoteRun, undefined)
  assert.notEqual(f.chat(stopped).turns[0].state, 'starting')
  const rebound = f.send(null, 'Rebind this').id
  const reboundJob = (await claim(f, machine.token)).body.job
  f.bind(replacement.machineId)
  assert.deepEqual((await renew(f, machine.token, reboundJob)).body, { proceed: false })
  assert.equal(f.chat(rebound).sharing.remoteRun, undefined)
  const disconnected = f.send(null, 'Disconnect this').id
  const disconnectedJob = (await claim(f, replacement.token)).body.job
  f.command(f.owner, { type: 'machine.disconnect', id: replacement.machineId })
  assert.notEqual((await renew(f, replacement.token, disconnectedJob)).body.proceed, true)
  assert.equal(f.chat(disconnected).sharing.remoteRun, undefined)
  f.bind(machine.machineId)
  const running = f.send(null, 'Restart this').id
  const runningJob = (await claim(f, machine.token)).body.job
  await f.restart()
  assert.equal(f.chat(running).sharing.remoteRun, undefined)
  assert.notEqual(f.chat(running).turns[0].state, 'starting')
  assert.deepEqual((await renew(f, machine.token, runningJob)).body, { proceed: false })
  assert.deepEqual((await claim(f, machine.token)).body, { job: null })
})

