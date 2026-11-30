import test from 'node:test'
import assert from 'node:assert/strict'
import { applyProject, reconcileAutomaticIterations } from '../out/team-server/team/project.js'
import { defaultProjectConfig, emptyProject } from '../out/team-server/shared/project.js'
const scope = { actorId: 'owner', actorName: 'Owner', spaces: [{ id: 'space', key: 'S', role: 'admin', archived: false, memberIds: ['owner'] }], usableAgent: () => false, canSeeAgent: () => false }
function fixture() {
 const project = emptyProject(), config = defaultProjectConfig('space'); project.configs.push(config)
 const first = applyProject(project, scope, { type: 'iteration.save', spaceId: 'space', name: 'Current', description: '', startDate: '2026-01-01', endDate: '2026-01-14' }).id
 applyProject(project, scope, { type: 'iteration.start', id: first })
 const create = (title, status = 'todo') => applyProject(project, scope, { type: 'task.create', spaceId: 'space', input: { title, description: '', status, iterationId: first } }).id
 return { project, config, first, create }
}
test('atomic completion validates nested input and moves only live unfinished tasks', () => {
 const f = fixture(); f.config.statuses.push({ id: 'dup', name: 'Duplicate', group: 'duplicate' })
 const open = f.create('Open'), done = f.create('Done', 'done'), canceled = f.create('Canceled', 'canceled'), duplicate = f.create('Duplicate', 'dup'), archived = f.create('Archived'), trashed = f.create('Trash')
 f.project.tasks.find(x => x.id === archived).archived = true; f.project.tasks.find(x => x.id === trashed).deletedAt = 123
 const before = structuredClone(f.project)
 const draft = { name: 'Next', description: '', startDate: '2026-02-10', endDate: '2026-02-01' }
 assert.throws(() => applyProject(f.project, scope, { type: 'iteration.complete', id: f.first, newIteration: draft }))
 assert.deepEqual(f.project, before)
 draft.endDate = '2026-02-20'
 assert.throws(() => applyProject(f.project, scope, { type: 'iteration.complete', id: f.first, moveTo: 'somewhere', newIteration: draft }))
 assert.deepEqual(f.project, before)
 assert.throws(() => applyProject(f.project, scope, { type: 'iteration.complete', id: f.first, newIteration: { ...draft, spaceId: 'other' } }))
 assert.throws(() => applyProject(f.project, { ...scope, spaces: [{ ...scope.spaces[0], role: 'guest' }] }, { type: 'iteration.complete', id: f.first, newIteration: draft }))
 assert.deepEqual(f.project, before)
 const result = applyProject(f.project, scope, { type: 'iteration.complete', id: f.first, newIteration: draft })
 assert.equal(result.id, f.first); assert.ok(result.createdIterationId)
 assert.equal(f.project.iterations.find(x => x.id === result.createdIterationId).status, 'planned')
 assert.equal(f.project.tasks.find(x => x.id === open).iterationId, result.createdIterationId)
 for (const id of [done, canceled, duplicate, archived, trashed]) assert.equal(f.project.tasks.find(x => x.id === id).iterationId, f.first)
})
test('canceling an iteration retains closed work, releases open tasks and prevents later activation', () => {
 const { project, config, first, create } = fixture()
 const open = create('Open'), closed = create('Closed', 'done'), archived = create('Archived')
 project.tasks.find(item => item.id === archived).archived = true
 const iteration = project.iterations.find(item => item.id === first)
 iteration.automatic = true
 config.iterationAutomation = { anchorDate: '2026-01-01', cooldownWeeks: 0, startWeekday: 4, futureCount: 1, activeTasks: false, doingTasks: false, doneTasks: false }
 const cancel = { type: 'iteration.cancel', id: first }
 assert.throws(() => applyProject(project, { ...scope, spaces: [{ ...scope.spaces[0], role: 'guest' }] }, cancel))
 assert.equal(iteration.status, 'active')
 applyProject(project, scope, cancel)
 assert.equal(iteration.status, 'canceled')
 assert.equal(project.tasks.find(item => item.id === open).iterationId, undefined)
 for (const id of [closed, archived]) assert.equal(project.tasks.find(item => item.id === id).iterationId, first)
 assert.throws(() => applyProject(project, scope, { type: 'iteration.start', id: first }))
 assert.throws(() => applyProject(project, scope, { type: 'task.create', spaceId: 'space', input: { title: 'New', description: '', status: 'done', iterationId: first } }))
 reconcileAutomaticIterations(project, ['space'], new Date('2026-01-04T12:00:00Z'))
 reconcileAutomaticIterations(project, ['space'], new Date('2026-02-01T12:00:00Z'))
 assert.equal(iteration.status, 'canceled')
 assert.equal(project.iterations.filter(item => item.automatic && item.startDate === iteration.startDate).length, 1)
})

