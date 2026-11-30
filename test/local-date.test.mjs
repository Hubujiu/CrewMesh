import assert from 'node:assert/strict'
import test from 'node:test'
import { formatDateInput, localDate, parseDateInput } from '../src/shared/local-date.ts'

test('calendar values follow local midnight across both clock changes', t => {
  const previous = process.env.TZ
  process.env.TZ = 'America/Los_Angeles'
  t.after(() => {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  })
  for (const [instant, day] of [
    ['2024-03-10T07:59:59Z', '2024-03-09'],
    ['2024-03-10T08:00:00Z', '2024-03-10'],
    ['2024-11-03T06:59:59Z', '2024-11-02'],
    ['2024-11-03T07:00:00Z', '2024-11-03'],
  ]) {
    const time = Date.parse(instant)
    assert.equal(localDate(time), day)
    assert.equal(localDate(new Date(time)), day)
    assert.equal(formatDateInput(new Date(time)), day)
    assert.equal(parseDateInput(day).getHours(), 12)
  }
})

test('date inputs round-trip leap days and preserve four-digit early years', () => {
  for (const value of ['0001-01-01', '0099-12-31', '2000-02-29', '9999-12-31']) {
    assert.equal(formatDateInput(parseDateInput(value)), value)
  }
  assert.equal(localDate(parseDateInput('0099-12-31')), '99-12-31')
  for (const invalid of [null, '', '0000-01-01', '1900-02-29', '2024-04-31', '2024-2-29']) {
    assert.equal(parseDateInput(invalid), undefined)
  }
})
