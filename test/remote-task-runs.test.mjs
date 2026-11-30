import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { TeamStore } from './fixtures/team-store.mjs'
import { createTeamServer } from '../out/team-server/team/server.js'

const config = { name: 'Review', avatar: 'code', description: '', instructions: 'Review carefully.', runtime: { runtimeId: 'codex', access: 'read-only' } }
const metadata = { name: 'Host', platform: 'linux', architecture: 'x64', codexVersion: '1.2.3' }
async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-remote-rule-'))
  const file = join(directory, 'state.json')
  let store = new TeamStore(file), server, base
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member')
  const org = store.snapshot(owner.token, null).organizationId
  const command = (user, body) => store.command(user.token, org, body)
  const view = user => store.snapshot(user.token, org)
  const spaceId = view(owner).spaces.find(space => space.role).id
  const { code } = command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [spaceId] })
  command(member, { type: 'organization.join', code })
  const agent = store.saveAgent(owner.token, org, { id: null, config, spaceId, visibility: 'public' })
  async function start() { server = createTeamServer(store); server.listen(0, '127.0.0.1'); await once(server, 'listening'); base = `http://127.0.0.1:${server.address().port}` }
  await start()
  t.after(async () => { await new Promise(resolve => server.close(resolve)); rmSync(directory, { recursive: true, force: true }) })
  const post = async (path, body, token) => { const response = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }); return { status: response.status, body: await response.json() } }
  const enroll = async user => { const pair = command(user, { type: 'machine.pair' }).machinePair; const result = await post('/api/machines/enroll', { ...metadata, code: pair.code }); assert.equal(result.status, 201); return result.body }
  const presence = (machine, acceptsRuns = true) => post('/api/machines/presence', { acceptsRuns }, machine.token)
  const restart = async () => { await new Promise(resolve => server.close(resolve)); store = new TeamStore(file); await start() }
  const bind = machineId => command(owner, { type: 'agent.remoteMachine', id: agent, machineId })
  const save = (trigger, extra = {}) => command(owner, { type: 'automation.save', spaceId, settings: { name: 'Remote rule', agentId: agent, prompt: 'Summarize the work.', trigger, execution: 'remote', ...extra } }).id
  const claim = token => post('/api/machines/runs/claim', {}, token)
  const finish = (token, job) => post('/api/machines/runs/finish', { id: job.id, lease: job.lease, state: 'completed', output: 'Finished' }, token)
  const continueLocally = conversationId => store.beginTurn(owner.token, org, { conversationId, prompt: 'Continue', attachments: [] })
  return { owner, member, org, spaceId, agent, command, view, post, enroll, presence, restart, bind, save, claim, finish, continueLocally }
}

test('remote task runs enforce scope and assignment is atomic with idempotent retries', async t => {
  const f = await fixture(t), machine = await f.enroll(f.owner), other = await f.enroll(f.member)
  await f.presence(machine); await f.presence(other); f.bind(machine.machineId)
  assert.equal(f.view(f.owner).supportsRemoteTaskRuns, true)
  const taskId = f.command(f.owner, { type: 'task.create', spaceId: f.spaceId, input: { title: 'Server task title', description: 'Server task description' } }).id
  const task = () => f.view(f.owner).project.tasks.find(item => item.id === taskId)
  const request = { type: 'task.runRemote', taskId, agentId: f.agent, machineId: machine.machineId, requestId: randomUUID(), instruction: 'Please investigate' }
  assert.throws(() => f.command(f.member, request))
  assert.throws(() => f.command(f.owner, { ...request, machineId: other.machineId }))
  assert.throws(() => f.command(f.owner, { ...request, taskId: 'missing-task' }))
  assert.throws(() => f.command(f.owner, { ...request, assignTaskRevision: task().updatedAt - 1 }))
  assert.equal(task().assignee, undefined)
  await f.presence(machine, false)
  assert.throws(() => f.command(f.owner, { ...request, assignTaskRevision: task().updatedAt }))
  assert.equal(task().assignee, undefined)
  await f.presence(machine)
  const id = f.command(f.owner, request).id
  assert.equal(task().assignee, undefined)
  assert.equal(f.command(f.owner, request).id, id)
  assert.throws(() => f.command(f.owner, { ...request, instruction: 'Changed' }))
  let chat = f.view(f.owner).conversations.find(item => item.id === id)
  assert.equal(chat.sharing.taskId, taskId)
  assert.equal(chat.sharing.remoteTask, true)
  assert.throws(() => f.begin({ conversationId: id, prompt: 'Local fallback', attachments: [] }))
  assert.equal(chat.sharing.remoteRun.state, 'queued')
  const job = (await f.claim(machine.token)).body.job
  assert.match(job.prompt, /Server task title/)
  assert.match(job.prompt, /Server task description/)
  assert.match(job.prompt, /Please investigate/)
  assert.deepEqual((await f.finish(machine.token, job)).body, { accepted: true })
  chat = f.view(f.owner).conversations.find(item => item.id === id)
  assert.equal(chat.turns[0].reply, 'Finished')
  const assignment = { ...request, requestId: randomUUID(), assignTaskRevision: task().updatedAt }
  const assignedId = f.command(f.owner, assignment).id
  assert.deepEqual(task().assignee, { kind: 'agent', id: f.agent })
  assert.equal(f.command(f.owner, assignment).id, assignedId)
})