test('automatic rollover ignores deleted and archived tasks', () => {
 const f = fixture(), open = f.create('Open'), archived = f.create('Archived'), trashed = f.create('Trash')
 const first = f.project.iterations.find(x => x.id === f.first); first.automatic = true
 f.project.tasks.find(x => x.id === archived).archived = true; f.project.tasks.find(x => x.id === trashed).deletedAt = 123
 f.config.iterationAutomation = { anchorDate: '2026-01-01', cooldownWeeks: 0, startWeekday: 4, futureCount: 1, activeTasks: false, doingTasks: false, doneTasks: false }
 reconcileAutomaticIterations(f.project, ['space'], new Date('2026-02-01T12:00:00Z'))
 assert.notEqual(f.project.tasks.find(x => x.id === open).iterationId, f.first)
 for (const id of [archived, trashed]) assert.equal(f.project.tasks.find(x => x.id === id).iterationId, f.first)
})

test('date actions and completed metadata preserve iteration tasks and historical fields', () => {
  const { project, first, create } = fixture()
  const closed = create('Retained', 'done')
  applyProject(project, scope, { type: 'iteration.complete', id: first })
  const completed = project.iterations.find(item => item.id === first)
  const before = structuredClone(completed)
  const edit = { type: 'iteration.save', id: first, spaceId: 'space', name: 'Renamed history', description: 'Updated description' }
  assert.throws(() => applyProject(project, scope, { ...edit, ownerId: null }))
  assert.throws(() => applyProject(project, scope, { ...edit, startDate: before.startDate, endDate: before.endDate }))
  assert.throws(() => applyProject(project, scope, { ...edit, description: 'x'.repeat(8001) }))
  assert.deepEqual(completed, before)
  applyProject(project, scope, edit)
  assert.deepEqual(completed, { ...before, name: edit.name, description: edit.description })
  assert.equal(project.tasks.find(item => item.id === closed).iterationId, first)
  assert.throws(() => applyProject(project, scope, { type: 'iteration.reschedule', id: first, startDate: '2026-02-02', endDate: '2026-02-15' }))

  const planned = applyProject(project, scope, { type: 'iteration.save', spaceId: 'space', name: 'Planned', description: 'Preserve' }).id
  const iteration = project.iterations.find(item => item.id === planned)
  const dates = { startDate: '2026-02-02', endDate: '2026-02-15' }
  const initialPlan = structuredClone(iteration)
  assert.throws(() => applyProject(project, scope, { type: 'iteration.reschedule', id: planned, ...dates, endDate: '2026-02-01' }))
  assert.deepEqual(iteration, initialPlan)
  applyProject(project, scope, { type: 'iteration.reschedule', id: planned, ...dates })
  applyProject(project, scope, { type: 'iteration.start', id: planned })
  assert.deepEqual(iteration, { ...initialPlan, ...dates, status: 'active', startScope: 0 })
})

test('iteration owner, rescheduling and deletion validate atomically', () => {
 const project = emptyProject(); project.configs.push(defaultProjectConfig('space'))
 const today = new Date().toISOString().slice(0, 10)
 const day = n => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
 const save = (name, from, to, ownerId) => applyProject(project, scope, { type: 'iteration.save', spaceId: 'space', name, description: '', startDate: day(from), endDate: day(to), ...(ownerId === undefined ? {} : { ownerId }) }).id
 const first = save('Current', -1, 1), next = save('Next', 2, 8), third = save('Later', 9, 15)
 assert.equal(project.iterations.find(x => x.id === first).ownerId, 'owner')
 assert.throws(() => save('Invalid', 20, 21, 'outsider'))
 applyProject(project, scope, { type: 'iteration.start', id: first })
 const before = structuredClone(project)
 assert.throws(() => applyProject(project, scope, { type: 'iteration.reschedule', id: first, endDate: day(-1) }))
 assert.throws(() => applyProject(project, scope, { type: 'iteration.reschedule', id: first, endDate: day(9) }))
 assert.throws(() => applyProject(project, scope, { type: 'iteration.reschedule', id: next, endDate: day(4) }))
 assert.deepEqual(project, before)
 applyProject(project, scope, { type: 'iteration.reschedule', id: first, endDate: day(4) })
 assert.equal(project.iterations.find(x => x.id === first).endDate, day(4)); assert.equal(project.iterations.find(x => x.id === next).startDate, day(5)); assert.equal(project.iterations.find(x => x.id === third).startDate, day(9))
 applyProject(project, scope, { type: 'iteration.save', id: first, spaceId: 'space', name: 'Renamed', description: '', startDate: day(-1), endDate: day(4) })
 assert.equal(project.iterations.find(x => x.id === first).ownerId, 'owner')
 applyProject(project, scope, { type: 'iteration.save', id: first, spaceId: 'space', name: 'Renamed', description: '', startDate: day(-1), endDate: day(4), ownerId: null })
 assert.equal(project.iterations.find(x => x.id === first).ownerId, undefined)
 const task = applyProject(project, scope, { type: 'task.create', spaceId: 'space', input: { title: 'Task', description: '', iterationId: first } }).id
 project.tasks.find(x => x.id === task).deletedAt = 1
 const snapshot = structuredClone(project)
 assert.throws(() => applyProject(project, { ...scope, spaces: [{ ...scope.spaces[0], role: 'guest' }] }, { type: 'iteration.delete', id: first }))
 assert.deepEqual(project, snapshot)
 applyProject(project, scope, { type: 'iteration.delete', id: first })
 assert.equal(project.tasks.find(x => x.id === task).iterationId, undefined); assert.equal(project.tasks.find(x => x.id === task).deletedAt, 1)
})
