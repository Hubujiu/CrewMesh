import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { TeamStore } from './fixtures/team-store.mjs'
import { createTeamServer } from '../out/team-server/team/server.js'

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-direct-test-')), file = join(dir, 'state.json')
  let store = new TeamStore(file), server, base
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member'), guest = await register('Guest'), outsider = await register('Outsider')
  const org = store.snapshot(owner.token, null).organizationId, space = store.snapshot(owner.token, org).spaces[0].id
  const command = (user, input) => store.command(user.token, org, input), view = user => store.snapshot(user.token, org)
  for (const [user, role] of [[member, 'member'], [guest, 'guest']]) { const { code } = command(owner, { type: 'organization.invite', email: user.account.email, role, spaces: [space] }); command(user, { type: 'organization.join', code }) }
  async function start() { server = createTeamServer(store); server.listen(0, '127.0.0.1'); await once(server, 'listening'); base = `http://127.0.0.1:${server.address().port}` }
  await start()
  t.after(async () => { await new Promise(resolve => server.close(resolve)); rmSync(dir, { recursive: true, force: true }) })
  const restart = async () => { await new Promise(resolve => server.close(resolve)); store = new TeamStore(file); await start() }
  const http = async (user, method, input, organizationId = org) => fetch(`${base}/api/workspace`, { method: 'POST', headers: { authorization: `Bearer ${user.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ method, organizationId, input }) })
  return { file, owner, member, guest, outsider, org, space, command, view, restart, http, get store() { return store } }
}

test('direct messages enforce participants, idempotency, restart and current access', async t => {
  const f = await fixture(t), send = (user, recipient, body, requestId = randomUUID()) => f.command(user, { type: 'direct.send', recipientId: recipient.account.id, body, requestId })
  assert.equal(f.view(f.owner).supportsDirectMessages, true)
  assert.deepEqual(f.view(f.owner).directThreads, [])
  assert.throws(() => send(f.owner, f.owner, 'self'))
  assert.throws(() => send(f.owner, f.outsider, 'outside'))
  assert.throws(() => send(f.owner, f.member, ''))
  assert.throws(() => send(f.owner, f.member, 'x'.repeat(8001)))
  assert.deepEqual(f.view(f.owner).directThreads, [])
  const requestId = randomUUID(), first = send(f.owner, f.member, 'Hello member', requestId)
  assert.equal(send(f.owner, f.member, 'Hello member', requestId).id, first.id)
  assert.throws(() => send(f.owner, f.member, 'Changed', requestId))
  assert.throws(() => send(f.owner, f.guest, 'Hello member', requestId))
  const guestThread = send(f.owner, f.guest, 'Hello guest').id
  assert.notEqual(guestThread, first.id)
  assert.throws(() => f.command(f.guest, { type: 'direct.page', id: first.id }))
  assert.throws(() => f.command(f.outsider, { type: 'direct.page', id: first.id }))
  const page = f.command(f.member, { type: 'direct.page', id: first.id }).directPage
  assert.equal(page.messages.length, 1); assert.equal(page.messages[0].body, 'Hello member')
  assert.equal(f.view(f.member).directThreads.find(item => item.id === first.id).unreadCount, 1)
  await f.restart()
  assert.equal(send(f.owner, f.member, 'Hello member', requestId).id, first.id)
  assert.equal(f.command(f.member, { type: 'direct.page', id: first.id }).directPage.messages.length, 1)
  f.command(f.owner, { type: 'organization.memberSpaces', accountId: f.member.account.id, changes: [{ spaceId: f.space, joined: false }] })
  assert.equal(send(f.owner, f.member, 'Same organization without common space').id, first.id)
  f.command(f.owner, { type: 'organization.memberSpaces', accountId: f.guest.account.id, changes: [{ spaceId: f.space, joined: false }] })
  assert.ok(!f.view(f.owner).directThreads.some(item => item.id === guestThread))
  assert.throws(() => f.command(f.guest, { type: 'direct.page', id: guestThread }))
  assert.throws(() => send(f.owner, f.guest, 'After revoke'))
  f.command(f.owner, { type: 'organization.memberSpaces', accountId: f.guest.account.id, changes: [{ spaceId: f.space, joined: true }] })
  assert.equal(f.command(f.guest, { type: 'direct.page', id: guestThread }).directPage.messages[0].body, 'Hello guest')
})

test('HTTP concurrent sends, bounded paging and read cursors are ordered and participant scoped', async t => {
  const f = await fixture(t), post = (user, input) => f.http(user, 'command', input)
  const request = { type: 'direct.send', recipientId: f.member.account.id, body: 'Concurrent retry', requestId: randomUUID() }
  const results = await Promise.all(Array.from({ length: 4 }, () => post(f.owner, request)))
  assert.ok(results.every(response => response.status === 200))
  const values = await Promise.all(results.map(response => response.json()))
  const id = values[0].result.id; assert.ok(values.every(value => value.result.id === id))
  for (let i = 0; i < 54; i++) f.command(f.owner, { type: 'direct.send', recipientId: f.member.account.id, body: `Message ${i}`, requestId: randomUUID() })
  const response = await post(f.member, { type: 'direct.page', id }); assert.equal(response.status, 200)
  const page = (await response.json()).result.directPage
  assert.equal(page.messages.length, 50); assert.equal(page.hasMore, true)
  assert.deepEqual(page.messages.map(message => message.seq), Array.from({ length: 50 }, (_, i) => i + 6))
  const earlier = f.command(f.member, { type: 'direct.page', id, before: page.messages[0].seq }).directPage
  assert.deepEqual(earlier.messages.map(message => message.seq), [1, 2, 3, 4, 5]); assert.equal(earlier.hasMore, false)
  assert.throws(() => f.command(f.member, { type: 'direct.page', id, before: 0 }))
  assert.throws(() => f.command(f.member, { type: 'direct.markRead', id, through: 56 }))
  f.command(f.member, { type: 'direct.markRead', id, through: 40 })
  f.command(f.member, { type: 'direct.markRead', id, through: 3 })
  assert.equal(f.view(f.member).directThreads.find(item => item.id === id).unreadCount, 15)
  await f.restart(); assert.equal(f.view(f.member).directThreads.find(item => item.id === id).unreadCount, 15)
  f.command(f.member, { type: 'direct.markRead', id, through: 55 })
  assert.equal(f.view(f.member).directThreads.find(item => item.id === id).unreadCount, 0)
  assert.ok((await post(f.guest, { type: 'direct.page', id })).status >= 400)
  assert.ok((await post(f.outsider, request)).status >= 400)
})

test('thread visibility and pin are per participant and persist independently of messages', async t => {
  const f = await fixture(t)
  const id = f.command(f.owner, { type: 'direct.send', recipientId: f.member.account.id, body: 'Visibility', requestId: randomUUID() }).id
  f.command(f.owner, { type: 'direct.setVisibility', id, hidden: true, pinned: true })
  assert.deepEqual([f.view(f.owner).directThreads.find(x => x.id === id).hidden, f.view(f.owner).directThreads.find(x => x.id === id).pinned], [true, true])
  assert.deepEqual([f.view(f.member).directThreads.find(x => x.id === id).hidden, f.view(f.member).directThreads.find(x => x.id === id).pinned], [false, false])
  assert.throws(() => f.command(f.guest, { type: 'direct.setVisibility', id, hidden: false }))
  assert.throws(() => f.command(f.owner, { type: 'direct.setVisibility', id }))
  await f.restart()
  assert.equal(f.view(f.owner).directThreads.find(x => x.id === id).hidden, true)
  assert.equal(f.view(f.owner).directThreads.find(x => x.id === id).pinned, true)
  f.command(f.owner, { type: 'direct.setVisibility', id, hidden: false })
  assert.equal(f.view(f.owner).directThreads.find(x => x.id === id).pinned, true)
  assert.equal(f.command(f.owner, { type: 'direct.page', id }).directPage.messages[0].body, 'Visibility')
})


test('reading a page is read-only; only a fresh message resurfaces hidden threads', async t => {
  const f = await fixture(t), request = { type: 'direct.send', recipientId: f.member.account.id, body: 'Initial', requestId: randomUUID() }
  const id = f.command(f.owner, request).id
  f.command(f.owner, { type: 'direct.setVisibility', id, hidden: true })
  f.command(f.member, { type: 'direct.setVisibility', id, hidden: true })
  const before = readFileSync(f.file, 'utf8')
  assert.equal(f.command(f.member, { type: 'direct.page', id }).directPage.messages.length, 1)
  assert.equal(readFileSync(f.file, 'utf8'), before)
  assert.equal(f.command(f.owner, request).id, id)
  assert.equal(f.view(f.owner).directThreads.find(x => x.id === id).hidden, true)
  assert.equal(f.view(f.member).directThreads.find(x => x.id === id).hidden, true)
  f.command(f.member, { type: 'direct.send', recipientId: f.owner.account.id, body: 'New message', requestId: randomUUID() })
  assert.equal(f.view(f.owner).directThreads.find(x => x.id === id).hidden, false)
  assert.equal(f.view(f.member).directThreads.find(x => x.id === id).hidden, false)
})
