import test from 'node:test'
import assert from 'node:assert/strict'
import { triageClockCheckMs, triageQueueDeadlines, triageWakeDelay } from '../src/renderer/src/triage-wake.ts'
import { defaultProjectConfig } from '../src/shared/project.ts'

test('triage wake targets the earliest future deadline and bounds clock checks', () => {
  const now = 1_800_000_000_000
  assert.equal(triageWakeDelay([], now), undefined)
  assert.equal(triageWakeDelay([undefined, NaN, Infinity, 0], now), undefined)
  assert.equal(triageWakeDelay([now + 1800, now + 125, now - 1], now), 125)
  assert.equal(triageWakeDelay([now + 500_000], now), triageClockCheckMs)
  assert.equal(triageWakeDelay([now], now), triageClockCheckMs)
  assert.equal(triageWakeDelay([now + 1], now), 1)
  assert.equal(triageWakeDelay([now + 10], now + 10), triageClockCheckMs)
  assert.equal(triageWakeDelay([now + 10], now - 40), 50)
})

test('triage deadlines are scoped to active, joined spaces and count only live queue tasks', () => {
  const task = (spaceId, patch = {}) => ({ spaceId, status: 'triage', ...patch })
  const config = (spaceId, triageEnabled) => ({ ...defaultProjectConfig(spaceId), triageEnabled })
  const project = {
    configs: [config('open', true), config('disabled', false)],
    tasks: [
      task('open'), task('open', { triage: { snoozedUntil: 1000 } }), task('open', { status: 'todo' }),
      task('open', { archived: true }), task('open', { deletedAt: 10 }),
      task('legacy'), task('disabled'), task('archived'), task('unavailable'),
    ],
  }
  const spaces = [
    { id: 'open', role: 'member' }, { id: 'legacy', role: 'guest' }, { id: 'disabled', role: 'admin' },
    { id: 'archived', role: 'admin', archived: true }, { id: 'unavailable' },
  ]
  assert.deepEqual([...triageQueueDeadlines(project, spaces)], [['open', [0, 1000]], ['legacy', [0]]])
})
