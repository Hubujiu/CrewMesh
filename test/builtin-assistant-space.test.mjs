import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

test('space assistant conversations retain private scope and validate current write access', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-builtin-space-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const store = new TeamStore(join(directory, 'state.json'))
  const register = name => store.authenticate({ type: 'register', name, email: `${name}@example.test`, password: 'temporary-test-password' })
  const owner = await register('owner')
  const member = await register('member')
  const organizationId = store.snapshot(owner.token, null).organizationId
  const command = (user, input) => store.command(user.token, organizationId, input)
  const view = user => store.snapshot(user.token, organizationId)
  const spaceId = view(owner).spaces[0].id
  const hiddenId = command(owner, { type: 'space.create', name: 'Restricted', key: 'REST', description: '', visibility: 'private' }).id
  const { code } = command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [spaceId] })
  command(member, { type: 'organization.join', code })

  const begin = (input = {}) => store.beginTurn(member.token, organizationId, { conversationId: null, prompt: 'Space assistant request', attachments: [], ...input })
  const scoped = { builtInAssistantSpaceId: spaceId }
  assert.equal(view(member).supportsBuiltInAssistantSpace, true)
  assert.throws(() => begin({ builtInAssistantSpaceId: hiddenId }), /当前空间不可用于/)
  assert.equal(view(member).conversations.length, 0)

  const ticket = begin(scoped)
  const id = ticket.chat.id
  assert.equal(ticket.chat.builtInAssistantSpaceId, spaceId)
  assert.equal(ticket.chat.sharing.spaceId, spaceId)
  assert.equal(ticket.chat.sharing.canInvite, false)
  store.finishTurn(member.token, { conversationId: id, lease: ticket.lease, state: 'completed', reply: 'Only visible to its owner' })
  assert.equal(view(owner).conversations.some(conversation => conversation.id === id), false)
  assert.throws(() => command(member, { type: 'chat.share', id, turnIds: [ticket.turnId], visibility: 'link' }), /会话是私有的/)
  assert.throws(() => command(member, { type: 'chat.transfer', id, accountId: owner.account.id }), /会话是私有的/)
  assert.throws(() => command(member, { type: 'chat.invite', id, accountId: owner.account.id, note: '' }), /会话是私有的/)
  assert.throws(() => begin({ ...scoped, conversationId: id }), /独立私有会话/)

  const continuation = begin({ conversationId: id })
  assert.equal(continuation.chat.builtInAssistantSpaceId, spaceId)
  command(owner, { type: 'space.member', id: spaceId, accountId: member.account.id, role: 'guest' })
  assert.equal(view(member).conversations.find(conversation => conversation.id === id)?.sharing.canSend, false)
  assert.throws(() => begin({ conversationId: id }), /当前会话为只读/)
  assert.throws(() => begin(scoped), /当前空间不可用于/)
  command(owner, { type: 'space.member', id: spaceId, accountId: member.account.id, role: null })
  assert.equal(view(member).conversations.some(conversation => conversation.id === id), false)
  assert.throws(() => begin({ conversationId: id }))
})
