import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

test('Slack Agent app setup is explicit, encrypted, resumable and single-use', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-slack-app-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json')
  const signingSecret = '1234567890abcdef1234567890abcdef'
  const clientSecret = 'abcdefabcdefabcdefabcdefabcdefab'
  let created = 0
  const provider = {
    publicOrigin: 'https://example.test',
    create: async () => { created++; return { state: 'created', appId: 'A12345', clientId: '1.2', clientSecret, signingSecret } },
    configureEvents: async () => {},
    sealClientSecret: (value, scope) => Buffer.from(`${scope}|${value}`).toString('base64'),
    openClientSecret: (sealed, scope) => { const [saved, value] = Buffer.from(sealed, 'base64').toString().split('|'); assert.equal(saved, scope); return value },
    authorize: ({ state }) => `https://example.test/oauth?state=${state}`,
    exchange: async input => { assert.equal(input.clientSecret, clientSecret); return 'xoxb-bot-secret' },
    sealBot: value => Buffer.from(value).toString('base64'),
  }
  const store = new TeamStore(file, undefined, undefined, undefined, undefined, undefined, undefined, provider)
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const org = store.snapshot(owner.token, null).organizationId
  const view = () => store.snapshot(owner.token, org)
  const spaceId = view().spaces[0].id
  const agentId = store.saveAgent(owner.token, org, { id: null, spaceId, visibility: 'private', config: { name: 'Agent', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' } } })
  const run = command => store.slackAgentAppCommand(owner.token, org, command)
  const configToken = 'xoxe.xoxp-private-config-token'
  const first = await run({ type: 'slack.agent.app.create', agentId, workspaceId: 'T12345', channelId: 'C12345', name: 'Fixture', configurationToken: configToken })
  assert.ok(first.id)
  assert.equal(created, 1)
  assert.equal(view().slackAgentBindings[0].application.phase, 'created')
  assert.ok(!readFileSync(file, 'utf8').includes(clientSecret))
  assert.ok(!readFileSync(file, 'utf8').includes(signingSecret))
  assert.ok(!readFileSync(file, 'utf8').includes(configToken))
  await assert.rejects(run({ type: 'slack.agent.app.create', agentId, workspaceId: 'T12345', channelId: 'C12345', name: 'Fixture', configurationToken: configToken }))
  await run({ type: 'slack.agent.app.configureEvents', agentId, configurationToken: configToken })
  await assert.rejects(run({ type: 'slack.agent.app.install', agentId }))
  const send = payload => {
    const rawBody = Buffer.from(JSON.stringify(payload)), timestamp = String(Math.floor(Date.now() / 1000))
    const signature = `v0=${createHmac('sha256', signingSecret).update(`v0:${timestamp}:`).update(rawBody).digest('hex')}`
    return store.ingestSlackAgentWebhook(first.id, { rawBody, timestamp, signature })
  }
  assert.deepEqual(send({ type: 'url_verification', challenge: 'ok' }), { challenge: 'ok' })
  const forgedApp = { type: 'event_callback', api_app_id: 'A99999', event_id: 'Ev1', team_id: 'T12345', event: { type: 'app_mention', channel: 'C12345', user: 'U123', text: 'wrong app' } }
  assert.deepEqual(send(forgedApp), { ignored: true })
  const install = await run({ type: 'slack.agent.app.install', agentId })
  const state = new URL(install.slackAuthorizationUrl).searchParams.get('state')
  assert.equal(await store.completeSlackAgentAppAuthorization({ state, code: 'ok' }), 'connected')
  assert.equal(await store.completeSlackAgentAppAuthorization({ state, code: 'ok' }), 'expired')
  assert.equal(view().slackAgentBindings[0].application.install, 'installed')
  assert.equal(view().slackAgentBindings[0].replyEnabled, true)
  await run({ type: 'slack.agent.app.abandon', agentId })
  assert.equal(view().slackAgentBindings[0].enabled, false)
  provider.create = async () => ({ state: 'uncertain', message: 'connection lost' })
  assert.deepEqual(await run({ type: 'slack.agent.app.create', agentId, workspaceId: 'T12345', channelId: 'C12345', name: 'Fixture', configurationToken: configToken }), {})
  assert.equal(view().slackAgentBindings[0].application.phase, 'creation_uncertain')
  await assert.rejects(run({ type: 'slack.agent.app.create', agentId, workspaceId: 'T12345', channelId: 'C12345', name: 'Fixture', configurationToken: configToken }))
  await run({ type: 'slack.agent.app.abandon', agentId })
  provider.create = async () => new Promise(() => {})
  void run({ type: 'slack.agent.app.create', agentId, workspaceId: 'T12345', channelId: 'C12345', name: 'Fixture', configurationToken: configToken })
  assert.equal(view().slackAgentBindings[0].application.phase, 'creating')
  const restarted = new TeamStore(file, undefined, undefined, undefined, undefined, undefined, undefined, provider)
  assert.equal(restarted.snapshot(owner.token, org).slackAgentBindings[0].application.phase, 'creation_uncertain')
})
