import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { parseSlackAgentAction, sendSlackAgentActionReceipt } from '../out/team-server/team/slack-agent-actions.js'

const secret = '0123456789abcdef0123456789abcdef'
const original = { type: 'message_action', callback_id: 'crewmesh_task_draft', team: { id: 'T12345' }, channel: { id: 'C12345' },
  user: { id: 'U12345', team_id: 'T12345' }, message: { type: 'message', user: 'U99999', ts: '123456.000001', text: '  Hello <@U12345>  ' },
  trigger_id: 'secret-trigger', response_url: 'https://private.example.test', token: 'secret-token' }
function request(body, key = secret) {
  const rawBody = Buffer.from(new URLSearchParams({ payload: JSON.stringify(body) }).toString()), timestamp = String(Math.floor(Date.now() / 1000))
  return { rawBody, timestamp, signature: `v0=${createHmac('sha256', key).update(`v0:${timestamp}:`).update(rawBody).digest('hex')}` }
}
test('signed documented message shortcut yields minimal identity and exact text', () => {
  const result = parseSlackAgentAction(secret, request(original))
  assert.deepEqual(result, { workspaceId: 'T12345', channelId: 'C12345', userId: 'U12345', messageTs: '123456.000001', threadTs: '123456.000001', text: '  Hello <@U12345>  ' })
  assert.doesNotMatch(JSON.stringify(result), /secret|private/)
  const threaded = { ...original, api_app_id: 'A12345', message: { ...original.message, thread_ts: '123455.000001' } }
  assert.equal(parseSlackAgentAction(secret, request(threaded)).threadTs, '123455.000001')
  assert.equal(parseSlackAgentAction(secret, request(threaded)).appId, 'A12345')
})
test('rejects forgery, duplicate payload, bad identity and non-human message', () => {
  assert.throws(() => parseSlackAgentAction(secret, request(original, 'wrong')))
  for (const input of [{ ...original, type: 'shortcut' }, { ...original, callback_id: 'other' }, { ...original, team: null },
    { ...original, user: { id: 'U12345', team_id: 'T99999' } }, { ...original, team_id: 'T99999' },
    { ...original, message: { ...original.message, bot_id: 'B12345' } }, { ...original, message: { ...original.message, subtype: 'message_changed' } },
    { ...original, message: { ...original.message, text: '' } }, { ...original, api_app_id: ['A12345'] }]) assert.throws(() => parseSlackAgentAction(secret, request(input)))
  const duplicate = Buffer.from(`${new URLSearchParams({ payload: JSON.stringify(original) })}&payload=x`), timestamp = String(Math.floor(Date.now() / 1000))
  assert.throws(() => parseSlackAgentAction(secret, { rawBody: duplicate, timestamp, signature: `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:`).update(duplicate).digest('hex')}` }))
})

test('only an authenticated same-workspace Slack response URL can receive private receipts', async () => {
  const url = 'https://hooks.slack.com/actions/T12345/123456789/response-fixture'
  for (const candidate of [url.replace('T12345', 'T99999'), url.replace('hooks.slack.com', 'hooks.slack.com.example.test'), url + '?token=extra', url.replace('https:', 'http:')]) {
    assert.equal(parseSlackAgentAction(secret, request({ ...original, response_url: candidate })).responseUrl, undefined)
  }
  const { responseUrl } = parseSlackAgentAction(secret, request({ ...original, response_url: url }))
  const sent = []
  await sendSlackAgentActionReceipt({ responseUrl, accepted: true }, async (target, options) => {
    sent.push({ target, options })
    return new Response(null, { status: 200 })
  })
  assert.equal(sent.length, 1)
  assert.equal(sent[0].target, url)
  assert.equal(sent[0].options.redirect, 'error')
  assert.deepEqual(JSON.parse(sent[0].options.body), { response_type: 'ephemeral', text: '消息已加入 CrewMesh 的 Slack 任务助手。返回桌面即可审阅并生成任务。', replace_original: false, unfurl_links: false })
})
