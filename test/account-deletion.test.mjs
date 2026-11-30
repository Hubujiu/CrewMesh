import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { TeamStore } from './fixtures/team-store.mjs'
import { createTeamServer } from '../out/team-server/team/server.js'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'
const password = 'test-password-only'
async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'account-delete-test-')), file = join(dir, 'state.json')
  const store = new TeamStore(file)
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password })
  const owner = await register('Owner'), member = await register('Member')
  const org = store.snapshot(owner.token, null).organizationId, space = store.snapshot(owner.token, org).spaces[0].id
  const command = (user, input) => store.command(user.token, org, input)
  const invite = command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [space] })
  command(member, { type: 'organization.join', code: invite.code })
  t.after(() => rm(dir, { recursive: true, force: true }))
  return { store, owner, member, org, space, file, command }
}
const request = actor => ({ type: 'delete', ifActorId: actor.account.id, confirmation: '注销账号', password })

test('deletion rechecks actor, password, ownership and space administrators atomically', async t => {
  const f = await setup(t), { store, owner, member, org, space, command } = f
  const before = store.snapshot(owner.token, org)
  assert.equal(before.accountDeletion.requiresPassword, true)
  assert.equal(before.accountDeletion.ownerBlockers, undefined)
  const preview = command(owner, { type: 'profile.deletionPreview', ifActorId: owner.account.id }).accountDeletion
  assert.ok(preview.ownerBlockers.some(blocker => blocker.id === org))
  assert.ok(preview.ownerBlockers.some(blocker => blocker.id === space))
  assert.throws(() => command(owner, { type: 'profile.deletionPreview', ifActorId: member.account.id }))
  await assert.rejects(store.deleteAccount(owner.token, { ...request(owner), ifActorId: member.account.id }))
  await assert.rejects(store.deleteAccount(owner.token, { ...request(owner), password: 'incorrect-password' }), /密码/)
  await assert.rejects(store.deleteAccount(owner.token, request(owner)), /组织|空间/)
  assert.equal(store.snapshot(owner.token, org).account.id, owner.account.id)
  command(owner, { type: 'organization.member', accountId: member.account.id, role: 'owner' })
  await assert.rejects(store.deleteAccount(owner.token, request(owner)), /空间/)
  command(owner, { type: 'space.member', id: space, accountId: member.account.id, role: 'admin' })
  const channelId = command(owner, { type: 'channel.create', name: 'Shared', description: '', memberIds: [owner.account.id, member.account.id] }).id
  command(owner, { type: 'channel.send', id: channelId, body: 'Preserved shared message', requestId: randomUUID() })
  const dmId = command(owner, { type: 'direct.send', recipientId: member.account.id, body: 'Retained private history', requestId: randomUUID() }).id
  command(member, { type: 'direct.send', recipientId: owner.account.id, body: 'Reply survives', requestId: randomUUID() })
  const taskId = command(owner, { type: 'task.create', spaceId: space, input: { title: 'Shared task', description: 'Keep this' } }).id
  const result = await store.deleteAccount(owner.token, request(owner))
  assert.deepEqual(result, { accountId: owner.account.id, deletedOrganizationIds: [] })
  assert.throws(() => store.snapshot(owner.token, org))
  const view = store.snapshot(member.token, org)
  assert.equal(view.project.tasks.find(task => task.id === taskId).description, 'Keep this')
  assert.equal(view.project.tasks.find(task => task.id === taskId).creatorId, 'deleted-user')
  const channel = view.channels.find(value => value.id === channelId)
  assert.equal(channel.ownerId, member.account.id)
  const message = command(member, { type: 'channel.page', id: channelId }).directPage.messages[0]
  assert.equal(message.body, 'Preserved shared message'); assert.equal(message.authorId, 'deleted-user')
  const thread = view.directThreads.find(value => value.id === dmId), peer = view.directPeers.find(value => value.id === thread.otherId)
  assert.deepEqual(peer, { id: `deleted:${dmId}`, name: '已注销用户', retired: true })
  const messages = command(member, { type: 'direct.page', id: dmId }).directPage.messages
  assert.deepEqual(messages.map(value => value.body), ['Retained private history', 'Reply survives'])
  assert.equal(messages[0].authorId, peer.id)
  command(member, { type: 'direct.markRead', id: dmId, through: messages.at(-1).seq })
  command(member, { type: 'direct.setVisibility', id: dmId, pinned: true })
  assert.throws(() => command(member, { type: 'direct.send', recipientId: peer.id, body: 'No', requestId: randomUUID() }))
  const disk = await readFile(f.file, 'utf8')
  assert.doesNotMatch(disk, /owner@example\.test/)
  await assert.rejects(store.authenticate({ type: 'login', email: owner.account.email, password }))
})

