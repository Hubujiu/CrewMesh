import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { TeamStore } from './fixtures/team-store.mjs'

function png(size = 96, height = size) {
  const chunk = (name, data) => { const type = Buffer.from(name), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([type, data]))); return Buffer.concat([len, type, data, crc]) }
  const header = Buffer.alloc(13); header.writeUInt32BE(size); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6
  return 'data:image/png;base64,' + Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.alloc((size * 4 + 1) * height))), chunk('IEND', Buffer.alloc(0))]).toString('base64')
}

test('profile avatars are versioned, private and persist without polluting snapshots', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-avatar-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'state.json'); let store = new TeamStore(path)
  const register = name => store.authenticate({ type: 'register', name, email: `${name}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member'), outsider = await register('Outsider')
  const org = store.snapshot(owner.token, null).organizationId, space = store.snapshot(owner.token, org).spaces[0].id
  const command = (user, input, team = org) => store.command(user.token, team, input)
  const invitation = command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [space] }); command(member, { type: 'organization.join', code: invitation.code })
  const image = png(), set = { type: 'profile.avatar.set', image, ifRevision: null, ifActorId: owner.account.id }
  assert.throws(() => command(owner, { ...set, image: png(95) }))
  assert.throws(() => command(owner, { ...set, image: png(96, 95) }))
  assert.throws(() => command(owner, { ...set, ifActorId: member.account.id }))
  command(owner, { type: 'profile.update', name: 'Updated', bio: 'Biography' })
  command(owner, set)
  const view = store.snapshot(owner.token, org), revision = view.account.avatarRevision
  assert.match(revision, /^[0-9a-f]{16}$/); assert.equal(view.supportsProfileAvatars, true)
  assert.equal(view.account.name, 'Updated'); assert.equal(view.account.bio, 'Biography'); assert.equal(JSON.stringify(view).includes(image), false)
  const visibleOwner = store.snapshot(member.token, org).members.find(m => m.id === owner.account.id)
  assert.equal(visibleOwner.avatarRevision, revision)
  assert.equal(visibleOwner.bio, 'Biography')
  assert.equal(store.snapshot(member.token, org).members.find(m => m.id === member.account.id).bio, undefined)
  const outsiderOrg = store.snapshot(outsider.token, null).organizationId
  assert.equal(store.snapshot(outsider.token, outsiderOrg).members.some(m => m.id === owner.account.id), false)
  const get = { type: 'profile.avatar.get', accountId: owner.account.id, revision }
  assert.equal(command(member, get).profileAvatar, image)
  assert.equal(command(owner, get, null).profileAvatar, image)
  assert.throws(() => command(outsider, get))
  assert.throws(() => command(owner, { ...get, revision: 'stale' }))
  assert.throws(() => command(owner, set))
  store = new TeamStore(path)
  assert.equal(command(member, get).profileAvatar, image)
  command(owner, { ...set, image: null, ifRevision: revision })
  assert.throws(() => command(member, get))
  command(owner, set)
  assert.notEqual(store.snapshot(owner.token, org).account.avatarRevision, revision)
})

test('Agent identity edits require management access and survive unrelated saves', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-agent-avatar-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'state.json')
  const store = new TeamStore(path)
  const register = name => store.authenticate({ type: 'register', name, email: `${name}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner')
  const member = await register('Member')
  const org = store.snapshot(owner.token, null).organizationId
  const spaceId = store.snapshot(owner.token, org).spaces[0].id
  const command = (user, input) => store.command(user.token, org, input)
  const invite = command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [spaceId] })
  command(member, { type: 'organization.join', code: invite.code })
  const config = { name: 'Original', avatar: 'code', description: '', instructions: 'Keep these instructions.', runtime: { runtimeId: 'codex', access: 'read-only' } }
  const id = store.saveAgent(owner.token, org, { id: null, spaceId, config, visibility: 'public' })
  const avatarImage = png()
  const edit = { type: 'agent.identity', id }
  assert.throws(() => command(member, { ...edit, avatarImage }))
  assert.throws(() => command(owner, { ...edit, avatarImage: png(95) }), /头像/)
  assert.throws(() => command(owner, { ...edit, name: 'two\nlines' }), /换行/)
  command(owner, { ...edit, avatarImage })
  command(owner, { ...edit, name: ' Updated ' })
  const variant = command(owner, { type: 'agent.duplicate', id, spaceId, variant: true }).id
  const read = (current, user, target = id) => current.snapshot(user.token, org).agents.find(agent => agent.id === target)
  assert.equal(read(store, owner, variant).avatarImage, avatarImage)
  store.saveAgent(owner.token, org, { id, config: { ...config, avatar: 'bot', description: 'Updated description' }, preserveIdentity: true })
  const reopened = new TeamStore(path)
  const persisted = read(reopened, member)
  assert.equal(persisted.name, 'Updated')
  assert.equal(persisted.avatar, 'code')
  assert.equal(persisted.avatarImage, avatarImage)
  assert.equal(persisted.description, 'Updated description')
  assert.equal(read(reopened, owner).instructions, config.instructions)
})
