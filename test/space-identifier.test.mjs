import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { TeamStore } from './fixtures/team-store.mjs'

test('space identifier changes are atomic, retain task identity and reserve historical prefixes', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'space-identifier-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json'), store = new TeamStore(file, 'Owner'), session = await store.registerFixtureOwner()
  const initial = store.snapshot(session.token, null), org = initial.organizationId, space = initial.spaces[0]
  const c = input => store.command(session.token, org, input), v = () => store.snapshot(session.token, org)
  const update = { type: 'space.update', id: space.id, name: space.name, key: space.key, description: space.description, visibility: space.visibility }
  const a = c({ type: 'task.create', spaceId: space.id, input: { title: 'Active', description: '' } }).id
  const b = c({ type: 'task.create', spaceId: space.id, input: { title: 'Archived', description: '' } }).id
  const d = c({ type: 'task.create', spaceId: space.id, input: { title: 'Deleted', description: '' } }).id
  c({ type: 'task.archive', id: b, archived: true }); c({ type: 'task.delete', id: d, ifUpdatedAt: v().project.tasks.find(x => x.id === d).updatedAt })
  const before = v().project.tasks.find(x => x.id === a)
  c({ ...update, name: 'Legacy edit' })
  assert.throws(() => c({ ...update, key: 'NEW' }))
  assert.throws(() => c({ ...update, ifKey: 'STALE' }))
  c({ ...update, key: 'NEW', ifKey: space.key, icon: 'leaf' })
  const after = v(), task = after.project.tasks.find(x => x.id === a)
  assert.equal(after.supportsSpaceIdentifierChanges, true); assert.equal(after.supportsSpaceIcons, true)
  assert.equal(after.spaces.find(x => x.id === space.id).icon, 'leaf')
  assert.equal(task.key, `NEW-${before.number}`); assert.equal(task.updatedAt, before.updatedAt); assert.deepEqual(task.previousKeys, [before.key])
  assert.equal(after.project.tasks.find(x => x.id === b).key, 'NEW-2')
  assert.equal(after.trashedTasks.find(x => x.id === d).key, 'NEW-3')
  assert.throws(() => c({ type: 'space.create', name: 'Conflict', key: space.key, description: '', visibility: 'private' }))
  const target = c({ type: 'space.create', name: 'Target', key: 'DST', description: '', visibility: 'private' }).id
  c({ type: 'task.moveSpace', id: a, spaceId: target })
  assert.equal(v().project.tasks.find(x => x.id === a).previousKeys, undefined)
  const reopened = new TeamStore(file, 'Owner'), restored = reopened.snapshot(session.token, org)
  assert.equal(restored.spaces.find(x => x.id === space.id).icon, 'leaf')
  assert.equal(restored.project.tasks.find(x => x.id === b).key, 'NEW-2')
  assert.throws(() => reopened.command(session.token, org, { type: 'space.create', name: 'Conflict', key: space.key, description: '', visibility: 'private' }))
})

test('creation and movement skip identifiers retained from pre-upgrade task data', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'space-identifier-legacy-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json')
  const store = new TeamStore(file, 'Owner')
  const session = await store.registerFixtureOwner()
  const view = store.snapshot(session.token, null)
  const org = view.organizationId
  const space = view.spaces[0]
  const send = command => store.command(session.token, org, command)
  const taskId = send({ type: 'task.create', spaceId: space.id, input: { title: 'Existing task', description: '' } }).id
  const targetId = send({ type: 'space.create', name: 'Other space', key: 'OTHER', description: '', visibility: 'public' }).id
  const sourceId = send({ type: 'space.create', name: 'Move from', key: 'MOVE', description: '', visibility: 'public' }).id
  const movedId = send({ type: 'task.create', spaceId: sourceId, input: { title: 'Moved task', description: '' } }).id
  // Earlier versions allowed the space key to change without rewriting its existing tasks.
  const legacy = JSON.parse(readFileSync(file, 'utf8'))
  legacy.spaces.find(item => item.id === space.id).key = 'LEGACY'
  legacy.spaces.find(item => item.id === targetId).key = space.key
  for (const useMove of [false, true]) {
    const copied = join(dir, useMove ? 'move.json' : 'create.json')
    writeFileSync(copied, JSON.stringify(legacy))
    const upgraded = new TeamStore(copied, 'Owner')
    const actor = session.token
    const command = input => upgraded.command(actor, org, input)
    command({ type: 'space.update', id: space.id, key: 'NEW', ifKey: 'LEGACY', name: space.name, description: space.description, visibility: space.visibility })
    const id = useMove ? movedId : command({ type: 'task.create', spaceId: targetId, input: { title: 'New task', description: '' } }).id
    if (useMove) command({ type: 'task.moveSpace', id, spaceId: targetId })
    const tasks = upgraded.snapshot(actor, org).project.tasks
    assert.deepEqual(tasks.find(task => task.id === taskId).previousKeys, [`${space.key}-1`])
    assert.equal(tasks.find(task => task.id === id).key, `${space.key}-2`)
  }
})

