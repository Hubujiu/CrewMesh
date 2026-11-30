import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { TeamStore } from './fixtures/team-store.mjs'
import { iterationAutomationOptions } from '../out/team-server/shared/project.js'

const automaticSetup = () => ({ taskTypeIds: ['task'], modules: { iterations: true }, iterationMode: 'automatic' })
const registration = (name, email) => ({ type: 'register', name, email, password: 'temporary-test-password' })

function temporaryStore(t, prefix) {
  const directory = mkdtempSync(join(tmpdir(), prefix))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const stateFile = join(directory, 'state.json')
  return { stateFile, store: new TeamStore(stateFile) }
}

test('space creation commits automatic schedule and idempotency together across restart', async t => {
  const fixture = temporaryStore(t, 'crewmesh-space-mode-')
  let { store } = fixture
  const owner = await store.authenticate(registration('Owner', 'owner@example.test'))
  const organizationId = store.snapshot(owner.token, null).organizationId
  const create = { type: 'space.create', name: 'Automatic', key: 'AUTO', description: '', visibility: 'private',
    purpose: 'data-science', setup: automaticSetup(), requestId: randomUUID() }
  const spaceId = store.command(owner.token, organizationId, create).id

  const persisted = JSON.parse(readFileSync(fixture.stateFile, 'utf8'))
  const config = persisted.project.configs.find(item => item.spaceId === spaceId)
  const cycles = persisted.project.iterations.filter(item => item.spaceId === spaceId)
  assert.equal(config.iterationDurationWeeks, 2)
  assert.deepEqual({ ...config.iterationAutomation, anchorDate: 'ignored' }, {
    anchorDate: 'ignored', cooldownWeeks: 0, startWeekday: 1, futureCount: 2,
    activeTasks: false, doingTasks: false, doneTasks: false,
  })
  assert.equal(cycles.length, 3)
  assert.ok(cycles.every(item => item.automatic))
  assert.equal(store.command(owner.token, organizationId, create).id, spaceId)
  assert.throws(() => store.command(owner.token, organizationId, { ...create, purpose: 'finance' }), /请求编号/)

  store = new TeamStore(fixture.stateFile)
  assert.equal(store.command(owner.token, organizationId, create).id, spaceId)
  const restored = store.snapshot(owner.token, organizationId)
  assert.equal(restored.spaces.filter(item => item.id === spaceId).length, 1)
  assert.equal(restored.spaces.find(item => item.id === spaceId).purpose, 'data-science')
  assert.equal(restored.project.iterations.filter(item => item.spaceId === spaceId).length, 3)

  const manualId = store.command(owner.token, organizationId, {
    type: 'space.create', name: 'Copy manual', key: 'MAN', description: '', visibility: 'private', copyFrom: spaceId,
    setup: { modules: { iterations: true }, iterationMode: 'manual' },
  }).id
  const manualView = store.snapshot(owner.token, organizationId)
  assert.equal(manualView.project.configs.find(item => item.spaceId === manualId).iterationAutomation, undefined)
  assert.equal(manualView.project.iterations.filter(item => item.spaceId === manualId).length, 0)
  const copyId = store.command(owner.token, organizationId, {
    type: 'space.create', name: 'Copy auto', key: 'CPY', description: '', visibility: 'private', copyFrom: spaceId, setup: automaticSetup(),
  }).id
  assert.equal(store.snapshot(owner.token, organizationId).project.iterations.filter(item => item.spaceId === copyId).length, 3)
})

