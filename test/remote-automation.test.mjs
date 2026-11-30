import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'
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
  async function start() {
    server = await listenForTestHttp(createTeamServer(store))
    base = `http://127.0.0.1:${server.address().port}`
  }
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

test('remote automation picks a current translation at claim while keeping its rule instructions', async t => {
  const f = await fixture(t), machine = await f.enroll(f.owner)
  await f.presence(machine)
  f.bind(machine.machineId)
  const command = value => f.command(f.owner, { id: f.agent, ...value })
  const profile = () => f.view(f.owner).agents.find(agent => agent.id === f.agent)
  command({ type: 'agent.instructions', instructions: '认真审查。' })
  command({ type: 'agent.instructionTranslation', action: 'enable', ifRequest: null })
  const { instructionTranslation, instructionRevision: revision } = profile().authorization
  const requestId = instructionTranslation.requestId
  const { instructionTranslationLease: lease } = command({ type: 'agent.claimInstructionTranslation', requestId, revision })
  const rule = f.save({ type: 'manual' })
  command({ type: 'automation.runRemote', id: rule, requestId: randomUUID() })
  command({ type: 'agent.finishInstructionTranslation', requestId, lease, english: 'Review carefully in English.' })
  const translated = (await f.claim(machine.token)).body.job
  assert.match(translated.instructions, /^Review carefully in English\./)
  assert.match(translated.prompt, /Summarize the work/)
  await f.finish(machine.token, translated)
  command({ type: 'automation.runRemote', id: rule, requestId: randomUUID() })
  command({ type: 'agent.instructions', instructions: '改版指令。' })
  const pending = (await f.claim(machine.token)).body.job
  assert.match(pending.instructions, /^认真审查。/)
  assert.doesNotMatch(pending.instructions, /Review carefully in English/)
})

test('workflow claim policy skips queued workflows, defers leases and preserves ordinary jobs', async t => {
  const f = await fixture(t), machine = await f.enroll(f.owner), other = await f.enroll(f.member)
  await f.presence(machine); await f.presence(other); f.bind(machine.machineId)
  const rule = f.save({ type: 'manual' })
  const chatId = f.command(f.owner, { type: 'automation.runRemote', id: rule, requestId: randomUUID() }).id
  const ordinaryId = f.command(f.owner, { type: 'machine.run.create', machineId: machine.machineId, agentId: f.agent, prompt: 'Ordinary' }).id
  const claim = allowWorkflows => f.post('/api/machines/runs/claim-with-policy', { allowWorkflows }, machine.token)
  for (const body of [{}, { allowWorkflows: 'false' }, { allowWorkflows: false, extra: true }]) assert.equal((await f.post('/api/machines/runs/claim-with-policy', body, machine.token)).status, 400)
  assert.equal((await f.post('/api/machines/runs/claim-with-policy', { allowWorkflows: true })).status, 401)
  const ordinary = (await claim(false)).body.job
  assert.equal(ordinary.id, ordinaryId); assert.equal(ordinary.workflow, false)
  assert.deepEqual((await f.post('/api/machines/runs/defer', { id: ordinary.id, lease: ordinary.lease }, machine.token)).body, { accepted: false })
  assert.deepEqual((await f.finish(machine.token, ordinary)).body, { accepted: true })
  assert.equal((await claim(false)).body.job, null)
  let job = (await claim(true)).body.job
  assert.equal(job.workflow, true)
  assert.deepEqual((await f.post('/api/machines/runs/defer', { id: job.id, lease: job.lease }, other.token)).body, { accepted: false })
  assert.deepEqual((await f.post('/api/machines/runs/defer', { id: job.id, lease: job.lease }, machine.token)).body, { accepted: true })
  assert.equal(f.view(f.owner).conversations.find(item => item.id === chatId).turns[0].state, 'starting')
  assert.deepEqual((await f.post('/api/machines/runs/defer', { id: job.id, lease: job.lease }, machine.token)).body, { accepted: false })
  assert.deepEqual((await f.finish(machine.token, job)).body, { accepted: false })
  const old = job; job = (await claim(true)).body.job
  assert.equal(job.id, old.id); assert.notEqual(job.lease, old.lease)
  assert.deepEqual((await f.post('/api/machines/runs/defer', { id: old.id, lease: old.lease }, machine.token)).body, { accepted: false })
  f.command(f.owner, { type: 'automation.delete', id: rule })
  assert.deepEqual((await f.post('/api/machines/runs/defer', { id: job.id, lease: job.lease }, machine.token)).body, { accepted: false })
})

