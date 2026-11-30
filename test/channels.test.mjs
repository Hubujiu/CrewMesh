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

test('private channels enforce membership, revisions, idempotency and persistence', async t => {
  const f = await fixture(t)
  const c = (user, input) => f.command(user, input)
  const make = members => c(f.owner, { type: 'channel.create', name: 'Private', description: 'Project', memberIds: members })
  assert.equal(f.view(f.owner).supportsChannels, true)
  assert.throws(() => make([f.owner.account.id, f.guest.account.id]))
  assert.throws(() => make([f.owner.account.id, f.outsider.account.id]))
  const id = make([f.owner.account.id, f.member.account.id]).id
  assert.equal(f.view(f.owner).channels[0].lastSeq, 0)
  assert.deepEqual(f.view(f.guest).channels, [])
  assert.throws(() => c(f.guest, { type: 'channel.page', id }))
  assert.throws(() => c(f.outsider, { type: 'channel.page', id }))
  const key = randomUUID(), send = { type: 'channel.send', id, body: 'Hello', requestId: key }
  assert.equal(c(f.owner, send).id, id)
  assert.equal(c(f.owner, send).id, id)
  assert.throws(() => c(f.owner, { ...send, body: 'Changed' }))
  assert.equal(c(f.member, { type: 'channel.page', id }).directPage.messages.length, 1)
  assert.equal(f.view(f.member).channels[0].unreadCount, 1)
  c(f.member, { type: 'channel.markRead', id, through: 1 })
  assert.equal(f.view(f.member).channels[0].unreadCount, 0)
  assert.throws(() => c(f.member, { type: 'channel.update', id, name: 'X', description: '', memberIds: [f.owner.account.id, f.member.account.id], ifRevision: 0 }))
  c(f.owner, { type: 'channel.update', id, name: 'Renamed', description: 'Updated', memberIds: [f.owner.account.id, f.member.account.id], ifRevision: 0 })
  assert.throws(() => c(f.owner, { type: 'channel.archive', id, archived: true, ifRevision: 0 }))
  c(f.owner, { type: 'channel.archive', id, archived: true, ifRevision: 1 })
  assert.throws(() => c(f.member, { type: 'channel.send', id, body: 'No', requestId: randomUUID() }))
  assert.equal(c(f.member, { type: 'channel.page', id }).directPage.messages[0].body, 'Hello')
  await f.restart()
  assert.equal(f.view(f.member).channels[0].name, 'Renamed')
  assert.equal(f.view(f.member).channels[0].archived, true)
  assert.throws(() => c(f.owner, { type: 'channel.leave', id }))
  c(f.member, { type: 'channel.leave', id })
  assert.deepEqual(f.view(f.member).channels, [])
  assert.throws(() => c(f.member, { type: 'channel.page', id }))
})

test('channel pages are bounded and revoked org members do not regain access on rejoin', async t => {
  const f = await fixture(t), c = (user, input) => f.command(user, input)
  const id = c(f.owner, { type: 'channel.create', name: 'Paging', description: '', memberIds: [f.owner.account.id, f.member.account.id] }).id
  for (let i = 0; i < 55; i++) c(f.owner, { type: 'channel.send', id, body: `Message ${i}`, requestId: randomUUID() })
  const page = c(f.member, { type: 'channel.page', id }).directPage
  assert.equal(page.messages.length, 50); assert.equal(page.hasMore, true); assert.equal(page.messages[0].seq, 6)
  const before = c(f.member, { type: 'channel.page', id, before: 6 }).directPage
  assert.equal(before.messages.length, 5); assert.equal(before.hasMore, false)
  assert.throws(() => c(f.member, { type: 'channel.markRead', id, through: 56 }))
  c(f.owner, { type: 'organization.member', accountId: f.member.account.id, role: null })
  assert.throws(() => c(f.member, { type: 'channel.page', id }))
  const invitation = c(f.owner, { type: 'organization.invite', role: 'member', email: f.member.account.email, spaces: [] })
  c(f.member, { type: 'organization.join', code: invitation.code })
  assert.deepEqual(f.view(f.member).channels, [])
  assert.throws(() => c(f.member, { type: 'channel.page', id }))
})

test('cross-organization IDs are rejected and concurrent HTTP retries create one message', async t => {
  const f = await fixture(t)
  const id = f.command(f.owner, { type: 'channel.create', name: 'One', description: '', memberIds: [f.owner.account.id, f.member.account.id] }).id
  const other = f.command(f.owner, { type: 'organization.create', name: 'Second', description: '' }).id
  const denied = await f.http(f.owner, 'command', { type: 'channel.page', id }, other)
  assert.ok(denied.status >= 400)
  const request = { type: 'channel.send', id, body: 'Concurrent', requestId: randomUUID() }
  const responses = await Promise.all(Array.from({ length: 4 }, () => f.http(f.owner, 'command', request)))
  assert.ok(responses.every(response => response.status === 200))
  const page = f.command(f.member, { type: 'channel.page', id }).directPage
  assert.equal(page.messages.length, 1)
  assert.equal(page.messages[0].body, 'Concurrent')
  assert.ok(!('requestId' in page.messages[0]))
})