test('invalid mode/module and guests leave no partial state; legacy requests and purpose catalog remain compatible', async t => {
  const { store, stateFile } = temporaryStore(t, 'crewmesh-space-validation-')
  const owner = await store.authenticate(registration('Owner', 'owner@example.test'))
  const guest = await store.authenticate(registration('Guest', 'guest@example.test'))
  const organizationId = store.snapshot(owner.token, null).organizationId
  const before = readFileSync(stateFile, 'utf8')
  const base = { type: 'space.create', name: 'Invalid', key: 'BAD', description: '', visibility: 'private' }
  assert.throws(() => store.command(owner.token, organizationId, { ...base, setup: { modules: { iterations: false }, iterationMode: 'automatic' } }))
  assert.equal(readFileSync(stateFile, 'utf8'), before)
  assert.throws(() => store.command(owner.token, organizationId, { ...base, setup: { iterationMode: 'unexpected' } }))
  assert.equal(readFileSync(stateFile, 'utf8'), before)

  const invite = store.command(owner.token, organizationId, { type: 'organization.invite', role: 'guest', email: guest.account.email, spaces: [] })
  store.command(guest.token, organizationId, { type: 'organization.join', code: invite.code })
  assert.throws(() => store.command(guest.token, organizationId, { ...base, setup: automaticSetup() }))
  const legacyId = store.command(owner.token, organizationId, { ...base, key: 'OLD', name: 'Legacy' }).id
  assert.ok(legacyId)
  const view = store.snapshot(owner.token, organizationId)
  assert.equal(view.supportsSpaceCreateIterationMode, true)
  assert.equal(view.supportsSpacePurposeCatalog, true)
  const purposes = ['general', 'software', 'design', 'marketing', 'product', 'project-management', 'operations',
    'it-support', 'human-resources', 'customer-service', 'legal', 'finance', 'sales', 'data-science']
  for (const [index, purpose] of purposes.entries()) {
    const id = store.command(owner.token, organizationId, { ...base, name: purpose, key: `P${index}`, purpose }).id
    assert.equal(store.snapshot(owner.token, organizationId).spaces.find(item => item.id === id).purpose, purpose)
  }
})

test('copy preserves omitted mode; receipt is actor scoped and respects current access', async t => {
  const { store } = temporaryStore(t, 'crewmesh-space-copy-')
  const owner = await store.authenticate(registration('Owner', 'owner@example.test'))
  const member = await store.authenticate(registration('Member', 'member@example.test'))
  const organizationId = store.snapshot(owner.token, null).organizationId
  const invite = store.command(owner.token, organizationId, { type: 'organization.invite', role: 'member', email: member.account.email, spaces: [] })
  store.command(member.token, organizationId, { type: 'organization.join', code: invite.code })
  const requestId = randomUUID()
  const original = { type: 'space.create', name: 'Original', key: 'ORG', description: '', visibility: 'private', setup: automaticSetup(), requestId }
  const spaceId = store.command(owner.token, organizationId, original).id
  const copy = {
    type: 'space.create', name: 'Old copy', key: 'CPY', description: '', visibility: 'private', copyFrom: spaceId, requestId: randomUUID(),
  }
  const copyId = store.command(owner.token, organizationId, copy).id
  const view = store.snapshot(owner.token, organizationId)
  assert.deepEqual(view.project.configs.find(item => item.spaceId === copyId).iterationAutomation,
    view.project.configs.find(item => item.spaceId === spaceId).iterationAutomation)
  assert.throws(() => store.command(member.token, organizationId, {
    type: 'space.create', name: 'Forbidden copy', key: 'NOC', description: '', visibility: 'private', copyFrom: spaceId,
  }))
  store.command(owner.token, organizationId, { type: 'space.archive', id: spaceId, archived: true })
  const retry = { ...copy, name: 'New copy', key: 'RETRY', requestId: randomUUID() }
  assert.throws(() => store.command(owner.token, organizationId, retry), /来源空间已不可用/)
  assert.equal(store.command(owner.token, organizationId, copy).id, copyId)
  assert.ok(!store.snapshot(owner.token, organizationId).spaces.some(space => space.key === retry.key))
  store.command(owner.token, organizationId, { type: 'space.archive', id: spaceId, archived: false })
  assert.notEqual(store.command(owner.token, organizationId, retry).id, copyId)
  const memberSpaceId = store.command(member.token, organizationId, { ...original, name: 'Member space', key: 'MEM' }).id
  assert.notEqual(memberSpaceId, spaceId)
  store.command(owner.token, organizationId, { type: 'space.member', id: spaceId, accountId: member.account.id, role: 'admin' })
  store.command(member.token, organizationId, { type: 'space.member', id: spaceId, accountId: owner.account.id, role: null })
  assert.throws(() => store.command(owner.token, organizationId, original))
})