test('disabled workflow policy leaves trigger occurrences unmaterialized', async t => {
  const f = await fixture(t), machine = await f.enroll(f.owner)
  await f.presence(machine); f.bind(machine.machineId)
  f.save({ type: 'task-status', status: 'done' })
  const taskId = f.command(f.owner, { type: 'task.create', spaceId: f.spaceId, input: { title: 'Pending workflow', description: '' } }).id
  f.command(f.owner, { type: 'task.update', id: taskId, patch: { status: 'done' } })
  const before = f.view(f.owner).conversations.length
  assert.equal((await f.post('/api/machines/runs/claim-with-policy', { allowWorkflows: false }, machine.token)).body.job, null)
  assert.equal(f.view(f.owner).conversations.length, before)
  const job = (await f.post('/api/machines/runs/claim-with-policy', { allowWorkflows: true }, machine.token)).body.job
  assert.equal(job.workflow, true); assert.match(job.prompt, /Pending workflow/)
})

test('manual remote automation is idempotent, owned and dispatched to its preferred machine', async t => {
  const f = await fixture(t), machine = await f.enroll(f.owner), other = await f.enroll(f.member)
  await f.presence(machine); await f.presence(other)
  f.bind(machine.machineId)
  assert.equal(f.view(f.owner).supportsRemoteAutomation, true)
  assert.throws(() => f.command(f.member, { type: 'automation.save', spaceId: f.spaceId, settings: { name: 'Other rule', agentId: f.agent, prompt: 'Run', trigger: { type: 'manual' }, execution: 'remote' } }))
  const id = f.save({ type: 'manual' }, { notifications: { recipients: [f.owner.account.id, f.member.account.id], states: ['completed'] } })
  const request = { type: 'automation.runRemote', id, requestId: randomUUID() }
  assert.throws(() => f.command(f.member, request))
  const chatId = f.command(f.owner, request).id
  assert.equal(f.command(f.owner, request).id, chatId)
  const chat = f.view(f.owner).conversations.find(item => item.id === chatId)
  assert.equal(chat.sharing.remoteRun.state, 'queued')
  assert.equal(chat.sharing.remoteAutomation, true)
  assert.equal(chat.sharing.canSend, false)
  assert.deepEqual((await f.claim(other.token)).body, { job: null })
  const job = (await f.claim(machine.token)).body.job
  assert.equal(job.prompt, 'Summarize the work.')
  assert.deepEqual((await f.finish(machine.token, job)).body, { accepted: true })
  assert.deepEqual((await f.finish(machine.token, job)).body, { accepted: true })
  assert.equal(f.view(f.owner).conversations.find(item => item.id === chatId).turns[0].reply, 'Finished')
  assert.equal(f.view(f.owner).operations.notifications.length, 1)
  assert.equal(f.view(f.owner).operations.notifications[0].conversationId, chatId)
  assert.equal(f.view(f.member).operations.notifications[0].conversationId, undefined)
  f.command(f.owner, { type: 'chat.invite', id: chatId, accountId: f.member.account.id, note: '' })
  f.command(f.member, { type: 'chat.decide', id: f.view(f.member).chatInvitations[0].id, accept: true })
  assert.equal(f.view(f.member).operations.notifications[0].conversationId, chatId)
  assert.equal(f.view(f.member).conversations.find(item => item.id === chatId).sharing.canSend, false)
  assert.equal(f.command(f.owner, request).id, chatId)
  assert.deepEqual((await f.claim(machine.token)).body, { job: null })
  const local = f.save({ type: 'manual' }, { execution: undefined })
  assert.throws(() => f.command(f.owner, { type: 'automation.runRemote', id: local, requestId: randomUUID() }))
  f.command(f.owner, { type: 'automation.delete', id })
  f.bind(null)
  assert.throws(() => f.continueLocally(chatId))
  assert.equal(f.view(f.owner).conversations.find(item => item.id === chatId).sharing.canSend, false)
})

