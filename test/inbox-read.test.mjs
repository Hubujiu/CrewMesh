import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-inbox-read-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json'), store = new TeamStore(file)
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member'), other = await register('Other')
  const org = store.snapshot(owner.token, null).organizationId, space = store.snapshot(owner.token, org).spaces[0].id
  const command = (user, input) => store.command(user.token, org, input), view = user => store.snapshot(user.token, org)
  for (const user of [member, other]) { const { code } = command(owner, { type: 'organization.invite', email: user.account.email, role: 'member', spaces: [space] }); command(user, { type: 'organization.join', code }) }
  const taskId = command(owner, { type: 'task.create', spaceId: space, input: { title: 'Inbox task', description: '', status: 'todo' } }).id
  for (const user of [member, other]) command(user, { type: 'task.subscribe', id: taskId, subscribed: true })
  const update = body => command(owner, { type: 'task.comment', id: taskId, body })
  return { file, store, owner, member, other, org, space, taskId, command, view, update }
}

test('read state is per actor, durable and independent of disposition and later events', async t => {
  const f = await fixture(t)
  f.update('First update'); f.update('Second update')
  const initial = f.view(f.member), ids = initial.taskNotifications.map(item => item.id)
  assert.equal(initial.supportsInboxReadState, true)
  assert.equal(ids.length, 2)
  assert.ok(ids.every(id => initial.inboxReadableIds.includes(id)))
  assert.ok(ids.every(id => !initial.inboxReadIds.includes(id)))
  f.command(f.member, { type: 'inbox.read', ids, read: true })
  f.command(f.member, { type: 'inbox.read', ids, read: true })
  f.command(f.member, { type: 'inbox.set', ids: [ids[0]], state: 'later', until: Date.now() + 60000 })
  f.command(f.member, { type: 'inbox.set', ids: [ids[1]], state: 'cleared' })
  let view = f.view(f.member)
  assert.ok(ids.every(id => view.inboxReadIds.includes(id)))
  assert.equal(view.inbox.find(item => item.id === ids[0]).state, 'later')
  assert.equal(view.inbox.find(item => item.id === ids[1]).state, 'cleared')
  assert.deepEqual(f.view(f.other).inboxReadIds, [])
  f.command(f.member, { type: 'inbox.read', ids: [ids[1]], read: false })
  view = new TeamStore(f.file).snapshot(f.member.token, f.org)
  assert.ok(view.inboxReadIds.includes(ids[0])); assert.ok(!view.inboxReadIds.includes(ids[1]))
  assert.equal(view.inbox.find(item => item.id === ids[1]).state, 'cleared')
  f.update('New event')
  const latest = f.view(f.member), added = latest.taskNotifications.find(item => !ids.includes(item.id))
  assert.ok(added); assert.ok(!latest.inboxReadIds.includes(added.id))
})

test('invalid, duplicate and inaccessible ids reject batches atomically', async t => {
  const f = await fixture(t)
  f.update('Visible event')
  const id = f.view(f.member).taskNotifications[0].id
  for (const ids of [[], [id, id], [id, 'missing'], [id, 'run:local'], Array(51).fill(id)]) {
    assert.throws(() => f.command(f.member, { type: 'inbox.read', ids, read: true }))
    assert.ok(!f.view(f.member).inboxReadIds.includes(id))
  }
  const otherId = f.view(f.other).taskNotifications[0].id
  assert.throws(() => f.command(f.member, { type: 'inbox.read', ids: [id, otherId], read: true }))
  assert.ok(!f.view(f.member).inboxReadIds.includes(id))
  f.command(f.member, { type: 'inbox.read', ids: [id], read: true })
  f.command(f.owner, { type: 'task.archive', id: f.taskId, archived: true })
  assert.ok(!f.view(f.member).inboxReadableIds.includes(id))
  assert.ok(!f.view(f.member).inboxReadIds.includes(id))
  assert.throws(() => f.command(f.member, { type: 'inbox.read', ids: [id], read: false }))
  f.command(f.owner, { type: 'task.archive', id: f.taskId, archived: false })
  assert.ok(f.view(f.member).inboxReadIds.includes(id))
})

test('forward and task assignment use real ids and stop being readable when access changes', async t => {
  const f = await fixture(t)
  f.command(f.owner, { type: 'inbox.forward', resource: { kind: 'task', id: f.taskId }, recipients: [f.member.account.id], note: 'Please review' })
  f.command(f.owner, { type: 'task.update', id: f.taskId, patch: { assignee: { kind: 'member', id: f.member.account.id } } })
  const view = f.view(f.member), forward = view.forwards[0]
  const ids = [`forward:${forward.id}`, `assignment:${f.taskId}`]
  assert.ok(ids.every(id => view.inboxReadableIds.includes(id)))
  f.command(f.member, { type: 'inbox.read', ids, read: true })
  f.command(f.owner, { type: 'organization.memberSpaces', accountId: f.member.account.id, changes: [{ spaceId: f.space, joined: false }] })
  assert.ok(ids.every(id => !f.view(f.member).inboxReadableIds.includes(id)))
  assert.throws(() => f.command(f.member, { type: 'inbox.read', ids, read: false }))
})

test('only the owner can mark the current terminal task run read', async t => {
  const f = await fixture(t)
  const first = f.store.beginTurn(f.owner.token, f.org, { conversationId: null, taskId: f.taskId, prompt: 'First run', attachments: [] })
  const firstId = `run:${first.turnId}`
  assert.throws(() => f.command(f.owner, { type: 'inbox.read', ids: [firstId], read: true }))
  f.store.finishTurn(f.owner.token, { conversationId: first.chat.id, lease: first.lease, state: 'completed', reply: 'Done' })
  assert.ok(f.view(f.owner).inboxReadableIds.includes(firstId))
  assert.throws(() => f.command(f.member, { type: 'inbox.read', ids: [firstId], read: true }))
  f.command(f.owner, { type: 'inbox.read', ids: [firstId], read: true })
  const second = f.store.beginTurn(f.owner.token, f.org, { conversationId: first.chat.id, prompt: 'Second run', attachments: [] })
  const secondId = `run:${second.turnId}`
  assert.ok(!f.view(f.owner).inboxReadableIds.includes(firstId))
  assert.throws(() => f.command(f.owner, { type: 'inbox.read', ids: [secondId], read: true }))
  f.store.finishTurn(f.owner.token, { conversationId: second.chat.id, lease: second.lease, state: 'failed', reply: '' })
  assert.ok(f.view(f.owner).inboxReadableIds.includes(secondId))
  f.command(f.owner, { type: 'inbox.read', ids: [secondId], read: true })
  f.command(f.owner, { type: 'task.archive', id: f.taskId, archived: true })
  assert.ok(!f.view(f.owner).inboxReadableIds.includes(secondId))
  assert.throws(() => f.command(f.owner, { type: 'inbox.read', ids: [secondId], read: false }))
})

