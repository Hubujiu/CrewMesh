import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { redactFieldDefaults, applyProject, syncExistingSharedField } = await vite.ssrLoadModule('/src/team/project.ts')
const { TeamStore } = await vite.ssrLoadModule('/test/fixtures/source-team-store.mjs')
const { emptyProject, defaultProjectConfig } = await vite.ssrLoadModule('/src/shared/project.ts')

test('member defaults are projected only for viewers who can access the object', () => {
  const config = { fields: [
    { id: 'a', name: 'Agent', kind: 'member', defaultValue: 'agent:private' },
    { id: 'b', name: 'Text', kind: 'text', defaultValue: 'public' },
  ] }
  const denied = redactFieldDefaults(config, { spaces: [], canSeeOrganizationFieldDefault: () => false })
  assert.equal(denied.fields[0].defaultValue, undefined)
  assert.equal(denied.fields[1].defaultValue, 'public')
  assert.equal(config.fields[0].defaultValue, 'agent:private')
  assert.equal(redactFieldDefaults(config, { spaces: [], canSeeOrganizationFieldDefault: () => true }).fields[0].defaultValue, 'agent:private')
})

test('organization defaults are preserved while hidden, cleared explicitly, and skipped where unavailable', () => {
  const project = emptyProject()
  project.configs.push(defaultProjectConfig('org'))
  const orgScope = { actorId: 'owner', actorName: 'Owner', organizationDefaults: true,
    spaces: [{ id: 'org', key: 'ORG', role: 'admin', archived: false, memberIds: [] }],
    usableAgent: () => false, canSeeAgent: () => false, canSeeOrganizationFieldDefault: value => value === 'agent:private' }
  const cmd = command => applyProject(project, orgScope, command)
  const id = cmd({ type: 'project.field', spaceId: 'org', name: 'Responsible', kind: 'member', memberScope: 'agents', defaultValue: 'agent:private', syncExisting: true }).id
  const field = project.configs[0].fields.find(item => item.id === id)
  assert.equal(field.createdBy, 'owner'); assert.equal(typeof field.createdAt, 'number')
  orgScope.canSeeOrganizationFieldDefault = () => false
  cmd({ type: 'project.field', spaceId: 'org', id, name: 'Renamed', kind: 'member', memberScope: 'agents' })
  assert.equal(field.defaultValue, 'agent:private')
  assert.throws(() => cmd({ type: 'project.field', spaceId: 'org', id, name: 'Renamed', kind: 'member', memberScope: 'members' }))
  cmd({ type: 'project.field', spaceId: 'org', id, name: 'Renamed', kind: 'member', memberScope: 'all' })
  assert.equal(field.memberScope, 'all')
  assert.equal(field.defaultValue, 'agent:private')
  assert.equal(redactFieldDefaults(project.configs[0], orgScope).fields.find(item => item.id === id).defaultValue, undefined)
  assert.throws(() => cmd({ type: 'project.field', spaceId: 'org', id, name: 'Renamed', kind: 'member', memberScope: 'agents' }), /不可见/)
  const spaceScope = { actorId: 'owner', actorName: 'Owner', spaces: [{ id: 'space', key: 'S', role: 'admin', archived: false, memberIds: ['owner'] }], usableAgent: () => false, canSeeAgent: () => false, canSeeOrganizationFieldDefault: () => false }
  const local = emptyProject(), config = defaultProjectConfig('space'); config.fields.push(structuredClone(field)); config.types.find(item => item.id === 'task').fieldIds.push(id); local.configs.push(config)
  assert.doesNotThrow(() => syncExistingSharedField(local, field, spaceScope.spaces, spaceScope, field))
  const taskId = applyProject(local, spaceScope, { type: 'task.create', spaceId: 'space', input: { title: 'Safe', description: '' } }).id
  assert.equal(local.tasks.find(task => task.id === taskId).fields[id], undefined)
  assert.throws(() => applyProject(local, spaceScope, { type: 'task.create', spaceId: 'space', input: { title: 'Denied', fields: { [id]: 'agent:private' } } }))
  cmd({ type: 'project.field', spaceId: 'org', id, name: 'Renamed', kind: 'member', memberScope: 'agents', clearDefaultValue: true })
  assert.equal(field.defaultValue, undefined)
})