test('remote task follow-up preserves completed history and cannot fall back locally', async t => {
  const f = await fixture(t), machine = await f.enroll(f.owner)
  await f.presence(machine); f.bind(machine.machineId)
  const taskId = f.command(f.owner, { type: 'task.create', spaceId: f.spaceId, input: { title: 'Follow-up task', description: '' } }).id
  const id = f.command(f.owner, { type: 'task.runRemote', taskId, agentId: f.agent, machineId: machine.machineId, requestId: randomUUID(), instruction: 'First request' }).id
  const first = (await f.claim(machine.token)).body.job
  await f.finish(machine.token, first)
  const request = { type: 'task.continueRemote', conversationId: id, machineId: machine.machineId, prompt: 'Next request', requestId: randomUUID() }
  assert.equal(f.command(f.owner, request).id, id)
  assert.equal(f.command(f.owner, request).id, id)
  assert.throws(() => f.command(f.owner, { ...request, prompt: 'Changed' }))
  const second = (await f.claim(machine.token)).body.job
  assert.match(second.prompt, /First request/)
  assert.match(second.prompt, /Finished/)
  assert.match(second.prompt, /Next request/)
  await f.finish(machine.token, second)
  assert.equal(f.view(f.owner).conversations.find(item => item.id === id).turns.length, 2)
  await f.presence(machine, false)
  assert.throws(() => f.command(f.owner, { ...request, requestId: randomUUID() }))
})

test('remote task stop, task archive and machine rebinding settle work and revoke leases', async t => {
  const f = await fixture(t), machine = await f.enroll(f.owner), replacement = await f.enroll(f.owner)
  await f.presence(machine); await f.presence(replacement); f.bind(machine.machineId)
  const make = () => f.command(f.owner, { type: 'task.create', spaceId: f.spaceId, input: { title: 'Task', description: '' } }).id
  const run = taskId => f.command(f.owner, { type: 'task.runRemote', taskId, agentId: f.agent, machineId: machine.machineId, requestId: randomUUID() }).id
  const stopped = run(make()), stoppedJob = (await f.claim(machine.token)).body.job
  f.command(f.owner, { type: 'chat.stopRemote', id: stopped })
  assert.deepEqual((await f.finish(machine.token, stoppedJob)).body, { accepted: false })
  assert.equal(f.view(f.owner).conversations.find(chat => chat.id === stopped).sharing.remoteRun, undefined)
  const taskId = make(), archived = run(taskId), archivedJob = (await f.claim(machine.token)).body.job
  f.command(f.owner, { type: 'task.archive', id: taskId, archived: true })
  assert.deepEqual((await f.finish(machine.token, archivedJob)).body, { accepted: false })
  assert.equal(f.view(f.owner).conversations.find(chat => chat.id === archived).sharing.remoteRun, undefined)
  const rebound = run(make()), reboundJob = (await f.claim(machine.token)).body.job
  f.bind(replacement.machineId)
  assert.deepEqual((await f.finish(machine.token, reboundJob)).body, { accepted: false })
  assert.equal(f.view(f.owner).conversations.find(chat => chat.id === rebound).sharing.remoteRun, undefined)
})