test('owner may remove all other members and edit a one-person channel', async t => {
  const f = await fixture(t), c = (user, input) => f.command(user, input)
  assert.throws(() => c(f.owner, { type: 'channel.create', name: 'Solo', description: '', memberIds: [f.owner.account.id] }))
  const id = c(f.owner, { type: 'channel.create', name: 'Group', description: '', memberIds: [f.owner.account.id, f.member.account.id] }).id
  c(f.owner, { type: 'channel.update', id, name: 'Solo', description: '', memberIds: [f.owner.account.id], ifRevision: 0 })
  assert.throws(() => c(f.member, { type: 'channel.page', id }))
  c(f.owner, { type: 'channel.update', id, name: 'Renamed solo', description: 'Updated', memberIds: [f.owner.account.id], ifRevision: 1 })
  assert.equal(f.view(f.owner).channels.find(channel => channel.id === id).name, 'Renamed solo')
  await f.restart()
  assert.deepEqual(f.view(f.owner).channels.find(channel => channel.id === id).memberIds, [f.owner.account.id])
})


test('channel creation request is idempotent after edits, removal and restart', async t => {
  const f = await fixture(t), c = input => f.command(f.owner, input)
  const request = { type: 'channel.create', name: 'Original', description: 'Initial', memberIds: [f.owner.account.id, f.member.account.id], requestId: randomUUID() }
  const id = c(request).id
  assert.equal(c({ ...request, memberIds: [...request.memberIds].reverse() }).id, id)
  assert.throws(() => c({ ...request, name: 'Different' }))
  c({ type: 'channel.update', id, name: 'Changed', description: 'New', memberIds: [f.owner.account.id], ifRevision: 0 })
  assert.equal(c(request).id, id)
  await f.restart()
  assert.equal(c(request).id, id)
  assert.equal(f.view(f.owner).channels.filter(item => item.id === id).length, 1)
  assert.throws(() => c({ ...request, requestId: 'bad' }))
})

test('channel Agent mentions use the stored message once and revoke running access', async t => {
  const f = await fixture(t), c = (user, input) => f.command(user, input)
  const agent = f.store.saveAgent(f.owner.token, f.org, { id: null, spaceId: f.space, visibility: 'public', config: { name: 'Reviewer', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'full-access', collaborationMode: 'plan' } } })
  const id = c(f.owner, { type: 'channel.create', name: 'Mentions', description: '', memberIds: [f.owner.account.id, f.member.account.id] }).id
  const request = { type: 'channel.send', id, body: '@Reviewer trusted message', requestId: randomUUID(), agentMention: { agentId: agent } }
  const sent = c(f.owner, request)
  assert.equal(c(f.owner, request).channelMessageId, sent.channelMessageId)
  assert.throws(() => c(f.owner, { ...request, agentMention: undefined }))
  const page = user => c(user, { type: 'channel.page', id }).directPage.messages[0]
  assert.equal(page(f.owner).agentMention.canStart, true)
  assert.equal(page(f.member).agentMention.canStart, false)
  const input = { conversationId: null, agentId: agent, attachments: [], prompt: 'untrusted replacement', channelAgentMention: { channelId: id, messageId: sent.channelMessageId } }
  assert.throws(() => f.store.beginTurn(f.member.token, f.org, input))
  const ticket = f.store.beginTurn(f.owner.token, f.org, input)
  assert.match(ticket.chat.turns[0].prompt, /trusted message/)
  assert.doesNotMatch(ticket.chat.turns[0].prompt, /untrusted replacement/)
  assert.equal(ticket.chat.runtime.access, 'read-only')
  assert.deepEqual(ticket.chat.sharing.channelAgentMention, input.channelAgentMention)
  assert.equal(ticket.chat.sharing.canSend, false)
  assert.equal(page(f.owner).agentMention.conversationId, ticket.chat.id)
  assert.throws(() => f.store.beginTurn(f.owner.token, f.org, input))
  assert.throws(() => c(f.owner, { type: 'chat.invite', id: ticket.chat.id, accountId: f.member.account.id, note: '' }))
  assert.throws(() => c(f.owner, { type: 'chat.share', id: ticket.chat.id, turnIds: [ticket.turnId], visibility: 'link' }))
  c(f.owner, { type: 'channel.archive', id, archived: true, ifRevision: 0 })
  assert.equal(f.store.checkRun(f.owner.token, ticket.chat.id, ticket.lease), false)
  assert.throws(() => f.store.beginTurn(f.owner.token, f.org, { conversationId: ticket.chat.id, prompt: 'continue', attachments: [] }))
  await f.restart()
  assert.equal(page(f.owner).agentMention.conversationId, ticket.chat.id)
  c(f.owner, { type: 'chat.update', id: ticket.chat.id, archived: true })
})


