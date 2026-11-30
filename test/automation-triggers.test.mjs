import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyOperations, operationsCommand, operationsView, recordTaskStatus, recordTaskComment, prepareOperation } from '../out/team-server/team/operations.js'
const access = { actor: 'owner', space: () => ({ write: true, admin: true }), agent: () => ({ available: true, scopedPublic: true }), chat: () => undefined, taskInSpace: () => true, acceptsStatus: () => true, validTaskFilter: () => true }
test('multiple triggers use OR and each event can be claimed once', () => {
  const data = emptyOperations()
  const settings = { name: 'Rule', prompt: 'Review', agentId: 'agent', trigger: { type: 'manual' }, triggers: [{ type: 'task-status', status: 'done' }, { type: 'task-comment' }] }
  const { id } = operationsCommand(data, access, { type: 'automation.save', spaceId: 'space', settings }, 1)
  recordTaskStatus(data, 'space', 'task', 'Task', 'done')
  recordTaskComment(data, 'space', 'task', 'Task', 'comment', 'Hello')
  recordTaskComment(data, 'space', 'task', 'Task', 'comment', 'Hello')
  const first = operationsView(data, access, 2).pending.occurrence
  assert.equal(prepareOperation(data, access, { type: 'automation', id, occurrence: first }, 'agent', '', 2).source, 'task-status')
  assert.throws(() => prepareOperation(data, access, { type: 'automation', id, occurrence: first }, 'agent', '', 2))
  const second = operationsView(data, access, 2).pending.occurrence
  assert.equal(prepareOperation(data, access, { type: 'automation', id, occurrence: second }, 'agent', '', 2).source, 'task-comment')
  assert.equal(operationsView(data, access, 2).pending, undefined)
})
test('legacy rules retain single-trigger behavior and invalid combinations are rejected', () => {
  const data = emptyOperations(); const base = { name: 'Rule', prompt: 'Review', agentId: 'agent', trigger: { type: 'task-comment' } }
  operationsCommand(data, access, { type: 'automation.save', spaceId: 'space', settings: base }, 1)
  delete data.automations[0].triggers
  recordTaskComment(data, 'space', 'task', 'Task', 'comment', 'Hello')
  assert.ok(operationsView(data, access, 2).pending)
  assert.throws(() => operationsCommand(data, access, { type: 'automation.save', spaceId: 'space', settings: { ...base, triggers: [{ type: 'task-comment' }, { type: 'task-comment' }] } }, 1))
})

test('comment trigger matches task filters at event time', () => {
  const data = emptyOperations()
  const validatingAccess = { ...access, validTaskFilter: () => true }
  const settings = { name: 'Filtered', prompt: 'Review', agentId: 'agent', trigger: { type: 'task-comment', filter: { labelId: 'important' } } }
  operationsCommand(data, validatingAccess, { type: 'automation.save', spaceId: 'space', settings }, 1)
  const task = { typeId: 'task', priority: 'none', labels: [], assignee: undefined }
  recordTaskComment(data, 'space', 'task', 'Task', 'comment1', 'No match', task)
  assert.equal(operationsView(data, validatingAccess, 2).pending, undefined)
  recordTaskComment(data, 'space', 'task', 'Task', 'comment2', 'Match', { ...task, labels: ['important'] })
  assert.ok(operationsView(data, validatingAccess, 2).pending)
})

test('unchanged saves and repeated pause preserve rule revision and queued occurrences', () => {
  const data = emptyOperations(), settings = { name: 'Rule', prompt: 'Review', agentId: 'agent', trigger: { type: 'task-comment' } }
  const { id } = operationsCommand(data, access, { type: 'automation.save', spaceId: 'space', settings }, 1)
  recordTaskComment(data, 'space', 'task', 'Task', 'comment', 'Hello')
  const event = data.events[0].id, revision = data.automations[0].since
  operationsCommand(data, access, { type: 'automation.save', id, spaceId: 'space', settings }, 2)
  assert.equal(data.automations[0].since, revision); assert.equal(data.events[0].id, event)
  operationsCommand(data, access, { type: 'automation.enabled', id, enabled: false }, 3)
  assert.equal(data.events.length, 0); assert.equal(data.automations[0].enabled, false)
  const pausedRevision = data.automations[0].since
  operationsCommand(data, access, { type: 'automation.enabled', id, enabled: false }, 4)
  assert.equal(data.automations[0].since, pausedRevision)
  recordTaskComment(data, 'space', 'task', 'Task', 'ignored', 'Paused')
  assert.equal(data.events.length, 0)
  operationsCommand(data, access, { type: 'automation.enabled', id, enabled: true }, 5)
  assert.ok(data.automations[0].since > pausedRevision)
})

