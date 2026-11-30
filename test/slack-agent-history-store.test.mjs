import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'
import { createSlackAgentReplyProvider } from '../out/team-server/team/slack-agent-replies.js'
import { createTeamServer } from '../out/team-server/team/server.js'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

test('Slack history is explicitly fetched, authorized, bounded to the source and selectable for a draft', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-slack-history-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const requests = []
  let holdHistory
  let rateHistory = false
  let pagingMode = false
  let waitingHistory
  const provider = createSlackAgentReplyProvider({ CREWMESH_SLACK_TOKEN_KEY: Buffer.alloc(32, 4).toString('base64') }, async (url, init) => {
    const target = new URL(url)
    requests.push({ path: target.pathname, query: target.searchParams, authorization: new Headers(init.headers).get('authorization') })
    if (target.pathname === '/api/auth.test') return Response.json({ ok: true, team_id: 'T12345', bot_id: 'B12345' })
    if (rateHistory) return new Response('', { status: 429, headers: { 'retry-after': '30' } })
    if (holdHistory) await new Promise(resolve => { waitingHistory = resolve })
    if (pagingMode && target.pathname === '/api/conversations.history') {
      if (target.searchParams.get('cursor')) return Response.json({ ok: true, has_more: false, messages: [
        { type: 'message', user: 'U12345', ts: '123454.000001', text: 'Older channel page' },
        { type: 'message', user: 'U12345', ts: '123456.000001', text: 'Same item via channel' },
      ] })
      return Response.json({ ok: true, has_more: true, response_metadata: { next_cursor: 'private-server-cursor' }, messages: [
        { type: 'message', user: 'U12345', ts: '123455.000002', text: 'Other thread root', reply_count: 2 },
        { type: 'message', user: 'U12345', ts: '123456.000001', text: 'Same item via channel' },
        { type: 'message', user: 'U12345', ts: '123456.000004', text: 'Future channel excluded' },
      ] })
    }
    if (pagingMode && target.pathname === '/api/conversations.replies' && target.searchParams.get('ts') === '123455.000002') {
      return Response.json({ ok: true, has_more: false, messages: [
        { type: 'message', user: 'U12345', ts: '123455.000002', text: 'Other thread root' },
        { type: 'message', user: 'U12345', ts: '123455.000003', thread_ts: '123455.000002', text: 'Selected other reply' },
        { type: 'message', user: 'U12345', ts: '123456.000004', thread_ts: '123455.000002', text: 'Future reply excluded' },
      ] })
    }
    return Response.json({ ok: true, has_more: false, messages: [
      { type: 'message', user: 'U12345', ts: '123456.000001', thread_ts: '123455.000001', text: 'Earlier signed Slack history' },
      { type: 'message', user: 'U12345', ts: '123456.000003', thread_ts: '123455.000001', text: 'Current source must be excluded' },
      { type: 'message', user: 'U12345', ts: '123456.000004', thread_ts: '123455.000001', text: 'Later must be excluded' },
      { type: 'message', bot_id: 'B999', ts: '123456.000002', thread_ts: '123455.000001', text: 'Bot must be excluded' },
    ] })
  })
  const store = new TeamStore(join(directory, 'state.json'), undefined, undefined, provider)
  const server = await listenForTestHttp(createTeamServer(store))
  t.after(async () => { await new Promise(resolve => server.close(resolve)) })
  const base = `http://127.0.0.1:${server.address().port}`
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner')
  const other = await register('Other')
  const org = store.snapshot(owner.token, null).organizationId
  const spaceId = store.snapshot(owner.token, org).spaces[0].id
  const command = (user, input) => store.command(user.token, org, input)
  const invite = command(owner, { type: 'organization.invite', email: other.account.email, role: 'member', spaces: [spaceId] })
  command(other, { type: 'organization.join', code: invite.code })
  const agentId = store.saveAgent(owner.token, org, { id: null, spaceId, visibility: 'private', config: { name: 'Agent', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' } } })
  const secret = '0123456789abcdef0123456789abcdef'
  const bindingId = command(owner, { type: 'slack.agent.configure', agentId, workspaceId: 'T12345', channelId: 'C12345', signingSecret: secret }).id
  const send = payload => {
    const rawBody = Buffer.from(JSON.stringify(payload)), timestamp = String(Math.floor(Date.now() / 1000))
    const signature = `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:`).update(rawBody).digest('hex')}`
    store.ingestSlackAgentWebhook(bindingId, { rawBody, timestamp, signature })
  }
  send({ type: 'url_verification', challenge: 'ok' })
  command(owner, { type: 'slack.agent.threadContext', agentId, enabled: true })
  await store.slackAgentReplyCommand(owner.token, org, { type: 'slack.agent.configureReplies', agentId, botToken: 'xoxb-fixture-token-123456' })
  const mention = (eventId, ts) => send({ type: 'event_callback', team_id: 'T12345', event_id: eventId, event: { type: 'app_mention', channel: 'C12345', user: 'U12345', text: 'Prepare task', ts, thread_ts: '123455.000001' } })
  mention('Ev1', '123456.000003')
  const snapshot = () => store.snapshot(owner.token, org)
  let message = snapshot().slackAgentMessages[0]
  assert.equal(message.historyAvailable.thread, true)
  assert.equal(message.historyAvailable.channel, true)
  assert.equal(requests.filter(item => item.path.includes('conversations.')).length, 0)
  await assert.rejects(store.slackAgentHistoryCommand(other.token, org, { type: 'slack.agent.loadHistory', id: message.id, kind: 'thread' }))
  const loadOverHttp = async (id, kind, extra = {}) => fetch(`${base}/api/workspace`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${owner.token}` }, body: JSON.stringify({ method: 'command', organizationId: org, input: { type: 'slack.agent.loadHistory', id, kind, ...extra } }) })
  assert.equal((await loadOverHttp(message.id, 'thread')).status, 200)
  const threadRequest = requests.find(item => item.path === '/api/conversations.replies')
  assert.equal(threadRequest.query.get('channel'), 'C12345')
  assert.equal(threadRequest.query.get('ts'), '123455.000001')
  assert.equal(threadRequest.query.get('latest'), '123456.000003')
  assert.equal(threadRequest.query.get('inclusive'), 'false')
  assert.equal(threadRequest.authorization, 'Bearer xoxb-fixture-token-123456')
  message = snapshot().slackAgentMessages[0]
  assert.equal(message.history.thread.count, 1)
  assert.deepEqual(message.threadContext.map(item => item.text), ['Earlier signed Slack history'])
  assert.ok(!readFileSync(join(directory, 'state.json'), 'utf8').includes('Earlier signed Slack history'))
  pagingMode = true
  assert.notEqual((await loadOverHttp(message.id, 'thread', { threadRootId: '123455.999999' })).status, 200)
  assert.equal((await loadOverHttp(message.id, 'channel')).status, 200)
  message = snapshot().slackAgentMessages[0]
  assert.equal(message.history.channel.hasMore, true)
  assert.ok(!JSON.stringify(message).includes('private-server-cursor'))
  const root = message.threadContext.find(item => item.id === '123455.000002')
  assert.equal(root.threadRoot, true)
  assert.equal(message.threadContext.filter(item => item.id === '123456.000001').length, 1)
  assert.notEqual((await loadOverHttp(message.id, 'channel', { more: true, cursor: 'caller-supplied' })).status, 200)
  assert.equal((await loadOverHttp(message.id, 'channel', { more: true })).status, 200)
  const channelCalls = requests.filter(item => item.path === '/api/conversations.history')
  assert.equal(channelCalls.at(-1).query.get('cursor'), 'private-server-cursor')
  message = snapshot().slackAgentMessages[0]
  assert.equal(message.history.channel.hasMore, false)
  assert.ok(message.threadContext.some(item => item.text === 'Older channel page'))
  assert.equal((await loadOverHttp(message.id, 'thread', { threadRootId: root.id })).status, 200)
  const otherThreadRequest = requests.filter(item => item.path === '/api/conversations.replies').at(-1)
  assert.equal(otherThreadRequest.query.get('ts'), root.id)
  assert.equal(otherThreadRequest.query.get('latest'), '123456.000003')
  message = snapshot().slackAgentMessages[0]
  assert.equal(message.historyThreads.find(item => item.rootId === root.id).count, 1)
  const selectedOther = message.threadContext.find(item => item.text === 'Selected other reply')
  assert.equal(selectedOther.threadRootId, root.id)
  assert.ok(!message.threadContext.some(item => item.text.includes('Future')))
  assert.ok(!JSON.stringify(message).includes('private-server-cursor'))
  const ticket = store.beginTurn(owner.token, org, { conversationId: null, agentId, prompt: 'Summarize selected material', attachments: [], taskDraft: { spaceId, attributes: {}, autoCreate: false, slackSource: { messageId: message.id, contextIds: [selectedOther.id] } } })
  assert.equal(ticket.chat.runtime.access, 'read-only')
  assert.match(ticket.chat.turns[0].prompt, /Selected other reply/)
  assert.doesNotMatch(ticket.chat.turns[0].prompt, /Earlier signed Slack history|Other thread root|Older channel page/)
  assert.doesNotMatch(ticket.chat.turns[0].prompt, /Later must be excluded/)
  store.finishTurn(owner.token, { conversationId: ticket.chat.id, lease: ticket.lease, state: 'stopped', reply: '' })
  pagingMode = false
  mention('Ev2', '123456.000005')
  const second = snapshot().slackAgentMessages.find(item => item.id !== message.id)
  rateHistory = true
  const limited = await loadOverHttp(second.id, 'thread')
  assert.notEqual(limited.status, 200)
  assert.match(JSON.stringify(await limited.json()), /限流|频繁/)
  const countBeforeRetry = requests.length
  const cooling = await loadOverHttp(second.id, 'thread')
  assert.notEqual(cooling.status, 200)
  assert.match(JSON.stringify(await cooling.json()), /限流/)
  assert.equal(requests.length, countBeforeRetry)
  rateHistory = false
  holdHistory = true
  const pending = store.slackAgentHistoryCommand(owner.token, org, { type: 'slack.agent.loadHistory', id: second.id, kind: 'channel' })
  while (!waitingHistory) await new Promise(resolve => setTimeout(resolve, 1))
  command(owner, { type: 'slack.agent.disable', agentId })
  waitingHistory()
  await assert.rejects(pending)
  assert.equal(snapshot().slackAgentMessages.find(item => item.id === second.id)?.history, undefined)
})
