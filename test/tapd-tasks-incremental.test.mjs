import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyProject, defaultProjectConfig, taskStatusGroup } from '../out/team-server/shared/project.js'
import { createTask } from '../out/team-server/team/project.js'
import { applyTapdItem } from '../out/team-server/team/tapd-tasks.js'
import { tapdReference } from '../out/team-server/shared/tapd.js'
const scope = { actorId: 'user', actorName: 'User', spaces: [{ id: 's', key: 'S', role: 'admin', archived: false, memberIds: ['user'] }], usableAgent: () => false, canSeeAgent: () => false }
const item = { id: '1010104801866181263', projectId: '10104801', kind: 'story', title: 'Remote', description: 'Remote body', status: 'open', priority: '4', startDate: '2024-01-01', dueDate: '2024-02-01', createdAt: 1, modifiedAt: 1 }
const make = () => { const project = emptyProject(), config = defaultProjectConfig('s'); project.configs.push(config); return { project } }

test('incremental TAPD updates preserve independently edited fields and prevent stale changes', () => {
  const state = make(), mirrors = {}
  assert.equal(applyTapdItem(state, 's', scope, item, {}, mirrors), 'imported')
  const task = state.project.tasks[0]
  task.description = 'Local body'; task.priority = 'low'; task.startDate = '2024-01-02'; task.dueDate = '2024-02-02'
  assert.equal(applyTapdItem(state, 's', scope, { ...item, title: 'New remote title', modifiedAt: 2 }, {}, mirrors), 'updated')
  assert.equal(task.title, 'New remote title'); assert.equal(task.description, 'Local body'); assert.equal(task.priority, 'low')
  assert.equal(task.startDate, '2024-01-02'); assert.equal(task.dueDate, '2024-02-02')
  assert.equal(applyTapdItem(state, 's', scope, item, {}, mirrors), 'skipped'); assert.equal(task.title, 'New remote title')
})

test('file-linked tasks acquire baseline without replacing local data', () => {
  const state = make(), mirrors = {}, reference = tapdReference(item.projectId, item.kind, item.id)
  const task = createTask(state.project, scope, 's', { title: 'Excel title', description: 'Local description', typeId: 'feature' }, reference)
  assert.equal(applyTapdItem(state, 's', scope, item, {}, mirrors), 'skipped')
  assert.equal(task.title, 'Excel title'); assert.equal(task.description, 'Local description')
  assert.equal(applyTapdItem(state, 's', scope, { ...item, title: 'Changed remotely', modifiedAt: 2 }, {}, mirrors), 'updated')
  assert.equal(task.title, 'Changed remotely'); assert.equal(task.description, 'Local description')
})

test('new intake chooses triage only when enabled and author is bounded', () => {
  const state = make(); state.project.configs[0].triageEnabled = true
  assert.equal(applyTapdItem(state, 's', scope, { ...item, author: 'TAPD creator' }, {}, {}, [], { intake: true }), 'imported')
  const task = state.project.tasks[0]
  assert.equal(taskStatusGroup(task, state.project.configs[0]), 'triage')
  assert.match(task.creatorId, /^tapd:10104801:/)
})
