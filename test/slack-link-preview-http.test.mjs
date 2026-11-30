import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { formatSlackTaskLink, slackLinkPreviewPath } from '../out/team-server/shared/slack-link-preview.js'
import { slackWorkspaceOAuthPath } from '../out/team-server/shared/slack-workspace.js'
import { createTeamServer } from '../out/team-server/team/server.js'
import { createSlackLinkPreviewProvider } from '../out/team-server/team/slack-link-preview.js'
import { createSlackWorkspaceOAuth } from '../out/team-server/team/slack-workspace-oauth.js'
import { slackTaskHttpConfig } from '../out/team-server/team/slack-task-http.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

test('signed Slack link events queue only the author’s visible tasks and refresh their app credential', async t => {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-slack-preview-http-'))
  const file = join(root, 'workspace.json')
  const env = { CREWMESH_SLACK_APP_ID: 'A12345', CREWMESH_SLACK_SIGNING_SECRET: '0123456789abcdef0123456789abcdef',
    CREWMESH_SLACK_PUBLIC_URL: 'https://team.example.test', CREWMESH_SLACK_TOKEN_KEY: Buffer.alloc(32, 22).toString('base64'),
    CREWMESH_SLACK_CLIENT_ID: '123456.789012', CREWMESH_SLACK_CLIENT_SECRET: '0123456789abcdef0123456789abcdef' }
  const config = slackTaskHttpConfig(env)
  assert.ok(config)
  const tokens = { install: 'xoxb-12345678-fixture-first', refresh: 'xoxb-12345678-fixture-new', upgrade: 'xoxb-12345678-fixture-upgrade', wrong: 'xoxb-12345678-fixture-other' }
  const outbound = []
  let blockPost = false
  let releasePost
  let postStarted
  const request = async (url, options) => {
    const auth = new Headers(options.headers).get('authorization')
    if (url === 'https://slack.com/api/oauth.v2.access') {
      const code = new URLSearchParams(options.body).get('code')
      assert.ok(Object.hasOwn(tokens, code))
      return Response.json({ ok: true, access_token: tokens[code], token_type: 'bot', app_id: config.appId, scope: code === 'upgrade' ? 'chat:write,commands,links:read,links:write' : 'chat:write,commands,links:read',
        team: { id: code === 'wrong' ? 'T99999' : 'T12345', name: 'Slack QA Workspace' }, is_enterprise_install: false })
    }
    if (url === 'https://slack.com/api/auth.test') {
      return Response.json({ ok: true, team_id: auth === `Bearer ${tokens.wrong}` ? 'T99999' : 'T12345', bot_id: 'B12345' })
    }
    if (url === 'https://slack.com/api/chat.unfurl') {
      outbound.push({ auth, body: JSON.parse(options.body), kind: 'unfurl' })
      return Response.json({ ok: true })
    }
    assert.equal(url, 'https://slack.com/api/chat.postEphemeral')
    if (blockPost) { postStarted = true; await new Promise(resolve => { releasePost = resolve }) }
    outbound.push({ auth, body: JSON.parse(options.body) })
    return Response.json({ ok: true, message_ts: '1800000000.000002' })
  }
  let activeWorkspaceProvider = createSlackWorkspaceOAuth(env, request, config.appId, true)
  const workspaceProvider = {
    authorizationUrl: (...args) => activeWorkspaceProvider.authorizationUrl(...args),
    exchange: (...args) => activeWorkspaceProvider.exchange(...args),
    seal: (...args) => activeWorkspaceProvider.seal(...args),
  }
  const previewProvider = createSlackLinkPreviewProvider(config.publicOrigin, env, request)
  assert.ok(workspaceProvider && previewProvider)
  const identityProvider = {
    authorizationUrl: ({ state }) => `https://slack.com/openid/connect/authorize?state=${state}`,
    exchange: async () => ({ workspaceId: 'T12345', userId: 'U12345' }),
  }
  const store = new TeamStore(file, undefined, undefined, undefined, workspaceProvider, identityProvider, previewProvider)
  const server = await listenForTestHttp(createTeamServer(store, undefined, config, config))
  const base = `http://127.0.0.1:${server.address().port}`
  t.after(async () => {
    await new Promise(done => server.close(done))
    assert.equal(dirname(resolve(root)), resolve(tmpdir()))
    assert.match(basename(root), /^crewmesh-slack-preview-http-/)
    await rm(root, { recursive: true, force: true })
  })
  async function workspace(method, token, input, organizationId) {
    const response = await fetch(base + '/api/workspace', { method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ method, organizationId, input }) })
    return { status: response.status, ...(await response.json()) }
  }
  const register = name => store.authenticate({ type: 'register', name, email: `${name}@example.test`, password: 'slack-preview-fixture-password' })
  const owner = await register('owner')
  const member = await register('member')
  const org = store.snapshot(owner.token, null).organizationId
  const command = input => store.command(owner.token, org, input)
  const shared = command({ type: 'space.create', key: 'WORK', name: 'Member Space', description: '', visibility: 'private' }).id
  const restricted = command({ type: 'space.create', key: 'HIDE', name: 'Restricted Space', description: '', visibility: 'private' }).id
  const invitation = command({ type: 'organization.invite', email: member.account.email, role: 'member', spaces: [shared] })
  store.command(member.token, null, { type: 'organization.join', code: invitation.code })
  const task = command({ type: 'task.create', spaceId: shared, input: { title: '可访问 <@U99999> 任务', description: '' } }).id
  const task2 = command({ type: 'task.create', spaceId: shared, input: { title: 'Second visible task', description: '' } }).id
  const hidden = command({ type: 'task.create', spaceId: restricted, input: { title: 'Private task metadata', description: '' } }).id
  const copiedLink = formatSlackTaskLink(config.publicOrigin, { taskId: task, organizationId: org })
  assert.ok(copiedLink)
  const copiedTarget = new URL(copiedLink)
  const landing = await fetch(base + copiedTarget.pathname + copiedTarget.search)
  assert.equal(landing.status, 200)
  assert.match(landing.headers.get('content-type'), /text\/html/)
  assert.equal(landing.headers.get('cache-control'), 'no-store')
  const landingHtml = await landing.text()
  assert.deepEqual([...landingHtml.matchAll(/href="([^"]+)"/g)].map(match => match[1]), [`crewmesh://task/${task}?organization=${org}`])
  assert.ok(!landingHtml.includes('可访问'))
  assert.ok(!landingHtml.includes('Private task metadata'))
  assert.ok(!landingHtml.includes('U99999'))
  const openApp = async (type, code) => {
    const opened = await workspace('command', owner.token, { type }, org)
    assert.equal(opened.status, 200)
    const authorize = new URL(opened.result.slackAuthorizationUrl)
    assert.equal(authorize.searchParams.get('scope'), code === 'upgrade' ? 'chat:write,commands,links:read,links:write' : 'chat:write,commands,links:read')
    if (type === 'slack.workspace.refresh') assert.equal(authorize.searchParams.get('team'), 'T12345')
    const url = new URL(slackWorkspaceOAuthPath, base)
    url.searchParams.set('state', authorize.searchParams.get('state'))
    url.searchParams.set('code', code)
    return (await fetch(url, { redirect: 'manual' })).headers.get('location')
  }
  assert.match(await openApp('slack.workspace.start', 'install'), /status=connected$/)
  const linked = store.slackIdentityCommand(member.token, org, { type: 'slack.identity.start' })
  assert.equal(await store.completeSlackIdentityAuthorization({ state: new URL(linked.slackAuthorizationUrl).searchParams.get('state'), code: 'valid' }), 'connected')
  const current = () => store.snapshot(member.token, org)
  const connectedAt = current().slackWorkspace.workspace.connectedAt
  assert.equal((await workspace('command', member.token, { type: 'slack.workspace.refresh' }, org)).status, 400)
  assert.match(await openApp('slack.workspace.refresh', 'wrong'), /status=failed$/)
  assert.ok(current().slackIdentity.identity)
  const capability = (await workspace('snapshot', member.token, undefined, org)).result.slackLinkPreviews
  assert.equal(capability.eventUrl, config.publicOrigin + slackLinkPreviewPath)
  assert.equal(capability.domain, 'team.example.test')
  assert.equal(capability.composerReady, false)
  const publicTaskLink = (id, organizationId = org) => `${config.publicOrigin}/task/${id}?organization=${organizationId}`
  const event = (id, links, fields = {}) => ({ type: 'event_callback', team_id: 'T12345', api_app_id: config.appId, event_id: id,
    event: { type: 'link_shared', user: 'U12345', channel: 'C12345', source: 'conversations_history', is_bot_user_member: true,
      thread_ts: '1790000000.1234', links: links.map(url => ({ url })), ...fields } })
  async function delivery(payload, options = {}) {
    const raw = JSON.stringify(payload)
    const timestamp = String(Math.floor(Date.now() / 1000) - (options.skew ?? 0))
    const signature = 'v0=' + createHmac('sha256', config.signingSecret).update(`v0:${timestamp}:${raw}`).digest('hex')
    const response = await fetch(base + slackLinkPreviewPath, { method: 'POST', headers: {
      'content-type': 'application/json', 'x-slack-request-timestamp': timestamp, 'x-slack-signature': options.tamper ? 'v0=' + '0'.repeat(64) : signature,
    }, body: raw })
    return { status: response.status, body: await response.json() }
  }
  const challenge = { type: 'url_verification', challenge: 'preview-fixture' }
  assert.equal((await delivery(challenge, { tamper: true })).status, 401)
  assert.equal((await delivery(challenge, { skew: 301 })).status, 401)
  assert.deepEqual(await delivery(challenge), { status: 200, body: { challenge: 'preview-fixture' } })
  assert.deepEqual((await delivery(event('EvComposer', [publicTaskLink(task)], { source: 'composer' }))).body, { ignored: true })
  assert.deepEqual((await delivery(event('EvUnauth', [publicTaskLink(task)], { user: 'U99999' }))).body, { accepted: false })
  assert.deepEqual((await delivery(event('EvHidden', [publicTaskLink(hidden)]))).body, { accepted: false })
  const sharedEvent = event('EvPreview', [publicTaskLink(task), publicTaskLink(hidden), publicTaskLink(task, randomUUID())])
  assert.deepEqual((await delivery(sharedEvent)).body, { accepted: true, duplicate: false })
  assert.equal(outbound.length, 0)
  await store.processSlackLinkPreviews()
  assert.equal(outbound.length, 1)
  assert.equal(outbound[0].auth, `Bearer ${tokens.install}`)
  assert.equal(outbound[0].body.user, 'U12345')
  assert.equal(outbound[0].body.channel, 'C12345')
  assert.equal(outbound[0].body.thread_ts, '1790000000.1234')
  assert.equal(outbound[0].body.blocks.length, 2)
  assert.match(outbound[0].body.text, /&lt;@U99999&gt;/)
  assert.match(outbound[0].body.blocks[1].elements[0].text, /在 CrewMesh 打开/)
  assert.ok(!JSON.stringify(outbound[0].body).includes('Private task metadata'))
  assert.deepEqual((await delivery(sharedEvent)).body, { accepted: true, duplicate: true })
  await store.processSlackLinkPreviews()
  assert.equal(outbound.length, 1)
  assert.match(await openApp('slack.workspace.refresh', 'refresh'), /status=connected$/)
  assert.equal(current().slackWorkspace.workspace.connectedAt, connectedAt)
  assert.equal(current().slackIdentity.identity.id, 'U12345')
  assert.equal((await delivery(event('EvRefreshed', [publicTaskLink(task)], { channel: 'D12345' }))).body.accepted, true)
  await store.processSlackLinkPreviews()
  assert.equal(outbound.length, 2)
  assert.equal(outbound[1].auth, `Bearer ${tokens.refresh}`)
  assert.equal(outbound[1].body.channel, 'D12345')
  activeWorkspaceProvider = createSlackWorkspaceOAuth(env, request, config.appId, true, true)
  assert.match(await openApp('slack.workspace.refresh', 'upgrade'), /status=connected$/)
  assert.equal((await workspace('snapshot', member.token, undefined, org)).result.slackLinkPreviews.composerReady, true)
  const composerEvent = (id, links, fields = {}) => ({ type: 'event_callback', team_id: 'T12345', api_app_id: config.appId, event_id: id,
    event: { type: 'link_shared', user: 'U12345', source: 'composer', unfurl_id: 'Uf12345678901234567890', links: links.map(url => ({ url })), ...fields } })
  const composer = composerEvent('EvComposerAfterUpgrade', [publicTaskLink(task), publicTaskLink(hidden)])
  assert.equal((await delivery(composer, { tamper: true })).status, 401)
  assert.equal((await delivery(composer, { skew: 301 })).status, 401)
  assert.equal((await delivery(composerEvent('EvComposerUnknown', [publicTaskLink(task)], { user: 'U99999' }))).body.accepted, false)
  assert.equal((await delivery(composerEvent('EvComposerHidden', [publicTaskLink(hidden)]))).body.accepted, false)
  assert.deepEqual((await delivery(composer)).body, { accepted: true, duplicate: false })
  await store.processSlackLinkPreviews()
  for (let i = 0; i < 100 && !outbound.some(item => item.kind === 'unfurl'); i++) await new Promise(resolve => setTimeout(resolve, 10))
  const unfurl = outbound.find(item => item.kind === 'unfurl')
  assert.equal(unfurl.kind, 'unfurl')
  assert.equal(unfurl.auth, `Bearer ${tokens.upgrade}`)
  assert.equal(unfurl.body.source, 'composer')
  assert.equal(unfurl.body.unfurl_id, 'Uf12345678901234567890')
  assert.deepEqual(Object.keys(unfurl.body.unfurls), [publicTaskLink(task)])
  const publicCard = JSON.stringify(unfurl.body)
  assert.ok(publicCard.includes('CrewMesh 任务'))
  assert.ok(!publicCard.includes('Private task metadata'))
  assert.ok(!publicCard.includes('可访问'))
  assert.deepEqual((await delivery(composer)).body, { accepted: true, duplicate: true })
  const countAfterUnfurl = outbound.length
  await store.processSlackLinkPreviews()
  assert.equal(outbound.length, countAfterUnfurl)
  const secondComposer = composerEvent('EvComposerSecondLink', [publicTaskLink(task2)])
  assert.equal((await delivery(secondComposer)).body.accepted, true)
  await store.processSlackLinkPreviews()
  for (let i = 0; i < 100 && outbound.filter(item => item.kind === 'unfurl').length < 2; i++) await new Promise(resolve => setTimeout(resolve, 10))
  const secondUnfurl = outbound.filter(item => item.kind === 'unfurl').at(-1)
  assert.deepEqual(Object.keys(secondUnfurl.body.unfurls), [publicTaskLink(task2)])
  blockPost = true
  assert.equal((await delivery(event('EvBlock', [publicTaskLink(task)]))).body.accepted, true)
  const blockedWorker = store.processSlackLinkPreviews()
  for (let i = 0; i < 100 && !postStarted; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.ok(postStarted)
  const queuedBeforeRevocation = composerEvent('EvComposerRevokedPending', [publicTaskLink(task)])
  assert.equal((await delivery(queuedBeforeRevocation)).body.accepted, true)
  store.slackIdentityCommand(member.token, org, { type: 'slack.identity.disconnect' })
  releasePost()
  await blockedWorker
  assert.equal(outbound.filter(item => item.kind === 'unfurl').length, 2)
  assert.equal((await delivery(composerEvent('EvComposerRevoked', [publicTaskLink(task)]))).body.accepted, false)
  const persisted = await readFile(file, 'utf8')
  for (const token of Object.values(tokens)) assert.ok(!persisted.includes(token))
})

