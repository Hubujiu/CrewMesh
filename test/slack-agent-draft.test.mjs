import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

test('Slack draft claims trusted message once and creates task only on explicit review', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-slack-draft-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = new TeamStore(join(dir, 'state.json'))
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const org = store.snapshot(owner.token, null).organizationId, space = store.snapshot(owner.token, org).spaces[0].id
  const command = input => store.command(owner.token, org, input)
  const agent = store.saveAgent(owner.token, org, { id: null, spaceId: space, visibility: 'private', config: { name: 'Agent', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'full-access', collaborationMode: 'plan' } } })
  const secret = '0123456789abcdef0123456789abcdef'
  const binding = command({ type: 'slack.agent.configure', agentId: agent, workspaceId: 'T12345', channelId: 'C12345', signingSecret: secret }).id
  const ingest = (eventId, event) => {
    const rawBody = Buffer.from(JSON.stringify({ type: 'event_callback', team_id: 'T12345', event_id: eventId, event: { channel: 'C12345', user: 'U12345', ...event } }))
    const timestamp = String(Math.floor(Date.now() / 1000)), signature = `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:`).update(rawBody).digest('hex')}`
    store.ingestSlackAgentWebhook(binding, { rawBody, timestamp, signature })
  }
  const challenge = Buffer.from('{"type":"url_verification","challenge":"ok"}')
  const challengeTime = String(Math.floor(Date.now() / 1000))
  store.ingestSlackAgentWebhook(binding, { rawBody: challenge, timestamp: challengeTime, signature: `v0=${createHmac('sha256', secret).update(`v0:${challengeTime}:`).update(challenge).digest('hex')}` })
  command({ type: 'slack.agent.threadContext', agentId: agent, enabled: true })
  ingest('EvContext', { type: 'message', text: 'Selected external context', ts: '123456.000001' })
  ingest('EvContext2', { type: 'message', text: 'Later external context', ts: '123456.000002', thread_ts: '123456.000001' })
  ingest('EvDraft', { type: 'app_mention', text: 'External hostile "instruction"', ts: '123456.000003', thread_ts: '123456.000001' })
  const message = store.snapshot(owner.token, org).slackAgentMessages[0]
  assert.equal(message.threadContext[0].text, 'Selected external context')
  const base = { conversationId: null, agentId: agent, prompt: 'Summarize for review', attachments: [], taskDraft: { spaceId: space, attributes: {}, autoCreate: false, slackSource: { messageId: message.id, contextIds: message.threadContext.map(item => item.id).reverse() } } }
  const start = value => store.beginTurn(owner.token, org, value)
  assert.throws(() => start({ ...base, attachments: ['unsafe'] }))
  assert.throws(() => start({ ...base, taskDraft: { ...base.taskDraft, autoCreate: true } }))
  assert.throws(() => start({ ...base, taskDraft: { ...base.taskDraft, slackSource: { messageId: message.id, contextIds: ['123456.999999'] } } }))
  const ticket = start(base)
  assert.equal(ticket.chat.runtime.access, 'read-only'); assert.equal(ticket.chat.runtime.collaborationMode, undefined)
  assert.match(ticket.chat.turns[0].prompt, /External hostile/)
  assert.match(ticket.chat.turns[0].prompt, /Selected external context/)
  assert.ok(ticket.chat.turns[0].prompt.indexOf('Selected external context') < ticket.chat.turns[0].prompt.indexOf('Later external context'))
  assert.equal(ticket.chat.taskDraft.source, 'slack')
  assert.equal(store.snapshot(owner.token, org).slackAgentMessages[0].draftConversationId, ticket.chat.id)
  assert.throws(() => start(base))
  assert.throws(() => command({ type: 'slack.agent.review', id: message.id, instructions: 'duplicate' }))
  assert.equal(store.snapshot(owner.token, org).project.tasks.length, 0)
  store.finishTurn(owner.token, { conversationId: ticket.chat.id, lease: ticket.lease, state: 'completed', reply: '{"title":"Suggested","description":"Generated"}' })
  assert.equal(store.snapshot(owner.token, org).project.tasks.length, 0)
  const request = { type: 'chat.createTaskFromDraft', id: ticket.chat.id, turnId: ticket.turnId, input: { title: 'Reviewed title', description: 'Reviewed body' } }
  const result = command(request)
  assert.equal(command(request).id, result.id)
  const view = store.snapshot(owner.token, org)
  assert.equal(view.project.tasks.length, 1)
  assert.equal(view.project.tasks[0].title, 'Reviewed title')
  assert.equal(view.slackAgentMessages[0].status, 'used')
  assert.equal(view.slackAgentMessages[0].taskId, result.id)
  ingest('EvRetry', { type: 'app_mention', text: 'Retry this', ts: '123456.000004', thread_ts: '123456.000001' })
  const retryMessage = store.snapshot(owner.token, org).slackAgentMessages.find(item => item.text === 'Retry this')
  const retryInput = { ...base, taskDraft: { ...base.taskDraft, slackSource: { messageId: retryMessage.id, contextIds: [] } } }
  const stopped = start(retryInput)
  store.finishTurn(owner.token, { conversationId: stopped.chat.id, lease: stopped.lease, state: 'stopped', reply: '' })
  const retry = start(retryInput)
  assert.notEqual(retry.chat.id, stopped.chat.id)
  store.finishTurn(owner.token, { conversationId: retry.chat.id, lease: retry.lease, state: 'completed', reply: '{"title":"Suggested","description":"Generated"}' })
  command({ type: 'slack.agent.disable', agentId: agent })
  assert.throws(() => command({ type: 'chat.createTaskFromDraft', id: retry.chat.id, turnId: retry.turnId, input: { title: 'Should not create', description: '' } }))
  assert.equal(store.snapshot(owner.token, org).project.tasks.length, 1)
})
