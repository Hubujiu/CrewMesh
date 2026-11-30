import assert from 'node:assert/strict'
import test from 'node:test'
import { customSnoozeTime, parseSnoozeTime, snoozePresets } from '../src/renderer/src/triage-snooze.ts'

const local = (month, day, hour, minute = 0) => new Date(2026, month - 1, day, hour, minute).getTime()

test('triage presets use the next Monday and clamp month ends', () => {
  assert.deepEqual(snoozePresets(local(1, 31, 16)).map(item => item.until), [
    local(1, 31, 17), local(2, 1, 8), local(2, 2, 8), local(2, 28, 8),
  ])
  assert.equal(parseSnoozeTime('下周', local(11, 16, 7)), local(11, 23, 8))
})

test('triage phrases preview a valid future local time', () => {
  const now = local(11, 19, 10, 8)
  assert.equal(parseSnoozeTime('下午 ４ 点', now), local(11, 19, 16))
  assert.equal(parseSnoozeTime('明天上午八点半', now), local(11, 20, 8, 30))
  assert.equal(parseSnoozeTime('两天后', now), local(11, 21, 10, 8))
  assert.equal(parseSnoozeTime('5 周后', now), local(12, 24, 10, 8))
  assert.equal(parseSnoozeTime('下午四点', local(11, 19, 17)), local(11, 20, 16))
  for (const value of ['今天9点', '下午24点', '上午8:60', '0天后', '54周后', '尽快']) assert.equal(parseSnoozeTime(value, now), undefined)
})

test('triage custom dates reject impossible, elapsed and out-of-range times', () => {
  const now = local(2, 1, 10)
  assert.equal(customSnoozeTime('2026-02-19', '08:30', now), local(2, 19, 8, 30))
  for (const [day, time] of [['2026-02-30', '04:00'], ['2026-02-01', '09:59'], ['2026-03-01', '24:00'], ['2027-05-01', '08:00']]) {
    assert.equal(customSnoozeTime(day, time, now), undefined)
  }
})

test('English snooze presets and relative phrases use the same local calendar', () => {
  const now = local(1, 31, 16)
  assert.equal(parseSnoozeTime('Tomorrow', now), local(2, 1, 8))
  assert.equal(parseSnoozeTime('in ２ hours', now), local(1, 31, 18))
  assert.equal(parseSnoozeTime('in 1 month', now), local(2, 28, 16))
  assert.equal(parseSnoozeTime('in 60 weeks', now), undefined)
})
