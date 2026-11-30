import assert from 'node:assert/strict'
import test from 'node:test'
import { emptyOperations, operationsCommand, operationsView, prepareOperation } from '../out/team-server/team/operations.js'

function automation(zone, time, created) {
  const data = emptyOperations()
  const access = {
    actor: 'owner',
    space: () => ({ write: true, admin: true }),
    agent: () => ({ available: true, runnable: true, scopedPublic: false }),
    chat: () => undefined,
    taskInSpace: () => true,
    acceptsStatus: () => true,
  }
  const call = (command, at) => operationsCommand(data, access, command, Date.parse(at))
  const { id } = call({ type: 'automation.save', spaceId: 'space',
    settings: { name: 'Daily rule', prompt: 'Summarize the day', agentId: 'reporter', trigger: { type: 'daily', zone, time } },
  }, created)
  const view = at => operationsView(data, access, Date.parse(at))
  return { id, call, view, data, access }
}

const scheduled = at => ({ status: 'scheduled', at: Date.parse(at) })

test('automation shows its upcoming occurrence, waiting run, and the next day after claim', () => {
  const rule = automation('Asia/Shanghai', '09:30', '2026-11-23T00:30:00Z')
  const early = rule.view('2026-11-23T01:29:31Z').automations[0]
  assert.deepEqual(early.nextDailyRun, scheduled('2026-11-23T01:30:00Z'))
  const due = rule.view('2026-11-23T01:30:00Z')
  assert.deepEqual(due.automations[0].nextDailyRun, { status: 'waiting' })
  assert.equal(due.automations[0].queuedTriggerCount, 1)
  assert.equal(prepareOperation(rule.data, rule.access, { type: 'automation', id: rule.id, occurrence: '2026-11-23' },
    'reporter', '', Date.parse('2026-11-23T01:30:02Z')).source, 'daily')
  assert.deepEqual(rule.view('2026-11-23T01:30:03Z').automations[0].nextDailyRun, scheduled('2026-11-24T01:30:00Z'))
})

test('paused rules hide the due date and resuming after the daily time schedules tomorrow', () => {
  const rule = automation('Asia/Shanghai', '09:30', '2026-11-23T00:00:00Z')
  const trigger = rule.view('2026-11-23T00:00:01Z').automations[0].triggerStates[0].id
  rule.call({ type: 'automation.triggerEnabled', id: rule.id, triggerId: trigger, enabled: false }, '2026-11-23T00:10:00Z')
  assert.equal(rule.view('2026-11-23T01:30:00Z').automations[0].nextDailyRun, undefined)
  rule.call({ type: 'automation.triggerEnabled', id: rule.id, triggerId: trigger, enabled: true }, '2026-11-23T02:00:00Z')
  assert.deepEqual(rule.view('2026-11-23T02:00:01Z').automations[0].nextDailyRun, scheduled('2026-11-24T01:30:00Z'))
  rule.call({ type: 'automation.enabled', id: rule.id, enabled: false }, '2026-11-23T02:15:00Z')
  assert.equal(rule.view('2026-11-23T02:16:00Z').automations[0].nextDailyRun, undefined)
  rule.call({ type: 'automation.enabled', id: rule.id, enabled: true }, '2026-11-23T02:17:00Z')
  assert.deepEqual(rule.view('2026-11-23T02:18:00Z').automations[0].nextDailyRun, scheduled('2026-11-24T01:30:00Z'))
})

test('daily view follows the same valid minutes as the scheduler across clock changes', () => {
  const spring = automation('America/New_York', '02:30', '2026-03-08T05:00:00Z')
  assert.deepEqual(spring.view('2026-03-08T06:59:00Z').automations[0].nextDailyRun, scheduled('2026-03-08T07:00:00Z'))
  assert.deepEqual(spring.view('2026-03-08T07:00:00Z').automations[0].nextDailyRun, { status: 'waiting' })
  const fall = automation('America/New_York', '01:30', '2026-11-01T04:00:00Z')
  assert.deepEqual(fall.view('2026-11-01T05:15:00Z').automations[0].nextDailyRun, scheduled('2026-11-01T05:30:00Z'))
  assert.deepEqual(fall.view('2026-11-01T06:15:00Z').automations[0].nextDailyRun, scheduled('2026-11-01T06:30:00Z'))
})