test('offline task events survive restart, claim once and link the authorized task', async t => {
  const f = await fixture(t), machine = await f.enroll(f.owner)
  await f.presence(machine); f.bind(machine.machineId)
  f.save({ type: 'task-status', status: 'done' })
  const taskId = f.command(f.member, { type: 'task.create', spaceId: f.spaceId, input: { title: 'Deliver report', description: '' } }).id
  await f.presence(machine, false)
  f.command(f.member, { type: 'task.update', id: taskId, patch: { status: 'done' } })
  await f.restart()
  assert.deepEqual((await f.claim(machine.token)).body, { job: null })
  await f.presence(machine)
  const job = (await f.claim(machine.token)).body.job
  assert.match(job.prompt, /Deliver report/)
  const chat = f.view(f.owner).conversations.find(item => item.sharing.remoteRun?.id === job.id)
  assert.equal(chat.sharing.taskId, taskId)
  assert.equal(chat.runtime.access, 'read-only')
  assert.deepEqual((await f.finish(machine.token, job)).body, { accepted: true })
  assert.deepEqual((await f.claim(machine.token)).body, { job: null })
  assert.equal(f.view(f.owner).operations.runs[0].source, 'task-status')
  assert.equal(f.view(f.owner).operations.runs[0].taskId, taskId)
})

test('comment and daily triggers are dispatched once without a desktop', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-20T00:00:00Z') })
  const f = await fixture(t), machine = await f.enroll(f.owner)
  await f.presence(machine); f.bind(machine.machineId)
  f.save({ type: 'task-comment' })
  const taskId = f.command(f.owner, { type: 'task.create', spaceId: f.spaceId, input: { title: 'Draft', description: '' } }).id
  f.command(f.owner, { type: 'task.comment', id: taskId, body: 'Please revise.' })
  let job = (await f.claim(machine.token)).body.job
  assert.match(job.prompt, /Please revise/)
  assert.equal(f.view(f.owner).conversations.find(item => item.sharing.remoteRun?.id === job.id).sharing.taskId, taskId)
  await f.finish(machine.token, job)
  assert.deepEqual((await f.claim(machine.token)).body, { job: null })
  f.save({ type: 'daily', zone: 'Asia/Shanghai', time: '09:00' })
  t.mock.timers.setTime(Date.parse('2026-11-20T01:02:00Z'))
  await f.presence(machine)
  job = (await f.claim(machine.token)).body.job
  assert.ok(job)
  await f.finish(machine.token, job)
  assert.deepEqual((await f.claim(machine.token)).body, { job: null })
  assert.equal(f.view(f.owner).operations.runs[0].source, 'daily')
})

test('disabling a rule, stopping a chat and rebinding revoke outstanding work', async t => {
  const f = await fixture(t), machine = await f.enroll(f.owner), replacement = await f.enroll(f.owner)
  await f.presence(machine); await f.presence(replacement); f.bind(machine.machineId)
  const id = f.save({ type: 'manual' })
  const run = () => f.command(f.owner, { type: 'automation.runRemote', id, requestId: randomUUID() }).id
  const stopped = run(), stoppedJob = (await f.claim(machine.token)).body.job
  f.command(f.owner, { type: 'chat.stopRemote', id: stopped })
  assert.deepEqual((await f.finish(machine.token, stoppedJob)).body, { accepted: false })
  assert.equal(f.view(f.owner).conversations.find(chat => chat.id === stopped).sharing.remoteRun, undefined)
  assert.equal(f.view(f.owner).conversations.find(chat => chat.id === stopped).turns[0].state, 'stopped')
  const disabled = run(), disabledJob = (await f.claim(machine.token)).body.job
  f.command(f.owner, { type: 'automation.enabled', id, enabled: false })
  assert.deepEqual((await f.finish(machine.token, disabledJob)).body, { accepted: false })
  assert.equal(f.view(f.owner).conversations.find(chat => chat.id === disabled).sharing.remoteRun, undefined)
  assert.equal(f.view(f.owner).conversations.find(chat => chat.id === disabled).turns[0].state, 'failed')
  f.command(f.owner, { type: 'automation.enabled', id, enabled: true })
  const rebound = run(), reboundJob = (await f.claim(machine.token)).body.job
  f.bind(replacement.machineId)
  assert.deepEqual((await f.finish(machine.token, reboundJob)).body, { accepted: false })
  assert.equal(f.view(f.owner).conversations.find(chat => chat.id === rebound).sharing.remoteRun, undefined)
})

