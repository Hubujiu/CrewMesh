import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'
import { defaultTaskRelations, isBuiltInTaskRelation, taskRelationLabels } from '../out/team-server/shared/project.js'

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-label-relations-')), file = join(directory, 'state.json'), store = new TeamStore(file)
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member')
  const org = store.snapshot(owner.token, null).organizationId, space = store.snapshot(owner.token, org).spaces[0].id
  const command = (input, user = owner) => store.command(user.token, org, input), view = user => store.snapshot((user ?? owner).token, org)
  const { code } = command({ type: 'organization.invite', email: member.account.email, role: 'member', spaces: [space] }); command({ type: 'organization.join', code }, member)
  const create = (title, input = {}, spaceId = space) => command({ type: 'task.create', spaceId, input: { title, description: '', ...input } }).id
  const task = id => view().project.tasks.find(item => item.id === id)
  const config = id => view().project.configs.find(item => item.spaceId === (id ?? space))
  return { file, store, owner, member, org, space, command, view, create, task, config }
}

test('relation display localizes built-in directions and preserves custom names', () => {
  const blocks = defaultTaskRelations.find(type => type.id === 'blocks')
  assert.deepEqual(taskRelationLabels(blocks, 'en'), { name: 'Blocks', outgoing: 'Blocks', incoming: 'Blocked by' })
  assert.deepEqual(taskRelationLabels(blocks, 'zh-CN'), { name: '阻塞', outgoing: '阻塞', incoming: '被阻塞于' })
  const custom = { id: 'constructor', name: '阻塞', outgoingName: '验证', inverseName: '由…验证' }
  assert.equal(isBuiltInTaskRelation(custom.id), false)
  assert.deepEqual(taskRelationLabels(custom, 'en'), { name: '阻塞', outgoing: '验证', incoming: '由…验证' })
})

test('custom relations retain stable identities, directional names and built-in protections', async t => {
  const f = await fixture(t), c = f.command
  assert.equal(f.view().supportsTaskRelationManagement, true)
  const relation = c({ type: 'project.relation', spaceId: f.space, name: 'Tests', outgoingName: 'tests', inverseName: 'tested by', symmetric: false }).id
  c({ type: 'project.relation', spaceId: f.space, id: relation, name: 'Tests renamed', outgoingName: 'verifies', inverseName: 'verified by', symmetric: false })
  const definition = f.config().relationTypes.find(item => item.id === relation)
  assert.equal(definition.name, 'Tests renamed'); assert.equal(definition.outgoingName, 'verifies'); assert.equal(definition.inverseName, 'verified by')
  const source = f.create('Source'), target = f.create('Target')
  const link = { type: 'task.relate', id: source, taskId: target, relationType: relation }
  assert.throws(() => c({ ...link, ifInverseName: 'tested by' }), /链入描述已更新/)
  assert.deepEqual(f.task(source).relations, [])
  c({ ...link, ifInverseName: 'verified by' })
  assert.ok(f.task(source).relations.some(item => item.typeId === relation && item.taskId === target))
  assert.throws(() => c({ type: 'project.relationDelete', spaceId: f.space, id: relation }))
  for (const id of ['related', 'blocks', 'duplicates', 'clones']) {
    assert.throws(() => c({ type: 'project.relationDelete', spaceId: f.space, id }))
    assert.throws(() => c({ type: 'project.relation', spaceId: f.space, id, name: 'Tampered', outgoingName: 'x', inverseName: 'y', symmetric: false }))
  }
  const copy = c({ type: 'task.duplicate', id: source }).id
  assert.ok(f.task(copy).relations.some(item => item.typeId === 'clones' && item.taskId === source))
  c({ type: 'task.relate', id: source, taskId: target, relationType: relation, remove: true })
  c({ type: 'project.relationDelete', spaceId: f.space, id: relation })
  assert.ok(!f.config().relationTypes.some(item => item.id === relation))
  const restored = new TeamStore(f.file).snapshot(f.owner.token, f.org)
  assert.ok(restored.project.tasks.find(item => item.id === copy).relations.some(item => item.typeId === 'clones' && item.taskId === source))
})

