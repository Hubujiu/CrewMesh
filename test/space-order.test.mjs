import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { TeamStore } from './fixtures/team-store.mjs'

test('space ordering is per account and organization, persistent and rejects stale or hidden ids', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-order-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json'); let store = new TeamStore(file)
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'order-owner@example.test', password: 'temporary-test-password' })
  const member = await store.authenticate({ type: 'register', name: 'Member', email: 'order-member@example.test', password: 'temporary-test-password' })
  const org = store.snapshot(owner.token, null).organizationId
  const cmd = (who, data) => store.command(who.token, org, data)
  const initial = store.snapshot(owner.token, org).spaces[0].id
  const other = cmd(owner, { type: 'space.create', name: 'Other', key: 'OTHR', visibility: 'public', description: '' }).id
  const secret = cmd(owner, { type: 'space.create', name: 'Secret', key: 'HIDE', visibility: 'private', description: '' }).id
  const invite = cmd(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [initial] })
  cmd(member, { type: 'organization.join', code: invite.code })
  const reorder = { type: 'space.reorder', ifActorId: owner.account.id, ifOrganizationId: org, ifRevision: 0, ids: [other, initial, secret] }
  cmd(owner, reorder)
  assert.deepEqual(store.snapshot(owner.token, org).spaceOrder.ids, reorder.ids)
  assert.deepEqual(store.snapshot(member.token, org).spaceOrder.ids, [])
  assert.throws(() => cmd(owner, reorder), /顺序已变更/)
  assert.throws(() => cmd(member, { ...reorder, ifActorId: member.account.id }), /空间列表已变更/)
  assert.throws(() => cmd(member, reorder), /排序范围已变更/)
  const anotherOrg = cmd(owner, { type: 'organization.create', name: 'Another organization', description: '' }).id
  assert.deepEqual(store.snapshot(owner.token, anotherOrg).spaceOrder.ids, [])
  cmd(owner, { type: 'space.archive', id: other, archived: true })
  const remaining = [secret, initial]
  cmd(owner, { ...reorder, ifRevision: 1, ids: remaining })
  assert.deepEqual(store.snapshot(owner.token, org).spaceOrder.ids, remaining)
  cmd(owner, { type: 'space.archive', id: other, archived: false })
  store = new TeamStore(file)
  assert.deepEqual(store.snapshot(owner.token, org).spaceOrder.ids, [other, ...remaining])
  assert.deepEqual(store.snapshot(owner.token, org).spaces.map(s => s.id), [initial, other, secret])
})
