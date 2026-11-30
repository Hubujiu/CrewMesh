import assert from 'node:assert/strict'
import test from 'node:test'
import { createSlackLinkPreviewProvider, parseSlackLinkEvent } from '../out/team-server/team/slack-link-preview.js'

const origin = 'https://team.example.test', org = '11111111-1111-4111-8111-111111111111', id = '22222222-2222-4222-8222-222222222222'
const url = `${origin}/task/${id}?organization=${org}`
const event = { type: 'event_callback', api_app_id: 'A12345', team_id: 'T12345', event_id: 'Ev12345', event: {
  type: 'link_shared', user: 'U12345', channel: 'C12345', thread_ts: '123456.123456', source: 'conversations_history', is_bot_user_member: true, links: [{ url }] } }
const parse = value => parseSlackLinkEvent(Buffer.from(JSON.stringify(value)), 'A12345', origin)
const env = { CREWMESH_SLACK_TOKEN_KEY: Buffer.alloc(32, 7).toString('base64') }
const token = 'xoxb-1234567890-fixture-secret'

test('accepts challenge and exact, unique task URLs only for posted channel events', () => {
  assert.deepEqual(parse({ type: 'url_verification', challenge: 'abc' }), { kind: 'challenge', challenge: 'abc' })
  assert.deepEqual(parse(event), { kind: 'event', event: { eventId: 'Ev12345', workspaceId: 'T12345', channelId: 'C12345', userId: 'U12345', threadTs: '123456.123456', tasks: [{ organizationId: org, taskId: id }] } })
  assert.equal(parse({ ...event, event: { ...event.event, source: undefined } }).kind, 'event')
  for (const change of [{ source: 'composer' }, { channel: 'COMPOSER' }, { is_unfurl_refresh: true }, { is_bot_user_member: false }, { user: 'BAD' }]) {
    assert.equal(parse({ ...event, event: { ...event.event, ...change } }).kind, 'ignored')
  }
  for (const bad of [url + '&x=1', url + '#x', url.replace('https://', 'http://'), url.replace('/task/', '/task/%32'), url.replace('team.example.test', 'evil.example.test')]) {
    assert.equal(parse({ ...event, event: { ...event.event, links: [{ url: bad }] } }).kind, 'ignored')
  }
  assert.equal(parse({ ...event, event: { ...event.event, links: [{ url }, { url }] } }).event.tasks.length, 1)
  assert.equal(parse({ ...event, api_app_id: 'A99999' }).kind, 'ignored')
  assert.equal(parse({ ...event, event: { ...event.event, channel_id: 'COMPOSER' } }).kind, 'ignored')
  assert.equal(parse({ ...event, event: { ...event.event, channel_id: 'C12345' } }).kind, 'event')
  for (const change of [{ event_id: ['Ev12345'] }, { team_id: ['T12345'] }, { event: { ...event.event, channel: ['C12345'] } }, { event: { ...event.event, user: ['U12345'] } }]) {
    assert.equal(parse({ ...event, ...change }).kind, 'ignored')
  }
})

test('composer event requires consistent opaque id and produces generic unfurl only', async () => {
  const composer = { ...event, event: { type: 'link_shared', user: 'U12345', channel_id: 'COMPOSER', source: 'composer',
    unfurl_id: 'U12345-opaque.123', message_ts: 'U12345-opaque.123', links: [{ url }] } }
  assert.deepEqual(parse(composer), { kind: 'event', event: { eventId: 'Ev12345', workspaceId: 'T12345', channelId: 'COMPOSER', userId: 'U12345', unfurlId: 'U12345-opaque.123', tasks: [{ organizationId: org, taskId: id }] } })
  assert.equal(parse({ ...composer, event: { ...composer.event, channel_id: undefined, message_ts: undefined } }).kind, 'event')
  for (const change of [{ channel: 'C12345' }, { channel_id: 'C12345' }, { message_ts: 'different' }, { thread_ts: '123.456' },
    { unfurl_id: ['opaque'] }, { unfurl_id: '' }, { is_unfurl_refresh: true }, { bot_id: 'B12345' }]) {
    assert.equal(parse({ ...composer, event: { ...composer.event, ...change } }).kind, 'ignored')
  }
  let call
  const provider = createSlackLinkPreviewProvider(origin, env, async (url, options) => { call = { url, options }; return new Response('{"ok":true}') })
  assert.equal(await provider.unfurl(token, { unfurlId: 'U12345-opaque.123', tasks: [{ organizationId: org, taskId: id }] }), 'sent')
  assert.equal(call.url, 'https://slack.com/api/chat.unfurl')
  assert.equal(call.options.redirect, 'error')
  const body = JSON.parse(call.options.body), card = body.unfurls[url]
  assert.equal(body.source, 'composer'); assert.equal(body.unfurl_id, 'U12345-opaque.123')
  assert.deepEqual(Object.keys(body.unfurls), [url])
  assert.equal(card.preview.elements[0].text, 'CrewMesh 任务')
  assert.equal(card.blocks[0].text.text, 'CrewMesh 任务')
  assert.doesNotMatch(JSON.stringify(card), /DEV-1|title|status|秘密/)
  assert.equal(await provider.unfurl(token, { unfurlId: 'bad/uri', tasks: [{ organizationId: org, taskId: id }] }), 'failed')
  for (const [response, expected] of [[{ ok: false, error: 'missing_scope' }, 'failed'], [{ ok: false, error: 'internal_error' }, 'uncertain'], [{ unexpected: true }, 'uncertain']]) {
    const testProvider = createSlackLinkPreviewProvider(origin, env, async () => new Response(JSON.stringify(response)))
    assert.equal(await testProvider.unfurl(token, { unfurlId: 'opaque', tasks: [{ organizationId: org, taskId: id }] }), expected)
  }
})

test('posts only ephemeral escaped preview to a fixed endpoint and validates result', async () => {
  let result = { ok: true, message_ts: '123456.123456' }, call
  const provider = createSlackLinkPreviewProvider(origin, env, async (url, options) => { call = { url, options }; return new Response(JSON.stringify(result)) })
  const input = { channelId: 'C12345', userId: 'U12345', threadTs: '123.456', tasks: [{ id, organizationId: org, key: 'DEV-1', title: 'Hi <@U999> & team', status: '进行中' }] }
  assert.equal(await provider.post(token, input), 'sent')
  assert.equal(call.url, 'https://slack.com/api/chat.postEphemeral')
  assert.equal(call.options.redirect, 'error')
  const body = JSON.parse(call.options.body)
  assert.equal(body.user, 'U12345'); assert.equal(body.thread_ts, '123.456')
  assert.equal(body.blocks[1].elements[0].text, `<${url}|在 CrewMesh 打开>`)
  assert.equal(body.blocks[0].text.text, 'DEV-1 · Hi <@U999> & team\n状态：进行中')
  assert.equal(body.blocks[0].text.emoji, false)
  assert.equal(body.mrkdwn, false); assert.equal(body.unfurl_links, false); assert.equal(body.unfurl_media, false)
  assert.match(body.text, /&lt;@U999&gt; &amp;/)
  result = { ok: false, error: 'user_not_in_channel' }
  assert.equal(await provider.post(token, input), 'failed')
  result = { ok: false, error: 'internal_error' }
  assert.equal(await provider.post(token, input), 'uncertain')
  result = { ok: true }
  assert.equal(await provider.post(token, input), 'uncertain')
})
