import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-comment-triage-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'state.json'), store = new TeamStore(file)
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member'), other = await register('Other'), outsider = await register('Outsider')
  const org = store.snapshot(owner.token, null).organizationId, space = store.snapshot(owner.token, org).spaces[0].id
  const command = (user, input) => store.command(user.token, org, input), view = user => store.snapshot(user.token, org)
  for (const user of [member, other]) { const { code } = command(owner, { type: 'organization.invite', email: user.account.email, role: 'member', spaces: [space] }); command(user, { type: 'organization.join', code }) }
  const create = (user, title, status = 'todo', target = space, extra = {}) => command(user, { type: 'task.create', spaceId: target, input: { title, description: '', status, ...extra } }).id
  const task = (user, id) => view(user).project.tasks.find(item => item.id === id)
  return { file, store, owner, member, other, outsider, org, space, command, view, create, task }
}

test('subscriptions deliver other actors changes once, persist, and honor access and inbox disposition', async t => {
  const f = await fixture(t), id = f.create(f.owner, 'Subscribed task')
  assert.equal(f.view(f.owner).supportsTaskSubscriptions, true)
  const subscribe = (user, subscribed) => f.command(user, { type: 'task.subscribe', id, subscribed })
  subscribe(f.member, true); subscribe(f.member, true)
  assert.equal(f.task(f.member, id).subscribed, true)
  assert.notEqual(f.task(f.owner, id).subscribed, true)
  f.command(f.member, { type: 'task.comment', id, body: 'Own comment' })
  assert.deepEqual(f.view(f.member).taskNotifications, [])
  const commentId = f.command(f.owner, { type: 'task.comment', id, body: 'Owner update' }).id
  let notices = f.view(f.member).taskNotifications
  assert.equal(notices.length, 1); assert.equal(notices[0].taskId, id); assert.equal(notices[0].commentId, commentId)
  const firstId = notices[0].id
  f.command(f.owner, { type: 'task.update', id, patch: { title: 'Subscribed task' } })
  f.command(f.owner, { type: 'task.commentReaction', id, commentId, emoji: '👍', active: true })
  f.command(f.owner, { type: 'task.commentReaction', id, commentId, emoji: '👍', active: true })
  assert.equal(f.view(f.member).taskNotifications.length, 1)
  f.command(f.member, { type: 'inbox.set', ids: [firstId], state: 'cleared' })
  assert.ok(f.view(f.member).inbox.some(item => item.id === firstId && item.state === 'cleared'))
  const restarted = new TeamStore(f.file), after = restarted.snapshot(f.member.token, f.org)
  assert.equal(after.project.tasks.find(task => task.id === id).subscribed, true)
  assert.ok(after.taskNotifications.some(item => item.id === firstId))
  assert.ok(after.inbox.some(item => item.id === firstId && item.state === 'cleared'))
  f.command(f.owner, { type: 'task.update', id, patch: { status: 'doing' } })
  notices = f.view(f.member).taskNotifications
  assert.equal(notices.length, 2); assert.notEqual(notices[1].id, firstId)
  subscribe(f.member, false); subscribe(f.member, false)
  assert.notEqual(f.task(f.member, id).subscribed, true)
  f.command(f.owner, { type: 'task.comment', id, body: 'After unsubscribe' })
  assert.equal(f.view(f.member).taskNotifications.length, 2)
  f.command(f.owner, { type: 'organization.memberSpaces', accountId: f.member.account.id, changes: [{ spaceId: f.space, joined: false }] })
  assert.deepEqual(f.view(f.member).taskNotifications, [])
  f.command(f.owner, { type: 'organization.memberSpaces', accountId: f.member.account.id, changes: [{ spaceId: f.space, joined: true }] })
  assert.equal(f.view(f.member).taskNotifications.length, 0)
  assert.notEqual(f.task(f.member, id).subscribed, true)
  subscribe(f.member, true)
  f.command(f.owner, { type: 'task.comment', id, body: 'Before archive' })
  assert.equal(f.view(f.member).taskNotifications.length, 1)
  f.command(f.owner, { type: 'task.archive', id, archived: true })
  assert.deepEqual(f.view(f.member).taskNotifications, [])
})

