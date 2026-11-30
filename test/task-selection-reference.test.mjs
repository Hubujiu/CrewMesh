import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { parseTaskDeepLink, taskReferenceMarker } from '../out/team-server/shared/task-deep-link.js'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-task-selection-')), file = join(directory, 'state.json'), store = new TeamStore(file)
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member')
  const org = store.snapshot(owner.token, null).organizationId, space = store.snapshot(owner.token, org).spaces[0].id
  const command = (input, user = owner) => store.command(user.token, org, input), view = user => store.snapshot((user ?? owner).token, org)
  const { code } = command({ type: 'organization.invite', email: member.account.email, role: 'member', spaces: [space] }); command({ type: 'organization.join', code }, member)
  const create = (title, input = {}, spaceId = space) => command({ type: 'task.create', spaceId, input: { title, description: '', ...input } }).id
  const task = id => view().project.tasks.find(item => item.id === id)
  return { file, owner, member, org, space, command, view, create, task }
}

test('selection subtask creation is atomic, idempotent and preserves other rich fields across restart', async t => {
  const f = await fixture(t), c = f.command
  const field = c({ type: 'project.field', spaceId: f.space, name: 'Rich', kind: 'richtext' }).id
  const other = c({ type: 'project.field', spaceId: f.space, name: 'Other', kind: 'text' }).id
  const type = c({ type: 'project.type', spaceId: f.space, name: 'Rich type', fieldIds: [field, other], statusIds: [] }).id
  const parent = f.create('Parent', { typeId: type, fields: { [field]: 'One same\nTwo same', [other]: 'keep' } })
  const original = f.task(parent), requestId = randomUUID(), marker = taskReferenceMarker(requestId)
  const request = { type: 'task.createFromSelection', id: parent, ifUpdatedAt: original.updatedAt, source: { kind: 'richtext', fieldId: field }, content: `One same\nTwo ${marker}`, title: 'Selected child', requestId }
  for (const bad of [{ ...request, ifUpdatedAt: original.updatedAt - 1 }, { ...request, content: marker + marker }, { ...request, source: { kind: 'richtext', fieldId: other } }, { ...request, title: '' }]) {
    assert.throws(() => c(bad)); assert.deepEqual(f.task(parent), original); assert.equal(f.view().project.tasks.filter(item => item.parentId === parent).length, 0)
  }
  const result = c(request), updated = f.task(parent)
  assert.ok(result.id); assert.equal(updated.fields[other], 'keep'); assert.match(updated.fields[field], /^One same\nTwo \[/)
  assert.equal(f.task(result.id).parentId, parent); assert.deepEqual(c(request), result)
  assert.deepEqual(c({ ...request, source: { fieldId: field, kind: 'richtext' } }), result)
  assert.throws(() => c({ ...request, title: 'Changed' }))
  assert.throws(() => c(request, f.member))
  const reopened = new TeamStore(f.file), replay = reopened.command(f.owner.token, f.org, request)
  assert.deepEqual(replay, result)
  assert.equal(reopened.snapshot(f.owner.token, f.org).project.tasks.filter(item => item.parentId === parent).length, 1)
})

test('a description reference preserves the committed revision and rolls back when the expanded link is too long', async t => {
  const f = await fixture(t)
  const parent = f.create('Parent', { description: '**Selected phrase**' })
  const original = f.task(parent), requestId = randomUUID()
  const marker = taskReferenceMarker(requestId)
  const request = {
    type: 'task.createFromSelection', id: parent, ifUpdatedAt: original.updatedAt, source: { kind: 'description' },
    content: `**${marker}**`, title: 'Selected phrase', requestId,
  }
  assert.throws(() => f.command({ ...request, content: marker + 'a'.repeat(24000 - marker.length) }))
  assert.deepEqual(f.task(parent), original)
  assert.equal(f.view().project.tasks.filter(task => task.parentId === parent).length, 0)

  const result = f.command(request), updated = f.task(parent)
  assert.equal(updated.description, result.taskReference.content)
  assert.equal(updated.updatedAt, result.taskReference.parentUpdatedAt)
  assert.deepEqual(parseTaskDeepLink(updated.description.match(/\(([^)]+)\)/)?.[1] ?? ''),
    { taskId: result.id, organizationId: f.org })
  f.command({ type: 'task.update', id: parent, ifUpdatedAt: result.taskReference.parentUpdatedAt, patch: { title: 'Edited parent' } })
  assert.equal(f.task(parent).title, 'Edited parent')
  assert.equal(f.task(parent).description, updated.description)
})