test('unchanged save leaves claimed remote run live; material edits revoke it', async t => {
  const f = await fixture(t), machine = await f.enroll(f.owner)
  await f.presence(machine); f.bind(machine.machineId)
  const id = f.save({ type: 'manual' })
  const run = () => f.command(f.owner, { type: 'automation.runRemote', id, requestId: randomUUID() }).id
  const first = run(), job = (await f.claim(machine.token)).body.job
  const settings = f.view(f.owner).operations.automations.find(rule => rule.id === id)
  f.command(f.owner, { type: 'automation.enabled', id, enabled: true })
  f.command(f.owner, { type: 'automation.save', id, spaceId: f.spaceId, settings })
  assert.equal((await f.finish(machine.token, job)).body.accepted, true)
  assert.equal(f.view(f.owner).conversations.find(chat => chat.id === first).turns[0].state, 'completed')
  const second = run(), changedJob = (await f.claim(machine.token)).body.job
  f.command(f.owner, { type: 'automation.save', id, spaceId: f.spaceId, settings: { ...settings, prompt: 'Changed instruction.' } })
  assert.equal((await f.finish(machine.token, changedJob)).body.accepted, false)
  assert.equal(f.view(f.owner).conversations.find(chat => chat.id === second).turns[0].state, 'failed')
})

test('status trigger uses exact duplicate status id, pause drops queue, and remote queue survives restart', async t => {
 const f = await fixture(t), machine = await f.enroll(f.owner)
 await f.presence(machine); f.bind(machine.machineId)
 const duplicate = f.command(f.owner, { type: 'project.status', spaceId: f.spaceId, name: 'Repeated', group: 'duplicate' }).id
 const type = () => f.view(f.owner).project.configs.find(item => item.spaceId === f.spaceId).types.find(item => item.id === 'task')
 const rule = f.save({ type: 'task-status', status: duplicate })
 const count = () => f.view(f.owner).operations.automations.find(item => item.id === rule).queuedTriggerCount
 const create = title => f.command(f.member, { type: 'task.create', spaceId: f.spaceId, input: { title, description: '', status: 'triage' } }).id
 const source = f.command(f.member, { type: 'task.create', spaceId: f.spaceId, input: { title: 'Source', description: '' } }).id
 const t0 = type(); f.command(f.owner, { type: 'project.type', spaceId: f.spaceId, id: 'task', name: t0.name, fieldIds: t0.fieldIds, statusIds: ['triage', 'todo', 'canceled'], ifRevision: t0.revision ?? 0 })
 const fallback = create('Fallback'); f.command(f.member, { type: 'task.triage', id: fallback, action: 'duplicate', duplicateId: source })
 assert.equal(f.view(f.owner).project.tasks.find(item => item.id === fallback).status, 'canceled'); assert.equal(count(), 0)
 const t1 = type(); f.command(f.owner, { type: 'project.type', spaceId: f.spaceId, id: 'task', name: t1.name, fieldIds: t1.fieldIds, statusIds: [], ifRevision: t1.revision ?? 0 })
 await f.presence(machine, false)
 const first = create('First'); f.command(f.member, { type: 'task.triage', id: first, action: 'duplicate', duplicateId: source })
 assert.equal(count(), 1); assert.equal(f.view(f.member).operations.automations.some(item => item.id === rule), false)
 f.command(f.owner, { type: 'automation.enabled', id: rule, enabled: false }); assert.equal(count(), undefined)
 f.command(f.owner, { type: 'automation.enabled', id: rule, enabled: true }); assert.equal(count(), 0)
 const again = create('Again'); f.command(f.member, { type: 'task.triage', id: again, action: 'duplicate', duplicateId: source })
 assert.equal(count(), 1); await f.restart(); assert.equal(count(), 1)
 assert.deepEqual((await f.claim(machine.token)).body, { job: null })
 await f.presence(machine); const job = (await f.claim(machine.token)).body.job
 assert.ok(job); assert.equal(count(), 0); assert.equal((await f.finish(machine.token, job)).body.accepted, true)
})
test('pausing one trigger leaves an already leased remote run valid', async t => {
 const f = await fixture(t), machine = await f.enroll(f.owner); await f.presence(machine); f.bind(machine.machineId)
 const rule = f.save({ type: 'task-status', status: 'done' })
 const task = f.command(f.member, { type: 'task.create', spaceId: f.spaceId, input: { title: 'Run', description: '' } }).id
 f.command(f.member, { type: 'task.update', id: task, patch: { status: 'done' } })
 const job = (await f.claim(machine.token)).body.job; assert.ok(job)
 const trigger = f.view(f.owner).operations.automations.find(item => item.id === rule).triggerStates[0]
 f.command(f.owner, { type: 'automation.triggerEnabled', id: rule, triggerId: trigger.id, enabled: false })
 assert.equal((await f.finish(machine.token, job)).body.accepted, true)
})

