import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

test('space metadata follows task and member visibility and preserves unknown legacy provenance', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-space-metadata-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'state.json'); let store = new TeamStore(path)
  const register = name => store.authenticate({ type: 'register', name, email: `${name}@example.test`, password: 'isolated-test-password' })
  const owner = await register('Owner'), member = await register('Member'), guest = await register('Guest')
  const org = store.snapshot(owner.token, null).organizationId, base = store.snapshot(owner.token, org).spaces[0].id
  const command = (user, value) => store.command(user.token, org, value)
  for (const [user, role] of [[member, 'member'], [guest, 'guest']]) { const invite = command(owner, { type: 'organization.invite', email: user.account.email, role, spaces: [base] }); command(user, { type: 'organization.join', code: invite.code }) }
  const before = Date.now(), id = command(owner, { type: 'space.create', name: 'Metadata space', key: 'META', visibility: 'public', description: '' }).id
  const createTask = title => command(owner, { type: 'task.create', spaceId: id, input: { title, description: '' } }).id
  createTask('Visible'); const archived = createTask('Archived'), deleted = createTask('Deleted')
  command(owner, { type: 'task.archive', id: archived, archived: true })
  const deletion = store.snapshot(owner.token, org).project.tasks.find(item => item.id === deleted)
  command(owner, { type: 'task.delete', id: deleted, ifUpdatedAt: deletion.updatedAt })
  const own = store.snapshot(owner.token, org).spaces.find(item => item.id === id)
  assert.ok(own.createdAt >= before && own.createdAt <= Date.now()); assert.equal(own.creatorName, 'Owner')
  assert.equal(own.taskCount, 1); assert.equal(own.memberCount, 1)
  const unjoined = store.snapshot(member.token, org).spaces.find(item => item.id === id)
  assert.ok(unjoined); assert.equal(unjoined.taskCount, undefined); assert.equal(unjoined.memberCount, undefined)
  assert.equal(store.snapshot(guest.token, org).spaces.some(item => item.id === id), false)
  command(owner, { type: 'space.member', id, accountId: guest.account.id, role: 'guest' })
  const joined = store.snapshot(guest.token, org).spaces.find(item => item.id === id)
  assert.equal(joined.taskCount, 1); assert.equal(joined.memberCount, 2); assert.equal(joined.creatorName, 'Owner')
  command(owner, { type: 'space.archive', id, archived: true })
  const archivedView = store.snapshot(owner.token, org).spaces.find(item => item.id === id)
  assert.equal(archivedView.taskCount, undefined); assert.equal(archivedView.memberCount, undefined)
  const persisted = JSON.parse(readFileSync(path, 'utf8')), old = persisted.spaces.find(space => space.id === id)
  delete old.createdAt; delete old.createActorId; writeFileSync(path, JSON.stringify(persisted))
  store = new TeamStore(path)
  const legacy = store.snapshot(owner.token, org).spaces.find(item => item.id === id)
  assert.equal(legacy.createdAt, undefined); assert.equal(legacy.creatorName, undefined)
})
