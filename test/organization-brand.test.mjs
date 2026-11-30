import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

const password = 'temporary-test-password'
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-org-brand-')), file = join(root, 'team.json')
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = new TeamStore(file)
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password })
  const owner = await register('Owner'), admin = await register('Admin'), member = await register('Member'), outsider = await register('Outsider')
  const org = store.snapshot(owner.token, null).organizationId, space = store.snapshot(owner.token, org).spaces[0].id
  const command = (user, scope, input) => store.command(user.token, scope, input)
  for (const [user, role] of [[admin, 'admin'], [member, 'member']]) {
    const invite = command(owner, org, { type: 'organization.invite', email: user.account.email, role, spaces: [space] })
    command(user, null, { type: 'organization.join', code: invite.code })
  }
  return { file, store, owner, admin, member, outsider, org, space, command }
}

test('organization branding validates permissions, scope, aliases and revisions without changing existing profile', async t => {
  const f = await fixture(t), view = () => f.store.snapshot(f.owner.token, f.org)
  const current = () => view().organizations.find(item => item.id === f.org)
  const before = current(), oldName = before.name, oldDescription = before.description
  assert.equal(before.brand, undefined)
  const existingTask = f.command(f.owner, f.org, { type: 'task.create', spaceId: f.space, input: { title: 'Existing task', description: '' } }).id
  assert.equal(view().supportsOrganizationBrand, true)
  const icon = 'building', color = 'blue'
  const update = (user, changes = {}) => f.command(user, f.org, { type: 'organization.updateBrand', id: f.org, icon, color, slug: 'Fixture-Team', ifRevision: current().brand?.revision ?? 0, ...changes })
  assert.throws(() => update(f.member)); assert.throws(() => update(f.outsider))
  const other = f.command(f.outsider, null, { type: 'organization.create', name: 'Invisible other org', description: '' }).id
  assert.throws(() => update(f.owner, { id: other }))
  update(f.admin, { slug: '  Fixture-Team  ' })
  assert.equal(current().brand.slug, 'fixture-team'); assert.equal(current().brand.icon, icon); assert.equal(current().brand.color, color)
  assert.equal(current().name, oldName); assert.equal(current().description, oldDescription)
  assert.ok(view().project.tasks.some(task => task.id === existingTask && task.spaceId === f.space))
  const revision = current().brand.revision
  assert.throws(() => update(f.owner, { ifRevision: revision - 1, slug: 'different' }))
  assert.equal(current().brand.revision, revision)
  for (const slug of ['ab', '-bad', 'bad-', 'bad--slug', 'bad_slug', 'example.com', '组织', 'device-team', '00000000-0000-0000-0000-000000000000', 'a'.repeat(41)]) assert.throws(() => update(f.owner, { slug }), slug)
  assert.throws(() => update(f.owner, { icon: 'unknown-icon' })); assert.throws(() => update(f.owner, { color: 'unknown-color' }))
  assert.throws(() => f.command(f.outsider, other, { type: 'organization.updateBrand', id: other, icon, color, slug: 'fixture-team', ifRevision: 0 }))
  f.command(f.owner, f.org, { type: 'organization.update', name: 'Renamed organization', description: 'Profile updated' })
  assert.equal(current().brand.slug, 'fixture-team'); assert.equal(current().name, 'Renamed organization')
  const restarted = new TeamStore(f.file), persisted = restarted.snapshot(f.owner.token, f.org).organizations.find(x => x.id === f.org)
  assert.deepEqual(persisted.brand, current().brand); assert.ok((await readFile(f.file, 'utf8')).includes('fixture-team'))
  update(f.owner, { slug: null }); assert.equal(current().brand.slug, undefined); assert.equal(current().brand.icon, icon); assert.equal(current().brand.color, color); assert.equal(current().brand.revision, revision + 1)
  f.command(f.outsider, other, { type: 'organization.updateBrand', id: other, icon, color, slug: 'fixture-team', ifRevision: 0 })
  assert.equal(f.store.snapshot(f.outsider.token, other).organizations.find(x => x.id === other).brand.slug, 'fixture-team')
})

test('space creation validates and persists the selected icon in the same idempotent request', async t => {
  const { file, store, owner, org, command } = await fixture(t)
  const create = { type: 'space.create', name: 'Launch planning', key: 'LAUNCH', description: '', visibility: 'private',
    icon: 'rocket', requestId: randomUUID() }
  assert.equal(store.snapshot(owner.token, org).supportsSpaceCreateIcon, true)
  assert.throws(() => command(owner, org, { ...create, icon: 'unsupported' }))
  assert.ok(!store.snapshot(owner.token, org).spaces.some(space => space.key === create.key))
  const id = command(owner, org, create).id
  const restarted = new TeamStore(file)
  assert.equal(restarted.command(owner.token, org, create).id, id)
  assert.throws(() => restarted.command(owner.token, org, { ...create, icon: 'code' }))
  assert.equal(restarted.snapshot(owner.token, org).spaces.find(space => space.id === id).icon, create.icon)
})

test('organization brand reset persists across backend restarts', async t => {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-brand-legacy-')), file = join(root, 'team.json')
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = new TeamStore(file, 'Fixture Local'), session = await store.registerFixtureOwner(), view = () => store.snapshot(session.token, null)
  const id = view().organizationId, org = () => view().organizations.find(x => x.id === id)
  assert.ok(org()); const original = org().brand
  store.command(session.token, id, { type: 'organization.updateBrand', id, icon: 'building', color: 'blue', slug: 'local-fixture', ifRevision: original?.revision ?? 0 })
  assert.equal(org().brand.slug, 'local-fixture')
  store.command(session.token, id, { type: 'organization.updateBrand', id, icon: original?.icon ?? 'building', color: original?.color ?? 'blue', slug: null, ifRevision: org().brand.revision })
  const reopened = new TeamStore(file, 'Fixture Local'), next = session
  assert.equal(reopened.snapshot(next.token, id).organizations.find(x => x.id === id).brand.slug, undefined)
})
