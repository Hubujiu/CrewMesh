import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyOperations, operationsCommand, operationsView, prepareOperation, queueAutomationWebhook, recordTaskStatus, resetAgentWorkflowTriggers } from '../out/team-server/team/operations.js'

function fixture() {
  const controls = new Map([['lead', {}], ['second', {}], ['new', {}]])
  const access = {
    actor: 'owner', space: () => ({ write: true, admin: true }),
    agent: id => controls.has(id) ? { available: true, runnable: true, scopedPublic: true, ...controls.get(id) } : undefined,
    chat: () => undefined, taskInSpace: () => true, acceptsStatus: () => true, validTaskFilter: () => true,
  }
  return { controls, access, data: emptyOperations() }
}

test('crew admission preserves existing roster but blocks disabled members from new entries and execution', () => {
  const { controls, access, data } = fixture()
  const settings = { name: 'Crew', description: '', instructions: '', leadId: 'lead', agentIds: ['lead', 'second'], visibility: 'private' }
  const { id } = operationsCommand(data, access, { type: 'crew.save', spaceId: 'space', settings })
  controls.set('second', { crew: false })
  operationsCommand(data, access, { type: 'crew.save', id, spaceId: 'space', settings: { ...settings, description: 'Edited' } })
  assert.deepEqual(data.crews[0].agentIds, ['lead', 'second'])
  assert.throws(() => operationsCommand(data, access, { type: 'crew.roster', id, leadId: 'second' }))
  assert.throws(() => prepareOperation(data, access, { type: 'crew', id, from: 'past' }, 'second', 'handoff', Date.now()))
  operationsCommand(data, access, { type: 'crew.roster', id, agentIds: ['lead'] })
  assert.throws(() => operationsCommand(data, access, { type: 'crew.roster', id, agentIds: ['lead', 'second'] }))
  controls.set('lead', { crew: false })
  assert.equal(operationsView(data, access).crews[0].canStart, false)
  assert.throws(() => prepareOperation(data, access, { type: 'crew', id }, 'lead', 'start', Date.now()))
  assert.deepEqual(operationsView(data, access).crews[0].agentIds, ['lead'])
})

test('workflow disabled blocks pending, claiming and webhook; reset clears queue without changing rule or consent', () => {
  const { controls, access, data } = fixture()
  const settings = { name: 'Rule', prompt: 'Run', agentId: 'lead', trigger: { type: 'task-status', status: 'done' }, triggers: [{ type: 'task-status', status: 'done' }, { type: 'webhook' }] }
  const { id } = operationsCommand(data, access, { type: 'automation.save', spaceId: 'space', settings }, 1)
  recordTaskStatus(data, 'space', 'task', 'Title', 'done')
  const occurrence = operationsView(data, access, 2).pending.occurrence
  controls.set('lead', { workflow: false })
  assert.equal(operationsView(data, access, 2).pending, undefined)
  assert.throws(() => prepareOperation(data, access, { type: 'automation', id, occurrence }, 'lead', '', 2))
  assert.equal(queueAutomationWebhook(data, access, id), 'unavailable')
  recordTaskStatus(data, 'space', 'new-task', 'Title', 'done', undefined, undefined, () => false)
  assert.equal(data.events.length, 1)
  data.triggererConsents = [{ automationId: id, actorId: 'member' }]
  resetAgentWorkflowTriggers(data, 'lead', 10)
  assert.equal(data.events.length, 0)
  assert.equal(data.automations[0].enabled, true)
  assert.equal(data.automations[0].dailySince, 10)
  assert.deepEqual(data.triggererConsents, [{ automationId: id, actorId: 'member' }])
  controls.set('lead', {})
  assert.equal(operationsView(data, access, 11).pending, undefined)
  assert.equal(queueAutomationWebhook(data, access, id), 'accepted')
})


test('automation save rejects new or retargeted disabled Agent while allowing existing rule edits', () => {
  const { controls, access, data } = fixture()
  const settings = { name: 'Rule', prompt: 'Run', agentId: 'lead', trigger: { type: 'manual' } }
  controls.set('lead', { workflow: false })
  assert.throws(() => operationsCommand(data, access, { type: 'automation.save', spaceId: 'space', settings }), /自动化准入/)
  controls.set('lead', {})
  const { id } = operationsCommand(data, access, { type: 'automation.save', spaceId: 'space', settings }, 1)
  controls.set('lead', { workflow: false })
  assert.equal(operationsCommand(data, access, { type: 'automation.save', id, spaceId: 'space', settings: { ...settings, prompt: 'Edited' } }, 2).id, id)
  controls.set('second', { workflow: false })
  assert.throws(() => operationsCommand(data, access, { type: 'automation.save', id, spaceId: 'space', settings: { ...settings, agentId: 'second' } }, 3), /自动化准入/)
  assert.equal(data.automations[0].agentId, 'lead')
  assert.equal(data.automations[0].prompt, 'Edited')
})