test('individual trigger pause retains overlapping and unrelated events across reorder', () => {
 const data = emptyOperations(), settings = { name: 'Rule', prompt: 'Review', agentId: 'agent', trigger: { type: 'task-comment' }, triggers: [ { type: 'task-comment' }, { type: 'task-comment', filter: { priority: 'high' } }, { type: 'task-status', status: 'done' } ] }
 const { id } = operationsCommand(data, access, { type: 'automation.save', spaceId: 'space', settings }, 1)
 const states = () => operationsView(data, access, 2).automations[0].triggerStates
 const [general, high, status] = states()
 recordTaskComment(data, 'space', 'task', 'Task', 'c', 'Hi', { typeId: 'task', priority: 'high', labels: [] })
 recordTaskStatus(data, 'space', 'task', 'Task', 'done')
 assert.equal(data.events[0].triggerIds.length, 2); assert.equal(data.events.length, 2)
 operationsCommand(data, access, { type: 'automation.triggerEnabled', id, triggerId: general.id, enabled: false }, 3)
 assert.equal(data.events.length, 2); assert.deepEqual(data.events[0].triggerIds, [high.id]); assert.equal(states()[0].enabled, false)
 const occurrence = data.events[0].id
 assert.equal(prepareOperation(data, access, { type: 'automation', id, occurrence }, 'agent', '', 3).source, 'task-comment')
 assert.equal(data.events.length, 1)
 const since = data.automations[0].since
 operationsCommand(data, access, { type: 'automation.triggerEnabled', id, triggerId: general.id, enabled: false }, 4)
 assert.equal(data.automations[0].since, since)
 operationsCommand(data, access, { type: 'automation.save', id, spaceId: 'space', settings: { ...settings, trigger: settings.triggers[2], triggers: [settings.triggers[2], settings.triggers[0], settings.triggers[1]] } }, 5)
 assert.equal(states().find(item => item.id === general.id).enabled, false); assert.equal(states().find(item => item.id === status.id).enabled, true)
 assert.throws(() => operationsCommand(data, { ...access, actor: 'other' }, { type: 'automation.triggerEnabled', id, triggerId: high.id, enabled: false }))
})
test('legacy events are conservatively invalidated only in affected kind and status family', () => {
 const data = emptyOperations(), settings = { name: 'Rule', prompt: 'Review', agentId: 'agent', trigger: { type: 'task-status', status: 'done' }, triggers: [{ type: 'task-status', status: 'done' }, { type: 'task-status', status: 'todo' }, { type: 'task-comment' }] }
 const { id } = operationsCommand(data, access, { type: 'automation.save', spaceId: 'space', settings }, 1)
 const trigger = operationsView(data, access, 2).automations[0].triggerStates[0]
 data.events.push({ id: 'a', automationId: id, taskId: 't', title: 'Task', status: 'done' }, { id: 'b', automationId: id, taskId: 't', title: 'Task', status: 'todo' }, { id: 'c', automationId: id, taskId: 't', title: 'Task', commentId: 'c' })
 operationsCommand(data, access, { type: 'automation.triggerEnabled', id, triggerId: trigger.id, enabled: false }, 3)
 assert.deepEqual(data.events.map(event => event.id), ['b', 'c'])
})
test('pending legacy events survive if a broader trigger still covers them and manual remains available', () => {
  const data = emptyOperations()
  const triggers = [{ type: 'task-comment', filter: { priority: 'high' } }, { type: 'task-comment' }, { type: 'manual' }]
  const settings = { name: 'Rule', prompt: 'Review', agentId: 'agent', trigger: triggers[0], triggers }
  const { id } = operationsCommand(data, access, { type: 'automation.save', spaceId: 'space', settings }, 1)
  const [filtered, general, manual] = operationsView(data, access, 2).automations[0].triggerStates
  data.events.push({ id: 'event', automationId: id, taskId: 'task', title: 'Task', commentId: 'comment' })
  operationsCommand(data, access, { type: 'automation.triggerEnabled', id, triggerId: filtered.id, enabled: false }, 3)
  assert.equal(operationsView(data, access, 3).pending.occurrence, 'event')
  operationsCommand(data, access, { type: 'automation.triggerEnabled', id, triggerId: general.id, enabled: false }, 4)
  assert.equal(operationsView(data, access, 4).pending, undefined)
  assert.throws(() => operationsCommand(data, access, { type: 'automation.triggerEnabled', id, triggerId: manual.id, enabled: false }, 5), /整条规则/)
  assert.equal(prepareOperation(data, access, { type: 'automation', id }, 'agent', '', 6).source, 'manual')
})
test('resuming a daily trigger does not replay its disabled day', () => {
 const data = emptyOperations(), settings = { name: 'Rule', prompt: 'Review', agentId: 'agent', trigger: { type: 'daily', time: '09:00', zone: 'UTC' } }
 const at = value => Date.parse(value)
 const { id } = operationsCommand(data, access, { type: 'automation.save', spaceId: 'space', settings }, at('2026-01-01T08:00:00Z'))
 const trigger = operationsView(data, access, at('2026-01-01T08:00:00Z')).automations[0].triggerStates[0]
 operationsCommand(data, access, { type: 'automation.triggerEnabled', id, triggerId: trigger.id, enabled: false }, at('2026-01-01T08:30:00Z'))
 operationsCommand(data, access, { type: 'automation.triggerEnabled', id, triggerId: trigger.id, enabled: true }, at('2026-01-01T10:00:00Z'))
 assert.equal(operationsView(data, access, at('2026-01-01T10:01:00Z')).pending, undefined)
 assert.ok(operationsView(data, access, at('2026-01-02T09:01:00Z')).pending)
})