test('single-choice label groups reject conflicting writes atomically and preserve legacy labels', async t => {
  const f = await fixture(t), c = f.command
  assert.equal(f.view().supportsTaskLabelGroups, true)
  const legacy = c({ type: 'project.label', spaceId: f.space, name: 'Legacy', group: 'Old group' }).id
  const group = c({ type: 'project.labelGroup', spaceId: f.space, name: 'Environment', mode: 'single', description: 'Pick one' }).id
  const a = c({ type: 'project.label', spaceId: f.space, name: 'Web', groupId: group, color: '#112233', description: 'Browser' }).id
  const b = c({ type: 'project.label', spaceId: f.space, name: 'Desktop', groupId: group }).id
  assert.equal(f.config().labels.find(item => item.id === legacy).group, 'Old group')
  assert.throws(() => f.create('Invalid', { labels: [a, b] }))
  const first = f.create('First', { labels: [a] }), second = f.create('Second', { labels: [a] })
  const before = f.task(first)
  assert.throws(() => c({ type: 'task.update', id: first, patch: { labels: [a, b] } }))
  assert.throws(() => c({ type: 'task.reorder', id: first, place: 'before', patch: { labels: [a, b] } }))
  assert.throws(() => c({ type: 'task.bulkUpdate', ids: [first, second], patch: { addLabel: b } }))
  assert.deepEqual(f.task(first), before); assert.deepEqual(f.task(second).labels, [a])
  c({ type: 'task.update', id: second, patch: { labels: [a, legacy] } })
  const updatedAt = f.task(second).updatedAt
  const replace = { type: 'task.bulkUpdate', ids: [first, second], patch: { addLabel: b, replaceLabelInGroup: true } }
  assert.equal(f.view().supportsBulkLabelGroupReplacement, true)
  assert.throws(() => c(replace), /任务版本/)
  assert.throws(() => c({ ...replace, expectedUpdatedAt: { [first]: before.updatedAt, [second]: updatedAt - 1 } }), /任务已变更/)
  assert.deepEqual(f.task(first).labels, [a])
  assert.deepEqual(f.task(second).labels, [a, legacy])
  assert.equal(c({ ...replace, expectedUpdatedAt: { [first]: before.updatedAt, [second]: updatedAt } }).updated, 2)
  assert.deepEqual(f.task(first).labels, [b])
  assert.deepEqual(new Set(f.task(second).labels), new Set([b, legacy]))
  c({ type: 'project.triageSettings', spaceId: f.space, enabled: true })
  const triage = f.create('Triage', { status: 'triage', labels: [a] }), original = f.task(triage)
  assert.throws(() => c({ type: 'task.triage', id: triage, action: 'accept', ifUpdatedAt: original.updatedAt, accept: { labels: [a, b] } }))
  assert.deepEqual(f.task(triage), original)
  c({ type: 'project.label', spaceId: f.space, id: b, name: 'Desktop', groupId: null })
  c({ type: 'task.update', id: first, patch: { labels: [a, b] } })
  assert.deepEqual(new Set(f.task(first).labels), new Set([a, b]))
  assert.throws(() => c({ type: 'project.label', spaceId: f.space, id: b, name: 'Desktop', groupId: group }))
  assert.throws(() => c({ type: 'project.labelDelete', spaceId: f.space, id: a }))
})

test('group mode changes validate existing tasks and defaults copy independently', async t => {
  const f = await fixture(t), c = f.command
  const group = c({ type: 'project.labelGroup', spaceId: f.space, name: 'Platforms', mode: 'multiple' }).id
  const a = c({ type: 'project.label', spaceId: f.space, name: 'A', groupId: group }).id
  const b = c({ type: 'project.label', spaceId: f.space, name: 'B', groupId: group }).id
  const task = f.create('Both', { labels: [a, b] })
  assert.throws(() => c({ type: 'project.labelGroup', spaceId: f.space, id: group, name: 'Platforms', mode: 'single' }))
  assert.equal(f.config().labelGroups.find(item => item.id === group).mode, 'multiple')
  c({ type: 'task.update', id: task, patch: { labels: [a] } })
  c({ type: 'project.labelGroup', spaceId: f.space, id: group, name: 'Platforms', mode: 'single' })
  const copy = c({ type: 'space.create', name: 'Copy', key: 'COPY', description: '', visibility: 'private', copyFrom: f.space }).id
  assert.equal(f.config(copy).labelGroups.find(item => item.id === group).mode, 'single')
  c({ type: 'project.labelGroup', spaceId: copy, id: group, name: 'Copy only', mode: 'multiple' })
  assert.equal(f.config().labelGroups.find(item => item.id === group).name, 'Platforms')
  const restored = new TeamStore(f.file).snapshot(f.owner.token, f.org)
  assert.equal(restored.project.configs.find(item => item.spaceId === copy).labelGroups.find(item => item.id === group).name, 'Copy only')
})

