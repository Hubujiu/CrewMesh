import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { TeamStore } = await vite.ssrLoadModule('/test/fixtures/source-team-store.mjs')
const { defaultProjectConfig, defaultTaskType, isSpaceModuleEnabled } = await vite.ssrLoadModule('/src/shared/project.ts')

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-space-setup-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'state.json')
  let store = new TeamStore(file)
  const register = name => store.authenticate({
    type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password',
  })
  const owner = await register('Owner')
  const member = await register('Member')
  const guest = await register('Guest')
  const outsider = await register('Outsider')
  const organizationId = store.snapshot(owner.token, null).organizationId
  const command = (input, user = owner) => store.command(user.token, organizationId, input)
  const view = (user = owner) => store.snapshot(user.token, organizationId)
  const source = command({ type: 'space.create', name: 'Source', key: 'SRC', description: '', visibility: 'private' }).id
  for (const user of [member, guest, outsider]) {
    const invitation = command({
      type: 'organization.invite', email: user.account.email, role: 'member', spaces: user === outsider ? [] : [source],
    })
    command({ type: 'organization.join', code: invitation.code }, user)
  }
  command({ type: 'space.member', id: source, accountId: guest.account.id, role: 'guest' })
  return { get store() { return store }, reopen() { store = new TeamStore(file) }, owner, member, guest, outsider, organizationId, source, command, view }
}

test('space access changes are admin-only and do not overwrite concurrent edits', async t => {
  const { command, view, source, member, reopen } = await fixture(t)
  const getSpace = () => view().spaces.find(item => item.id === source)
  const old = getSpace()
  const show = { type: 'space.visibility', id: source, ifVisibility: 'private', visibility: 'public' }
  const edit = { type: 'space.update', id: source, name: 'Updated separately', description: old.description, key: old.key, visibility: 'private', ifVisibility: 'private' }
  assert.equal(view().supportsSpaceVisibilitySettings, true)
  assert.throws(() => command(show, member))
  assert.throws(() => command({ ...edit, ifVisibility: 'invalid' }))
  command(edit)
  command(show)
  assert.throws(() => command({ ...edit, name: 'Stale edit' }))
  reopen()
  command(show)
  assert.equal(getSpace().visibility, 'public')
  assert.equal(getSpace().name, 'Updated separately')
  command({ type: 'space.archive', id: source, archived: true })
  assert.throws(() => command({ ...show, ifVisibility: 'public', visibility: 'private' }))
})

