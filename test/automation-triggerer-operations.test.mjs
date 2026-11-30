import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyOperations, operationsCommand, operationsView, prepareOperation, recordTaskComment, recordTaskStatus, revokeSpaceOperations } from '../out/team-server/team/operations.js'

function accessFixture() {
  const state = { ownerWrite: true, memberWrite: true, shared: true, runnable: true, workflow: true }
  const forActor = actor => ({
    actor, forActor,
    space: id => id === 'space' ? { write: actor === 'owner' ? state.ownerWrite : state.memberWrite, admin: actor === 'owner' } : undefined,
    agent: () => ({ available: true, runnable: state.runnable, scopedPublic: state.shared, workflow: state.workflow }),
    chat: () => undefined, taskInSpace: (id, space) => id === 'task' && space === 'space', acceptsStatus: () => true,
  })
  return { state, owner: forActor('owner'), member: forActor('member'), stranger: forActor('stranger') }
}
const settings = { name: 'Rule', prompt: 'Review this rule', agentId: 'agent', ownerMode: 'triggerer', trigger: { type: 'task-status', status: 'done' } }

test('triggerer consent, ownership isolation and revalidation', () => {
  const { owner, member, stranger, state } = accessFixture()
  const data = emptyOperations()
  const { id } = operationsCommand(data, owner, { type: 'automation.save', spaceId: 'space', settings }, 100)
  const offered = operationsView(data, member, 101).triggererRules[0]
  assert.deepEqual(offered, { id, name: 'Rule', prompt: 'Review this rule', spaceId: 'space', agentId: 'agent', ownerId: 'owner', revision: 100, accepted: false })
  assert.equal(operationsView(data, member, 101).automations.length, 0)
  recordTaskStatus(data, 'space', 'task', 'Title', 'done', undefined, 'member')
  assert.equal(data.events.length, 0)
  assert.throws(() => operationsCommand(data, member, { type: 'automation.triggererConsent', id, enabled: true, ifRevision: 99 }))
  operationsCommand(data, member, { type: 'automation.triggererConsent', id, enabled: true, ifRevision: offered.revision })
  recordTaskStatus(data, 'space', 'task', 'Title', 'done', undefined, 'member')
  assert.equal(data.events.length, 1)
  assert.equal(operationsView(data, owner, 101).pending, undefined)
  assert.equal(operationsView(data, stranger, 101).pending, undefined)
  const pending = operationsView(data, member, 101).pending
  assert.ok(pending)
  state.shared = false
  assert.equal(operationsView(data, member, 101).pending, undefined)
  assert.throws(() => prepareOperation(data, member, { type: 'automation', id, occurrence: pending.occurrence }, 'agent', '', 101))
  state.shared = true
  state.ownerWrite = false
  assert.equal(operationsView(data, member, 101).pending, undefined)
  state.ownerWrite = true
  const result = prepareOperation(data, member, { type: 'automation', id, occurrence: pending.occurrence }, 'agent', '', 101)
  assert.equal(result.source, 'task-status')
  assert.equal(result.taskId, 'task')
  assert.equal(operationsView(data, member, 101).pending, undefined)
  assert.throws(() => prepareOperation(data, member, { type: 'automation', id }, 'agent', '', 101))
})

test('edits reset consent and pending; withdrawal is safe even with stale revision', () => {
  const { owner, member } = accessFixture()
  const data = emptyOperations()
  const { id } = operationsCommand(data, owner, { type: 'automation.save', spaceId: 'space', settings }, 1)
  operationsCommand(data, member, { type: 'automation.triggererConsent', id, enabled: true, ifRevision: 1 })
  recordTaskStatus(data, 'space', 'task', 'Title', 'done', undefined, 'member')
  operationsCommand(data, owner, { type: 'automation.save', id, spaceId: 'space', settings: { ...settings, prompt: 'Changed' } }, 2)
  assert.equal(data.events.length, 0)
  assert.equal(operationsView(data, member, 3).triggererRules[0].accepted, false)
  assert.throws(() => operationsCommand(data, member, { type: 'automation.triggererConsent', id, enabled: true, ifRevision: 1 }))
  operationsCommand(data, member, { type: 'automation.triggererConsent', id, enabled: true, ifRevision: 2 })
  recordTaskStatus(data, 'space', 'task', 'Title', 'done', undefined, 'member')
  operationsCommand(data, member, { type: 'automation.triggererConsent', id, enabled: false, ifRevision: 1 })
  assert.equal(data.events.length, 0)
  assert.equal(operationsView(data, member, 3).triggererRules[0].accepted, false)
})

test('legacy and system task events, webhook, and manual remain owner scoped', () => {
  const { owner, member } = accessFixture()
  const data = emptyOperations()
  const mixed = { ...settings, triggers: [settings.trigger, { type: 'task-comment' }, { type: 'webhook' }] }
  const { id } = operationsCommand(data, owner, { type: 'automation.save', spaceId: 'space', settings: mixed }, 1)
  recordTaskComment(data, 'space', 'task', 'Title', 'comment', 'Body')
  assert.ok(operationsView(data, owner, 2).pending)
  assert.equal(operationsView(data, member, 2).pending, undefined)
  assert.throws(() => operationsCommand(data, owner, { type: 'automation.save', spaceId: 'space', settings: { ...settings, execution: 'remote' } }))
  assert.throws(() => operationsCommand(data, owner, { type: 'automation.save', spaceId: 'space', settings: { ...settings, trigger: { type: 'webhook' } } }))
})