test('organization label groups and relations inherit into new spaces without shared mutation', async t => {
  const f = await fixture(t), c = f.command
  const defaults = command => c({ type: 'organization.taskDefaults', command: { spaceId: f.space, ...command } })
  const group = defaults({ type: 'project.labelGroup', name: 'Category', mode: 'single' }).id
  const label = defaults({ type: 'project.label', name: 'Backend', groupId: group, color: '#123456' }).id
  const relation = defaults({ type: 'project.relation', name: 'Validates', outgoingName: 'validates', inverseName: 'validated by', symmetric: false }).id
  const first = c({ type: 'space.create', name: 'Inherited', key: 'INHR', description: '', visibility: 'private' }).id
  const second = c({ type: 'space.create', name: 'Second', key: 'SCND', description: '', visibility: 'private' }).id
  assert.equal(f.config(first).labels.find(item => item.id === label).groupId, group)
  assert.equal(f.config(second).relationTypes.find(item => item.id === relation).inverseName, 'validated by')
  c({ type: 'project.label', spaceId: first, id: label, name: 'Changed', groupId: null })
  assert.equal(f.config(second).labels.find(item => item.id === label).name, 'Backend')
  assert.equal(f.view().organizationTaskDefaults.labels.find(item => item.id === label).groupId, group)
  assert.throws(() => defaults({ type: 'project.labelGroupDelete', id: group }))
  assert.throws(() => c({ type: 'project.labelGroupDelete', spaceId: second, id: group }))
  c({ type: 'project.labelDelete', spaceId: second, id: label })
  c({ type: 'project.labelGroupDelete', spaceId: second, id: group })
  assert.ok(f.config(first).labelGroups.some(item => item.id === group))
})


test('label usage timestamps reflect additions only and do not copy to a new space', async t => {
  const f = await fixture(t), c = f.command
  const group = c({ type: 'project.labelGroup', spaceId: f.space, name: 'Usage', mode: 'multiple', color: '#abcdef' }).id
  const label = c({ type: 'project.label', spaceId: f.space, name: 'Measured', groupId: group }).id
  const get = () => f.config().labels.find(item => item.id === label)
  assert.equal(f.config().labelGroups.find(item => item.id === group).color, '#abcdef')
  assert.ok(get().createdAt); assert.equal(get().lastAppliedAt, undefined)
  const originalNow = Date.now, now = originalNow()
  try {
    Date.now = () => now + 1000
    const id = f.create('Usage task', { labels: [label] })
    assert.equal(get().lastAppliedAt, now + 1000)
    Date.now = () => now + 2000
    c({ type: 'task.update', id, patch: { labels: [label] } })
    assert.equal(get().lastAppliedAt, now + 1000)
    c({ type: 'task.update', id, patch: { labels: [] } })
    assert.equal(get().lastAppliedAt, now + 1000)
    c({ type: 'task.update', id, patch: { labels: [label] } })
    assert.equal(get().lastAppliedAt, now + 2000)
    const copy = c({ type: 'space.create', name: 'Usage copy', key: 'USAG', description: '', visibility: 'private', copyFrom: f.space }).id
    assert.equal(f.config(copy).labels.find(item => item.id === label).lastAppliedAt, undefined)
  } finally { Date.now = originalNow }
})

test('cross-space move rejects conflicting destination label groups without changing the task', async t => {
  const f = await fixture(t), c = f.command
  const a = c({ type: 'project.label', spaceId: f.space, name: 'First' }).id
  const b = c({ type: 'project.label', spaceId: f.space, name: 'Second' }).id
  const id = f.create('Moving', { labels: [a, b] })
  const target = c({ type: 'space.create', name: 'Destination', key: 'DEST', description: '', visibility: 'private', copyFrom: f.space }).id
  const group = c({ type: 'project.labelGroup', spaceId: target, name: 'Single', mode: 'single' }).id
  c({ type: 'project.label', spaceId: target, id: a, name: 'First', groupId: group })
  c({ type: 'project.label', spaceId: target, id: b, name: 'Second', groupId: group })
  const before = f.task(id)
  assert.throws(() => c({ type: 'task.moveSpace', id, spaceId: target, ifUpdatedAt: before.updatedAt }))
  assert.deepEqual(f.task(id), before)
})