test('copy scopes defaults and applies selected types and module settings', async t => {
  const f = await fixture(t)
  const { command, view, source, member, owner } = f
  const status = command({ type: 'project.status', spaceId: source, name: 'QA review', group: 'doing' }).id
  const memberField = command({ type: 'project.field', spaceId: source, name: 'Other person', kind: 'member', defaultValue: member.account.id }).id
  const ownerField = command({ type: 'project.field', spaceId: source, name: 'Owner', kind: 'member', defaultValue: owner.account.id }).id
  const choice = command({ type: 'project.field', spaceId: source, name: 'Choice', kind: 'select', options: ['A', 'B'] }).id
  const agent = f.store.saveAgent(owner.token, f.organizationId, {
    id: null, spaceId: source, visibility: 'private',
    config: { name: 'Private agent', description: '', avatar: 'code', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' } },
  })
  const crew = command({
    type: 'crew.save', spaceId: source,
    settings: { name: 'Private crew', description: '', instructions: '', leadId: agent, agentIds: [agent], visibility: 'private' },
  }).id
  const agentField = command({ type: 'project.field', spaceId: source, name: 'Agent default', kind: 'member', memberScope: 'agents', defaultValue: `agent:${agent}` }).id
  const crewField = command({ type: 'project.field', spaceId: source, name: 'Crew default', kind: 'member', memberScope: 'crews', defaultValue: `crew:${crew}` }).id
  const fieldIds = [memberField, ownerField, choice, agentField, crewField]
  const type = command({ type: 'project.type', spaceId: source, name: 'QA type', description: 'Preserved', fieldIds, statusIds: [status] }).id
  const date = offset => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10)
  const sourceTask = command({ type: 'task.create', spaceId: source, input: { title: 'Source task', description: '', typeId: type, status } }).id
  const sourceIteration = command({ type: 'iteration.save', spaceId: source, name: 'Source cycle', description: '', startDate: date(14), endDate: date(27) }).id
  command({
    type: 'project.iterationSettings', spaceId: source, enabled: true, durationWeeks: 2,
    automation: { enabled: true, cooldownWeeks: 2, startWeekday: 1, futureCount: 2, activeTasks: true, doingTasks: true, doneTasks: false },
  })
  const sourceConfig = view().project.configs.find(item => item.spaceId === source)
  const sourceAutomation = structuredClone(sourceConfig.iterationAutomation)
  const sourceIterationIds = new Set(view().project.iterations.filter(item => item.spaceId === source).map(item => item.id))
  const request = { type: 'space.create', name: 'Copy', key: 'COPY', description: '', visibility: 'private', copyFrom: source }

  for (const setup of [{ taskTypeIds: [] }, { taskTypeIds: ['missing'] }, { taskTypeIds: [type, type] }, { modules: { views: 'no' } }, { modules: { unknown: true } }, { unknown: true }]) {
    assert.throws(() => command({ ...request, setup }))
  }
  assert.throws(() => command({ ...request, setup: { taskTypeIds: [type] } }, f.guest), /权限/)
  assert.throws(() => command({ ...request, setup: { taskTypeIds: [type] } }, f.outsider), /权限/)

  const copied = command({ ...request, setup: { taskTypeIds: [type], modules: { views: false, epics: false, iterations: false, triage: false } } }).id
  const project = view().project
  const config = project.configs.find(item => item.spaceId === copied)
  const copiedType = config.types.find(item => item.id === type)
  assert.equal(copiedType.enabled, true)
  assert.equal(copiedType.description, 'Preserved')
  assert.deepEqual(copiedType.fieldIds, fieldIds)
  assert.deepEqual(copiedType.statusIds, [status])
  assert.ok(config.types.filter(item => item.id !== type).every(item => item.enabled === false))
  assert.equal(defaultTaskType(config).id, type)
  assert.equal(config.fields.find(item => item.id === memberField).defaultValue, undefined)
  assert.equal(config.fields.find(item => item.id === ownerField).defaultValue, owner.account.id)
  assert.equal(config.fields.find(item => item.id === agentField).defaultValue, undefined)
  assert.equal(config.fields.find(item => item.id === crewField).defaultValue, undefined)
  assert.equal(view().project.configs.find(item => item.spaceId === source).fields.find(item => item.id === memberField).defaultValue, member.account.id)
  assert.deepEqual(config.iterationAutomation, sourceAutomation)
  for (const module of ['views', 'epics', 'iterations', 'triage']) assert.equal(isSpaceModuleEnabled(project, copied, module), false)
  assert.equal(project.tasks.filter(item => item.spaceId === copied).length, 0)
  assert.ok(project.iterations.filter(item => item.spaceId === copied).every(item => !sourceIterationIds.has(item.id)))
  assert.ok(!project.tasks.some(item => item.id === sourceTask && item.spaceId === copied))
  assert.ok(!project.iterations.some(item => item.id === sourceIteration && item.spaceId === copied))

  const created = command({ type: 'task.create', spaceId: copied, input: { title: 'New task', description: '', typeId: type, status } }).id
  assert.equal(view().project.tasks.find(item => item.id === created).fields[memberField], undefined)
  assert.equal(view().project.tasks.find(item => item.id === created).fields[ownerField], owner.account.id)
  assert.throws(() => command({ type: 'taskView.save', spaceId: copied, name: 'Blocked', filters: {}, layout: 'board', collapsedStatuses: [] }), /启用视图/)
  assert.throws(() => command({ type: 'epic.save', spaceId: copied, name: 'Blocked', description: '', status: 'planned', priority: 'none', additionalSpaceIds: [] }), /启用专项/)
  command({ type: 'project.spaceModules', spaceId: copied, modules: { views: true, epics: true, iterations: true } })
  assert.equal(isSpaceModuleEnabled(view().project, copied, 'views'), true)
  assert.equal(isSpaceModuleEnabled(view().project, copied, 'epics'), true)
  assert.deepEqual(view().project.configs.find(item => item.spaceId === copied).iterationAutomation, sourceAutomation)
  assert.ok(command({ type: 'taskView.save', spaceId: copied, name: 'Allowed', filters: {}, layout: 'board', collapsedStatuses: [] }).id)
  assert.ok(command({ type: 'epic.save', spaceId: copied, name: 'Allowed', description: '', status: 'planned', priority: 'none', additionalSpaceIds: [] }).id)
  f.reopen()
  assert.equal(view().spaces.find(item => item.id === copied).visibility, 'private')
  assert.equal(defaultTaskType(view().project.configs.find(item => item.spaceId === copied)).id, type)
})

