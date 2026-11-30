import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

test('shared field baseline protects detached space edits and survives source edits and restart', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'field-baseline-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json'); let store = new TeamStore(file)
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member'), org = store.snapshot(owner.token, null).organizationId
  const c = command => store.command(owner.token, org, command), view = () => store.snapshot(owner.token, org), first = view().spaces[0].id
  const invite = c({ type: 'organization.invite', email: member.account.email, role: 'member', spaces: [first] })
  store.command(member.token, org, { type: 'organization.join', code: invite.code })
  const second = c({ type: 'space.create', name: 'Private', key: 'PRIVATE', visibility: 'private', description: '' }).id
  const cmd = (id, values) => c({ type: 'organization.taskDefaults', command: { type: 'project.field', spaceId: org, id, name: 'Choice', kind: 'select', options: ['A', 'B'], optionColors: { A: 'green', B: 'purple' }, ...values } })
  const id = cmd(undefined, { syncExisting: true }).id
  const source = () => view().organizationTaskDefaults.fields.find(field => field.id === id)
  const local = space => view().project.configs.find(config => config.spaceId === space).fields.find(field => field.id === id)
  const original = structuredClone(source())
  cmd(id, { ifRevision: source().revision, syncExisting: false })
  const detachedRevision = local(second).revision
  c({ type: 'project.field', spaceId: second, id, ifRevision: detachedRevision, name: 'Local edit', kind: 'select', options: ['A', 'B'], optionColors: { A: 'green', B: 'purple' } })
  cmd(id, { ifRevision: source().revision, name: 'New organization name', syncExisting: false })
  store = new TeamStore(file)
  const before = structuredClone(view())
  assert.throws(() => cmd(id, { ifRevision: source().revision, name: 'New organization name', syncExisting: true }), /共享字段无法同步/)
  assert.deepEqual(view().organizationTaskDefaults, before.organizationTaskDefaults)
  assert.deepEqual(view().project, before.project)
  c({ type: 'project.field', spaceId: second, id, ifRevision: local(second).revision, name: original.name, kind: original.kind, options: original.options, optionColors: original.optionColors })
  const staleLocal = local(first).revision
  cmd(id, { ifRevision: source().revision, name: 'New organization name', syncExisting: true, options: ['A', 'B', 'C'], optionColors: { A: 'green', B: 'purple', C: 'blue' } })
  for (const space of [first, second]) { assert.equal(local(space).name, 'New organization name'); assert.deepEqual(local(space).options, ['A', 'B', 'C']); assert.equal(local(space).optionColors.C, 'blue') }
  assert.ok(local(first).revision > staleLocal)
  assert.throws(() => c({ type: 'project.field', spaceId: first, id, ifRevision: staleLocal, name: 'Old', kind: 'select', options: ['A', 'B'] }), /字段已变更/)
  assert.ok(!JSON.stringify(store.snapshot(member.token, org)).includes('fieldSyncBaselines'))
  const revision = source().revision
  cmd(id, { ifRevision: revision, name: 'Fresh', syncExisting: true, options: ['A', 'B', 'C'], optionColors: { A: 'green', B: 'purple', C: 'blue' } })
  assert.throws(() => cmd(id, { ifRevision: revision, name: 'Stale', syncExisting: true, options: ['A', 'B', 'C'], optionColors: { A: 'green', B: 'purple', C: 'blue' } }), /字段已变更/)
  assert.equal(source().name, 'Fresh')
  const stable = source().revision
  cmd(id, { ifRevision: stable, name: 'Fresh', syncExisting: true, options: ['A', 'B', 'C'], optionColors: { A: 'green', B: 'purple', C: 'blue' } })
  assert.equal(source().revision, stable)
  assert.throws(() => cmd('missing', { ifRevision: 0, syncExisting: true }), /字段已变更/)
})

test('legacy missing baselines compare against the old organization definition safely', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'field-legacy-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json'); let store = new TeamStore(file)
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const org = store.snapshot(owner.token, null).organizationId, c = command => store.command(owner.token, org, command)
  const id = c({ type: 'organization.taskDefaults', command: { type: 'project.field', spaceId: org, name: 'Text', kind: 'text', syncExisting: true } }).id
  const data = JSON.parse(readFileSync(file, 'utf8')); delete data.fieldSyncBaselines; writeFileSync(file, JSON.stringify(data)); store = new TeamStore(file)
  c({ type: 'organization.taskDefaults', command: { type: 'project.field', spaceId: org, id, name: 'Updated', kind: 'text', syncExisting: true } })
  assert.equal(store.snapshot(owner.token, org).organizationTaskDefaults.fields.find(field => field.id === id).name, 'Updated')
})