test('workflow admission closes queued remote work while an already claimed run can finish', async t => {
  const f = await fixture(t)
  const machine = await f.enroll(f.owner)
  await f.presence(machine)
  f.bind(machine.machineId)
  const ruleId = f.save({ type: 'manual' })
  const commandOverHttp = async input => {
    const response = await f.post('/api/workspace', { method: 'command', organizationId: f.org, input }, f.owner.token)
    assert.equal(response.status, 200)
    return response.body.result
  }
  const run = () => commandOverHttp({ type: 'automation.runRemote', id: ruleId, requestId: randomUUID() })
  const firstChat = (await run()).id
  const firstJob = (await f.claim(machine.token)).body.job
  assert.ok(firstJob)
  const secondChat = (await run()).id
  assert.equal(f.view(f.owner).conversations.find(chat => chat.id === secondChat).sharing.remoteRun.state, 'queued')

  await commandOverHttp({ type: 'agent.entryControl', id: f.agent, entry: 'workflow', enabled: false })
  const blocked = await f.post('/api/workspace', { method: 'command', organizationId: f.org,
    input: { type: 'automation.runRemote', id: ruleId, requestId: randomUUID() } }, f.owner.token)
  assert.equal(blocked.status, 400)
  assert.equal((await f.finish(machine.token, firstJob)).body.accepted, true)
  assert.equal(f.view(f.owner).conversations.find(chat => chat.id === firstChat).turns[0].reply, 'Finished')
  const interrupted = f.view(f.owner).conversations.find(chat => chat.id === secondChat)
  assert.equal(interrupted.sharing.remoteRun, undefined)
  assert.equal(interrupted.turns[0].state, 'failed')
  assert.deepEqual((await f.claim(machine.token)).body, { job: null })
  assert.ok(f.view(f.owner).operations.automations.some(rule => rule.id === ruleId))

  await commandOverHttp({ type: 'agent.entryControl', id: f.agent, entry: 'workflow', enabled: true })
  const reopenedChat = (await run()).id
  const reopenedJob = (await f.claim(machine.token)).body.job
  assert.ok(reopenedJob)
  assert.equal((await f.finish(machine.token, reopenedJob)).body.accepted, true)
  const result = f.view(f.owner)
  assert.equal(result.conversations.find(chat => chat.id === reopenedChat).turns[0].reply, 'Finished')
  assert.equal(result.conversations.find(chat => chat.id === firstChat).turns[0].reply, 'Finished')
  assert.ok(result.operations.automations.some(rule => rule.id === ruleId))
})
