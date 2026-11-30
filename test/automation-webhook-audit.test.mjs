import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { TeamStore } from './fixtures/team-store.mjs'

test('local webhook survives task archive and delivers restricted run notification', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-webhook-audit-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const store = new TeamStore(join(directory, 'state.json'))
  const register = (name, email) => store.authenticate({ type: 'register', name, email, password: 'temporary-test-password' })
  const owner = await register('Owner', 'owner@example.test')
  const member = await register('Member', 'member@example.test')
  const organizationId = store.snapshot(owner.token, null).organizationId
  const spaceId = store.snapshot(owner.token, organizationId).spaces[0].id
  const command = input => store.command(owner.token, organizationId, input)
  const invite = command({ type: 'organization.invite', role: 'member', email: member.account.email, spaces: [spaceId] })
  store.command(member.token, organizationId, { type: 'organization.join', code: invite.code })
  const agentId = store.saveAgent(owner.token, organizationId, { id: null, spaceId, visibility: 'private', config: {
    name: 'Agent', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' },
  } })
  const ruleId = command({ type: 'automation.save', spaceId, settings: {
    name: 'Rule', prompt: 'Trusted prompt', agentId, trigger: { type: 'webhook' },
    notifications: { recipients: [owner.account.id, member.account.id], states: ['completed'] },
  } }).id
  const credential = command({ type: 'automation.webhook.configure', id: ruleId, action: 'enable' }).automationWebhookCredential
  const taskId = command({ type: 'task.create', spaceId, input: { title: 'Task', description: '' } }).id
  const body = Buffer.from(JSON.stringify({ taskId }))
  const timestamp = String(Math.floor(Date.now() / 1000))
  const delivery = 'local-task-audit'
  const signature = 'sha256=' + createHmac('sha256', credential.secret).update(`${timestamp}.${delivery}.`).update(body).digest('hex')
  assert.equal(store.ingestAutomationWebhook(credential.id, { signature, timestamp, delivery, body }).accepted, true)
  const occurrence = store.snapshot(owner.token, organizationId).operations.pending.occurrence
  command({ type: 'task.archive', id: taskId, archived: true })
  assert.equal(store.snapshot(owner.token, organizationId).operations.pending, undefined)
  command({ type: 'task.archive', id: taskId, archived: false })
  assert.equal(store.snapshot(owner.token, organizationId).operations.pending.occurrence, occurrence)
  const ticket = store.beginTurn(owner.token, organizationId, { conversationId: null, agentId, prompt: 'placeholder', attachments: [], operation: { type: 'automation', id: ruleId, occurrence } })
  assert.equal(ticket.chat.turns[0].prompt, 'Trusted prompt')
  assert.equal(ticket.chat.sharing.taskId, taskId)
  store.finishTurn(owner.token, { conversationId: ticket.chat.id, lease: ticket.lease, state: 'completed', reply: 'Done' })
  const ownerNotification = store.snapshot(owner.token, organizationId).operations.notifications[0]
  const memberNotification = store.snapshot(member.token, organizationId).operations.notifications[0]
  assert.equal(ownerNotification.conversationId, ticket.chat.id)
  assert.equal(memberNotification.conversationId, undefined)
  assert.equal(memberNotification.state, 'completed')
  assert.equal(store.snapshot(owner.token, organizationId).operations.pending, undefined)
})

test('remote webhook queues while machine is offline and claims after reconnect', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-webhook-offline-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const store = new TeamStore(join(directory, 'state.json'))
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const organizationId = store.snapshot(owner.token, null).organizationId
  const spaceId = store.snapshot(owner.token, organizationId).spaces[0].id
  const command = input => store.command(owner.token, organizationId, input)
  const agentId = store.saveAgent(owner.token, organizationId, { id: null, spaceId, visibility: 'private', config: {
    name: 'Agent', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' },
  } })
  const pair = command({ type: 'machine.pair' }).machinePair
  const machine = store.enrollMachine({ code: pair.code, name: 'Fixture', platform: 'win32', architecture: 'x64' })
  store.machineHeartbeat(machine.token, { acceptsRuns: true })
  command({ type: 'agent.remoteMachine', id: agentId, machineId: machine.machineId })
  const ruleId = command({ type: 'automation.save', spaceId, settings: {
    name: 'Remote', prompt: 'Trusted prompt', agentId, execution: 'remote', trigger: { type: 'webhook' },
  } }).id
  const credential = command({ type: 'automation.webhook.configure', id: ruleId, action: 'enable' }).automationWebhookCredential
  store.machineHeartbeat(machine.token, { acceptsRuns: false })
  const body = Buffer.from('{}')
  const timestamp = String(Math.floor(Date.now() / 1000))
  const delivery = 'offline-delivery'
  const signature = 'sha256=' + createHmac('sha256', credential.secret).update(`${timestamp}.${delivery}.`).update(body).digest('hex')
  assert.equal(store.ingestAutomationWebhook(credential.id, { signature, timestamp, delivery, body }).accepted, true)
  assert.equal(store.claimMachineRun(machine.token).job, null)
  store.machineHeartbeat(machine.token, { acceptsRuns: true })
  const job = store.claimMachineRun(machine.token).job
  assert.ok(job)
  assert.equal(job.prompt, 'Trusted prompt')
  assert.equal(store.claimMachineRun(machine.token).job, null)
})
