import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchSlackAgentHistory, SlackAgentHistoryError } from '../out/team-server/team/slack-agent-history.js'
const token = 'xoxb-1234567890-fixture', root = '123456.000001', anchor = '123456.000005'
const input = { channelId: 'C12345', messageTs: anchor, threadTs: root, kind: 'thread' }
const msg = (ts, extra = {}) => ({ type: 'message', user: 'U12345', ts, text: `message ${ts}`, ...extra })
const json = data => new Response(JSON.stringify(data))

test('fetches one bounded thread page, retaining only chronological human members', async () => {
  let call
  const result = await fetchSlackAgentHistory(token, input, async (url, options) => { call = { url: new URL(url), options }; return json({ ok: true, has_more: true, messages: [
    msg('123456.000004', { thread_ts: root }), msg(root), msg('123456.000002', { thread_ts: root }), msg(anchor, { thread_ts: root }),
    msg('123456.000003', { thread_ts: '123450.000001' }), msg('123456.000003', { thread_ts: root, bot_id: 'B12345' }),
  ] }) })
  assert.equal(call.url.origin + call.url.pathname, 'https://slack.com/api/conversations.replies')
  assert.equal(call.url.searchParams.get('limit'), '15'); assert.equal(call.url.searchParams.get('latest'), anchor)
  assert.equal(call.url.searchParams.get('ts'), root); assert.equal(call.url.searchParams.get('inclusive'), 'false')
  assert.equal(call.options.method, 'GET'); assert.equal(call.options.redirect, 'error')
  assert.equal(call.options.headers.authorization, `Bearer ${token}`)
  assert.deepEqual(result.items.map(item => item.id), [root, '123456.000002', '123456.000004'])
  assert.equal(result.truncated, true)
})
test('channel history omits replies and rejects invalid input', async () => {
  let path
  const result = await fetchSlackAgentHistory(token, { ...input, kind: 'channel' }, async url => { path = url; return json({ ok: true, messages: [msg(root, { thread_ts: root }), msg('123456.000002', { thread_ts: root })] }) })
  assert.match(path, /conversations\.history\?/); assert.deepEqual(result.items.map(item => item.id), [root])
  await assert.rejects(fetchSlackAgentHistory(token, { ...input, channelId: 'https://evil' }), error => error instanceof SlackAgentHistoryError && error.state === 'invalid')
})
test('rate limit, scope and unknown failures are safe and do not leak credentials', async () => {
  await assert.rejects(fetchSlackAgentHistory(token, input, async () => new Response('', { status: 429, headers: { 'retry-after': '8' } })), error => error.state === 'rate_limited' && error.retryAt >= Date.now() + 7000)
  await assert.rejects(fetchSlackAgentHistory(token, input, async () => json({ ok: false, error: 'missing_scope' })), error => error.state === 'missing_scope')
  await assert.rejects(fetchSlackAgentHistory(token, input, async () => { throw new Error(token) }), error => error.state === 'unavailable' && !error.message.includes(token))
})
test('cursor and time continuations make progress with filtered messages', async () => {
  let query
  const result = await fetchSlackAgentHistory(token, input, async () => json({ ok: true, has_more: true, response_metadata: { next_cursor: 'YWJjZA==' }, messages: [msg(root)] }))
  assert.deepEqual(result.next, { cursor: 'YWJjZA==' })
  await fetchSlackAgentHistory(token, { ...input, continuation: result.next }, async url => { query = new URL(url).searchParams; return json({ ok: true, messages: [] }) })
  assert.equal(query.get('cursor'), 'YWJjZA==')
  const thread = await fetchSlackAgentHistory(token, input, async () => json({ ok: true, has_more: true, messages: [msg('123456.000002', { thread_ts: root, bot_id: 'B12345' })] }))
  assert.deepEqual(thread.next, { boundaryTs: '123456.000002' }); assert.deepEqual(thread.items, [])
  await fetchSlackAgentHistory(token, { ...input, continuation: thread.next }, async url => { query = new URL(url).searchParams; return json({ ok: true, messages: [] }) })
  assert.equal(query.get('oldest'), '123456.000002'); assert.equal(query.get('latest'), anchor)
  const channel = await fetchSlackAgentHistory(token, { ...input, kind: 'channel' }, async () => json({ ok: true, has_more: true, messages: [msg('123456.000004', { reply_count: 2 }), msg('123456.000002', { bot_id: 'B12345' })] }))
  assert.deepEqual(channel.next, { boundaryTs: '123456.000002' }); assert.equal(channel.items[0].threadRoot, true)
  await fetchSlackAgentHistory(token, { ...input, kind: 'channel', continuation: channel.next }, async url => { query = new URL(url).searchParams; return json({ ok: true, messages: [] }) })
  assert.equal(query.get('latest'), '123456.000002')
  const continued = await fetchSlackAgentHistory(token, { ...input, kind: 'channel', continuation: channel.next }, async () => json({
    ok: true, response_metadata: { next_cursor: 'Y2hhbm5lbA==' }, messages: [msg(root)],
  }))
  assert.deepEqual(continued.next, { cursor: 'Y2hhbm5lbA==', boundaryTs: '123456.000002' })
  await fetchSlackAgentHistory(token, { ...input, kind: 'channel', continuation: continued.next }, async url => {
    query = new URL(url).searchParams
    return json({ ok: true, response_metadata: { next_cursor: '' }, messages: [] })
  })
  assert.equal(query.get('latest'), '123456.000002')
  assert.equal(query.get('cursor'), 'Y2hhbm5lbA==')
  await assert.rejects(fetchSlackAgentHistory(token, { ...input, continuation: { boundaryTs: anchor } }), error => error.state === 'invalid')
  await assert.rejects(fetchSlackAgentHistory(token, { ...input, continuation: { cursor: 'bad&evil=1' } }), error => error.state === 'invalid')
})