test('organization sharing installs catalogs into existing spaces and detaches without deleting references', async t => {
 const f = await fixture(t), c = f.command, defaults = command => c({ type: 'organization.taskDefaults', command })
 assert.equal(f.view().supportsTaskCatalogSharing, true)
 const group = defaults({ type: 'project.labelGroup', spaceId: f.org, name: 'Area', mode: 'single', syncExisting: true }).id
 const label = defaults({ type: 'project.label', spaceId: f.org, name: 'Client', groupId: group, syncExisting: true }).id
 const relation = defaults({ type: 'project.relation', spaceId: f.org, name: 'Verifies', inverseName: 'Verified by', syncExisting: true }).id
 assert.equal(f.config().labels.find(x => x.id === label).shared, true)
 const a = f.create('A', { labels: [label] }), b = f.create('B')
 c({ type: 'task.relate', id: a, taskId: b, relationType: relation })
 assert.throws(() => c({ type: 'project.label', spaceId: f.space, id: label, name: 'Local' }))
 assert.throws(() => defaults({ type: 'project.labelGroup', spaceId: f.org, id: group, name: 'Area', mode: 'single', syncExisting: false }))
 defaults({ type: 'project.label', spaceId: f.org, id: label, name: 'Client', groupId: group, syncExisting: false })
 defaults({ type: 'project.labelGroup', spaceId: f.org, id: group, name: 'Area', mode: 'single', syncExisting: false })
 defaults({ type: 'project.relationDelete', spaceId: f.org, id: relation })
 assert.equal(f.config().labels.find(x => x.id === label).shared, false)
 assert.ok(f.task(a).labels.includes(label)); assert.ok(f.task(a).relations.some(x => x.typeId === relation))
 assert.equal(f.config().relationTypes.find(x => x.id === relation).shared, false)
})

test('sharing refuses edited inherited definitions atomically', async t => {
 const f = await fixture(t), c = f.command, defaults = command => c({ type: 'organization.taskDefaults', command })
 const id = defaults({ type: 'project.label', spaceId: f.org, name: 'Original' }).id
 const second = c({ type: 'space.create', name: 'Second', key: 'SECOND', description: '', visibility: 'private' }).id
 c({ type: 'project.label', spaceId: second, id, name: 'Changed locally' })
 assert.throws(() => defaults({ type: 'project.label', spaceId: f.org, id, name: 'Original', syncExisting: true }))
 assert.equal(f.view().organizationTaskDefaults.labels.find(x => x.id === id).shared, undefined)
 assert.equal(f.config(second).labels.find(x => x.id === id).name, 'Changed locally')
 assert.equal(f.config()?.labels.some(x => x.id === id) ?? false, false)
})


test('shared group mode validates existing tasks and saved views protect catalog references', async t => {
 const f = await fixture(t), c = f.command, defaults = command => c({ type: 'organization.taskDefaults', command })
 const group = defaults({ type: 'project.labelGroup', spaceId: f.org, name: 'Choices', mode: 'multiple', syncExisting: true }).id
 const a = c({ type: 'project.label', spaceId: f.space, name: 'A', groupId: group }).id
 const b = c({ type: 'project.label', spaceId: f.space, name: 'B', groupId: group }).id
 f.create('Existing', { labels: [a, b] })
 assert.throws(() => defaults({ type: 'project.labelGroup', spaceId: f.org, id: group, name: 'Choices', mode: 'single' }))
 assert.equal(f.config().labelGroups.find(item => item.id === group).mode, 'multiple')
 const unused = c({ type: 'project.label', spaceId: f.space, name: 'Filter' }).id
 c({ type: 'taskView.save', spaceId: f.space, name: 'Filtered', filters: { labelId: unused }, layout: 'list', collapsedStatuses: [] })
 assert.throws(() => c({ type: 'project.labelDelete', spaceId: f.space, id: unused }))
})

test('shared metadata changes ignore unrelated legacy conflicts and clear removed optional fields', async () => {
 const { syncSharedCatalog } = await import('../out/team-server/team/project.js')
 const { emptyProject, defaultProjectConfig } = await import('../out/team-server/shared/project.js')
 const project = emptyProject(), config = defaultProjectConfig('space')
 const oldGroup = { id: 'target', name: 'Old', mode: 'single', description: 'old', shared: true }
 config.labelGroups = [oldGroup, { id: 'unrelated', name: 'Legacy', mode: 'single' }]
 config.labels = [{ id: 'a', name: 'A', groupId: 'unrelated' }, { id: 'b', name: 'B', groupId: 'unrelated' }]
 project.configs.push(config); project.tasks.push({ id: 'old', spaceId: 'space', labels: ['a', 'b'], archived: true })
 assert.doesNotThrow(() => syncSharedCatalog(project, [{ id: 'space' }], 'labelGroups', oldGroup, { id: 'target', name: 'New', mode: 'single', shared: true }))
 assert.equal(config.labelGroups[0].name, 'New'); assert.equal(Object.hasOwn(config.labelGroups[0], 'description'), false)
})