test('copying a shared contextual member default records the safe local baseline', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'field-copy-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json'), store = new TeamStore(file)
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const org = store.snapshot(owner.token, null).organizationId, c = command => store.command(owner.token, org, command), view = () => store.snapshot(owner.token, org)
  const space = view().spaces[0].id
  const agent = store.saveAgent(owner.token, org, { id: null, spaceId: space, visibility: 'private', config: { name: 'Private', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' } } })
  const id = c({ type: 'organization.taskDefaults', command: { type: 'project.field', spaceId: org, name: 'Reviewer', kind: 'member', memberScope: 'agents', defaultValue: `agent:${agent}`, syncExisting: true } }).id
  const baselines = JSON.parse(readFileSync(file, 'utf8')).fieldSyncBaselines
  assert.ok(baselines.every(item => /^[a-f0-9]{64}$/.test(item.definition)))
  assert.ok(!JSON.stringify(baselines).includes(agent))
  const copy = c({ type: 'space.create', name: 'Copy', key: 'COPY', visibility: 'private', description: '', copyFrom: space }).id
  assert.equal(view().project.configs.find(config => config.spaceId === copy).fields.find(field => field.id === id).defaultValue, undefined)
  const field = view().organizationTaskDefaults.fields.find(field => field.id === id)
  c({ type: 'organization.taskDefaults', command: { type: 'project.field', spaceId: org, id, ifRevision: field.revision, name: 'Reviewer updated', kind: 'member', memberScope: 'agents', defaultValue: `agent:${agent}`, syncExisting: true } })
  assert.equal(view().project.configs.find(config => config.spaceId === copy).fields.find(field => field.id === id).name, 'Reviewer updated')
})

test('organization synchronization checks private spaces without revealing them', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'field-private-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json'); let store = new TeamStore(file)
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member'), org = store.snapshot(owner.token, null).organizationId
  const c = command => store.command(owner.token, org, command)
  const invite = c({ type: 'organization.invite', email: member.account.email, role: 'member', spaces: [] })
  store.command(member.token, org, { type: 'organization.join', code: invite.code })
  const privateSpace = store.command(member.token, org, { type: 'space.create', name: 'Private secret', key: 'SECRET', visibility: 'private', description: '' }).id
  const id = c({ type: 'organization.taskDefaults', command: { type: 'project.field', spaceId: org, name: 'Shared', kind: 'text', syncExisting: true } }).id
  assert.equal(store.snapshot(owner.token, org).spaces.find(space => space.id === privateSpace).role, undefined)
  assert.ok(!store.snapshot(owner.token, org).project.configs.some(config => config.spaceId === privateSpace))
  c({ type: 'organization.taskDefaults', command: { type: 'project.field', spaceId: org, id, name: 'Renamed', kind: 'text', syncExisting: true } })
  assert.equal(store.snapshot(member.token, org).project.configs.find(config => config.spaceId === privateSpace).fields.find(field => field.id === id).name, 'Renamed')
  c({ type: 'organization.taskDefaults', command: { type: 'project.field', spaceId: org, id, name: 'Renamed', kind: 'text', syncExisting: false } })
  store.command(member.token, org, { type: 'project.field', spaceId: privateSpace, id, name: 'Independent', kind: 'text' })
  const data = JSON.parse(readFileSync(file, 'utf8')); delete data.fieldSyncBaselines; writeFileSync(file, JSON.stringify(data)); store = new TeamStore(file)
  assert.throws(() => c({ type: 'organization.taskDefaults', command: { type: 'project.field', spaceId: org, id, name: 'Renamed', kind: 'text', syncExisting: true } }), error => /共享字段无法同步/.test(error.message) && !error.message.includes('Private secret'))
  assert.equal(store.snapshot(member.token, org).project.configs.find(config => config.spaceId === privateSpace).fields.find(field => field.id === id).name, 'Independent')
})