test('readable guest may subscribe; acceptance subscription is atomic and never self-notifies', async t => {
  const f = await fixture(t), guest = await f.store.authenticate({ type: 'register', name: 'Guest', email: 'guest@example.test', password: 'temporary-test-password' })
  const { code } = f.command(f.owner, { type: 'organization.invite', email: guest.account.email, role: 'guest', spaces: [f.space] })
  f.command(guest, { type: 'organization.join', code })
  const id = f.create(f.owner, 'Guest visible')
  f.command(guest, { type: 'task.subscribe', id, subscribed: true })
  assert.equal(f.task(guest, id).subscribed, true)
  f.command(f.owner, { type: 'task.comment', id, body: 'Visible update' })
  assert.equal(f.view(guest).taskNotifications.length, 1)
  assert.throws(() => f.command(f.outsider, { type: 'task.subscribe', id, subscribed: true }))
  f.command(f.owner, { type: 'project.triageSettings', spaceId: f.space, enabled: true })
  const triage = f.create(f.owner, 'Atomic triage', 'triage'), before = f.task(f.member, triage)
  const request = { type: 'task.triage', id: triage, action: 'accept', ifUpdatedAt: before.updatedAt, accept: { status: 'doing' }, subscribe: true, comment: 'Accepted' }
  assert.throws(() => f.command(f.member, { ...request, accept: { status: 'done' } }))
  assert.notEqual(f.task(f.member, triage).subscribed, true)
  assert.equal(f.task(f.member, triage).status, 'triage')
  f.command(f.member, request)
  assert.equal(f.task(f.member, triage).subscribed, true)
  assert.equal(f.task(f.member, triage).status, 'doing')
  assert.equal(f.view(f.member).taskNotifications.filter(item => item.taskId === triage).length, 0)
  f.command(f.owner, { type: 'task.comment', id: triage, body: 'Subsequent update' })
  assert.equal(f.view(f.member).taskNotifications.filter(item => item.taskId === triage).length, 1)
})
test('task assignment with local launch notifies another subscriber exactly once', async t => {
  const f = await fixture(t), id = f.create(f.owner, 'Assigned task')
  f.command(f.member, { type: 'task.subscribe', id, subscribed: true })
  const config = { name: 'Reviewer', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' } }
  const agentId = f.store.saveAgent(f.owner.token, f.org, { id: null, spaceId: f.space, visibility: 'private', config })
  const before = f.task(f.owner, id)
  assert.throws(() => f.store.beginTurn(f.owner.token, f.org, { conversationId: null, taskId: id, agentId, assignTaskRevision: before.updatedAt - 1, prompt: 'Run', attachments: [] }))
  assert.equal(f.view(f.member).taskNotifications.length, 0)
  const ticket = f.store.beginTurn(f.owner.token, f.org, { conversationId: null, taskId: id, agentId, assignTaskRevision: before.updatedAt, prompt: 'Run', attachments: [] })
  assert.equal(f.view(f.member).taskNotifications.filter(item => item.taskId === id).length, 1)
  f.store.finishTurn(f.owner.token, { conversationId: ticket.chat.id, lease: ticket.lease, state: 'completed', reply: 'Done' })
  const again = f.store.beginTurn(f.owner.token, f.org, { conversationId: null, taskId: id, agentId, assignTaskRevision: f.task(f.owner, id).updatedAt, prompt: 'Run again', attachments: [] })
  f.store.finishTurn(f.owner.token, { conversationId: again.chat.id, lease: again.lease, state: 'completed', reply: 'Done' })
  assert.equal(f.view(f.member).taskNotifications.filter(item => item.taskId === id).length, 1)
})

test('triage exposes only current in-space subscribers and keeps subscriber IDs out of stored tasks', async t => {
  const f = await fixture(t)
  f.command(f.owner, { type: 'project.triageSettings', spaceId: f.space, enabled: true })
  const privateSpace = f.command(f.owner, { type: 'space.create', name: 'Restricted', key: 'RST', description: '', visibility: 'private' }).id
  f.command(f.owner, { type: 'project.triageSettings', spaceId: privateSpace, enabled: true })
  const pending = f.create(f.owner, 'Visible triage', 'triage')
  const ordinary = f.create(f.owner, 'Ordinary task')
  const restricted = f.create(f.owner, 'Restricted triage', 'triage', privateSpace)
  const subscribe = (user, id) => f.command(user, { type: 'task.subscribe', id, subscribed: true })
  subscribe(f.owner, pending)
  subscribe(f.member, pending)
  subscribe(f.member, pending)
  subscribe(f.member, ordinary)
  subscribe(f.owner, restricted)

  assert.equal(f.view(f.other).supportsTaskSubscriberFilter, true)
  assert.deepEqual(f.task(f.other, pending).subscriberIds, [f.owner.account.id, f.member.account.id])
  assert.equal(f.task(f.other, pending).subscribed, false)
  assert.equal(f.task(f.member, pending).subscribed, true)
  assert.equal(f.task(f.member, ordinary).subscriberIds, undefined)
  assert.equal(f.task(f.member, ordinary).subscribed, true)
  assert.equal(f.task(f.other, restricted), undefined)
  assert.equal(f.task(f.outsider, pending), undefined)
  assert.throws(() => subscribe(f.other, restricted))

  f.command(f.owner, { type: 'organization.memberSpaces', accountId: f.member.account.id, changes: [{ spaceId: f.space, joined: false }] })
  assert.deepEqual(f.task(f.other, pending).subscriberIds, [f.owner.account.id])
  assert.equal(f.task(f.member, pending), undefined)
  f.command(f.owner, { type: 'organization.memberSpaces', accountId: f.member.account.id, changes: [{ spaceId: f.space, joined: true }] })
  assert.deepEqual(f.task(f.member, pending).subscriberIds, [f.owner.account.id])
  f.command(f.owner, { type: 'task.archive', id: pending, archived: true })
  assert.equal(f.task(f.other, pending).subscriberIds, undefined)
  const stored = JSON.parse(readFileSync(f.file, 'utf8')).project.tasks
  assert.ok(stored.every(task => !Object.hasOwn(task, 'subscriberIds')))
})
