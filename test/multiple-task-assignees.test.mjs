import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyProject, taskAssignees } from '../out/team-server/shared/project.js'
import { applyProject, projectView } from '../out/team-server/team/project.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const member = id => ({ kind: 'member', id })
const agent = id => ({ kind: 'agent', id })
function fixture() {
  const project = emptyProject()
  const scope = { actorId: 'a', actorName: 'Alice', spaces: [
    { id: 's', key: 'S', role: 'admin', archived: false, memberIds: ['a', 'b'] },
    { id: 't', key: 'T', role: 'admin', archived: false, memberIds: ['a', 'b'] },
  ], usableAgent: (_space, id) => ['visible', 'hidden'].includes(id), canAssignAgent: () => true,
  canSeeAgent: (_space, id) => id !== 'hidden', canSeeCrew: () => false }
  const apply = command => applyProject(project, scope, command)
  return { project, scope, apply }
}

test('multiple assignment preserves hidden entries and blocks destructive legacy or stale writes', () => {
  const { project, scope, apply } = fixture()
  assert.throws(() => apply({ type: 'task.create', spaceId: 's', input: { title: 'Blocked', description: '', assignment: { mode: 'replace', assignees: [member('a'), member('b')] } } }))
  apply({ type: 'project.multipleAssignees', spaceId: 's', enabled: true })
  const id = apply({ type: 'task.create', spaceId: 's', input: { title: 'Task', description: '', assignment: { mode: 'replace', assignees: [member('a'), member('b')] } } }).id
  const task = project.tasks.find(item => item.id === id)
  assert.deepEqual(taskAssignees(task), [member('a'), member('b')])
  assert.deepEqual(task.assignee, member('a'))
  assert.throws(() => apply({ type: 'task.update', id, patch: { assignee: null } }))
  assert.throws(() => apply({ type: 'task.update', id, patch: { assignment: { mode: 'modify', remove: [member('a')] } } }))
  apply({ type: 'task.update', id, patch: { title: 'Retained' } })
  task.assignees.push(agent('hidden'))
  const visible = projectView(project, scope).tasks.find(item => item.id === id)
  assert.equal(visible.hasHiddenAssignees, true)
  assert.ok(!JSON.stringify(visible).includes('hidden'))
  assert.throws(() => apply({ type: 'task.update', id, ifUpdatedAt: task.updatedAt, patch: { assignment: { mode: 'replace', assignees: [member('a')] } } }))
  assert.throws(() => apply({ type: 'task.update', id, ifUpdatedAt: task.updatedAt, patch: { assignment: { mode: 'modify', remove: [agent('hidden')] } } }))
  apply({ type: 'task.update', id, ifUpdatedAt: task.updatedAt, patch: { assignment: { mode: 'modify', remove: [member('b')] } } })
  assert.deepEqual(taskAssignees(task), [member('a'), agent('hidden')])
  assert.ok(!JSON.stringify(projectView(project, scope).tasks.find(item => item.id === id).activity).includes('hidden'))
  assert.throws(() => apply({ type: 'project.multipleAssignees', spaceId: 's', enabled: false }))
})

test('bulk assignment validates the whole batch, revisions and move targets', () => {
  const { project, apply } = fixture()
  apply({ type: 'project.multipleAssignees', spaceId: 's', enabled: true })
  const first = apply({ type: 'task.create', spaceId: 's', input: { title: 'One', description: '', assignee: member('a') } }).id
  const second = apply({ type: 'task.create', spaceId: 's', input: { title: 'Two', description: '', assignee: member('a') } }).id
  const [a, b] = project.tasks
  const expected = { [first]: a.updatedAt, [second]: b.updatedAt }
  assert.throws(() => apply({ type: 'task.bulkUpdate', ids: [first, second], expectedUpdatedAt: { ...expected, [second]: 0 }, patch: { assignment: { mode: 'modify', add: [member('b')] } } }))
  assert.deepEqual(taskAssignees(a), [member('a')])
  apply({ type: 'task.bulkUpdate', ids: [first, second], expectedUpdatedAt: expected, patch: { assignment: { mode: 'modify', add: [member('b')] } } })
  assert.deepEqual(taskAssignees(b), [member('a'), member('b')])
  assert.throws(() => apply({ type: 'task.moveSpace', id: first, spaceId: 't', ifUpdatedAt: a.updatedAt }))
  assert.equal(a.spaceId, 's')
  apply({ type: 'project.multipleAssignees', spaceId: 't', enabled: true })
  apply({ type: 'task.moveSpace', id: first, spaceId: 't', ifUpdatedAt: a.updatedAt })
  assert.deepEqual(taskAssignees(a), [member('a'), member('b')])
})

test('configuration needs an admin and cannot be disabled while archived or deleted tasks remain multi-assigned', () => {
  const { project, scope, apply } = fixture()
  scope.spaces[0].role = 'member'
  assert.throws(() => apply({ type: 'project.multipleAssignees', spaceId: 's', enabled: true }))
  scope.spaces[0].role = 'admin'
  apply({ type: 'project.multipleAssignees', spaceId: 's', enabled: true })
  const id = apply({ type: 'task.create', spaceId: 's', input: { title: 'Task', description: '', assignment: { mode: 'replace', assignees: [member('a'), member('b')] } } }).id
  const task = project.tasks.find(item => item.id === id)
  task.archived = true
  assert.throws(() => apply({ type: 'project.multipleAssignees', spaceId: 's', enabled: false }))
  task.deletedAt = Date.now()
  assert.throws(() => apply({ type: 'project.multipleAssignees', spaceId: 's', enabled: false }))
})

test('board reorder and triage accept require current revisions and retain all other assignees', () => {
  const { project, apply } = fixture()
  apply({ type: 'project.multipleAssignees', spaceId: 's', enabled: true })
  const id = apply({ type: 'task.create', spaceId: 's', input: { title: 'Task', description: '', status: 'triage', assignee: member('a') } }).id
  const task = project.tasks.find(item => item.id === id)
  const change = { mode: 'modify', add: [member('b')] }
  assert.throws(() => apply({ type: 'task.reorder', id, place: 'after', patch: { assignment: change } }))
  apply({ type: 'task.reorder', id, place: 'after', ifUpdatedAt: task.updatedAt, patch: { assignment: change } })
  assert.deepEqual(taskAssignees(task), [member('a'), member('b')])
  assert.throws(() => apply({ type: 'task.triage', id, action: 'accept', accept: { assignment: { mode: 'modify', remove: [member('a')] } } }))
  apply({ type: 'task.triage', id, action: 'accept', ifUpdatedAt: task.updatedAt, accept: { assignment: { mode: 'modify', remove: [member('a')] } } })
  assert.deepEqual(taskAssignees(task), [member('b')])
})

test('space setting and multiple assignments survive server restart', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-multi-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'state.json')
  const store = new TeamStore(file)
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const initial = store.snapshot(owner.token, null)
  const org = initial.organizationId, space = initial.spaces[0].id
  store.command(owner.token, org, { type: 'project.multipleAssignees', spaceId: space, enabled: true })
  const id = store.command(owner.token, org, { type: 'task.create', spaceId: space, input: { title: 'Task', description: '', assignment: { mode: 'replace', assignees: [member(owner.account.id)] } } }).id
  const restored = new TeamStore(file).snapshot(owner.token, org)
  assert.equal(restored.project.configs.find(item => item.spaceId === space).allowMultipleAssignees, true)
  assert.deepEqual(taskAssignees(restored.project.tasks.find(item => item.id === id)), [member(owner.account.id)])
})
