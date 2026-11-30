import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { TeamStore } from './fixtures/team-store.mjs'
import { createTeamServer } from '../out/team-server/team/server.js'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

test('service timer persists rollover without requests, retries failure, and skips inactive spaces', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-iteration-timer-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const stateFile = join(directory, 'team.json')
  const store = new TeamStore(stateFile)
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const organizationId = store.snapshot(owner.token, null).organizationId
  const command = input => store.command(owner.token, organizationId, input)
  const readState = () => JSON.parse(readFileSync(stateFile, 'utf8'))

  function createFixture(name, key) {
    const spaceId = command({ type: 'space.create', name, key, description: '', visibility: 'private',
      setup: { modules: { iterations: true }, iterationMode: 'automatic' } }).id
    const cycle = readState().project.iterations.find(item => item.spaceId === spaceId)
    const taskId = command({ type: 'task.create', spaceId, input: { title: name, description: '', status: 'todo', iterationId: cycle.id } }).id
    return { spaceId, cycle, taskId }
  }

  const live = createFixture('Live', 'LIVE')
  const disabled = createFixture('Disabled', 'DIS')
  const stopped = createFixture('Stopped', 'STP')
  const archived = createFixture('Archived', 'ARC')
  command({ type: 'project.iterationSettings', spaceId: disabled.spaceId, enabled: false, durationWeeks: 2 })
  command({ type: 'project.iterationSettings', spaceId: stopped.spaceId, enabled: true, durationWeeks: 2,
    automation: { enabled: false, cooldownWeeks: 0, startWeekday: 1, futureCount: 2, activeTasks: false, doingTasks: false, doneTasks: false } })
  command({ type: 'space.archive', id: archived.spaceId, archived: true })

  const before = readState()
  const cycleEnd = new Date(`${live.cycle.endDate}T12:00:00Z`)
  const simulatedNow = new Date(cycleEnd.getTime() + 86400000)
  let errors = 0
  let maintenanceCalls = 0
  let requestCount = 0
  let failedWritePreservedState = false
  let failNextWrite = true
  const maintain = store.maintainAutomaticIterations.bind(store)
  const write = store.write.bind(store)
  store.write = (...args) => {
    if (failNextWrite) {
      failNextWrite = false
      throw new Error('transient fixture write failure')
    }
    return write(...args)
  }
  store.maintainAutomaticIterations = now => {
    maintenanceCalls++
    return maintain(now)
  }
  const server = createTeamServer(store, {
    intervalMs: 30,
    now: () => simulatedNow,
    onError: () => {
      errors++
      failedWritePreservedState = JSON.stringify(readState()) === JSON.stringify(before)
    },
  })
  server.on('request', () => { requestCount++ })
  await listenForTestHttp(server)
  t.after(async () => { if (server.listening) await new Promise(resolve => server.close(resolve)) })

  const deadline = Date.now() + 5000
  while (Date.now() < deadline && readState().project.iterations.find(item => item.id === live.cycle.id).status !== 'completed') {
    await delay(20)
  }
  const after = readState()
  assert.equal(requestCount, 0)
  assert.equal(errors, 1)
  assert.equal(failedWritePreservedState, true)
  assert.ok(maintenanceCalls >= 2)
  assert.equal(after.project.iterations.find(item => item.id === live.cycle.id).status, 'completed')
  const liveBefore = before.project.iterations.filter(item => item.spaceId === live.spaceId)
  const liveAfter = after.project.iterations.filter(item => item.spaceId === live.spaceId)
  const priorHigh = Math.max(...liveBefore.map(item => item.sequence))
  assert.equal(new Set(liveAfter.map(item => item.sequence)).size, liveAfter.length)
  assert.ok(liveAfter.some(item => item.sequence > priorHigh))
  assert.ok(after.project.iterationSequences[live.spaceId] >= priorHigh + 1)
  assert.notEqual(after.project.tasks.find(item => item.id === live.taskId).iterationId, live.cycle.id)
  for (const fixture of [disabled, stopped, archived]) {
    assert.deepEqual(after.project.iterations.filter(item => item.spaceId === fixture.spaceId),
      before.project.iterations.filter(item => item.spaceId === fixture.spaceId))
    assert.equal(after.project.tasks.find(item => item.id === fixture.taskId).iterationId, fixture.cycle.id)
  }

  const reconciledProject = JSON.stringify(after.project)
  await delay(100)
  assert.equal(JSON.stringify(readState().project), reconciledProject)
  const callsBeforeClose = maintenanceCalls
  await new Promise(resolve => server.close(resolve))
  await delay(100)
  assert.equal(maintenanceCalls, callsBeforeClose)
  assert.equal(requestCount, 0)
})


test('iteration numbers migrate in creation order and remain monotonic per space', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-iteration-sequence-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const stateFile = join(directory, 'team.json')
  let store = new TeamStore(stateFile)
  const owner = await store.authenticate({ type: 'register', name: 'Sequence owner', email: 'sequence@example.test', password: 'temporary-test-password' })
  const organizationId = store.snapshot(owner.token, null).organizationId
  const command = input => store.command(owner.token, organizationId, input)
  const space = store.snapshot(owner.token, organizationId).spaces[0].id
  const create = (spaceId, name, startDate, endDate) => command({ type: 'iteration.save', spaceId, name, description: '', startDate, endDate }).id
  const first = create(space, 'Created first', '2031-03-01', '2031-03-07')
  const second = create(space, 'Created second', '2030-01-01', '2030-01-07')
  const legacy = JSON.parse(readFileSync(stateFile, 'utf8'))
  delete legacy.project.iterationSequences
  for (const iteration of legacy.project.iterations) delete iteration.sequence
  writeFileSync(stateFile, JSON.stringify(legacy))
  store = new TeamStore(stateFile)
  const read = () => JSON.parse(readFileSync(stateFile, 'utf8')).project
  const migrated = read()
  assert.equal(migrated.iterations.find(item => item.id === first).sequence, 1)
  assert.equal(migrated.iterations.find(item => item.id === second).sequence, 2)
  assert.equal(migrated.iterationSequences[space], 2)
  command({ type: 'iteration.save', id: first, spaceId: space, name: 'Created first', description: '', startDate: '2029-01-01', endDate: '2029-01-07' })
  assert.equal(read().iterations.find(item => item.id === first).sequence, 1)
  command({ type: 'iteration.delete', id: second })
  const third = create(space, 'Created after deletion', '2032-01-01', '2032-01-07')
  assert.equal(read().iterations.find(item => item.id === third).sequence, 3)
  const other = command({ type: 'space.create', name: 'Independent', key: 'IND', description: '', visibility: 'private' }).id
  const independent = create(other, 'Independent first', '2030-01-01', '2030-01-07')
  assert.equal(read().iterations.find(item => item.id === independent).sequence, 1)
  const auto = command({ type: 'space.create', name: 'Automatic copy', key: 'AUTO', description: '', visibility: 'private', copyFrom: space,
    setup: { modules: { iterations: true }, iterationMode: 'automatic' } }).id
  const automatic = read().iterations.filter(item => item.spaceId === auto)
  assert.ok(automatic.length > 0)
  assert.deepEqual(automatic.map(item => item.sequence), automatic.map((_, index) => index + 1))
  const manual = create(auto, 'Manual in automatic copy', '2034-01-01', '2034-01-07')
  assert.equal(read().iterations.find(item => item.id === manual).sequence, automatic.length + 1)
  store = new TeamStore(stateFile)
  assert.equal(read().iterationSequences[space], 3)
  assert.equal(read().iterations.find(item => item.id === third).sequence, 3)
})
