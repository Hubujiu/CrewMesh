import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'
import { applyProject } from '../out/team-server/team/project.js'
import { defaultProjectConfig, emptyProject } from '../out/team-server/shared/project.js'

test('epic save atomically creates, updates and clears a primary-space owner', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-epic-owner-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json')
  let store = new TeamStore(file)
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member'), outsider = await register('Outsider')
  const org = store.snapshot(owner.token, null).organizationId, view = () => store.snapshot(owner.token, org)
  const space = view().spaces[0].id, c = command => store.command(owner.token, org, command)
  const invite = c({ type: 'organization.invite', email: member.account.email, role: 'member', spaces: [space] })
  store.command(member.token, org, { type: 'organization.join', code: invite.code })
  const base = { type: 'epic.save', spaceId: space, name: 'Launch', description: '', status: 'planned', priority: 'none' }
  assert.equal(view().supportsEpicSaveOwner, true)
  assert.throws(() => c({ ...base, ownerId: outsider.account.id }))
  assert.equal(view().project.epics.length, 0)
  const id = c({ ...base, ownerId: member.account.id }).id
  const current = () => view().project.epics.find(epic => epic.id === id)
  assert.equal(current().ownerId, member.account.id)
  assert.throws(() => c({ ...base, id, ifRevision: 0, name: 'Stale', ownerId: null }))
  assert.equal(current().name, 'Launch')
  c({ ...base, id, ifRevision: 1, name: 'Edited' })
  assert.equal(current().ownerId, member.account.id)
  c({ ...base, id, ifRevision: 2, name: 'Cleared', ownerId: null })
  store = new TeamStore(file)
  assert.equal(current().ownerId, undefined)
  assert.equal(current().name, 'Cleared')
  const legacy = c({ ...base, name: 'Legacy' }).id
  assert.equal(view().project.epics.find(epic => epic.id === legacy).ownerId, owner.account.id)
})

test('invalid owner or inaccessible secondary space leaves project unchanged', () => {
  const project = emptyProject(); project.configs.push(defaultProjectConfig('a'), defaultProjectConfig('b'))
  const scope = { actorId: 'a1', actorName: 'A', spaces: [{ id: 'a', key: 'A', role: 'admin', archived: false, memberIds: ['a1', 'a2'] }, { id: 'b', key: 'B', role: 'admin', archived: false, memberIds: ['b1'] }], usableAgent: () => false, canSeeAgent: () => false }
  const base = { type: 'epic.save', spaceId: 'a', name: 'Epic', description: '', status: 'planned', priority: 'none', additionalSpaceIds: ['b'] }
  const id = applyProject(project, scope, base).id
  const task = applyProject(project, scope, { type: 'task.create', spaceId: 'b', input: { title: 'Work', description: '', epicId: id } }).id
  const before = structuredClone(project)
  assert.throws(() => applyProject(project, scope, { ...base, id, ifRevision: 1, additionalSpaceIds: [], ownerId: 'b1' }))
  assert.deepEqual(project, before)
  assert.equal(project.tasks.find(item => item.id === task).epicId, id)
  const restricted = { ...scope, spaces: [{ ...scope.spaces[0], role: 'guest' }, scope.spaces[1]] }
  assert.throws(() => applyProject(project, restricted, { ...base, id, ifRevision: 1, ownerId: 'a2' }))
  assert.deepEqual(project, before)
  assert.throws(() => applyProject(project, scope, { ...base, id, ifRevision: 1, additionalSpaceIds: ['unknown'], ownerId: 'a2' }))
  assert.deepEqual(project, before)
})
