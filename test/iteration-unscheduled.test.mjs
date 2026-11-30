import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'
import { applyProject, reconcileAutomaticIterations } from '../out/team-server/team/project.js'
import { emptyProject, defaultProjectConfig, iterationScheduleFrom } from '../out/team-server/shared/project.js'

const scope = { actorId: 'owner', actorName: 'Owner', spaces: [{ id: 's', key: 'S', role: 'admin', archived: false, memberIds: ['owner'] }], usableAgent: () => false, canSeeAgent: () => false }
const save = (project, values = {}) => applyProject(project, scope, { type: 'iteration.save', spaceId: 's', name: 'Plan', ...values }).id
const setup = () => { const p = emptyProject(); p.configs.push(defaultProjectConfig('s')); return p }
const item = (project, id) => project.iterations.find(x => x.id === id)

test('omitted dates persist, planned tasks remain assigned, and editing/clearing is explicit', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'unscheduled-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json'); let store = new TeamStore(file, '本机'), session = await store.registerFixtureOwner()
  const org = store.snapshot(session.token, null).organizationId
  const view = () => store.snapshot(session.token, org), c = input => store.command(session.token, org, input)
  const space = view().spaces[0].id
  assert.equal(view().supportsUnscheduledIterations, true)
  const id = c({ type: 'iteration.save', spaceId: space, name: 'Unscheduled' }).id
  const task = c({ type: 'task.create', spaceId: space, input: { title: 'Planned task', description: '', iterationId: id } }).id
  store = new TeamStore(file, '本机')
  assert.deepEqual([view().project.iterations.find(x => x.id === id).startDate, view().project.iterations.find(x => x.id === id).endDate], ['', ''])
  assert.equal(view().project.tasks.find(x => x.id === task).iterationId, id)
  c({ type: 'iteration.save', id, spaceId: space, name: 'Scheduled', description: 'Keep', startDate: '2027-01-01', endDate: '2027-01-14' })
  c({ type: 'iteration.save', id, spaceId: space, name: 'Edited' })
  let iteration = view().project.iterations.find(x => x.id === id)
  assert.equal(iteration.description, 'Keep'); assert.equal(iteration.startDate, '2027-01-01')
  c({ type: 'iteration.save', id, spaceId: space, name: 'Cleared', startDate: '', endDate: '' })
  iteration = view().project.iterations.find(x => x.id === id)
  assert.deepEqual([iteration.startDate, iteration.endDate], ['', ''])
})

test('invalid date pairs and stale starts do not mutate, explicit or legacy start captures scope', () => {
  const p = setup(), id = save(p)
  for (const pair of [{ startDate: '2027-01-01' }, { endDate: '' }, { startDate: '', endDate: '2027-01-01' }, { startDate: '2027-02-30', endDate: '2027-03-01' }, { startDate: '2027-02-02', endDate: '2027-02-01' }]) {
    const before = structuredClone(p)
    assert.throws(() => save(p, pair)); assert.deepEqual(p, before)
  }
  const task = applyProject(p, scope, { type: 'task.create', spaceId: 's', input: { title: 'Planned', description: '', iterationId: id } }).id
  applyProject(p, scope, { type: 'iteration.start', id, expectedSchedule: { startDate: '', endDate: '' }, startDate: '2027-01-01', endDate: '2027-01-14' })
  assert.equal(item(p, id).startScope, 1); assert.equal(item(p, id).status, 'active')
  const second = save(p), before = structuredClone(p)
  assert.throws(() => applyProject(p, scope, { type: 'iteration.start', id: second, startDate: '2027-03-01', endDate: '2027-03-14' }))
  assert.deepEqual(p, before)
  assert.throws(() => applyProject(p, scope, { type: 'iteration.save', id, spaceId: 's', name: 'Active', startDate: '', endDate: '' }))
  applyProject(p, scope, { type: 'iteration.complete', id, newIteration: { name: 'No dates' } })
  const target = p.iterations.find(x => x.name === 'No dates')
  assert.deepEqual([target.startDate, target.endDate], ['', ''])
  assert.equal(p.tasks.find(x => x.id === task).iterationId, target.id)
  applyProject(p, scope, { type: 'iteration.save', id: second, spaceId: 's', name: 'Scheduled', startDate: '2027-04-01', endDate: '2027-04-14' })
  assert.throws(() => applyProject(p, scope, { type: 'iteration.start', id: second, startDate: '2027-05-01', endDate: '2027-05-14' }))
  applyProject(p, scope, { type: 'iteration.start', id: second })
  assert.equal(item(p, second).startDate, '2027-04-01')
})

test('manual start rejects a changed or newly assigned plan until its dates are reviewed', () => {
  const revised = { startDate: '2027-04-01', endDate: '2027-04-18' }
  for (const expectedSchedule of [{ startDate: '2027-04-01', endDate: '2027-04-14' }, { startDate: '', endDate: '' }]) {
    const project = setup()
    const id = save(project, expectedSchedule)
    applyProject(project, scope, { type: 'task.create', spaceId: 's', input: { title: 'In scope', description: '', iterationId: id } })
    applyProject(project, scope, { type: 'iteration.reschedule', id, ...revised })

    const before = structuredClone(project)
    assert.throws(() => applyProject(project, scope, { type: 'iteration.start', id, expectedSchedule }), /迭代日期已更改/)
    assert.deepEqual(project, before)

    applyProject(project, scope, { type: 'iteration.start', id, expectedSchedule: revised })
    const { startDate, endDate, status, startScope } = item(project, id)
    assert.deepEqual({ startDate, endDate, status, startScope }, { ...revised, status: 'active', startScope: 1 })
  }
})

test('legacy start chooses local civil today with configured duration and automation ignores unscheduled plans', () => {
  const p = setup(), config = p.configs[0]; config.iterationDurationWeeks = 3
  const id = save(p), now = new Date(), today = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`
  applyProject(p, scope, { type: 'iteration.start', id })
  assert.deepEqual({ startDate: item(p,id).startDate, endDate: item(p,id).endDate }, iterationScheduleFrom(today, 3))
  applyProject(p, scope, { type: 'iteration.complete', id })
  const manual = save(p, { name: 'Manual unscheduled' })
  config.iterationEnabled = true
  config.iterationAutomation = { anchorDate: '2026-01-05', cooldownWeeks: 0, futureCount: 1, activeTasks: false, doingTasks: false, doneTasks: false }
  reconcileAutomaticIterations(p, ['s'], new Date(2026,0,6))
  assert.equal(item(p, manual).status, 'planned'); assert.equal(item(p, manual).startDate, '')
  assert.ok(p.iterations.some(x => x.automatic && x.status === 'active'))
})