test('copied and paused automatic iteration settings retain cadence without sharing anchors or replaying paused work', async t => {
  const fixture = temporaryStore(t, 'crewmesh-copy-cadence-')
  let store = fixture.store
  const owner = await store.authenticate(registration('Owner', 'owner@example.test'))
  const org = store.snapshot(owner.token, null).organizationId
  const command = input => store.command(owner.token, org, input)
  const readState = () => JSON.parse(readFileSync(fixture.stateFile, 'utf8'))
  const sourceId = command({ type: 'space.create', name: 'Source', key: 'SRC', description: '', visibility: 'private', setup: automaticSetup() }).id
  const options = { cooldownWeeks: 2, startWeekday: 3, futureCount: 4, activeTasks: true, doingTasks: true, doneTasks: false }
  command({ type: 'project.iterationSettings', spaceId: sourceId, enabled: true, durationWeeks: 3, automation: { enabled: true, ...options } })

  // Make the source's established anchor distinct from a freshly copied schedule.
  const persisted = readState()
  const sourceConfig = persisted.project.configs.find(item => item.spaceId === sourceId)
  const originalAnchor = sourceConfig.iterationAutomation.anchorDate
  sourceConfig.iterationAutomation.anchorDate = new Date(Date.parse(`${originalAnchor}T00:00:00Z`) - 35 * 86400000).toISOString().slice(0, 10)
  writeFileSync(fixture.stateFile, JSON.stringify(persisted))
  store = new TeamStore(fixture.stateFile)
  const original = readState().project.configs.find(item => item.spaceId === sourceId)
  const establishedAnchor = original.iterationAutomation.anchorDate

  const autoCopyId = command({ type: 'space.create', name: 'Automatic copy', key: 'AUTOCP', description: '', visibility: 'private', copyFrom: sourceId,
    setup: { modules: { iterations: true }, iterationMode: 'automatic' } }).id
  const manualCopyId = command({ type: 'space.create', name: 'Manual copy', key: 'MANCP', description: '', visibility: 'private', copyFrom: sourceId,
    setup: { modules: { iterations: true }, iterationMode: 'manual' } }).id
  let state = readState()
  const autoCopy = state.project.configs.find(item => item.spaceId === autoCopyId)
  const manualCopy = state.project.configs.find(item => item.spaceId === manualCopyId)
  assert.equal(autoCopy.iterationDurationWeeks, 3)
  assert.deepEqual(iterationAutomationOptions(autoCopy), options)
  assert.notEqual(autoCopy.iterationAutomation.anchorDate, establishedAnchor)
  assert.equal(manualCopy.iterationDurationWeeks, 3)
  assert.equal(manualCopy.iterationAutomation, undefined)
  assert.ok(manualCopy.savedIterationAutomation)
  assert.deepEqual(iterationAutomationOptions(manualCopy), options)
  assert.equal(state.project.iterations.filter(item => item.spaceId === manualCopyId).length, 0)
  const copiedCycles = state.project.iterations.filter(item => item.spaceId === autoCopyId)
  assert.ok(copiedCycles.length > 0)
  assert.equal(Math.min(...copiedCycles.map(item => item.sequence)), 1)
  assert.equal(new Set(copiedCycles.map(item => item.sequence)).size, copiedCycles.length)

  const originalIds = state.project.iterations.filter(item => item.spaceId === sourceId).map(item => item.id)
  command({ type: 'project.iterationSettings', spaceId: sourceId, enabled: true, durationWeeks: 3, automation: { enabled: false, ...options } })
  state = readState()
  assert.equal(state.project.configs.find(item => item.spaceId === sourceId).iterationAutomation, undefined)
  const dormant = state.project.configs.find(item => item.spaceId === sourceId).savedIterationAutomation
  assert.equal(dormant.anchorDate, establishedAnchor)
  const pausedBefore = structuredClone(state.project.iterations.filter(item => item.spaceId === sourceId))
  store.maintainAutomaticIterations(new Date(Date.now() + 12 * 7 * 86400000))
  state = readState()
  assert.deepEqual(state.project.iterations.filter(item => item.spaceId === sourceId), pausedBefore)
  assert.equal(state.project.iterations.filter(item => item.spaceId === manualCopyId).length, 0)
  command({ type: 'project.iterationSettings', spaceId: sourceId, enabled: true, durationWeeks: 3, automation: { enabled: true, ...options } })
  state = readState()
  assert.equal(state.project.configs.find(item => item.spaceId === sourceId).iterationAutomation.anchorDate, establishedAnchor)
  assert.ok(originalIds.every(id => state.project.iterations.some(item => item.id === id)))
})
