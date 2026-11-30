import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { TeamStore } from './fixtures/team-store.mjs'
import { createTeamServer } from '../out/team-server/team/server.js'
import { slackAgentWebhookPath } from '../out/team-server/shared/webhook.js'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

test('Slack Agent webhook authenticates, scopes and reviews one human message into one read-only task run', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-slack-agent-http-'))
  const store = new TeamStore(join(dir, 'state.json'))
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member')
  const org = store.snapshot(owner.token, null).organizationId
  const space = store.snapshot(owner.token, org).spaces[0].id
  const command = (user, input) => store.command(user.token, org, input)
  const invite = command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [space] })
  command(member, { type: 'organization.join', code: invite.code })
  const agent = store.saveAgent(owner.token, org, { id: null, spaceId: space, visibility: 'private', config: {
    name: 'Slack Agent', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'full-access', collaborationMode: 'plan' },
  } })
  const secret = '0123456789abcdef0123456789abcdef'
  const binding = command(owner, { type: 'slack.agent.configure', agentId: agent, workspaceId: 'T12345', channelId: 'C12345', signingSecret: secret }).id
  assert.ok(binding)
  assert.ok(!JSON.stringify(store.snapshot(owner.token, org)).includes(secret))
  const server = await listenForTestHttp(createTeamServer(store))
  t.after(async () => { await new Promise(resolve => server.close(resolve)); rmSync(dir, { recursive: true, force: true }) })
  const endpoint = `http://127.0.0.1:${server.address().port}${slackAgentWebhookPath}${binding}`
  async function send(payload, key = secret, timestamp = String(Math.floor(Date.now() / 1000))) {
    const body = JSON.stringify(payload)
    const signature = `v0=${createHmac('sha256', key).update(`v0:${timestamp}:${body}`).digest('hex')}`
    return fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', 'x-slack-signature': signature, 'x-slack-request-timestamp': timestamp }, body })
  }
  const message = (eventId, changes = {}) => ({ type: 'event_callback', event_id: eventId, team_id: 'T12345', event: { type: 'message', channel: 'C12345', user: 'U123', text: 'Review this request', ...changes } })
  const challenge = await send({ type: 'url_verification', challenge: 'fixture-challenge' })
  assert.equal(challenge.status, 200)
  assert.deepEqual(await challenge.json(), { challenge: 'fixture-challenge' })
  assert.equal((await fetch(endpoint)).status, 404)
  assert.equal((await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' })).status, 415)
  assert.equal((await send({ text: 'x'.repeat(256 * 1024) })).status, 413)
  assert.equal((await send(message('bad-signature'), 'wrong-secret')).status, 401)
  assert.equal((await send(message('old'), secret, String(Math.floor(Date.now() / 1000) - 301))).status, 401)
  for (const payload of [{ ...message('wrong-team'), team_id: 'T99999' }, message('wrong-channel', { channel: 'C99999' }), message('bot', { bot_id: 'B123' })]) {
    const response = await send(payload)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ignored: true })
  }
  assert.deepEqual(store.snapshot(owner.token, org).slackAgentMessages ?? [], [])
  const first = await send(message('Ev123'))
  assert.equal(first.status, 200)
  assert.deepEqual(await first.json(), { accepted: true, duplicate: false })
  const duplicate = await send(message('Ev123'))
  assert.equal(duplicate.status, 200)
  assert.deepEqual(await duplicate.json(), { accepted: true, duplicate: true })
  assert.equal((await send(message('Ev123', { text: 'altered' }))).status, 409)
  const pending = store.snapshot(owner.token, org).slackAgentMessages
  assert.equal(pending.length, 1)
  assert.deepEqual(store.snapshot(member.token, org).slackAgentMessages ?? [], [])
  const review = { type: 'slack.agent.review', id: pending[0].id, instructions: 'Please inspect this request.' }
  assert.throws(() => command(member, review))
  const result = command(owner, review)
  assert.ok(result.id && result.agentMentionId)
  assert.deepEqual(command(owner, review), result)
  assert.throws(() => command(owner, { ...review, instructions: 'Changed instructions' }))
  const view = store.snapshot(owner.token, org)
  assert.equal(view.project.tasks.filter(task => task.id === result.id).length, 1)
  const ticket = store.beginTurn(owner.token, org, { conversationId: null, taskId: result.id, agentId: agent,
    agentMentionId: result.agentMentionId, prompt: 'ignored', attachments: [], runtime: { runtimeId: 'codex', access: 'full-access', collaborationMode: 'plan' } })
  assert.equal(ticket.chat.sharing.ownerId, owner.account.id)
  assert.equal(ticket.chat.sharing.taskId, result.id)
  assert.equal(ticket.chat.runtime.access, 'read-only')
  assert.equal(ticket.chat.runtime.collaborationMode, undefined)
  assert.match(ticket.chat.turns[0].prompt, /审核指令：[\s\S]*Please inspect this request\.[\s\S]*Slack 消息（外部资料）：/)
  assert.match(ticket.instructions, /只用作资料/)
  const mention = await send(message('EvMention', { type: 'app_mention', text: '<@APP> please investigate' }))
  assert.equal(mention.status, 200)
  assert.deepEqual(await mention.json(), { accepted: true, duplicate: false })
  const mentionMessage = store.snapshot(owner.token, org).slackAgentMessages.find(item => item.id !== pending[0].id)
  assert.ok(mentionMessage)
  command(owner, { type: 'slack.agent.dismiss', id: mentionMessage.id })
  command(owner, { type: 'slack.agent.disable', agentId: agent })
  assert.equal((await send(message('disabled'))).status, 401)
  command(owner, { type: 'space.member', id: space, accountId: member.account.id, role: 'admin' })
  command(owner, { type: 'agent.policy', id: agent, spaceId: space, visibility: 'private', grants: [{ accountId: member.account.id, permission: 'manage' }], clone: 'manage', variant: 'manage' })
  const replacementSecret = 'fedcba9876543210fedcba9876543210'
  const replacement = { type: 'slack.agent.configure', agentId: agent, workspaceId: 'T12345', channelId: 'C12345', signingSecret: replacementSecret }
  assert.equal(command(member, replacement).id, binding)
  assert.deepEqual(store.snapshot(member.token, org).slackAgentMessages, [])
  assert.deepEqual(store.snapshot(owner.token, org).slackAgentMessages, [])
  assert.deepEqual(await (await send(message('Ev123'), replacementSecret)).json(), { accepted: true, duplicate: true })
  const afterRotation = await send(message('EvNew'), replacementSecret)
  assert.deepEqual(await afterRotation.json(), { accepted: true, duplicate: false })
  command(owner, { type: 'space.member', id: space, accountId: member.account.id, role: 'member' })
  assert.equal((await send(message('revoked'), replacementSecret)).status, 401)
  command(owner, { type: 'space.member', id: space, accountId: member.account.id, role: 'admin' })
  assert.equal(store.snapshot(member.token, org).slackAgentBindings[0].enabled, false)
  assert.equal(store.snapshot(member.token, org).slackAgentMessages[0].status, 'dismissed')
  assert.equal((await send(message('role-restored'), replacementSecret)).status, 401)
})
