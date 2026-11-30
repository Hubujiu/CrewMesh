import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { matchesTaskField } from '../out/team-server/shared/project.js'
import { TeamStore } from './fixtures/team-store.mjs'

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-unbound-filter-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'state.json')
  let store = new TeamStore(file)
  const owner = await store.authenticate({
    type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password'
  })
  const { organizationId } = store.snapshot(owner.token, null)
  const command = input => store.command(owner.token, organizationId, input)
  const view = () => store.snapshot(owner.token, organizationId)
  const spaceId = command({ type: 'space.create', name: 'Second', key: 'SECOND', visibility: 'private', description: '' }).id
  return {
    spaceId, organizationId, command, view,
    config: () => view().project.configs.find(config => config.spaceId === spaceId),
    task: id => view().project.tasks.find(task => task.id === id),
    createTask: (title, typeId) => command({ type: 'task.create', spaceId, input: { title, description: '', typeId } }).id,
    save: field => command({ type: 'taskView.save', spaceId, name: 'Filtered tasks', filters: { field }, layout: 'board', collapsedStatuses: [] }),
    restart: () => { store = new TeamStore(file) }
  }
}

test('shared field filter persists before binding and matches both enabled task types after binding', async t => {
  const { spaceId, organizationId, command, view, config, task, createTask, save, restart } = await fixture(t)
  const definition = { type: 'project.field', spaceId: organizationId, name: 'Platform', kind: 'select', options: ['A', 'B'], syncExisting: true }
  const fieldId = command({ type: 'organization.taskDefaults', command: definition }).id
  const secondTypeId = command({ type: 'project.type', spaceId, name: 'Second type', fieldIds: [], statusIds: [] }).id
  const first = createTask('Target', 'task')
  const second = createTask('Other', secondTypeId)

  const criterion = { id: fieldId, value: 'A' }
  const matches = (id, field = criterion) => matchesTaskField(task(id), config(), field)
  assert.ok(config().fields.some(field => field.id === fieldId))
  assert.ok(!config().types.find(type => type.id === 'task').fieldIds.includes(fieldId))
  assert.equal(matches(first), false)
  assert.throws(() => save({ ...criterion, value: 'invalid' }))
  assert.throws(() => save({ ...criterion, value: ['A', 'invalid'] }))
  assert.throws(() => save({ ...criterion, value: [] }))
  const viewId = save(criterion).id
  assert.deepEqual(view().project.savedViews.find(item => item.id === viewId).filters.field, criterion)
  const multi = { id: fieldId, value: ['A', 'B'] }
  const multiViewId = save({ id: fieldId, value: ['A', 'A', 'B'] }).id
  assert.deepEqual(view().project.savedViews.find(item => item.id === multiViewId).filters.field, multi)
  assert.equal(matches(first, multi), false)

  const targets = ['task', secondTypeId].map(typeId => ({
    spaceId, typeId, ifRevision: config().types.find(type => type.id === typeId).revision ?? 0
  }))
  assert.equal(command({ type: 'organization.fieldAttach', fieldId, targets }).attached, 2)
  command({ type: 'task.update', id: first, patch: { fields: { [fieldId]: 'A' } } })
  assert.equal(matches(first), true)
  assert.equal(matches(first, multi), true)
  command({ type: 'task.update', id: second, patch: { fields: { [fieldId]: 'B' } } })
  assert.equal(matches(second, multi), true)
  const disabled = structuredClone(config())
  disabled.types.find(type => type.id === 'task').disabledFieldIds = [fieldId]
  assert.equal(matchesTaskField(task(first), disabled, criterion), false)

  command({ type: 'organization.taskDefaults', command: { ...definition, id: fieldId, options: ['A', 'B', 'C'] } })
  for (const id of [first, second]) {
    command({ type: 'task.update', id, patch: { fields: { [fieldId]: 'C' } } })
    assert.equal(matches(id, { id: fieldId, value: 'C' }), true)
  }
  restart()
  assert.deepEqual(view().project.savedViews.find(item => item.id === viewId).filters.field, criterion)
  assert.deepEqual(view().project.savedViews.find(item => item.id === multiViewId).filters.field, multi)
  assert.equal(task(first).fields[fieldId], 'C')
  assert.equal(task(second).fields[fieldId], 'C')
})

test('unshared and unknown fields cannot be saved as unbound filters', async t => {
  const { spaceId, command, save } = await fixture(t)
  const id = command({ type: 'project.field', spaceId, name: 'Local', kind: 'select', options: ['A'] }).id
  assert.throws(() => save({ id, value: 'A' }), /未绑定/)
  assert.throws(() => save({ id: 'unknown', value: 'A' }), /未绑定/)
})
