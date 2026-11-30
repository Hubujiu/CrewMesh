import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { slackWorkspaceEventsPath } from '../out/team-server/shared/slack-assistant.js'
import { slackIdentityOAuthPath } from '../out/team-server/shared/slack-identity.js'
import { slackWorkspaceOAuthPath } from '../out/team-server/shared/slack-workspace.js'
import { createTeamServer } from '../out/team-server/team/server.js'
import { createSlackAgentReplyProvider } from '../out/team-server/team/slack-agent-replies.js'
import { createSlackWorkspaceOAuth } from '../out/team-server/team/slack-workspace-oauth.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

test('Slack personal assistant queues signed DMs and replies exactly once to their original thread', async t => {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-test-slack-dms-'))
  const file = join(root, 'workspace.json')
  const config = { appId: 'A12345', signingSecret: 'fixture-signing-key', publicOrigin: 'https://team.example.test' }
  const env = { CREWMESH_SLACK_PUBLIC_URL: config.publicOrigin, CREWMESH_SLACK_TOKEN_KEY: Buffer.alloc(32, 41).toString('base64'),
    CREWMESH_SLACK_CLIENT_ID: '123456.789012', CREWMESH_SLACK_CLIENT_SECRET: '0123456789abcdef0123456789abcdef' }
  const token = 'xoxb-12345678-assistant-dm-fixture'
  const posts = []
  let postOverride
  const request = async (url, options) => {
    if (url === 'https://slack.com/api/oauth.v2.access') {
      const code = new URLSearchParams(options.body).get('code')
      return Response.json({ ok: true, access_token: token, token_type: 'bot', app_id: code === 'wrong-app' ? 'A99999' : config.appId,
        scope: code === 'missing-scope' ? 'chat:write,commands' : 'chat:write,commands,im:history', team: { id: 'T12345', name: 'Slack QA' } })
    }
    assert.equal(new Headers(options.headers).get('authorization'), `Bearer ${token}`)
    if (url === 'https://slack.com/api/auth.test') return Response.json({ ok: true, team_id: 'T12345', bot_id: 'B12345' })
    assert.equal(url, 'https://slack.com/api/chat.postMessage')
    const post = JSON.parse(options.body)
    posts.push(post)
    if (postOverride) return postOverride()
    return Response.json({ ok: true, channel: post.channel, ts: '1800000000.000002' })
  }
  const identity = {
    authorizationUrl: ({ state }) => `https://slack.com/openid/connect/authorize?state=${state}`,
    exchange: async () => ({ workspaceId: 'T12345', userId: 'U12345' }),
  }
  const replies = createSlackAgentReplyProvider(env, request)
  let oauth = createSlackWorkspaceOAuth(env, request, config.appId)
  const grant = { authorizationUrl: (...args) => oauth.authorizationUrl(...args), exchange: (...args) => oauth.exchange(...args), seal: (...args) => oauth.seal(...args) }
  const storeFor = path => new TeamStore(path, undefined, undefined, replies, grant, identity, undefined, undefined, config)
  const store = storeFor(file)
  // Include link-preview routing on the same app URL to exercise coexistence.
  const server = await listenForTestHttp(createTeamServer(store, undefined, config, config, undefined, config))
  const base = `http://127.0.0.1:${server.address().port}`
  t.after(async () => {
    await new Promise(done => server.close(done))
    assert.equal(dirname(resolve(root)), resolve(tmpdir()))
    assert.match(basename(root), /^crewmesh-test-slack-dms-/)
    await rm(root, { recursive: true, force: true })
  })
  const register = name => store.authenticate({ type: 'register', name, email: name + '@example.test', password: 'temporary-assistant-fixture-password' })
  const owner = await register('owner'), member = await register('member'), guest = await register('guest')
  const organizationId = store.snapshot(owner.token, null).organizationId
  const admin = input => store.command(owner.token, organizationId, input)
  const spaceId = admin({ type: 'space.create', key: 'MSG', name: 'Messages', description: '', visibility: 'private' }).id
  const restrictedId = admin({ type: 'space.create', key: 'HIDE', name: 'Restricted', description: '', visibility: 'private' }).id
  for (const [profile, role] of [[member, 'member'], [guest, 'guest']]) {
    const invite = admin({ type: 'organization.invite', email: profile.account.email, role, spaces: [spaceId] })
    store.command(profile.token, null, { type: 'organization.join', code: invite.code })
  }
  const snapshot = (user = member) => store.snapshot(user.token, organizationId)
  const connection = () => snapshot().slackAssistant
  async function call(method, input, user = member) {
    const response = await fetch(base + '/api/workspace', { method: 'POST', headers: {
      'content-type': 'application/json', authorization: `Bearer ${user.token}`,
    }, body: JSON.stringify({ method, input, organizationId }) })
    return { status: response.status, ...(await response.json()) }
  }
  async function connect(type, user, path, code, scope) {
    const start = await call('command', { type }, user)
    assert.equal(start.status, 200)
    const authorize = new URL(start.result.slackAuthorizationUrl)
    if (scope) assert.equal(authorize.searchParams.get('scope'), scope)
    if (type === 'slack.workspace.refresh') assert.equal(authorize.searchParams.get('team'), 'T12345')
    const redirect = new URL(path, base)
    redirect.searchParams.set('state', authorize.searchParams.get('state'))
    redirect.searchParams.set('code', code)
    return (await fetch(redirect, { redirect: 'manual' })).headers.get('location')
  }
  const ts = () => (Date.now() / 1000).toFixed(6)
  const dm = (eventId, fields = {}, envelope = {}) => ({ type: 'event_callback', team_id: 'T12345', api_app_id: config.appId, event_id: eventId,
    event: { type: 'message', channel_type: 'im', user: 'U12345', channel: 'D12345', text: 'Slack request ' + eventId, ts: ts(), ...fields }, ...envelope })
  async function deliver(payload, { skew = 0, tamper = false } = {}) {
    const raw = JSON.stringify(payload)
    const timestamp = String(Math.floor(Date.now() / 1000) - skew)
    const signature = createHmac('sha256', config.signingSecret).update(`v0:${timestamp}:${raw}`).digest('hex')
    const response = await fetch(base + slackWorkspaceEventsPath, { method: 'POST', body: raw, headers: {
      'content-type': 'application/json', 'x-slack-request-timestamp': timestamp, 'x-slack-signature': 'v0=' + (tamper ? '0'.repeat(64) : signature),
    } })
    return { status: response.status, body: await response.json() }
  }
  const begin = (item, overrides = {}, user = member) => call('beginTurn', {
    conversationId: item.conversationId, builtInAssistantSpaceId: item.conversationId === null ? item.spaceId : undefined,
    slackAssistantMessageId: item.id, prompt: 'untrusted renderer prompt', attachments: [], ...overrides,
  }, user)
  const finish = (ticket, reply) => call('finishTurn', { conversationId: ticket.chat.id, lease: ticket.lease, state: 'completed', reply })
  const waitFor = async fn => {
    for (let deadline = Date.now() + 4000; Date.now() < deadline; ) {
      if (fn()) return
      await delay(20)
    }
    assert.fail('Timed out while waiting for the Slack reply outbox')
  }

  assert.equal(connection().setup, 'workspace-required')
  assert.equal(snapshot(guest).slackAssistant, undefined)
  assert.match(await connect('slack.workspace.start', owner, slackWorkspaceOAuthPath, 'old', 'chat:write,commands'), /status=connected$/)
  assert.equal(connection().setup, 'scope-required')
  assert.equal((await call('command', { type: 'slack.assistant.bind', spaceId })).status, 400)
  const challenge = { type: 'url_verification', challenge: 'shared-event-url' }
  assert.equal((await deliver(challenge, { tamper: true })).status, 401)
  assert.equal((await deliver(challenge, { skew: 301 })).status, 401)
  assert.deepEqual((await deliver(challenge)).body, { challenge: 'shared-event-url' })

  oauth = createSlackWorkspaceOAuth(env, request, config.appId, false, false, true)
  for (const code of ['missing-scope', 'wrong-app']) {
    assert.match(await connect('slack.workspace.refresh', owner, slackWorkspaceOAuthPath, code, 'chat:write,commands,im:history'), /status=failed$/)
    assert.equal(connection().setup, 'scope-required')
  }
  assert.match(await connect('slack.workspace.refresh', owner, slackWorkspaceOAuthPath, 'upgraded', 'chat:write,commands,im:history'), /status=connected$/)
  assert.equal(connection().setup, 'identity-required')
  assert.match(await connect('slack.identity.start', member, slackIdentityOAuthPath, 'identity'), /status=connected$/)
  assert.equal(connection().setup, 'ready')
  assert.equal(connection().botUrl, 'https://slack.com/app_redirect?team=T12345&app=A12345')
  assert.equal(connection().eventsUrl, config.publicOrigin + slackWorkspaceEventsPath)
  const beforeBinding = dm('EvOld')
  await delay(10)
  assert.equal((await call('command', { type: 'slack.assistant.bind', spaceId: restrictedId })).status, 400)
  assert.equal((await call('command', { type: 'slack.assistant.bind', spaceId })).status, 200)
  assert.deepEqual(connection().binding, { spaceId })

  const ignored = [beforeBinding, dm('EvOtherApp', {}, { api_app_id: 'A99999' }), dm('EvOtherTeam', {}, { team_id: 'T99999' }),
    dm('EvOtherAccount', { user: 'U99999' }), dm('EvBot', { bot_id: 'B12345' }), dm('EvEdit', { subtype: 'message_changed' }),
    dm('EvGroup', { channel: 'G12345', channel_type: 'mpim' }), dm('EvShared', {}, { is_ext_shared_channel: true }),
    dm('EvExternalUser', { user_team: 'T99999' }), dm('EvBadThread', { thread_ts: 'bad' }), dm('EvBlank', { text: '   ' })]
  for (const event of ignored) assert.equal((await deliver(event)).status, 200)
  assert.equal(connection().messages.length, 0)
  const first = dm('EvFirst')
  assert.deepEqual((await deliver(first)).body, { ok: true })
  await deliver(first)
  await deliver({ ...first, event_id: 'EvRetryWithDifferentId' })
  assert.equal(connection().messages.length, 1)
  const [item] = connection().pending
  assert.deepEqual(item, { id: connection().messages[0].id, spaceId, conversationId: null })
  assert.equal(snapshot(owner).slackAssistant.messages.length, 0)
  assert.ok(!JSON.stringify(connection()).includes(first.event.text))
  assert.equal((await begin(item, {}, owner)).status, 400)
  assert.equal((await begin(item, { builtInAssistantSpaceId: restrictedId })).status, 400)
  assert.equal((await begin(item, { taskCli: { spaceId } })).status, 400)
  const claim = await Promise.all([begin(item), begin(item)])
  assert.deepEqual(claim.map(result => result.status).sort(), [200, 400])
  const ticket = claim.find(result => result.status === 200).result
  assert.equal(ticket.chat.turns[0].prompt, first.event.text)
  assert.equal(ticket.chat.runtime.access, 'read-only')
  assert.equal(ticket.chat.sharing.slackAssistant, true)
  assert.equal(ticket.chat.sharing.canSend, false)
  assert.equal(snapshot(owner).conversations.some(chat => chat.id === ticket.chat.id), false)
  assert.equal((await begin({ conversationId: ticket.chat.id })).status, 400)
  assert.equal((await call('command', { type: 'chat.bindTask', id: ticket.chat.id, taskId: null })).status, 400)
  assert.equal((await call('command', { type: 'chat.share', id: ticket.chat.id, visibility: 'link', turnIds: [ticket.turnId] })).status, 400)
  assert.deepEqual(connection().pending, [])
  assert.equal((await finish(ticket, 'Result <@U99999> & <https://example.test>')).status, 200)
  await waitFor(() => connection().messages[0].state === 'sent')
  assert.deepEqual(posts, [{ channel: 'D12345', thread_ts: first.event.ts, reply_broadcast: false,
    text: 'Result &lt;@U99999&gt; &amp; &lt;https://example.test&gt;', mrkdwn: false, parse: 'none', link_names: false, unfurl_links: false, unfurl_media: false }])

  await delay(5)
  await deliver(dm('EvFollowup', { thread_ts: first.event.ts }))
  const [followup] = connection().pending
  assert.equal(followup.conversationId, ticket.chat.id)
  const continuation = (await begin(followup)).result
  assert.equal(continuation.chat.id, ticket.chat.id)
  assert.equal(continuation.chat.turns.length, 2)
  let retry = true
  postOverride = () => {
    if (retry) { retry = false; return new Response('', { status: 429, headers: { 'retry-after': '1' } }) }
    return Response.json({ ok: true, channel: 'D12345', ts: '1800000000.000003' })
  }
  assert.equal((await finish(continuation, 'Later reply')).status, 200)
  await waitFor(() => connection().messages[0].state === 'sent')
  assert.equal(posts.length, 3)
  assert.deepEqual(posts[1], posts[2])

  await deliver(dm('EvRestart', { channel: 'D23456' }))
  const next = (await begin(connection().pending[0])).result
  assert.notEqual(next.chat.id, ticket.chat.id)
  let completePost
  postOverride = () => new Promise(resolve => { completePost = resolve })
  assert.equal((await finish(next, 'In flight at restart')).status, 200)
  await waitFor(() => !!completePost)
  const backup = join(root, 'restarted.json')
  await copyFile(file, backup)
  const restarted = storeFor(backup)
  assert.equal(restarted.snapshot(member.token, organizationId).slackAssistant.messages[0].state, 'uncertain')
  await restarted.processSlackAssistantReplies()
  assert.equal(posts.length, 4)
  completePost(new Response('', { status: 502 }))
  await waitFor(() => connection().messages[0].state === 'uncertain')
  await store.processSlackAssistantReplies()
  assert.equal(posts.length, 4)

  const revoked = dm('EvRevoked', { thread_ts: first.event.ts })
  await deliver(revoked)
  const revokedTicket = (await begin(connection().pending[0])).result
  assert.equal((await call('command', { type: 'slack.identity.disconnect' })).status, 200)
  assert.equal(connection().binding, undefined)
  assert.equal(connection().messages[0].state, 'cancelled')
  assert.equal((await call('checkRun', { conversationId: revokedTicket.chat.id, lease: revokedTicket.lease })).result, false)
  assert.equal((await finish(revokedTicket, 'Must never be posted')).status, 400)
  await deliver(dm('EvAfterRevocation'))
  assert.deepEqual(connection().pending, [])
  assert.equal(posts.length, 4)
  assert.ok(!(await readFile(file, 'utf8')).includes(token))
})