test('channel mentions reject malformed inputs and cancellation does not revive', async t => {
  const f = await fixture(t), c = (user, input) => f.command(user, input)
  const config = { name: 'Private reviewer', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' } }
  const agent = f.store.saveAgent(f.owner.token, f.org, { id: null, spaceId: f.space, visibility: 'private', config })
  const copilot = f.store.saveAgent(f.owner.token, f.org, { id: null, spaceId: f.space, visibility: 'public', config: { ...config, name: 'Other runtime', runtime: { runtimeId: 'copilot', access: 'read-only' } } })
  const id = c(f.owner, { type: 'channel.create', name: 'Pending', description: '', memberIds: [f.owner.account.id, f.member.account.id] }).id
  const request = { type: 'channel.send', id, body: 'Review this', requestId: randomUUID(), agentMention: { agentId: agent } }
  const sent = c(f.owner, request)
  assert.throws(() => c(f.owner, { ...request, agentMention: null }))
  assert.throws(() => c(f.owner, { ...request, agentMention: { agentId: agent, extra: true } }))
  assert.throws(() => c(f.owner, { ...request, requestId: randomUUID(), agentMention: { agentId: copilot } }))
  assert.equal(c(f.member, { type: 'channel.page', id }).directPage.messages[0].agentMention, undefined)
  c(f.owner, { type: 'agent.entryControl', id: agent, entry: 'mention', enabled: false })
  c(f.owner, { type: 'agent.entryControl', id: agent, entry: 'mention', enabled: true })
  const input = { conversationId: null, agentId: agent, attachments: [], prompt: 'placeholder', channelAgentMention: { channelId: id, messageId: sent.channelMessageId } }
  assert.equal(c(f.owner, { type: 'channel.page', id }).directPage.messages[0].agentMention.canStart, false)
  assert.throws(() => f.store.beginTurn(f.owner.token, f.org, input))
  const second = c(f.owner, { ...request, requestId: randomUUID() })
  c(f.owner, { type: 'channel.archive', id, archived: true, ifRevision: 0 })
  c(f.owner, { type: 'channel.archive', id, archived: false, ifRevision: 1 })
  assert.throws(() => f.store.beginTurn(f.owner.token, f.org, { ...input, channelAgentMention: { channelId: id, messageId: second.channelMessageId } }))
  const third = c(f.owner, { ...request, requestId: randomUUID() })
  const ticket = f.store.beginTurn(f.owner.token, f.org, { ...input, channelAgentMention: { channelId: id, messageId: third.channelMessageId } })
  assert.equal(f.store.checkRun(f.owner.token, ticket.chat.id, ticket.lease), true)
  assert.match(ticket.chat.title, /频道提及 · Review this/)
  assert.equal(c(f.member, { type: 'channel.page', id }).directPage.messages.at(-1).agentMention, undefined)
  assert.ok(!f.view(f.member).conversations.some(chat => chat.id === ticket.chat.id))
})

test('removing or leaving a channel permanently cancels pending mentions', async t => {
  const f = await fixture(t), c = (user, input) => f.command(user, input)
  const agent = f.store.saveAgent(f.owner.token, f.org, { id: null, spaceId: f.space, visibility: 'public', config: { name: 'Agent', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' } } })
  const id = c(f.owner, { type: 'channel.create', name: 'Members', description: '', memberIds: [f.owner.account.id, f.member.account.id] }).id
  const send = () => c(f.member, { type: 'channel.send', id, body: 'Review', requestId: randomUUID(), agentMention: { agentId: agent } }).channelMessageId
  const begin = messageId => f.store.beginTurn(f.member.token, f.org, { conversationId: null, agentId: agent, attachments: [], prompt: 'placeholder', channelAgentMention: { channelId: id, messageId } })
  const removed = send()
  c(f.owner, { type: 'channel.update', id, name: 'Members', description: '', memberIds: [f.owner.account.id], ifRevision: 0 })
  c(f.owner, { type: 'channel.update', id, name: 'Members', description: '', memberIds: [f.owner.account.id, f.member.account.id], ifRevision: 1 })
  assert.throws(() => begin(removed))
  const left = send()
  c(f.member, { type: 'channel.leave', id })
  c(f.owner, { type: 'channel.update', id, name: 'Members', description: '', memberIds: [f.owner.account.id, f.member.account.id], ifRevision: 3 })
  assert.throws(() => begin(left))
})
