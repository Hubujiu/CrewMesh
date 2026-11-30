import test from 'node:test'
import assert from 'node:assert/strict'
import {
  automationHasWebhook, clearAutomationWebhookEvents, emptyOperations, operationsCommand, operationsView,
  prepareOperation, queueAutomationWebhook, recordTaskComment, recordTaskStatus, remotePending,
} from '../out/team-server/team/operations.js'

const access = {
  actor: 'owner',
  space: id => id === 'space' ? { write: true, admin: true } : undefined,
  agent: () => ({ available: true, runnable: true, remote: true, scopedPublic: true }),
  chat: () => undefined,
  taskInSpace: (id, spaceId) => id === 'valid-task' && spaceId === 'space',
  acceptsStatus: () => true,
  validTaskFilter: () => true,
}
const settings = { name: 'Webhook rule', prompt: 'Saved instructions', agentId: 'agent', trigger: { type: 'webhook' } }

test('webhooks enqueue scoped optional tasks and consume only saved prompt once', () => {
  const data = emptyOperations()
  const { id } = operationsCommand(data, access, { type: 'automation.save', spaceId: 'space', settings }, 1)
  assert.equal(automationHasWebhook(data, id), true)
  assert.equal(queueAutomationWebhook(data, { ...access, actor: 'other' }, id), 'unavailable')
  assert.equal(queueAutomationWebhook(data, access, id, 'other-task'), 'unavailable')
  assert.equal(queueAutomationWebhook(data, access, id), 'accepted')
  assert.equal(queueAutomationWebhook(data, access, id, 'valid-task'), 'accepted')
  assert.equal(operationsView(data, access, 2).automations[0].queuedTriggerCount, 2)
  const first = operationsView(data, access, 2).pending.occurrence
  assert.deepEqual(prepareOperation(data, access, { type: 'automation', id, occurrence: first }, 'agent', '', 2),
    { prompt: 'Saved instructions', title: 'Webhook rule', source: 'webhook' })
  assert.throws(() => prepareOperation(data, access, { type: 'automation', id, occurrence: first }, 'agent', '', 2))
  const second = operationsView(data, access, 2).pending.occurrence
  assert.deepEqual(prepareOperation(data, access, { type: 'automation', id, occurrence: second }, 'agent', '', 2),
    { prompt: 'Saved instructions', title: 'Webhook rule', source: 'webhook', taskId: 'valid-task' })
  assert.equal(operationsView(data, access, 2).pending, undefined)
})

test('remote claiming, trigger pause and queue clearing preserve legacy events', () => {
  const data = emptyOperations()
  const remoteSettings = { ...settings, execution: 'remote', triggers: [{ type: 'webhook' }, { type: 'task-comment' }, { type: 'task-status', status: 'done' }] }
  const { id } = operationsCommand(data, access, { type: 'automation.save', spaceId: 'space', settings: remoteSettings }, 1)
  recordTaskComment(data, 'space', 'valid-task', 'Title', 'comment-id', 'Body')
  recordTaskStatus(data, 'space', 'valid-task', 'Title', 'done')
  assert.equal(queueAutomationWebhook(data, access, id), 'accepted')
  clearAutomationWebhookEvents(data, id)
  assert.equal(data.events.length, 2)
  assert.equal(queueAutomationWebhook(data, access, id), 'accepted')
  const webhookState = operationsView(data, access, 2).automations[0].triggerStates[0]
  operationsCommand(data, access, { type: 'automation.triggerEnabled', id, triggerId: webhookState.id, enabled: false }, 2)
  assert.equal(automationHasWebhook(data, id), true)
  assert.equal(queueAutomationWebhook(data, access, id), 'unavailable')
  assert.equal(data.events.length, 2)
  const first = remotePending(data, access, new Set(['agent']), 3)
  assert.equal(prepareOperation(data, access, { type: 'automation', id, occurrence: first.occurrence }, 'agent', '', 3).source, 'task-comment')
  const second = remotePending(data, access, new Set(['agent']), 3)
  assert.equal(prepareOperation(data, access, { type: 'automation', id, occurrence: second.occurrence }, 'agent', '', 3).source, 'task-status')
  operationsCommand(data, access, { type: 'automation.triggerEnabled', id, triggerId: webhookState.id, enabled: true }, 4)
  assert.equal(queueAutomationWebhook(data, access, id), 'accepted')
  const webhook = remotePending(data, access, new Set(['agent']), 4)
  assert.equal(prepareOperation(data, access, { type: 'automation', id, occurrence: webhook.occurrence }, 'agent', '', 4).source, 'webhook')
})

test('queue is bounded and invalidated by edits, pause and delete', () => {
  const data = emptyOperations()
  const { id } = operationsCommand(data, access, { type: 'automation.save', spaceId: 'space', settings }, 1)
  for (let index = 0; index < 100; index++) assert.equal(queueAutomationWebhook(data, access, id), 'accepted')
  assert.equal(queueAutomationWebhook(data, access, id), 'full')
  operationsCommand(data, access, { type: 'automation.save', id, spaceId: 'space', settings: { ...settings, prompt: 'Changed' } }, 2)
  assert.equal(data.events.length, 0)
  assert.equal(queueAutomationWebhook(data, access, id), 'accepted')
  operationsCommand(data, access, { type: 'automation.enabled', id, enabled: false }, 3)
  assert.equal(data.events.length, 0)
  assert.equal(queueAutomationWebhook(data, access, id), 'unavailable')
  operationsCommand(data, access, { type: 'automation.enabled', id, enabled: true }, 4)
  assert.equal(queueAutomationWebhook(data, access, id), 'accepted')
  operationsCommand(data, access, { type: 'automation.delete', id }, 5)
  assert.equal(data.events.length, 0)
  assert.equal(automationHasWebhook(data, id), false)
})