test('team snapshots hide private agent defaults from unauthorized members', async t => {
 const dir = mkdtempSync(join(tmpdir(), 'crewmesh-field-library-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
 const store = new TeamStore(join(dir, 'state.json'))
 const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
 const owner = await register('Owner'), member = await register('Member'), org = store.snapshot(owner.token, null).organizationId
 const command = (user, input) => store.command(user.token, org, input)
 const view = user => store.snapshot(user.token, org)
 const space = view(owner).spaces[0].id
 const { code } = command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [space] })
 command(member, { type: 'organization.join', code })
 const agent = store.saveAgent(owner.token, org, { id: null, spaceId: space, visibility: 'private', config: { name: 'Secret', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only', modelId: 'test-model' } } })
 const field = command(owner, { type: 'organization.taskDefaults', command: { type: 'project.field', spaceId: org, name: 'Reviewer', kind: 'member', memberScope: 'agents', defaultValue: `agent:${agent}`, syncExisting: true } }).id
 assert.equal(view(owner).organizationTaskDefaults.fields.find(item => item.id === field).defaultValue, `agent:${agent}`)
 assert.equal(view(member).organizationTaskDefaults.fields.find(item => item.id === field).defaultValue, undefined)
 assert.equal(view(member).project.configs.find(item => item.spaceId === space).fields.find(item => item.id === field).defaultValue, undefined)
})


test('contextual defaults are hidden in unrelated spaces and departed local defaults do not block creation', () => {
 const project = emptyProject(), config = defaultProjectConfig('space')
 const field = { id: 'review', name: 'Review', kind: 'member', memberScope: 'agents', defaultValue: 'agent:elsewhere', contextualDefault: true }
 const departed = { id: 'member', name: 'Member', kind: 'member', memberScope: 'members', defaultValue: 'former' }
 config.fields.push(field, departed); config.types.find(type => type.id === 'task').fieldIds.push(field.id, departed.id); project.configs.push(config)
 const scope = { actorId: 'owner', actorName: 'Owner', spaces: [{ id: 'space', key: 'S', role: 'admin', archived: false, memberIds: ['owner'] }], usableAgent: () => false, canSeeAgent: () => false, canSeeOrganizationFieldDefault: () => true }
 const shown = redactFieldDefaults(config, scope)
 assert.equal(shown.fields.find(item => item.id === 'review').defaultValue, undefined)
 assert.equal(shown.fields.find(item => item.id === 'review').hasHiddenDefault, true)
 assert.equal(config.fields[0].defaultValue, 'agent:elsewhere')
 const taskId = applyProject(project, scope, { type: 'task.create', spaceId: 'space', input: { title: 'Safe', description: '' } }).id
 assert.deepEqual(project.tasks.find(task => task.id === taskId).fields, {})
 assert.throws(() => applyProject(project, scope, { type: 'task.create', spaceId: 'space', input: { title: 'No', description: '', fields: { member: 'former' } } }))
})
test('metadata updates do not revalidate historical private members while structural changes do', () => {
 const project = emptyProject(), config = defaultProjectConfig('space')
 const field = { id: 'review', name: 'Review', kind: 'member', memberScope: 'agents', shared: true }
 config.fields.push(field); project.configs.push(config)
 project.tasks.push({ id: 'task', spaceId: 'space', fields: { review: 'agent:hidden' } })
 const scope = { actorId: 'owner', actorName: 'Owner', spaces: [{ id: 'space', key: 'S', role: 'admin', archived: false, memberIds: ['owner'] }], usableAgent: () => false, canSeeAgent: () => false, canSeeOrganizationFieldDefault: () => false }
 assert.doesNotThrow(() => syncExistingSharedField(project, { ...field, name: 'Renamed' }, scope.spaces, scope, field))
 assert.throws(() => syncExistingSharedField(project, { ...field, kind: 'number' }, scope.spaces, scope, { ...field, name: 'Renamed' }))
})

