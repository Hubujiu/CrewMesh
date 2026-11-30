import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { check, conform } from 'everystate'
import { defaultProjectConfig, emptyProject } from '../out/team-server/shared/project.js'
import { applyProject, reconcileAutomaticIterations } from '../out/team-server/team/project.js'

const root = 'IterationLifecycle'
const modelFile = ext => readFileSync(new URL(`../models/${root}.${ext}`, import.meta.url), 'utf8')
const model = { root, modules: { [root]: modelFile('tla') }, config: modelFile('cfg') }

test('every reachable pair of iterations satisfies the lifecycle invariants', () => {
  const { result } = check(model)
  assert.equal(result.status, 'ok', JSON.stringify(result))
})

function plannedIterations() {
  const project = emptyProject()
  const spaceId = 'space'
  const scope = {
    actorId: 'owner', actorName: 'Owner',
    spaces: [{ id: spaceId, key: 'S', role: 'admin', archived: false, memberIds: ['owner'] }],
    usableAgent: () => false, canSeeAgent: () => false,
  }
  const config = defaultProjectConfig(spaceId)
  config.iterationDurationWeeks = 1
  config.iterationAutomation = {
    anchorDate: '2032-01-05', startWeekday: 1, cooldownWeeks: 1, futureCount: 1,
    activeTasks: false, doingTasks: false, doneTasks: false,
  }
  project.configs.push(config)
  const command = input => applyProject(project, scope, input)
  const tick = date => reconcileAutomaticIterations(project, [spaceId], new Date(date + 'T12:00:00'))
  const { id } = command({ type: 'iteration.save', spaceId, name: 'Manual' })
  tick('2032-01-04')
  const manual = project.iterations.find(item => item.id === id)
  const automatic = project.iterations.find(item => item.automatic && item.startDate === '2032-01-05')
  const state = () => ({ status: { manual: manual.status, automatic: automatic.status } })
  return { command, tick, manual, automatic, state }
}

test('manual commands and maintenance conform when they compete to start in one space', () => {
  const { command, tick, manual, automatic, state } = plannedIterations()
  const trace = [{ state: state() }]
  command({ type: 'iteration.start', id: manual.id })
  trace.push({ action: 'Start', params: ['manual'], state: state() })
  tick('2032-01-05')
  assert.equal(automatic.status, 'planned')
  assert.throws(() => command({ type: 'iteration.start', id: automatic.id }), /当前的迭代/)
  command({ type: 'iteration.complete', id: manual.id })
  trace.push({ action: 'Complete', params: ['manual'], state: state() })
  tick('2032-01-05')
  trace.push({ action: 'Start', params: ['automatic'], state: state() })
  command({ type: 'iteration.cancel', id: automatic.id })
  trace.push({ action: 'Cancel', params: ['automatic'], state: state() })
  tick('2032-01-12')
  assert.equal(automatic.status, 'canceled')
  const result = conform({ ...model, trace })
  assert.equal(result.status, 'conforms', JSON.stringify(result))
})

test('catch-up can close an unstarted automatic iteration while the manual one stays active', () => {
  const { command, tick, manual, state } = plannedIterations()
  const trace = [{ state: state() }]
  command({ type: 'iteration.start', id: manual.id })
  trace.push({ action: 'Start', params: ['manual'], state: state() })
  tick('2032-01-12')
  trace.push({ action: 'Expire', state: state() })
  const result = conform({ ...model, trace })
  assert.equal(result.status, 'conforms', JSON.stringify(result))
})
