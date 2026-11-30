import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'
import { taskStatusesForType } from '../out/team-server/shared/project.js'

test('organization status ordering preserves local slots, references and other organizations', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'status-order-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json'), store = new TeamStore(file)
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const member = await store.authenticate({ type: 'register', name: 'Member', email: 'member@example.test', password: 'temporary-test-password' })
  const org = store.snapshot(owner.token, null).organizationId
  const view = () => store.snapshot(owner.token, org), c = input => store.command(owner.token, org, input), first = view().spaces[0].id
  const second = c({ type: 'space.create', name: 'Private', key: 'PRIVATE', visibility: 'private', description: '' }).id
  const invite = c({ type: 'organization.invite', email: member.account.email, role: 'member', spaces: [first] })
  store.command(member.token, org, { type: 'organization.join', code: invite.code })
  const create = name => c({ type: 'organization.taskDefaults', command: { type: 'project.status', spaceId: org, name, group: 'doing', requiresTypeBinding: true } }).id
  const a = create('First'), b = create('Second')
  const config = id => view().project.configs.find(item => item.spaceId === id)
  const attach = (spaceId, statusId) => {
    const cfg = config(spaceId), existing = cfg?.statuses.find(status => status.id === statusId)
    c({ type: 'organization.statusAttach', statusId, targets: [{ spaceId, typeId: 'task', ifRevision: cfg?.types.find(type => type.id === 'task').revision ?? 0, ifBindingRevision: existing?.bindingRevision ?? null }] })
  }
  attach(first, b); attach(first, a); attach(second, a); attach(second, b)
  const local = c({ type: 'project.status', spaceId: first, name: 'Local', group: 'doing' }).id
  const order = (spaceId, ids) => {
    const cfg = config(spaceId), current = cfg.statuses.filter(status => status.group === 'doing').map(status => status.id)
    c({ type: 'project.statusReorder', spaceId, group: 'doing', expectedIds: current, orderedIds: ids })
  }
  order(first, ['doing', local, a, b])
  const beforeRetry = structuredClone(config(first))
  attach(first, a)
  assert.deepEqual(config(first), beforeRetry)
  const task = c({ type: 'task.create', spaceId: first, input: { title: 'Work', description: '', status: a, typeId: 'task' } }).id
  const otherOrg = c({ type: 'organization.create', name: 'Other', description: '' }).id
  const otherSpace = store.snapshot(owner.token, otherOrg).spaces[0].id
  store.command(owner.token, otherOrg, { type: 'project.status', spaceId: otherSpace, name: 'Other local', group: 'doing' })
  const otherBefore = structuredClone(store.snapshot(owner.token, otherOrg).project)
  const defaults = view().organizationTaskDefaults.statuses.filter(status => status.group === 'doing').map(status => status.id)
  assert.throws(() => store.command(member.token, org, { type: 'organization.taskDefaults', command: { type: 'project.statusReorder', spaceId: org, group: 'doing', expectedIds: defaults, orderedIds: [b, 'doing', a] } }))
  c({ type: 'organization.taskDefaults', command: { type: 'project.statusReorder', spaceId: org, group: 'doing', expectedIds: defaults, orderedIds: [b, 'doing', a] } })
  assert.deepEqual(config(first).statuses.filter(status => status.group === 'doing').map(status => status.id), [b, local, 'doing', a])
  assert.deepEqual(config(second).statuses.filter(status => status.group === 'doing').map(status => status.id), [b, 'doing', a])
  assert.deepEqual(taskStatusesForType(config(first), 'task').filter(status => status.group === 'doing').map(status => status.id), [b, local, 'doing', a])
  assert.equal(view().project.tasks.find(item => item.id === task).status, a)
  const third = c({ type: 'space.create', name: 'New', key: 'NEW', visibility: 'private', description: '' }).id
  const thirdLocal = c({ type: 'project.status', spaceId: third, name: 'Independent', group: 'doing' }).id
  attach(third, a); attach(third, b)
  assert.deepEqual(config(third).statuses.filter(status => status.group === 'doing').map(status => status.id), [b, thirdLocal, 'doing', a])
  assert.deepEqual(store.snapshot(owner.token, otherOrg).project, otherBefore)
  assert.deepEqual(new TeamStore(file).snapshot(owner.token, org).project.configs.find(item => item.spaceId === first).statuses.filter(status => status.group === 'doing').map(status => status.id), [b, local, 'doing', a])
})
