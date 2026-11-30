import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'
import { observeIterationProgress } from '../out/team-server/team/project.js'
import { defaultProjectConfig, emptyProject } from '../out/team-server/shared/project.js'

test('only observed UTC days are recorded, same day replaces, and completed stays final', () => {
 const project = emptyProject(), config = defaultProjectConfig('s'); project.configs.push(config)
 const cycle = { id: 'i', spaceId: 's', name: 'Cycle', description: '', startDate: '2026-01-01', endDate: '2026-02-01', status: 'active' }
 project.iterations.push(cycle)
 const make = (id, status, extra = {}) => ({ id, spaceId: 's', iterationId: 'i', status, archived: false, ...extra })
 project.tasks.push(make('one', 'todo'), make('hidden', 'doing', { deletedAt: 1 }), make('archived', 'done', { archived: true }))
 assert.equal(observeIterationProgress(project, Date.parse('2026-01-01T23:59:59Z')), true)
 assert.deepEqual(cycle.progressHistory, [{ date: '2026-01-01', scope: 1, started: 0, done: 0 }])
 project.tasks[0].status = 'doing'; observeIterationProgress(project, Date.parse('2026-01-01T23:59:59Z'))
 assert.deepEqual(cycle.progressHistory, [{ date: '2026-01-01', scope: 1, started: 1, done: 0 }])
 project.tasks[0].status = 'done'; observeIterationProgress(project, Date.parse('2026-01-03T00:00:00Z'))
 assert.deepEqual(cycle.progressHistory.map(item => item.date), ['2026-01-01', '2026-01-03'])
 cycle.status = 'completed'; assert.equal(observeIterationProgress(project, Date.parse('2026-01-04T00:00:00Z')), false)
 assert.equal(cycle.progressHistory.at(-1).done, 1)
})

test('progress persists across restart and captures final counts before completion rollover', async t => {
 const dir = mkdtempSync(join(tmpdir(), 'crewmesh-iteration-history-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
 const file = join(dir, 'state.json'); let store = new TeamStore(file)
 const user = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
 const org = store.snapshot(user.token, null).organizationId, view = () => store.snapshot(user.token, org), space = view().spaces[0].id
 const c = command => store.command(user.token, org, command)
 const id = c({ type: 'iteration.save', spaceId: space, name: 'Cycle', description: '', startDate: '2026-01-01', endDate: '2026-12-31' }).id
 c({ type: 'task.create', spaceId: space, input: { title: 'Work', description: '', iterationId: id } })
 assert.deepEqual(view().project.iterations.find(item => item.id === id).progressHistory.map(({ scope, started, done }) => ({ scope, started, done })), [
  { scope: 1, started: 0, done: 0 },
 ])
 c({ type: 'iteration.start', id }); assert.equal(view().supportsIterationProgressHistory, true)
 let history = view().project.iterations.find(item => item.id === id).progressHistory
 assert.equal(history.at(-1).scope, 1)
 c({ type: 'iteration.complete', id }); history = view().project.iterations.find(item => item.id === id).progressHistory
 assert.equal(history.at(-1).scope, 1)
 store = new TeamStore(file); assert.deepEqual(view().project.iterations.find(item => item.id === id).progressHistory, history)
})

test('an unstarted iteration records actual planned work and retains its history after the final task leaves', () => {
 const project = emptyProject()
 const cycle = { id: 'i', spaceId: 's', name: 'Planned', description: '', startDate: '2026-01-05', endDate: '2026-01-19', status: 'planned' }
 project.iterations.push(cycle)
 assert.equal(observeIterationProgress(project, Date.parse('2026-01-01T00:00:00Z')), false)
 project.tasks.push({ id: 'a', spaceId: 's', status: 'doing', iterationId: 'i', archived: false })
 assert.equal(observeIterationProgress(project, Date.parse('2026-01-02T00:00:00Z')), true)
 project.tasks[0].iterationId = undefined
 assert.equal(observeIterationProgress(project, Date.parse('2026-01-04T00:00:00Z')), true)
 assert.deepEqual(cycle.progressHistory, [
  { date: '2026-01-02', scope: 1, started: 1, done: 0 },
  { date: '2026-01-04', scope: 0, started: 0, done: 0 },
 ])
})

test('malformed or reversed histories are normalized without filling missing days', () => {
 const project = emptyProject(); project.configs.push(defaultProjectConfig('s'))
 const cycle = { id: 'i', spaceId: 's', name: 'Cycle', description: '', startDate: '2026-01-01', endDate: '2026-03-01', status: 'active', progressHistory: [
  { date: '2026-01-03', scope: 1, started: 0, done: 0 }, { date: 'broken', scope: 4, started: 0, done: 0 }, { date: '2026-01-01', scope: 1, started: 0, done: 0 }, { date: '2026-01-02', scope: 1, started: 2, done: 0 },
 ] }; project.iterations.push(cycle)
 observeIterationProgress(project, Date.parse('2026-01-04T00:00:00Z'))
 assert.deepEqual(cycle.progressHistory.map(item => item.date), ['2026-01-01', '2026-01-03', '2026-01-04'])
})
