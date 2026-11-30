import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

test('signed thread context is opt-in, bounded, scoped and cleared', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-slack-thread-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = new TeamStore(join(dir, 'state.json'))
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const org = store.snapshot(owner.token, null).organizationId
  const view = () => store.snapshot(owner.token, org)
  const spaceId = view().spaces[0].id
  const agentId = store.saveAgent(owner.token, org, { id: null, spaceId, visibility: 'private', config: { name: 'Agent', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' } } })
  const command = input => store.command(owner.token, org, input)
  const secret = '0123456789abcdef0123456789abcdef'
  const bindingId = command({ type: 'slack.agent.configure', agentId, workspaceId: 'T12345', channelId: 'C12345', signingSecret: secret }).id
  const send = payload => {
    const rawBody = Buffer.from(JSON.stringify(payload))
    const timestamp = String(Math.floor(Date.now() / 1000))
    const signature = `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:`).update(rawBody).digest('hex')}`
    return store.ingestSlackAgentWebhook(bindingId, { rawBody, timestamp, signature })
  }
  const event = (id, type, ts, root = '100.000001', text = id) => ({ type: 'event_callback', event_id: id, team_id: 'T12345', event: { type, channel: 'C12345', user: 'U123', text, ts, thread_ts: root } })
  assert.throws(() => command({ type: 'slack.agent.threadContext', agentId, enabled: true }))
  send({ type: 'url_verification', challenge: 'verify' })
  command({ type: 'slack.agent.threadContext', agentId, enabled: true })
  for (let i = 1; i <= 10; i++) send(event(`Ev${i}`, 'message', `100.${String(i + 1).padStart(6, '0')}`))
  send(event('OtherThread', 'message', '100.000015', '99.000001'))
  send(event('Later', 'message', '100.000099'))
  assert.equal(view().slackAgentMessages.length, 0)
  send(event('Mention', 'app_mention', '100.000020'))
  let message = view().slackAgentMessages[0]
  assert.deepEqual(message.threadContext.map(item => item.text), ['Ev3', 'Ev4', 'Ev5', 'Ev6', 'Ev7', 'Ev8', 'Ev9', 'Ev10'])
  send(event('LateEarlier', 'message', '100.000019'))
  assert.deepEqual(view().slackAgentMessages[0].threadContext.map(item => item.text), ['Ev4', 'Ev5', 'Ev6', 'Ev7', 'Ev8', 'Ev9', 'Ev10', 'LateEarlier'])
  const realNow = Date.now
  try {
    Date.now = () => realNow() + 61 * 60_000
    assert.deepEqual(view().slackAgentMessages[0].threadContext, [])
  } finally { Date.now = realNow }
  command({ type: 'slack.agent.threadContext', agentId, enabled: false })
  assert.deepEqual(view().slackAgentMessages[0].threadContext, [])
  command({ type: 'slack.agent.threadContext', agentId, enabled: true })
  send(event('Mention2', 'app_mention', '100.000030'))
  message = view().slackAgentMessages.at(-1)
  assert.deepEqual(message.threadContext, [])
  command({ type: 'slack.agent.threadContext', agentId, enabled: false })
  send(event('Legacy', 'message', '100.000040'))
  assert.equal(view().slackAgentMessages.at(-1).text, 'Legacy')
})
