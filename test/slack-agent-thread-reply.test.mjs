import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { TeamStore } from './fixtures/team-store.mjs'

test('Slack thread replies require completed review and protect retries and credentials', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-slack-reply-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json')
  const posts = []
  let outcome = { state: 'sent', ts: '123.000001' }
  const provider = {
    seal: (token, scope) => Buffer.from(`${scope}|${token}`).toString('base64'),
    open: (credential, scope) => { const [saved, token] = Buffer.from(credential, 'base64').toString().split('|'); assert.equal(saved, scope); return token },
    verify: async (_token, workspace) => { assert.equal(workspace, 'T12345') },
    post: async (token, input) => { posts.push({ token, ...input }); return outcome },
  }
  let store = new TeamStore(file, undefined, undefined, provider)
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const org = store.snapshot(owner.token, null).organizationId
  const view = () => store.snapshot(owner.token, org)
  const spaceId = view().spaces[0].id
  const agentId = store.saveAgent(owner.token, org, { id: null, spaceId, visibility: 'private', config: {
    name: 'Agent', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' },
  } })
  const command = input => store.command(owner.token, org, input)
  const reply = input => store.slackAgentReplyCommand(owner.token, org, input)
  const secret = '0123456789abcdef0123456789abcdef'
  const bindingId = command({ type: 'slack.agent.configure', agentId, workspaceId: 'T12345', channelId: 'C12345', signingSecret: secret }).id
  const botToken = 'xoxb-fixture-token-123456'
  await assert.rejects(reply({ type: 'slack.agent.configureReplies', agentId, botToken }))
  const challengeBody = Buffer.from(JSON.stringify({ type: 'url_verification', challenge: 'verify' }))
  const challengeTime = String(Math.floor(Date.now() / 1000))
  const challengeSignature = `v0=${createHmac('sha256', secret).update(`v0:${challengeTime}:`).update(challengeBody).digest('hex')}`
  store.ingestSlackAgentWebhook(bindingId, { rawBody: challengeBody, timestamp: challengeTime, signature: challengeSignature })
  await reply({ type: 'slack.agent.configureReplies', agentId, botToken })
  assert.equal(view().slackAgentBindings[0].replyEnabled, true)
  assert.ok(!JSON.stringify(view()).includes(botToken))
  const ingest = eventId => {
    const rawBody = Buffer.from(JSON.stringify({ type: 'event_callback', event_id: eventId, team_id: 'T12345', event: { type: 'message', channel: 'C12345', user: 'U123', text: 'External request', ts: '123456.000001' } }))
    const timestamp = String(Math.floor(Date.now() / 1000))
    const signature = `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:`).update(rawBody).digest('hex')}`
    store.ingestSlackAgentWebhook(bindingId, { rawBody, timestamp, signature })
    return view().slackAgentMessages.at(-1)
  }
  const makeReviewed = eventId => {
    const message = ingest(eventId)
    assert.equal(message.threadAvailable, true)
    const review = command({ type: 'slack.agent.review', id: message.id, instructions: 'Inspect this' })
    const ticket = store.beginTurn(owner.token, org, { conversationId: null, taskId: review.id, agentId, agentMentionId: review.agentMentionId, prompt: 'ignored', attachments: [] })
    return { message, ticket }
  }
  const outsider = await store.authenticate({ type: 'register', name: 'Other', email: 'other@example.test', password: 'temporary-test-password' })
  const first = makeReviewed('Ev1')
  assert.equal(view().slackAgentMessages[0].replyAvailable, undefined)
  await assert.rejects(store.slackAgentReplyCommand(outsider.token, org, { type: 'slack.agent.sendReply', id: first.message.id, text: 'No access' }))
  await assert.rejects(store.slackAgentReplyCommand(owner.token, 'unrelated-organization', { type: 'slack.agent.sendReply', id: first.message.id, text: 'No access' }))
  await assert.rejects(reply({ type: 'slack.agent.sendReply', id: first.message.id, text: 'Before completion' }))
  store.finishTurn(owner.token, { conversationId: first.ticket.chat.id, lease: first.ticket.lease, reply: 'Finished', state: 'completed' })
  assert.equal(view().slackAgentMessages[0].replyAvailable, true)
  await reply({ type: 'slack.agent.sendReply', id: first.message.id, text: 'Reviewed' })
  assert.deepEqual(posts[0], { token: botToken, channelId: 'C12345', threadTs: '123456.000001', text: 'Reviewed' })
  assert.equal(view().slackAgentMessages[0].reply.state, 'sent')
  await assert.rejects(reply({ type: 'slack.agent.sendReply', id: first.message.id, text: 'Duplicate' }))
  const second = makeReviewed('Ev2')
  store.finishTurn(owner.token, { conversationId: second.ticket.chat.id, lease: second.ticket.lease, reply: 'Finished', state: 'completed' })
  outcome = { state: 'failed', error: 'Rate limited', retryAt: Date.now() + 60000 }
  await reply({ type: 'slack.agent.sendReply', id: second.message.id, text: 'Later' })
  await assert.rejects(reply({ type: 'slack.agent.sendReply', id: second.message.id, text: 'Too soon' }))
  assert.equal(view().slackAgentMessages.find(item => item.id === second.message.id).reply.state, 'failed')
  const noTimestampBody = Buffer.from(JSON.stringify({ type: 'event_callback', event_id: 'EvNoTime', team_id: 'T12345', event: { type: 'message', channel: 'C12345', user: 'U123', text: 'No timestamp' } }))
  const noTimestampTime = String(Math.floor(Date.now() / 1000))
  const noTimestampSignature = `v0=${createHmac('sha256', secret).update(`v0:${noTimestampTime}:`).update(noTimestampBody).digest('hex')}`
  store.ingestSlackAgentWebhook(bindingId, { rawBody: noTimestampBody, timestamp: noTimestampTime, signature: noTimestampSignature })
  assert.equal(view().slackAgentMessages.at(-1).threadAvailable, undefined)
  const third = makeReviewed('Ev3')
  store.finishTurn(owner.token, { conversationId: third.ticket.chat.id, lease: third.ticket.lease, reply: 'Finished', state: 'completed' })
  provider.post = async () => new Promise(() => {})
  void reply({ type: 'slack.agent.sendReply', id: third.message.id, text: 'In flight' })
  assert.equal(view().slackAgentMessages.find(item => item.id === third.message.id).reply.state, 'sending')
  await assert.rejects(reply({ type: 'slack.agent.sendReply', id: third.message.id, text: 'Concurrent' }))
  assert.ok(!readFileSync(file, 'utf8').includes(botToken))
  store = new TeamStore(file, undefined, undefined, provider)
  assert.equal(view().slackAgentMessages.find(item => item.id === third.message.id).reply.state, 'uncertain')
  await assert.rejects(reply({ type: 'slack.agent.sendReply', id: third.message.id, text: 'After restart' }))
  assert.equal(view().slackAgentMessages[0].reply.state, 'sent')
  command({ type: 'slack.agent.configure', agentId, workspaceId: 'T12345', channelId: 'C99999', signingSecret: secret })
  assert.equal(view().slackAgentBindings[0].replyEnabled, false)
  assert.deepEqual(view().slackAgentMessages[0].replyChannel, { workspaceId: 'T12345', channelId: 'C12345' })
  assert.equal(view().slackAgentMessages[0].threadAvailable, true)
  assert.equal(view().slackAgentMessages[0].replyAvailable, undefined)
})