test('only-account organization is deleted and all sessions are revoked through authenticated RPC', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'account-delete-http-')), store = new TeamStore(join(dir, 'state.json'))
  const account = await store.authenticate({ type: 'register', name: 'Solo', email: 'solo@example.test', password })
  const second = await store.authenticate({ type: 'login', email: 'solo@example.test', password })
  const org = store.snapshot(account.token, null).organizationId
  const server = await listenForTestHttp(createTeamServer(store))
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await rm(dir, { recursive: true, force: true }) })
  const send = (token, input) => fetch(`http://127.0.0.1:${server.address().port}/api/workspace`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ method: 'deleteAccount', input }) })
  assert.equal((await send('x'.repeat(32), request(account))).status, 401)
  assert.equal((await send(account.token, { ...request(account), confirmation: 'wrong' })).status, 400)
  const response = await send(account.token, request(account)); assert.equal(response.status, 200)
  assert.deepEqual((await response.json()).result, { accountId: account.account.id, deletedOrganizationIds: [org] })
  assert.throws(() => store.snapshot(second.token, org))
})

test('shared Agent ownership blocks deletion until an explicit transfer', async t => {
  const { store, owner, member, org, space, command } = await setup(t)
  command(owner, { type: 'organization.member', accountId: member.account.id, role: 'owner' })
  command(owner, { type: 'space.member', id: space, accountId: member.account.id, role: 'admin' })
  const id = store.saveAgent(owner.token, org, { id: null, spaceId: space, visibility: 'public', config: { name: 'Shared Agent', avatar: 'bot', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' } } })
  assert.ok(command(owner, { type: 'profile.deletionPreview', ifActorId: owner.account.id }).accountDeletion.ownerBlockers.some(item => item.id === id))
  await assert.rejects(store.deleteAccount(owner.token, request(owner)), /共享 Agent/)
  command(owner, { type: 'agent.transfer', id, accountId: member.account.id })
  await store.deleteAccount(owner.token, request(owner))
  assert.equal(store.snapshot(member.token, org).agents.find(agent => agent.id === id).authorization.ownerId, member.account.id)
})

test('passwordless authenticated session can confirm deletion', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'account-delete-passwordless-')), file = join(dir, 'state.json')
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = new TeamStore(file), user = await store.authenticate({ type: 'register', name: 'No password', email: 'nopass@example.test', password })
  const state = JSON.parse(await readFile(file, 'utf8')); delete state.users.find(value => value.id === user.account.id).password
  await writeFile(file, JSON.stringify(state))
  const reopened = new TeamStore(file)
  assert.equal(reopened.snapshot(user.token, null).accountDeletion.requiresPassword, false)
  await assert.rejects(reopened.deleteAccount(user.token, { type: 'delete', ifActorId: user.account.id, confirmation: 'wrong' }))
  await reopened.deleteAccount(user.token, { type: 'delete', ifActorId: user.account.id, confirmation: '注销账号' })

})

test('ownership changes during password verification are rechecked before deleting', async t => {
  const { store, owner, member, org, space, command } = await setup(t)
  command(owner, { type: 'organization.member', accountId: member.account.id, role: 'owner' })
  command(owner, { type: 'space.member', id: space, accountId: member.account.id, role: 'admin' })
  const attempt = store.deleteAccount(owner.token, request(owner))
  command(owner, { type: 'space.member', id: space, accountId: member.account.id, role: 'member' })
  await assert.rejects(attempt, /空间/)
  assert.equal(store.snapshot(owner.token, org).account.id, owner.account.id)
})

test('deleting private crew clears its assignments in retained shared tasks', async t => {
  const { store, owner, member, org, space, command } = await setup(t)
  command(owner, { type: 'organization.member', accountId: member.account.id, role: 'owner' })
  command(owner, { type: 'space.member', id: space, accountId: member.account.id, role: 'admin' })
  const agent = store.saveAgent(owner.token, org, { id: null, spaceId: space, visibility: 'private', config: { name: 'Private lead', avatar: 'bot', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' } } })
  const crew = command(owner, { type: 'crew.save', spaceId: space, settings: { name: 'Private crew', description: '', instructions: '', leadId: agent, agentIds: [agent], visibility: 'private' } }).id
  const task = command(owner, { type: 'task.create', spaceId: space, input: { title: 'Retained', description: '', assignee: { kind: 'crew', id: crew } } }).id
  await store.deleteAccount(owner.token, request(owner))
  const retained = store.snapshot(member.token, org).project.tasks.find(value => value.id === task)
  assert.equal(retained.assignee, undefined)
  assert.equal((retained.assignees ?? []).some(value => value.kind === 'crew' && value.id === crew), false)
})