test('legacy defaults and module permissions are preserved', async t => {
  const f = await fixture(t)
  const { command, view, source, member, guest } = f
  const legacy = command({ type: 'space.create', name: 'Legacy', key: 'LEGACY', description: '', visibility: 'private', copyFrom: source }).id
  assert.equal(isSpaceModuleEnabled(view().project, legacy, 'views'), true)
  assert.equal(isSpaceModuleEnabled(view().project, legacy, 'epics'), true)
  assert.throws(() => command({ type: 'project.spaceModules', spaceId: source, modules: { views: false } }, member))
  assert.throws(() => command({ type: 'project.spaceModules', spaceId: source, modules: { views: false } }, guest))
  for (const modules of [null, [], { views: 'no' }, { other: true }]) {
    assert.throws(() => command({ type: 'project.spaceModules', spaceId: source, modules }))
  }
  assert.equal(isSpaceModuleEnabled(view().project, source, 'views'), true)

  const config = view().project.configs.find(item => item.spaceId === source) ?? defaultProjectConfig(source)
  const allIds = [...config.types].reverse().map(type => type.id)
  const selected = command({ type: 'space.create', name: 'All types', key: 'ALL', description: '', visibility: 'private', copyFrom: source, setup: { taskTypeIds: allIds } }).id
  assert.equal(defaultTaskType(view().project.configs.find(item => item.spaceId === selected)).id, defaultTaskType(config).id)
})

test('turning off views and epics retains existing records for later restoration', async t => {
  const { command, view, source } = await fixture(t)
  const saved = command({ type: 'taskView.save', spaceId: source, name: 'Existing view', filters: {}, layout: 'board', collapsedStatuses: [] }).id
  const epic = command({ type: 'epic.save', spaceId: source, name: 'Existing epic', description: '', status: 'planned', priority: 'none', additionalSpaceIds: [] }).id
  command({ type: 'project.spaceModules', spaceId: source, modules: { views: false, epics: false } })
  assert.ok(view().project.savedViews.some(item => item.id === saved))
  assert.ok(view().project.epics.some(item => item.id === epic))
  assert.throws(() => command({ type: 'taskView.save', spaceId: source, name: 'New', filters: {}, layout: 'board', collapsedStatuses: [] }), /启用视图/)
  assert.throws(() => command({ type: 'epic.save', spaceId: source, name: 'New', description: '', status: 'planned', priority: 'none', additionalSpaceIds: [] }), /启用专项/)
  command({ type: 'project.spaceModules', spaceId: source, modules: { views: true, epics: true } })
  assert.ok(view().project.savedViews.some(item => item.id === saved))
  assert.ok(view().project.epics.some(item => item.id === epic))
})

test('space purpose follows creation, copying, updates and legacy defaults', async t => {
  const f = await fixture(t)
  const { command, view, source } = f
  const lookup = id => view().spaces.find(item => item.id === id)
  assert.equal(lookup(source).purpose, 'general')

  const product = command({ type: 'space.create', name: 'Product', key: 'PROD', description: '', visibility: 'private', template: 'product' }).id
  const design = command({ type: 'space.create', name: 'Design', key: 'DESIGN', description: '', visibility: 'private', purpose: 'design' }).id
  const copied = command({ type: 'space.create', name: 'Copied', key: 'COPY', description: '', visibility: 'private', copyFrom: design }).id
  const overridden = command({ type: 'space.create', name: 'Override', key: 'OVR', description: '', visibility: 'private', copyFrom: design, purpose: 'marketing' }).id
  assert.equal(lookup(product).purpose, 'software')
  assert.equal(lookup(design).purpose, 'design')
  assert.equal(lookup(copied).purpose, 'design')
  assert.equal(lookup(overridden).purpose, 'marketing')

  const configBefore = structuredClone(view().project.configs.find(item => item.spaceId === copied))
  command({ type: 'space.update', id: copied, name: 'Renamed', key: 'COPY', description: '', visibility: 'private' })
  assert.equal(lookup(copied).purpose, 'design')
  command({ type: 'space.update', id: copied, name: 'Renamed', key: 'COPY', description: '', visibility: 'private', purpose: 'software' })
  assert.equal(lookup(copied).purpose, 'software')
  assert.deepEqual(view().project.configs.find(item => item.spaceId === copied), configBefore)
  assert.throws(() => command({ type: 'space.update', id: copied, name: 'Invalid', key: 'COPY', description: '', visibility: 'private', purpose: 'invalid' }))
  assert.equal(lookup(copied).name, 'Renamed')
  assert.throws(() => command({ type: 'space.create', name: 'Invalid', key: 'BAD', description: '', visibility: 'private', purpose: 'invalid' }))
  assert.ok(!view().spaces.some(item => item.key === 'BAD'))
  command({ type: 'space.purpose', id: copied, purpose: 'marketing' })
  assert.equal(lookup(copied).purpose, 'marketing')
  assert.equal(lookup(copied).name, 'Renamed')
  assert.equal(lookup(copied).visibility, 'private')
  assert.throws(() => command({ type: 'space.purpose', id: copied, purpose: 'invalid' }))
  assert.throws(() => command({ type: 'space.purpose', id: source, purpose: 'design' }, f.member))
  assert.throws(() => command({ type: 'space.purpose', id: source, purpose: 'design' }, f.guest))
  f.reopen()
  assert.equal(lookup(copied).purpose, 'marketing')
})
