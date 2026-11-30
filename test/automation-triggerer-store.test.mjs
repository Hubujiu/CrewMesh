import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

test('consenting triggerer owns its actual task run and authorized result notification', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-triggerer-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json'); let store = new TeamStore(file)
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member'), outsider = await register('Outsider'), observer = await register('Observer')
  const org = store.snapshot(owner.token, null).organizationId, view = user => store.snapshot(user.token, org)
  const space = view(owner).spaces[0].id, c = (user, input) => store.command(user.token, org, input)
  for (const user of [member, outsider, observer]) {
    const invite = c(owner, { type: 'organization.invite', email: user.account.email, role: 'member', spaces: user === outsider ? [] : [space] })
    c(user, { type: 'organization.join', code: invite.code })
  }
  const agent = store.saveAgent(owner.token, org, { id: null, spaceId: space, visibility: 'public', config: { name: 'Shared agent', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' } } })
  const settings = { name: 'Review', prompt: 'Review the task', agentId: agent, ownerMode: 'triggerer', trigger: { type: 'task-status', status: 'doing' }, notifications: { recipients: [owner.account.id, observer.account.id], states: ['completed'], includeRunOwner: true } }
  const rule = c(owner, { type: 'automation.save', spaceId: space, settings }).id
  assert.equal(view(owner).supportsAutomationOwnership, true)
  assert.deepEqual(view(outsider).operations.triggererRules, [])
  const available = () => view(member).operations.triggererRules.find(item => item.id === rule)
  assert.ok(available()); assert.equal(available().accepted, false)
  assert.throws(() => c(member, { type: 'automation.triggererConsent', id: rule, enabled: true, ifRevision: available().revision - 1 }))
  c(member, { type: 'automation.triggererConsent', id: rule, enabled: true, ifRevision: available().revision })
  const task = c(member, { type: 'task.create', spaceId: space, input: { title: 'Trigger', description: '' } }).id
  c(member, { type: 'task.update', id: task, patch: { status: 'doing' } })
  const pending = view(member).operations.pending
  assert.equal(pending.id, rule)
  assert.equal(view(owner).operations.pending, undefined)
  assert.throws(() => store.beginTurn(owner.token, org, { conversationId: null, agentId: agent, prompt: 'Run', attachments: [], operation: { type: 'automation', id: rule, occurrence: pending.occurrence } }))
  const ticket = store.beginTurn(member.token, org, { conversationId: null, agentId: agent, prompt: 'Run', attachments: [], operation: { type: 'automation', id: rule, occurrence: pending.occurrence } })
  assert.equal(ticket.chat.sharing.ownerId, member.account.id)
  assert.equal(ticket.chat.sharing.taskId, task)
  c(owner, { type: 'space.member', id: space, accountId: observer.account.id, role: null })
  store.finishTurn(member.token, { conversationId: ticket.chat.id, lease: ticket.lease, state: 'completed', reply: 'Done' })
  assert.equal(view(member).operations.notifications.length, 1)
  assert.equal(view(member).operations.notifications[0].conversationId, ticket.chat.id)
  assert.equal(view(owner).operations.notifications.length, 1)
  assert.equal(view(owner).operations.notifications[0].conversationId, undefined)
  assert.equal(view(outsider).operations.notifications.length, 0)
  assert.equal(view(observer).operations.notifications.length, 0)
  assert.ok(view(member).operations.runs.some(item => item.conversationId === ticket.chat.id && item.taskId === task))
  store = new TeamStore(file)
  assert.ok(view(member).operations.runs.some(item => item.conversationId === ticket.chat.id))
  c(member, { type: 'task.update', id: task, patch: { status: 'todo' } })
  c(member, { type: 'task.update', id: task, patch: { status: 'doing' } })
  const revokedOccurrence = view(member).operations.pending.occurrence
  c(member, { type: 'automation.triggererConsent', id: rule, enabled: false, ifRevision: available().revision })
  assert.equal(view(member).operations.pending, undefined)
  assert.throws(() => store.beginTurn(member.token, org, { conversationId: null, agentId: agent, prompt: 'Run', attachments: [], operation: { type: 'automation', id: rule, occurrence: revokedOccurrence } }))
  c(member, { type: 'automation.triggererConsent', id: rule, enabled: true, ifRevision: available().revision })
  c(owner, { type: 'space.member', id: space, accountId: member.account.id, role: 'guest' })
  assert.equal(view(member).operations.pending, undefined)
  c(owner, { type: 'space.member', id: space, accountId: member.account.id, role: 'member' })
  assert.equal(available().accepted, false)
  c(member, { type: 'automation.triggererConsent', id: rule, enabled: true, ifRevision: available().revision })
  c(owner, { type: 'organization.member', accountId: member.account.id, role: 'guest' })
  assert.equal(view(member).operations.pending, undefined)
  c(owner, { type: 'organization.member', accountId: member.account.id, role: 'member' })
  assert.equal(available().accepted, false)
  const commentSettings = { ...settings, name: 'Comment rule', trigger: { type: 'task-comment' }, notifications: { recipients: [owner.account.id], states: ['completed'], includeRunOwner: true } }
  const commentRule = c(owner, { type: 'automation.save', spaceId: space, settings: commentSettings }).id
  const commentConsent = view(member).operations.triggererRules.find(item => item.id === commentRule)
  c(member, { type: 'automation.triggererConsent', id: commentRule, enabled: true, ifRevision: commentConsent.revision })
  c(member, { type: 'task.comment', id: task, body: 'Please review' })
  const commentPending = view(member).operations.pending
  assert.equal(commentPending.id, commentRule)
  assert.equal(view(owner).operations.pending, undefined)
  const commentTicket = store.beginTurn(member.token, org, { conversationId: null, agentId: agent, prompt: 'Run', attachments: [], operation: { type: 'automation', id: commentRule, occurrence: commentPending.occurrence } })
  assert.equal(commentTicket.chat.sharing.taskId, task)
  assert.equal(commentTicket.chat.sharing.ownerId, member.account.id)
})
