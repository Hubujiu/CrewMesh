import test from 'node:test'
import assert from 'node:assert/strict'
import { applyProject } from '../out/team-server/team/project.js'
import { defaultProjectConfig, emptyProject } from '../out/team-server/shared/project.js'
const scope = { actorId: 'owner', actorName: 'Owner', spaces: [{ id: 's', key: 'S', role: 'admin', archived: false, memberIds: ['owner'] }], usableAgent: () => false, canSeeAgent: () => false }
test('view description and legacy-compatible revisions reject stale saves atomically', () => {
 const project = emptyProject(); project.configs.push(defaultProjectConfig('s'))
 const label = applyProject(project, scope, { type: 'project.label', spaceId: 's', name: 'Review' }).id
 const command = { type: 'taskView.save', spaceId: 's', name: 'View', description: 'Notes', filters: { choices: { labelId: [label] } }, layout: 'board', collapsedStatuses: [], visibility: 'private' }
 const first = applyProject(project, scope, command), id = first.id, view = project.savedViews[0]
 assert.equal(first.savedView.revision, 1); assert.deepEqual(first.savedView.filters.choices.labelId, [label])
 assert.ok(first.savedView.createdAt > 0)
 assert.equal(view.description, 'Notes'); assert.equal(view.revision, 1); assert.deepEqual(view.filters.choices.labelId, [label])
 assert.throws(() => applyProject(project, scope, { ...command, id, ifRevision: 0, description: 'Wrong' }))
 assert.equal(view.description, 'Notes'); assert.equal(view.revision, 1)
 const second = applyProject(project, scope, { ...command, id, ifRevision: 1, description: 'Updated' }); assert.equal(second.savedView.revision, 2)
 assert.equal(second.savedView.createdAt, first.savedView.createdAt)
 assert.throws(() => applyProject(project, scope, { type: 'taskView.delete', id, ifRevision: 1 }), /视图已变更/)
 assert.equal(view.revision, 2); assert.equal(view.description, 'Updated')
 const { description, ...legacy } = command
 applyProject(project, scope, { ...legacy, id }); assert.equal(view.description, 'Updated'); assert.equal(view.revision, 3)
 applyProject(project, scope, { ...command, id, ifRevision: 3, description: '' }); assert.equal(view.description, undefined)
 delete view.revision; delete view.createdAt
 applyProject(project, scope, { ...legacy, id, ifRevision: 0 }); assert.equal(view.revision, 1)
 assert.equal(view.createdAt, undefined)
 applyProject(project, scope, { type: 'taskView.delete', id, ifRevision: 1 }); assert.equal(project.savedViews.length, 0)
})
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'
test('saved view canonical result and revisions survive TeamStore restart', async t => {
 const dir = mkdtempSync(join(tmpdir(), 'crewmesh-view-revision-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
 const file = join(dir, 'state.json'); let store = new TeamStore(file)
 const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
 const org = store.snapshot(owner.token, null).organizationId, spaceId = store.snapshot(owner.token, org).spaces[0].id
 const c = command => store.command(owner.token, org, command), view = () => store.snapshot(owner.token, org)
 const label = c({ type: 'project.label', spaceId, name: 'Review' }).id
 const command = { type: 'taskView.save', spaceId, name: '  View  ', description: '  Details  ', filters: { choices: { labelId: [label, label] } }, layout: 'board', collapsedStatuses: [], visibility: 'private' }
 const result = c(command); assert.equal(result.savedView.name, 'View'); assert.equal(result.savedView.description, 'Details'); assert.deepEqual(result.savedView.filters.choices.labelId, [label]); assert.equal(result.savedView.revision, 1)
 store = new TeamStore(file); assert.deepEqual(view().project.savedViews.find(item => item.id === result.id), result.savedView)
 assert.throws(() => c({ ...command, id: result.id, ifRevision: 0 }))
 const next = c({ ...command, id: result.id, ifRevision: 1 }); assert.equal(next.savedView.revision, 2)
})

test('saved view favorites follow personal scope, view permissions and persistence', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-view-favorites-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'state.json')
  let store = new TeamStore(file)
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner')
  const member = await register('Member')
  const organizationId = store.snapshot(owner.token, null).organizationId
  const view = user => store.snapshot(user.token, organizationId)
  const spaceId = view(owner).spaces[0].id
  const command = (input, user = owner) => store.command(user.token, organizationId, input)
  const invitation = command({ type: 'organization.invite', email: member.account.email, role: 'member', spaces: [spaceId] })
  command({ type: 'organization.join', code: invitation.code }, member)
  const draft = { type: 'taskView.save', spaceId, name: 'Review', filters: {}, layout: 'list', collapsedStatuses: [] }
  const shared = command(draft).id
  const privateView = command({ ...draft, name: 'Private notes', visibility: 'private' }).id
  const favorite = (id, value) => command({ type: 'taskView.favorite', id, favorite: value }, member)

  assert.equal(view(member).supportsTaskViewFavorites, true)
  assert.throws(() => favorite(privateView, true), /视图不可用/)
  favorite(shared, true)
  favorite(shared, true)
  assert.deepEqual(view(member).favoriteTaskViewIds, [shared])
  assert.deepEqual(view(owner).favoriteTaskViewIds, [])
  assert.equal(view(owner).project.savedViews.find(saved => saved.id === shared).revision, 1)

  command({ ...draft, id: shared, ifRevision: 1, visibility: 'private' })
  assert.deepEqual(view(member).favoriteTaskViewIds, [])
  assert.throws(() => favorite(shared, true), /视图不可用/)
  command({ ...draft, id: shared, ifRevision: 2, visibility: 'space' })
  command({ type: 'project.spaceModules', spaceId, modules: { views: false } })
  assert.deepEqual(view(member).favoriteTaskViewIds, [])
  assert.throws(() => favorite(shared, true), /视图不可用/)
  command({ type: 'project.spaceModules', spaceId, modules: { views: true } })
  store = new TeamStore(file)
  assert.deepEqual(view(member).favoriteTaskViewIds, [shared])
  favorite(shared, false)
  favorite(shared, false)
  assert.deepEqual(view(member).favoriteTaskViewIds, [])
  favorite(shared, true)
  command({ type: 'taskView.delete', id: shared, ifRevision: 3 })
  assert.deepEqual(view(member).favoriteTaskViewIds, [])
  assert.throws(() => favorite(shared, true), /视图不可用/)
})
