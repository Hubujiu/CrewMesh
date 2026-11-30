import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'
import { taskBulkUpdateLimit } from '../out/team-server/shared/project.js'

test('cross-space bulk epic association validates all tasks before persisting', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-epic-bulk-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json')
  let store = new TeamStore(file)
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const org = store.snapshot(owner.token, null).organizationId
  const view = () => store.snapshot(owner.token, org)
  const command = input => store.command(owner.token, org, input)
  const first = view().spaces[0].id
  const second = command({ type: 'space.create', name: 'Second', key: 'SEC', description: '', visibility: 'private' }).id
  const outside = command({ type: 'space.create', name: 'Outside', key: 'OUT', description: '', visibility: 'private' }).id
  const epic = command({ type: 'epic.save', spaceId: first, name: 'Cross space', description: '', status: 'planned', priority: 'none', additionalSpaceIds: [second] }).id
  const create = (spaceId, title) => command({ type: 'task.create', spaceId, input: { title, description: '' } }).id
  const one = create(first, 'One'), two = create(second, 'Two'), foreign = create(outside, 'Outside')
  const task = id => view().project.tasks.find(item => item.id === id)
  const versions = () => Object.fromEntries([one, two, foreign].map(id => [id, task(id).updatedAt]))
  const batch = (ids, expectedUpdatedAt) => command({ type: 'task.bulkUpdate', ids, expectedUpdatedAt, patch: { epicId: epic } })
  assert.equal(taskBulkUpdateLimit, 250)
  assert.throws(() => batch(Array.from({ length: taskBulkUpdateLimit + 1 }, () => one), {}))
  assert.throws(() => batch([one, foreign], { [one]: versions()[one], [foreign]: versions()[foreign] }))
  assert.equal(task(one).epicId, undefined)
  assert.equal(task(foreign).epicId, undefined)
  const stale = versions()
  command({ type: 'task.update', id: two, patch: { title: 'Two changed' } })
  assert.throws(() => batch([one, two], { [one]: stale[one], [two]: stale[two] }))
  assert.equal(task(one).epicId, undefined)
  assert.equal(task(two).epicId, undefined)
  const current = versions()
  batch([one, two], { [one]: current[one], [two]: current[two] })
  store = new TeamStore(file)
  assert.equal(task(one).epicId, epic)
  assert.equal(task(two).epicId, epic)
  assert.equal(task(foreign).epicId, undefined)
})
