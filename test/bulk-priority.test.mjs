import test from 'node:test'
import assert from 'node:assert/strict'
import { applyProject } from '../out/team-server/team/project.js'
import { defaultProjectConfig, emptyProject } from '../out/team-server/shared/project.js'

const scope = {
  actorId: 'owner',
  actorName: 'Owner',
  priorityLevels: 5,
  spaces: [{ id: 'space', key: 'S', role: 'admin', archived: false, memberIds: ['owner'] }],
  usableAgent: () => false,
  canSeeAgent: () => false,
}

function fixture() {
  const project = emptyProject()
  const config = defaultProjectConfig('space')
  project.configs.push(config)
  const run = command => applyProject(project, scope, command)
  const create = (title, fields = {}) => {
    const { id } = run({ type: 'task.create', spaceId: 'space', input: { title, description: '', ...fields } })
    return project.tasks.find(task => task.id === id)
  }
  return { config, project, run, create }
}

function bulkCommand(tasks, patch) {
  return {
    type: 'task.bulkUpdate',
    ids: tasks.map(task => task.id),
    expectedUpdatedAt: Object.fromEntries(tasks.map(task => [task.id, task.updatedAt])),
    patch,
  }
}

test('bulk priority reports only changed tasks and records each actual transition', () => {
  const { project, run, create } = fixture()
  const unprioritized = create('Unprioritized', { priority: 'none' })
  const lowest = create('Lowest', { priority: 'lowest' })
  const medium = create('Medium', { priority: 'medium' })
  const command = bulkCommand([unprioritized, lowest, medium], { priority: 'medium' })
  const before = structuredClone(project)
  const stale = { ...command, expectedUpdatedAt: { ...command.expectedUpdatedAt, [lowest.id]: 0 } }

  assert.throws(() => run(stale), /任务已变更/)
  assert.deepEqual(project, before)
  assert.deepEqual(run(command), { updated: 2 })
  assert.equal(unprioritized.activity.at(-1).detail, '将优先级从「无优先级」改为「中」')
  assert.equal(lowest.activity.at(-1).detail, '将优先级从「最低」改为「中」')
  assert.deepEqual(medium, before.tasks.find(task => task.id === medium.id))
  assert.deepEqual(run(bulkCommand([medium], { priority: 'medium' })), { updated: 0 })

  const prior = structuredClone(project)
  assert.throws(() => applyProject(project, { ...scope, priorityLevels: 4 },
    bulkCommand([unprioritized, lowest, medium], { priority: 'lowest' })), /五级优先级/)
  assert.deepEqual(project, prior)
})

test('deadline and status batches validate every item before counting changed tasks', () => {
  const { config, project, run, create } = fixture()
  const startDate = '2026-12-02'
  const doing = config.statuses.find(status => status.group === 'doing').id
  const first = create('First', { dueDate: startDate, status: doing })
  const second = create('Second', { startDate })
  const items = [first, second]
  const savedFirst = structuredClone(first)
  const before = structuredClone(project)

  assert.throws(() => run(bulkCommand(items, { dueDate: '2026-12-01' })), /晚于开始日期/)
  assert.deepEqual(project, before)
  assert.deepEqual(run(bulkCommand(items, { dueDate: startDate, status: doing })), { updated: 1 })
  assert.deepEqual(first, savedFirst)
  assert.equal(second.dueDate, startDate)
  assert.equal(second.status, doing)
  const originalStatus = before.tasks.find(task => task.id === second.id).status
  const originalStatusName = config.statuses.find(status => status.id === originalStatus).name
  const doingStatusName = config.statuses.find(status => status.id === doing).name
  assert.equal(second.activity.at(-1).detail, `将状态从「${originalStatusName}」改为「${doingStatusName}」`)
  const alreadyDoing = structuredClone(second)
  assert.deepEqual(run(bulkCommand([second], { status: doing })), { updated: 0 })
  assert.deepEqual(second, alreadyDoing)
  assert.deepEqual(run(bulkCommand(items, { dueDate: null })), { updated: 2 })
  assert.deepEqual(run(bulkCommand(items, { dueDate: null })), { updated: 0 })
})
