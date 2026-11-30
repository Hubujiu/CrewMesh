import assert from 'node:assert/strict'
import test from 'node:test'
import { createSlackAgentReplyProvider } from '../out/team-server/team/slack-agent-replies.js'

const key = Buffer.alloc(32, 7).toString('base64')
const token = 'xoxb-1234567890-fixture-secret'
const input = { channelId: 'C12345', threadTs: '1730000000.123456', text: 'Hello <@U123> & <!here> https://example.test' }
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers })

test('scoped credentials are authenticated, randomized and reject malformed keys and tokens', () => {
  assert.equal(createSlackAgentReplyProvider({}), undefined)
  assert.equal(createSlackAgentReplyProvider({ CREWMESH_SLACK_TOKEN_KEY: 'bad' }), undefined)
  const provider = createSlackAgentReplyProvider({ CREWMESH_SLACK_TOKEN_KEY: key })
  const a = provider.seal(token, 'org:agent'), b = provider.seal(token, 'org:agent')
  assert.notEqual(a, b)
  assert.ok(!a.includes(token))
  assert.equal(provider.open(a, 'org:agent'), token)
  assert.throws(() => provider.open(a, 'other'))
  assert.throws(() => provider.open(`${a}x`, 'org:agent'))
  assert.throws(() => provider.seal('xoxp-user-token-123', 'org:agent'))
})

test('fixed Slack endpoints verify bot workspace and post escaped plain text to original thread', async () => {
  const calls = []
  const provider = createSlackAgentReplyProvider({ CREWMESH_SLACK_TOKEN_KEY: key }, async (url, options) => {
    calls.push({ url, options })
    return url.endsWith('auth.test') ? json({ ok: true, team_id: 'T12345', bot_id: 'B12345' }) : json({ ok: true, channel: input.channelId, ts: '1730000001.123456' })
  })
  await provider.verify(token, 'T12345')
  await assert.rejects(provider.verify(token, 'T99999'))
  assert.deepEqual(await provider.post(token, input), { state: 'sent', ts: '1730000001.123456' })
  assert.equal(calls[0].url, 'https://slack.com/api/auth.test')
  const post = calls.at(-1)
  assert.equal(post.url, 'https://slack.com/api/chat.postMessage')
  assert.equal(post.options.redirect, 'error')
  assert.equal(post.options.headers.authorization, `Bearer ${token}`)
  assert.deepEqual(JSON.parse(post.options.body), { channel: input.channelId, thread_ts: input.threadTs, reply_broadcast: false,
    text: 'Hello &lt;@U123&gt; &amp; &lt;!here&gt; https://example.test', mrkdwn: false, parse: 'none', link_names: false, unfurl_links: false, unfurl_media: false })
})

test('definitive Slack failures are retryable but ambiguous results never claim failure', async () => {
  let response = json({ ok: false, error: 'not_in_channel' })
  const provider = createSlackAgentReplyProvider({ CREWMESH_SLACK_TOKEN_KEY: key }, async () => response)
  assert.equal((await provider.post(token, input)).state, 'failed')
  for (const error of ['internal_error', 'fatal_error', 'request_timeout', 'unrecognized']) {
    response = json({ ok: false, error })
    assert.equal((await provider.post(token, input)).state, 'uncertain')
  }
  response = json({ ok: false, error: 'missing_scope' })
  assert.match((await provider.post(token, input)).error, /chat:write/)
  response = new Response('', { status: 429, headers: { 'retry-after': '7' } })
  const before = Date.now(), limited = await provider.post(token, input)
  assert.equal(limited.state, 'failed')
  assert.ok(limited.retryAt >= before + 7000)
  response = new Response('', { status: 429 })
  assert.ok((await provider.post(token, input)).retryAt >= Date.now() + 59000)
  response = new Response('', { status: 503 })
  assert.equal((await provider.post(token, input)).state, 'uncertain')
  response = json({ ok: true })
  assert.equal((await provider.post(token, input)).state, 'uncertain')
  response = json({ ok: true, channel: 'C99999', ts: '1730000001.123456' })
  assert.equal((await provider.post(token, input)).state, 'uncertain')
  response = new Response('not json')
  assert.equal((await provider.post(token, input)).state, 'uncertain')
  const broken = createSlackAgentReplyProvider({ CREWMESH_SLACK_TOKEN_KEY: key }, async () => { throw new Error(token) })
  const result = await broken.post(token, input)
  assert.equal(result.state, 'uncertain')
  assert.ok(!JSON.stringify(result).includes(token))
})