test('notification run-owner setting survives save and invalid values are rejected', () => {
  const { owner } = accessFixture()
  const data = emptyOperations()
  const withNotification = { ...settings, notifications: { recipients: [], states: ['completed'], includeRunOwner: true } }
  const { id } = operationsCommand(data, owner, { type: 'automation.save', spaceId: 'space', settings: withNotification }, 1)
  assert.equal(operationsView(data, owner, 2).automations.find(rule => rule.id === id).notifications.includeRunOwner, true)
  assert.throws(() => operationsCommand(data, owner, { type: 'automation.save', spaceId: 'space', settings: {
    ...settings, notifications: { recipients: [], states: [], includeRunOwner: 'yes' },
  } }))
})


test('revoking space access clears only the affected actor and owned-rule consents', () => {
  const { owner, member, stranger } = accessFixture()
  const data = emptyOperations()
  const { id } = operationsCommand(data, owner, { type: 'automation.save', spaceId: 'space', settings }, 1)
  for (const actor of [member, stranger]) {
    operationsCommand(data, actor, { type: 'automation.triggererConsent', id, enabled: true, ifRevision: 1 })
    recordTaskStatus(data, 'space', 'task', 'Title', 'done', undefined, actor.actor)
  }
  revokeSpaceOperations(data, 'space', 'member')
  assert.deepEqual(data.triggererConsents.map(item => item.actorId), ['stranger'])
  assert.deepEqual(data.events.map(item => item.actorId), ['stranger'])
  assert.equal(operationsView(data, member, 2).triggererRules[0].accepted, false)
  recordTaskStatus(data, 'space', 'task', 'Title', 'done', undefined, 'member')
  assert.equal(data.events.length, 1)
  revokeSpaceOperations(data, 'space', 'owner')
  assert.equal(data.automations[0].enabled, false)
  assert.deepEqual(data.triggererConsents, [])
  assert.deepEqual(data.events, [])
})

test('authorized members can inspect and withdraw consent while rule or trigger is paused', () => {
  const { owner, member } = accessFixture()
  const data = emptyOperations()
  const { id } = operationsCommand(data, owner, { type: 'automation.save', spaceId: 'space', settings }, 1)
  operationsCommand(data, member, { type: 'automation.triggererConsent', id, enabled: true, ifRevision: 1 })
  const triggerId = operationsView(data, owner, 2).automations[0].triggerStates[0].id
  operationsCommand(data, owner, { type: 'automation.triggerEnabled', id, triggerId, enabled: false }, 2)
  assert.equal(operationsView(data, member, 2).triggererRules[0].accepted, true)
  operationsCommand(data, member, { type: 'automation.triggererConsent', id, enabled: false, ifRevision: 1 })
  assert.equal(operationsView(data, member, 2).triggererRules[0].accepted, false)
  operationsCommand(data, owner, { type: 'automation.triggerEnabled', id, triggerId, enabled: true }, 3)
  operationsCommand(data, member, { type: 'automation.triggererConsent', id, enabled: true, ifRevision: 1 })
  operationsCommand(data, owner, { type: 'automation.enabled', id, enabled: false }, 4)
  assert.equal(operationsView(data, member, 4).triggererRules[0].accepted, true)
  assert.equal(operationsView(data, member, 4).pending, undefined)
  operationsCommand(data, member, { type: 'automation.triggererConsent', id, enabled: false, ifRevision: 1 })
  assert.equal(operationsView(data, member, 4).triggererRules[0].accepted, false)
})

test('run history excludes internal consent and notification details', () => {
  const { owner } = accessFixture()
  const data = emptyOperations()
  const { id } = operationsCommand(data, owner, { type: 'automation.save', spaceId: 'space', settings }, 1)
  data.runs.push({ operationId: id, conversationId: 'chat', agentId: 'agent', startedAt: 1, actorId: 'owner', turnId: 'turn', notifications: { recipients: ['secret'], states: ['completed'] } })
  const view = operationsView(data, { ...owner, chat: () => ({ ownerId: 'owner', title: 'Chat', firstTurn: { state: 'completed' }, archived: false }) }, 2)
  assert.equal(view.runs.length, 1)
  assert.equal('actorId' in view.runs[0], false)
  assert.equal('notifications' in view.runs[0], false)
  assert.equal('turnId' in view.runs[0], false)
})


test('triggerer rules require a shared locally runnable agent while creator mode remains editable', () => {
  const { owner, state } = accessFixture()
  const data = emptyOperations()
  state.runnable = false
  assert.throws(() => operationsCommand(data, owner, { type: 'automation.save', spaceId: 'space', settings }), /本机运行/)
  state.runnable = true
  const { id } = operationsCommand(data, owner, { type: 'automation.save', spaceId: 'space', settings }, 1)
  state.runnable = false
  assert.throws(() => operationsCommand(data, owner, { type: 'automation.save', id, spaceId: 'space', settings: { ...settings, prompt: 'Changed' } }), /本机运行/)
  const creatorSettings = { ...settings, ownerMode: undefined, prompt: 'Creator mode' }
  assert.equal(operationsCommand(data, owner, { type: 'automation.save', id, spaceId: 'space', settings: creatorSettings }, 2).id, id)
  assert.equal(operationsView(data, owner, 3).automations[0].ownerMode, undefined)
})


test('workflow pause keeps existing consent visible and revocable', () => {
  const { owner, member, state } = accessFixture()
  const data = emptyOperations()
  const { id } = operationsCommand(data, owner, { type: 'automation.save', spaceId: 'space', settings }, 1)
  operationsCommand(data, member, { type: 'automation.triggererConsent', id, enabled: true, ifRevision: 1 })
  state.workflow = false
  assert.equal(operationsView(data, member, 2).triggererRules[0].accepted, true)
  assert.equal(operationsView(data, member, 2).pending, undefined)
  operationsCommand(data, member, { type: 'automation.triggererConsent', id, enabled: false, ifRevision: 1 })
  assert.equal(operationsView(data, member, 2).triggererRules[0].accepted, false)
})
