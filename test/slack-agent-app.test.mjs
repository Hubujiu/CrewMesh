import test from 'node:test'
import assert from 'node:assert/strict'
import { createSlackAgentAppProvider } from '../out/team-server/team/slack-agent-app.js'

const env = { CREWMESH_SLACK_PUBLIC_URL: 'https://team.example.test', CREWMESH_SLACK_TOKEN_KEY: Buffer.alloc(32, 7).toString('base64') }
const config = 'xoxe.xoxp-1234567890-fixture', secret = '0123456789abcdef0123456789abcdef', token = 'xoxb-1234567890-fixture'
const bindingId = '11111111-1111-4111-8111-111111111111', clientId = '123456.789012', workspaceId = 'T12345', appId = 'A12345'
const json = data => new Response(JSON.stringify(data))

test('creates app without events then configures fixed event URL and scoped encrypted secret', async () => {
  const calls = []
  const provider = createSlackAgentAppProvider(env, async (url, options) => {
    calls.push({ url, options })
    return json(url.endsWith('apps.manifest.create') ? { ok: true, app_id: appId, credentials: { client_id: clientId, client_secret: secret, signing_secret: secret } } : { ok: true })
  })
  assert.deepEqual(await provider.create(config, 'Fixture Agent'), { state: 'created', appId, clientId, clientSecret: secret, signingSecret: secret })
  const initial = JSON.parse(JSON.parse(calls[0].options.body).manifest)
  assert.deepEqual(initial.oauth_config.scopes.bot, ['app_mentions:read', 'chat:write'])
  assert.equal(initial.settings, undefined)
  assert.deepEqual(initial.oauth_config.redirect_urls, ['https://team.example.test/integrations/slack/agent/oauth/callback'])
  await provider.configureEvents(config, { appId, name: 'Fixture Agent', bindingId })
  const update = JSON.parse(JSON.parse(calls[1].options.body).manifest)
  assert.deepEqual(update.settings.event_subscriptions, { request_url: `https://team.example.test/webhooks/slack-agent/${bindingId}`, bot_events: ['app_mention'] })
  assert.deepEqual(update.settings.interactivity, { is_enabled: true, request_url: `https://team.example.test/integrations/slack/agent/actions/${bindingId}` })
  assert.deepEqual(update.features.shortcuts.map(({ type, callback_id }) => [type, callback_id]), [['message', 'crewmesh_task_draft']])
  assert.ok(update.oauth_config.scopes.bot.includes('commands'))
  assert.ok(calls.every(call => call.options.redirect === 'error'))
  const sealed = provider.sealClientSecret(secret, 'binding')
  assert.equal(provider.openClientSecret(sealed, 'binding'), secret)
  assert.throws(() => provider.openClientSecret(sealed, 'other'))
  assert.ok(!sealed.includes(secret))
})

test('validates app and workspace on OAuth exchange and never exposes provider errors', async () => {
  let bad = false
  let exchangeRequest
  const provider = createSlackAgentAppProvider(env, async (url, options) => {
    if (url.endsWith('auth.test')) return json({ ok: true, team_id: workspaceId, bot_id: 'B12345' })
    exchangeRequest = options
    return json({ ok: true, token_type: 'bot', app_id: bad ? 'A99999' : appId, team: { id: workspaceId }, scope: 'chat:write,app_mentions:read', access_token: token })
  })
  const state = Buffer.alloc(32, 4).toString('base64url'), url = new URL(provider.authorize({ state, clientId, workspaceId }))
  assert.equal(url.origin + url.pathname, 'https://slack.com/oauth/v2/authorize')
  assert.equal(url.searchParams.get('team'), workspaceId)
  assert.equal(url.searchParams.get('scope'), 'app_mentions:read,chat:write')
  assert.ok(new URL(provider.authorize({ state, clientId, workspaceId, messageShortcut: true })).searchParams.get('scope').split(',').includes('commands'))
  assert.equal(await provider.exchange({ code: 'code.fixture', clientId, clientSecret: secret, workspaceId, appId }), token)
  assert.equal(exchangeRequest.headers['content-type'], 'application/x-www-form-urlencoded')
  assert.equal(exchangeRequest.headers.authorization, 'Basic ' + Buffer.from(clientId + ':' + secret).toString('base64'))
  assert.deepEqual(Object.fromEntries(new URLSearchParams(exchangeRequest.body)), { code: 'code.fixture', redirect_uri: url.searchParams.get('redirect_uri') })
  await assert.rejects(provider.exchange({ code: 'code.fixture', clientId, clientSecret: secret, workspaceId, appId, messageShortcut: true }), /安装验证失败/)
  bad = true
  await assert.rejects(provider.exchange({ code: 'code.fixture', clientId, clientSecret: secret, workspaceId, appId }), error => !error.message.includes(secret))
  assert.ok(!provider.sealBot(token, 'binding').includes(token))
})

test('creation errors distinguish known rejection from ambiguous result', async () => {
  let payload = { ok: false, error: 'invalid_manifest' }
  const provider = createSlackAgentAppProvider(env, async () => json(payload))
  assert.equal((await provider.create(config, 'Fixture')).state, 'failed')
  payload = { ok: false, error: 'internal_error' }
  assert.equal((await provider.create(config, 'Fixture')).state, 'uncertain')
  payload = { ok: true }
  assert.equal((await provider.create(config, 'Fixture')).state, 'uncertain')
  payload = { ok: true, app_id: [appId], credentials: { client_id: clientId, client_secret: secret, signing_secret: secret } }
  assert.equal((await provider.create(config, 'Fixture')).state, 'uncertain')
  assert.equal((await provider.create('xoxp-not-config-token', 'Fixture')).state, 'failed')
  assert.equal(createSlackAgentAppProvider({ ...env, CREWMESH_SLACK_PUBLIC_URL: 'http://unsafe.test' }), undefined)
})
