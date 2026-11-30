import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'
import { taskStatusesForType } from '../out/team-server/shared/project.js'

test('scoped organization statuses keep new spaces and status edits revision-safe', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-status-inheritance-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const store = new TeamStore(join(directory, 'state.json'))
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const org = store.snapshot(owner.token, null).organizationId
  const view = () => store.snapshot(owner.token, org)
  const command = input => store.command(owner.token, org, input)
  const defaults = input => command({ type: 'organization.taskDefaults', command: { ...input, spaceId: org } })
  const legacy = defaults({ type: 'project.status', name: 'Legacy inherited', group: 'doing' }).id
  const scoped = defaults({ type: 'project.status', name: 'Review', group: 'doing', requiresTypeBinding: true }).id
  const space = command({ type: 'space.create', name: 'Fresh', key: 'FRESH', visibility: 'private', description: '' }).id
  const config = (id = space) => view().project.configs.find(item => item.spaceId === id)
  const canChoose = (target, type, status) => taskStatusesForType(config(target), type).some(item => item.id === status)
  const attach = { type: 'organization.statusAttach', statusId: scoped, ifSourceRevision: 1,
    targets: [{ spaceId: space, typeId: 'bug', ifRevision: 0, ifBindingRevision: null }] }

  assert.equal(canChoose(space, 'task', legacy), true)
  assert.equal(config().statuses.some(item => item.id === scoped), false)
  assert.throws(() => defaults({ type: 'project.statusDefault', statusId: scoped }), /至少适用/)
  assert.throws(() => command({ ...attach, ifSourceRevision: 0 }), /已变更/)
  command(attach)
  assert.equal(canChoose(space, 'bug', scoped), true)
  assert.equal(canChoose(space, 'task', scoped), false)
  assert.equal(config().types.find(type => type.id === 'bug').revision, 1)
  const copy = command({ type: 'space.create', name: 'Copy', key: 'COPY', visibility: 'private', description: '', copyFrom: space }).id
  assert.equal(canChoose(copy, 'bug', scoped), true)
  assert.equal(canChoose(copy, 'task', scoped), false)
  assert.throws(() => command({ type: 'project.type', spaceId: space, name: 'Unauthorised status', fieldIds: [], statusIds: [scoped] }), /未授权/)

  command({ type: 'task.create', spaceId: space, input: { title: 'Review task', description: '', typeId: 'bug', status: scoped } })
  const edit = { type: 'project.status', spaceId: space, id: scoped, name: 'Review renamed', group: 'doing' }
  assert.throws(() => command({ ...edit, ifRevision: 0 }), /已变更/)
  assert.throws(() => command({ ...edit, ifRevision: 1, group: 'done' }), /不能更改分组/)
  command({ ...edit, ifRevision: 1 })
  assert.equal(config().statuses.find(item => item.id === scoped).name, 'Review renamed')
  assert.equal(canChoose(space, 'task', scoped), false)
})
