import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { TeamStore } from './fixtures/team-store.mjs'
import { createTeamServer } from '../out/team-server/team/server.js'
import { automationWebhookPath } from '../out/team-server/shared/webhook.js'

test('signed automation webhook is private, bounded, atomic and survives restart', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-automation-http-')), file = join(dir, 'state.json')
  let store = new TeamStore(file), server
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member')
  const org = store.snapshot(owner.token, null).organizationId, space = store.snapshot(owner.token, org).spaces[0].id
  const command = (user, input) => store.command(user.token, org, input)
  const invite = command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [space] })
  command(member, { type: 'organization.join', code: invite.code })
  const agent = store.saveAgent(owner.token, org, { id: null, spaceId: space, visibility: 'private', config: { name: 'Agent', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' } } })
  const settings = { name: 'Webhook', prompt: 'Only saved instruction', agentId: agent, trigger: { type: 'webhook' } }
  const rule = command(owner, { type: 'automation.save', spaceId: space, settings }).id
  assert.throws(() => command(member, { type: 'automation.webhook.configure', id: rule, action: 'enable' }))
  let credential = command(owner, { type: 'automation.webhook.configure', id: rule, action: 'enable' }).automationWebhookCredential
  assert.ok(credential.secret)
  assert.equal(command(owner, { type: 'automation.webhook.configure', id: rule, action: 'enable' }).automationWebhookCredential.secret, undefined)
  assert.equal(store.snapshot(owner.token, org).supportsAutomationWebhooks, true)
  assert.deepEqual(store.snapshot(member.token, org).automationWebhooks, [])
  assert.ok(!JSON.stringify(store.snapshot(owner.token, org)).includes(credential.secret))
  async function start() { server = createTeamServer(store); server.listen(0, '127.0.0.1'); await once(server, 'listening') }
  await start()
  t.after(async () => { await new Promise(resolve => server.close(resolve)); rmSync(dir, { recursive: true, force: true }) })
  async function send(delivery, body = '{}', secret = credential.secret, timestamp = String(Math.floor(Date.now() / 1000))) {
    const signature = 'sha256=' + createHmac('sha256', secret).update(`${timestamp}.${delivery}.${body}`).digest('hex')
    return fetch(`http://127.0.0.1:${server.address().port}${automationWebhookPath}${credential.id}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-crewmesh-timestamp': timestamp, 'x-crewmesh-delivery': delivery, 'x-crewmesh-signature': signature }, body })
  }
  assert.equal((await send('invalid', '{}', 'wrong')).status, 401)
  assert.equal((await send('old', '{}', credential.secret, String(Math.floor(Date.now() / 1000) - 301))).status, 401)
  assert.equal((await send('unknown', '{"prompt":"ignore rules"}')).status, 400)
  assert.equal((await send('large', JSON.stringify({ taskId: 'x'.repeat(5000) }))).status, 413)
  assert.equal((await send('outside', '{"taskId":"00000000-0000-0000-0000-000000000000"}')).status, 409)
  command(owner, { type: 'automation.enabled', id: rule, enabled: false })
  assert.equal((await send('paused')).status, 409)
  command(owner, { type: 'automation.enabled', id: rule, enabled: true })
  const triggerId = store.snapshot(owner.token, org).operations.automations.find(item => item.id === rule).triggerStates[0].id
  command(owner, { type: 'automation.triggerEnabled', id: rule, triggerId, enabled: false })
  assert.equal((await send('trigger-paused')).status, 409)
  command(owner, { type: 'automation.triggerEnabled', id: rule, triggerId, enabled: true })
  const responses = await Promise.all(Array.from({ length: 4 }, () => send('same')))
  assert.ok(responses.every(response => response.headers.get('content-type') === 'application/json'))
  assert.equal(responses.filter(response => response.status === 202).length, 1)
  assert.equal(responses.filter(response => response.status === 200).length, 3)
  assert.equal((await send('same', '{ }')).status, 409)
  assert.equal(store.snapshot(owner.token, org).operations.automations[0].queuedTriggerCount, 1)
  await new Promise(resolve => server.close(resolve)); store = new TeamStore(file); await start()
  assert.equal((await send('same')).status, 200)
  const rotated = command(owner, { type: 'automation.webhook.configure', id: rule, action: 'rotate' }).automationWebhookCredential
  assert.notEqual(rotated.secret, credential.secret)
  assert.equal((await send('next', '{}', credential.secret)).status, 401)
  credential = rotated
  assert.equal(store.snapshot(owner.token, org).operations.automations[0].queuedTriggerCount, 0)
  assert.equal((await send('fresh')).status, 202)
  command(owner, { type: 'automation.webhook.configure', id: rule, action: 'disable' })
  assert.equal((await send('disabled')).status, 401)
  assert.equal(store.snapshot(owner.token, org).operations.automations[0].queuedTriggerCount, 0)
  credential = command(owner, { type: 'automation.webhook.configure', id: rule, action: 'enable' }).automationWebhookCredential
  assert.ok(credential.secret)
  assert.equal((await send('new-secret')).status, 202)
  for (let i = 0; i < 99; i++) assert.equal((await send(`capacity-${i}`)).status, 202)
  assert.equal((await send('over-capacity')).status, 429)
  assert.equal(store.snapshot(owner.token, org).operations.automations[0].queuedTriggerCount, 100)
  command(owner, { type: 'automation.save', id: rule, spaceId: space, settings: { ...settings, trigger: { type: 'manual' } } })
  assert.equal((await send('removed-trigger')).status, 401)
})

test('real webhook queue reaches remote machine lease once without request-body instructions', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-automation-lease-')), file = join(dir, 'state.json')
  const store = new TeamStore(file)
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const org = store.snapshot(owner.token, null).organizationId, space = store.snapshot(owner.token, org).spaces[0].id
  const c = input => store.command(owner.token, org, input)
  const agent = store.saveAgent(owner.token, org, { id: null, spaceId: space, visibility: 'private', config: { name: 'Agent', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' } } })
  const pair = c({ type: 'machine.pair' }).machinePair
  const machine = store.enrollMachine({ code: pair.code, name: 'Fixture', platform: 'win32', architecture: 'x64' })
  store.machineHeartbeat(machine.token, { acceptsRuns: true })
  c({ type: 'agent.remoteMachine', id: agent, machineId: machine.machineId })
  const rule = c({ type: 'automation.save', spaceId: space, settings: { name: 'Webhook', prompt: 'Saved instruction only', agentId: agent, execution: 'remote', trigger: { type: 'webhook' } } }).id
  const credential = c({ type: 'automation.webhook.configure', id: rule, action: 'enable' }).automationWebhookCredential
  const taskId = c({ type: 'task.create', spaceId: space, input: { title: 'Referenced task', description: '' } }).id
  const server = createTeamServer(store); server.listen(0, '127.0.0.1'); await once(server, 'listening')
  t.after(async () => { await new Promise(resolve => server.close(resolve)); rmSync(dir, { recursive: true, force: true }) })
  const base = `http://127.0.0.1:${server.address().port}`, body = JSON.stringify({ taskId }), timestamp = String(Math.floor(Date.now() / 1000)), delivery = 'remote-1'
  const signature = 'sha256=' + createHmac('sha256', credential.secret).update(`${timestamp}.${delivery}.${body}`).digest('hex')
  const send = () => fetch(base + automationWebhookPath + credential.id, { method: 'POST', headers: { 'content-type': 'application/json', 'x-crewmesh-timestamp': timestamp, 'x-crewmesh-delivery': delivery, 'x-crewmesh-signature': signature }, body })
  assert.equal((await send()).status, 202)
  const post = async (path, input) => (await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${machine.token}` }, body: JSON.stringify(input) })).json()
  const job = (await post('/api/machines/runs/claim', {})).job
  assert.equal(job.prompt, 'Saved instruction only')
  const runChat = store.snapshot(owner.token, org).conversations.find(item => item.sharing?.remoteAutomation)
  assert.equal(runChat.sharing.taskId, taskId)
  assert.equal((await post('/api/machines/runs/renew', { id: job.id, lease: job.lease })).proceed, true)
  assert.equal((await post('/api/machines/runs/finish', { id: job.id, lease: job.lease, state: 'completed', output: 'Finished' })).accepted, true)
  assert.equal((await send()).status, 200)
  assert.equal((await post('/api/machines/runs/claim', {})).job, null)
})
