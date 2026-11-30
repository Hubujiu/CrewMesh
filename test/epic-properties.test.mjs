import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

test('epic properties preserve label integrity and reject stale full edits', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-epic-properties-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'state.json')
  let store = new TeamStore(path)
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const organization = store.snapshot(owner.token, null).organizationId
  const view = () => store.snapshot(owner.token, organization)
  const command = input => store.command(owner.token, organization, input)
  const spaceId = view().spaces[0].id
  const groupId = command({ type: 'project.labelGroup', spaceId, name: 'Platforms', mode: 'multiple' }).id
  const desktop = command({ type: 'project.label', spaceId, groupId, name: 'Desktop', color: '#274d98' }).id
  const cloud = command({ type: 'project.label', spaceId, groupId, name: 'Cloud' }).id
  const form = { type: 'epic.save', spaceId, name: 'Launch', description: '', status: 'planned', priority: 'none' }
  const id = command(form).id
  const epic = () => view().project.epics.find(item => item.id === id)
  const addLabels = labelIds => command({ type: 'epic.labels', id, labelIds, ifRevision: epic().revision })
  const single = { type: 'project.labelGroup', spaceId, id: groupId, name: 'Platforms', mode: 'single' }
  const remove = { type: 'project.labelDelete', spaceId, id: desktop }

  assert.throws(() => addLabels(['unknown-label']))
  addLabels([desktop, cloud])
  assert.throws(() => command(single), /单选/)
  assert.throws(() => command(remove), /专项/)
  assert.deepEqual(epic().labelIds, [desktop, cloud])
  addLabels([desktop])
  command(single)
  assert.throws(() => addLabels([desktop, cloud]), /单选/)
  const revision = epic().revision
  addLabels([desktop])
  assert.equal(epic().revision, revision)

  assert.throws(() => command({ type: 'epic.priority', id, priority: 'lowest', ifRevision: revision }), /五级/)
  command({ type: 'epic.priority', id, priority: 'high', ifRevision: revision })
  assert.throws(() => command({ ...form, id, ifRevision: revision, name: 'Stale name' }), /已变更/)
  const current = epic()
  command({ ...form, id, priority: current.priority, ifRevision: current.revision, name: 'Launch readiness' })

  store = new TeamStore(path)
  assert.equal(epic().name, 'Launch readiness')
  assert.equal(epic().priority, 'high')
  assert.deepEqual(epic().labelIds, [desktop])
  addLabels([])
  command(remove)
  assert.equal(epic().labelIds, undefined)
})
