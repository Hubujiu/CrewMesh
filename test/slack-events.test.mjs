import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { verifySlackRequest, parseSlackEvent } from '../src/team/slack-events.ts'
const secret = 'signing-secret', timestamp = '1730000000', now = Number(timestamp) * 1000
const raw = Buffer.from(JSON.stringify({ type: 'event_callback', event_id: 'Ev123', team_id: 'T123', event: { type: 'message', channel: 'C123', user: 'U123', text: '  hello  ' } }))
const signature = `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:`).update(raw).digest('hex')}`
test('verify signature against raw bytes and five-minute replay window', () => {
  const request = { rawBody: raw, timestamp, signature, signingSecret: secret, now }
  assert.equal(verifySlackRequest(request), true)
  assert.equal(verifySlackRequest({ ...request, rawBody: Buffer.from(`${raw} `) }), false)
  assert.equal(verifySlackRequest({ ...request, now: now + 300001 }), false)
  assert.equal(verifySlackRequest({ ...request, signature: 'v0=bad' }), false)
  assert.equal(verifySlackRequest({ ...request, signingSecret: '' }), false)
})
test('challenge and only human messages from configured channel are normalized', () => {
  assert.deepEqual(parseSlackEvent(Buffer.from('{"type":"url_verification","challenge":"abc"}'), 'C123'), { kind: 'challenge', challenge: 'abc' })
  assert.deepEqual(parseSlackEvent(raw, 'C123'), { kind: 'message', message: { eventId: 'Ev123', teamId: 'T123', channelId: 'C123', userId: 'U123', text: 'hello' } })
  assert.equal(parseSlackEvent(raw, 'C999').kind, 'ignored')
  for (const field of [{ subtype: 'bot_message' }, { bot_id: 'B123' }, { app_id: 'A123' }, { subtype: 'message_changed' }, { user: undefined }]) {
    const payload = JSON.parse(raw); Object.assign(payload.event, field)
    assert.equal(parseSlackEvent(Buffer.from(JSON.stringify(payload)), 'C123').kind, 'ignored')
  }
  const payload = JSON.parse(raw); payload.event.text = 'x'.repeat(5000)
  assert.equal(parseSlackEvent(Buffer.from(JSON.stringify(payload)), 'C123').message.text.length, 4000)
  assert.equal(parseSlackEvent(Buffer.from('{'), 'C123').kind, 'ignored')
})

test('Agent intake keeps only a valid signed parent thread reference', () => {
  const payload = JSON.parse(raw)
  Object.assign(payload.event, { type: 'app_mention', ts: '1740000000.000002', thread_ts: '1740000000.000001' })
  const parse = () => parseSlackEvent(Buffer.from(JSON.stringify(payload)), 'C123', true).message
  assert.equal(parse().threadTs, '1740000000.000001')
  delete payload.event.thread_ts
  assert.equal(parse().threadTs, '1740000000.000002')
  payload.event.thread_ts = '1740000000.000002/other'
  assert.equal(parse().threadTs, undefined)
  payload.event.thread_ts = null
  assert.equal(parse().threadTs, undefined)
  delete payload.event.thread_ts
  payload.event.ts = 1740000000.000002
  assert.equal(parse().threadTs, undefined)
  payload.event.type = 'message'
  payload.event.ts = '1740000000.000002'
  assert.equal(parseSlackEvent(Buffer.from(JSON.stringify(payload)), 'C123').message.threadTs, undefined)
})

