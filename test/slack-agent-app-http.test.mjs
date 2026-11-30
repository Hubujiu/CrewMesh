import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { slackAgentActionId, slackAgentActionPath, slackAgentAppOAuthPath } from '../out/team-server/shared/slack-agent-app.js'
import { createTeamServer } from '../out/team-server/team/server.js'
import { createSlackAgentAppProvider } from '../out/team-server/team/slack-agent-app.js'
import { createSlackAgentReplyProvider } from '../out/team-server/team/slack-agent-replies.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

test('Agent application installs and converts a signed Slack message shortcut to an explicitly reviewed task', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-agent-app-http-'))
  const file = join(directory, 'state.json')
  const env = { CREWMESH_SLACK_PUBLIC_URL: 'https://team.example.test', CREWMESH_SLACK_TOKEN_KEY: Buffer.alloc(32, 4).toString('base64') }
  const configToken = 'xoxe.xoxp-config-token-1234567890'
  const clientId = '12345.67890'
  const clientSecret = 'abcdefabcdefabcdefabcdefabcdefab'
  const signingSecret = '1234567890abcdef1234567890abcdef'
  const botToken = 'xoxb-fixture-bot-token-123456'
  const methods = []
  let localOrigin
  let grantedScope = 'app_mentions:read,chat:write,commands'
  const slackFetch = async (url, init) => {
    const path = new URL(url).pathname
    methods.push(path)
    if (path === '/api/apps.manifest.create') {
      assert.equal(new Headers(init.headers).get('authorization'), `Bearer ${configToken}`)
      return Response.json({ ok: true, app_id: 'A12345', credentials: { client_id: clientId, client_secret: clientSecret, signing_secret: signingSecret } })
    }
    if (path === '/api/apps.manifest.update') {
      assert.equal(new Headers(init.headers).get('authorization'), `Bearer ${configToken}`)
      const body = JSON.parse(init.body)
      const manifest = JSON.parse(body.manifest)
      const target = new URL(manifest.settings.event_subscriptions.request_url)
      assert.equal(target.origin, env.CREWMESH_SLACK_PUBLIC_URL)
      assert.equal(manifest.settings.interactivity.request_url, env.CREWMESH_SLACK_PUBLIC_URL + slackAgentActionPath + target.pathname.split('/').at(-1))
      const raw = JSON.stringify({ type: 'url_verification', challenge: 'fixture-challenge' })
      const timestamp = String(Math.floor(Date.now() / 1000))
      const signature = `v0=${createHmac('sha256', signingSecret).update(`v0:${timestamp}:${raw}`).digest('hex')}`
      const challenge = await fetch(localOrigin + target.pathname, { method: 'POST', headers: { 'content-type': 'application/json', 'x-slack-signature': signature, 'x-slack-request-timestamp': timestamp }, body: raw })
      assert.equal(challenge.status, 200)
      assert.deepEqual(await challenge.json(), { challenge: 'fixture-challenge' })
      return Response.json({ ok: true })
    }
    if (path === '/api/oauth.v2.access') {
      const fields = new URLSearchParams(init.body)
      assert.equal(fields.get('code'), 'fixture-code')
      assert.equal(fields.get('redirect_uri'), env.CREWMESH_SLACK_PUBLIC_URL + slackAgentAppOAuthPath)
      assert.equal(new Headers(init.headers).get('authorization'), `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`)
      return Response.json({ ok: true, token_type: 'bot', app_id: 'A12345', team: { id: 'T12345' }, scope: grantedScope, access_token: botToken })
    }
    assert.equal(path, '/api/auth.test')
    assert.equal(new Headers(init.headers).get('authorization'), `Bearer ${botToken}`)
    return Response.json({ ok: true, team_id: 'T12345', bot_id: 'B12345' })
  }
  const provider = createSlackAgentAppProvider(env, slackFetch)
  const replies = createSlackAgentReplyProvider(env, slackFetch)
  assert.ok(provider && replies)
  const workspaceProvider = {
    authorizationUrl: state => `https://slack.com/oauth/v2/authorize?state=${state}`,
    exchange: async () => ({ workspaceId: 'T12345', workspaceName: 'Fixture', botToken: 'fixture-workspace-token' }),
    seal: token => Buffer.from(token).toString('base64'),
  }
  const identityProvider = {
    authorizationUrl: ({ state }) => `https://slack.com/openid/connect/authorize?state=${state}`,
    exchange: async () => ({ workspaceId: 'T12345', userId: 'U12345' }),
  }
  const store = new TeamStore(file, undefined, undefined, replies, workspaceProvider, identityProvider, undefined, provider)
  const receipts = []
  const server = await listenForTestHttp(createTeamServer(store, undefined, undefined, undefined, async info => { receipts.push(info) }))
  localOrigin = `http://127.0.0.1:${server.address().port}`
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await rm(directory, { recursive: true, force: true }) })
  async function request(method, input, token, organizationId) {
    const response = await fetch(`${localOrigin}/api/workspace`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ method, input, organizationId }) })
    return { status: response.status, ...await response.json() }
  }
  const { result: owner } = await request('authenticate', { type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const { result: initial } = await request('snapshot', undefined, owner.token)
  const org = initial.organizationId
  const saved = await request('saveAgent', { id: null, spaceId: initial.spaces[0].id, visibility: 'private', config: { name: 'Agent', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' } } }, owner.token, org)
  assert.equal(saved.status, 200)
  const agentId = saved.result
  const command = input => request('command', input, owner.token, org)
  const created = await command({ type: 'slack.agent.app.create', agentId, workspaceId: 'T12345', channelId: 'C12345', name: 'Fixture', configurationToken: configToken })
  assert.equal(created.status, 200)
  assert.ok(created.result.id)
  const configured = await command({ type: 'slack.agent.app.configureEvents', agentId, configurationToken: configToken })
  assert.equal(configured.status, 200)
  const installed = await command({ type: 'slack.agent.app.install', agentId })
  const authorization = new URL(installed.result.slackAuthorizationUrl)
  assert.equal(authorization.searchParams.get('redirect_uri'), env.CREWMESH_SLACK_PUBLIC_URL + slackAgentAppOAuthPath)
  const state = authorization.searchParams.get('state')
  const callback = () => fetch(`${localOrigin}${slackAgentAppOAuthPath}?${new URLSearchParams({ state, code: 'fixture-code' })}`, { redirect: 'manual' })
  const responses = await Promise.all([callback(), callback()])
  assert.ok(responses.every(response => response.status === 303 && response.headers.get('referrer-policy') === 'no-referrer'))
  const locations = responses.map(response => response.headers.get('location')).sort()
  assert.deepEqual(locations, ['/integrations/slack/oauth/result?status=connected', '/integrations/slack/oauth/result?status=expired'])
  assert.deepEqual(methods, ['/api/apps.manifest.create', '/api/apps.manifest.update', '/api/oauth.v2.access', '/api/auth.test'])
  const receipt = await fetch(localOrigin + locations[0])
  const html = await receipt.text()
  assert.match(html, /返回 CrewMesh/)
  for (const value of [state, 'fixture-code', configToken, clientSecret, signingSecret, botToken]) assert.ok(!html.includes(value))
  const snapshot = (await request('snapshot', undefined, owner.token, org)).result
  assert.equal(snapshot.supportsSlackAgentMessageActions, true)
  assert.equal(snapshot.slackAgentBindings[0].application.install, 'installed')
  assert.equal(snapshot.slackAgentBindings[0].application.messageShortcut, true)
  const credentialsBeforeUpgrade = JSON.parse(await readFile(file, 'utf8')).slackAgentBindings[0].replyCredential
  const startHistoryUpgrade = async () => {
    const response = await command({ type: 'slack.agent.app.install', agentId, historyScope: 'channels:history' })
    assert.equal(response.status, 200)
    const url = new URL(response.result.slackAuthorizationUrl)
    assert.ok(url.searchParams.get('scope').split(',').includes('channels:history'))
    return url.searchParams.get('state')
  }
  const historyCallback = stateValue => fetch(`${localOrigin}${slackAgentAppOAuthPath}?${new URLSearchParams({ state: stateValue, code: 'fixture-code' })}`, { redirect: 'manual' })
  const missingHistoryGrant = await historyCallback(await startHistoryUpgrade())
  assert.equal(missingHistoryGrant.status, 303)
  assert.equal(missingHistoryGrant.headers.get('location'), '/integrations/slack/oauth/result?status=failed')
  assert.equal(JSON.parse(await readFile(file, 'utf8')).slackAgentBindings[0].replyCredential, credentialsBeforeUpgrade)
  assert.equal((await request('snapshot', undefined, owner.token, org)).result.slackAgentBindings[0].replyEnabled, true)
  grantedScope += ',channels:history'
  const upgraded = await historyCallback(await startHistoryUpgrade())
  assert.equal(upgraded.status, 303)
  assert.equal(upgraded.headers.get('location'), '/integrations/slack/oauth/result?status=connected')
  const shortcutUrl = localOrigin + slackAgentActionPath + created.result.id
  const responseUrl = 'https://hooks.slack.com/actions/T12345/1234567890/private-response'
  const slackMessage = { type: 'message', user: 'U23456', ts: '123456.000002', text: 'Review keyboard submission' }
  const shortcut = { type: 'message_action', callback_id: slackAgentActionId, team: { id: 'T12345' }, channel: { id: 'C12345' },
    user: { id: 'U12345' }, message: slackMessage, response_url: responseUrl, trigger_id: 'private-trigger' }
  async function click(payload = shortcut, { signatureValid = true, contentType = 'application/x-www-form-urlencoded' } = {}) {
    const body = new URLSearchParams({ payload: JSON.stringify(payload) }).toString()
    const timestamp = String(Math.floor(Date.now() / 1000))
    const signature = `v0=${createHmac('sha256', signatureValid ? signingSecret : 'bad').update(`v0:${timestamp}:${body}`).digest('hex')}`
    return fetch(shortcutUrl, { method: 'POST', headers: { 'content-type': contentType, 'x-slack-signature': signature, 'x-slack-request-timestamp': timestamp }, body })
  }
  assert.equal((await click(shortcut, { signatureValid: false })).status, 401)
  assert.equal((await click(shortcut, { contentType: 'application/json' })).status, 415)
  assert.equal((await click({ ...shortcut, callback_id: 'unsupported' })).status, 400)
  assert.equal(receipts.length, 0)
  const noIdentity = await click()
  assert.equal(noIdentity.status, 200)
  assert.equal(await noIdentity.text(), '')
  assert.equal(receipts.at(-1).accepted, false)
  assert.equal(store.snapshot(owner.token, org).slackAgentMessages.length, 0)
  const stateFrom = async type => new URL((await command({ type })).result.slackAuthorizationUrl).searchParams.get('state')
  assert.equal(await store.completeSlackWorkspaceAuthorization({ state: await stateFrom('slack.workspace.start'), code: 'mock' }), 'connected')
  assert.equal(await store.completeSlackIdentityAuthorization({ state: await stateFrom('slack.identity.start'), code: 'mock' }), 'connected')
  for (const payload of [{ ...shortcut, user: { id: 'U99999' } }, { ...shortcut, channel: { id: 'C99999' } }, { ...shortcut, api_app_id: 'A99999' }]) {
    assert.equal((await click(payload)).status, 200)
    assert.equal(receipts.at(-1).accepted, false)
  }
  assert.equal(store.snapshot(owner.token, org).slackAgentMessages.length, 0)
  assert.equal((await click()).status, 200)
  assert.deepEqual(receipts.at(-1), { accepted: true, duplicate: false, responseUrl })
  assert.equal((await click()).status, 200)
  assert.deepEqual(receipts.at(-1), { accepted: true, duplicate: true, responseUrl })
  const pending = store.snapshot(owner.token, org)
  assert.equal(pending.slackAgentMessages.length, 1)
  assert.equal(pending.slackAgentMessages[0].source, 'message_action')
  assert.equal(pending.project.tasks.length, 0)
  const ticket = store.beginTurn(owner.token, org, { conversationId: null, agentId, prompt: 'Summarize the selected Slack message', attachments: [],
    taskDraft: { spaceId: initial.spaces[0].id, attributes: {}, autoCreate: false, slackSource: { messageId: pending.slackAgentMessages[0].id, contextIds: [] } } })
  assert.match(ticket.chat.turns[0].prompt, /Review keyboard submission/)
  assert.equal(ticket.chat.runtime.access, 'read-only')
  store.finishTurn(owner.token, { conversationId: ticket.chat.id, lease: ticket.lease, state: 'completed', reply: '{"title":"Fixture","description":"Keyboard submission"}' })
  assert.equal(store.snapshot(owner.token, org).project.tasks.length, 0)
  const task = await command({ type: 'chat.createTaskFromDraft', id: ticket.chat.id, turnId: ticket.turnId, input: { title: 'Reviewed keyboard submission', description: 'Add keyboard confirmation.' } })
  assert.equal(task.status, 200)
  assert.equal(store.snapshot(owner.token, org).slackAgentMessages[0].taskId, task.result.id)
  await command({ type: 'slack.identity.disconnect' })
  assert.equal((await click({ ...shortcut, message: { ...slackMessage, ts: '123456.000003' } })).status, 200)
  assert.equal(receipts.at(-1).accepted, false)
  assert.equal(store.snapshot(owner.token, org).slackAgentMessages.length, 1)
  const savedText = await readFile(file, 'utf8')
  for (const value of [state, configToken, clientSecret, signingSecret, botToken, responseUrl, shortcut.trigger_id]) {
    assert.ok(!savedText.includes(value))
    assert.ok(!JSON.stringify(snapshot).includes(value))
  }
})
