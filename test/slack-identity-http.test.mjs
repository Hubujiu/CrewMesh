import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { slackIdentityOAuthPath } from '../out/team-server/shared/slack-identity.js'
import { slackWorkspaceOAuthPath } from '../out/team-server/shared/slack-workspace.js'
import { createTeamServer } from '../out/team-server/team/server.js'
import { createSlackIdentityProvider } from '../out/team-server/team/slack-identity.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

test('a member links their verified Slack identity through the isolated HTTP callback', async t => {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-slack-identity-http-'))
  const file = join(root, 'workspace.json')
  const env = { CREWMESH_SLACK_CLIENT_ID: '123456.789012', CREWMESH_SLACK_CLIENT_SECRET: '01234567890123456789012345678901',
    CREWMESH_SLACK_PUBLIC_URL: 'https://team.example.test' }
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const key = { ...publicKey.export({ format: 'jwk' }), kid: 'slack-fixture', alg: 'RS256', use: 'sig' }
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const memberSlackId = 'U67890123'
  const privateAccessToken = 'xoxp-fixture-personal-access-token'
  let nonce
  let claimedTeam = 'T12345'
  const requests = []
  const identityProvider = createSlackIdentityProvider(env, async (url, options) => {
    requests.push(String(url))
    if (String(url) === 'https://slack.com/openid/connect/keys') return Response.json({ keys: [key] })
    assert.equal(String(url), 'https://slack.com/api/openid.connect.token')
    assert.equal(new URLSearchParams(options.body).get('redirect_uri'), env.CREWMESH_SLACK_PUBLIC_URL + slackIdentityOAuthPath)
    assert.equal(new URLSearchParams(options.body).get('code'), 'identity.fixture-code')
    const now = Math.floor(Date.now() / 1000)
    const body = { iss: 'https://slack.com', aud: env.CREWMESH_SLACK_CLIENT_ID, sub: memberSlackId, iat: now, exp: now + 300, nonce,
      'https://slack.com/team_id': claimedTeam, 'https://slack.com/user_id': memberSlackId, name: 'Member Slack Profile' }
    const unsigned = `${encode({ alg: 'RS256', kid: key.kid })}.${encode(body)}`
    const signature = sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url')
    return Response.json({ ok: true, token_type: 'Bearer', access_token: privateAccessToken, id_token: `${unsigned}.${signature}` })
  })
  assert.ok(identityProvider)
  const workspaceProvider = {
    authorizationUrl: state => `https://slack.com/oauth/v2/authorize?state=${state}`,
    exchange: async () => ({ workspaceId: 'T12345', workspaceName: 'Workspace fixture', botToken: 'workspace-token-fixture' }),
    seal: token => Buffer.from(token).toString('base64'),
  }
  const store = new TeamStore(file, undefined, undefined, undefined, workspaceProvider, identityProvider)
  const server = await listenForTestHttp(createTeamServer(store))
  const origin = `http://127.0.0.1:${server.address().port}`
  t.after(async () => {
    await new Promise(done => server.close(done))
    assert.equal(dirname(resolve(root)), resolve(tmpdir()))
    assert.match(basename(root), /^crewmesh-slack-identity-http-/)
    await rm(root, { recursive: true, force: true })
  })
  async function request(method, input, token, organizationId) {
    const response = await fetch(`${origin}/api/workspace`, { method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ method, organizationId, input }) })
    return { status: response.status, ...await response.json() }
  }
  const register = async name => (await request('authenticate', { type: 'register', name, email: `${name}@example.test`, password: 'slack-identity-fixture-password' })).result
  const owner = await register('owner')
  const member = await register('member')
  const org = (await request('snapshot', undefined, owner.token)).result.organizationId
  const command = (account, input) => request('command', input, account.token, org)
  const view = async account => (await request('snapshot', undefined, account.token, org)).result
  const callback = async (path, query) => (await fetch(`${origin}${path}?${new URLSearchParams(query)}`, { redirect: 'manual' })).headers.get('location')
  const invitation = await command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [] })
  assert.equal(invitation.status, 200)
  assert.ok(invitation.result?.code)
  assert.equal((await command(member, { type: 'organization.join', code: invitation.result.code })).status, 200)
  assert.equal((await command(member, { type: 'slack.identity.start' })).status, 400)
  const install = new URL((await command(owner, { type: 'slack.workspace.start' })).result.slackAuthorizationUrl)
  const workspaceState = install.searchParams.get('state')
  assert.match(await callback(slackIdentityOAuthPath, { state: workspaceState, code: 'workspace.fixture' }), /status=expired$/)
  assert.match(await callback(slackWorkspaceOAuthPath, { state: workspaceState, code: 'workspace.fixture' }), /status=connected$/)
  assert.equal((await view(member)).slackIdentity.workspaceId, 'T12345')
  async function startIdentity() {
    const result = await command(member, { type: 'slack.identity.start' })
    assert.equal(result.status, 200)
    const url = new URL(result.result.slackAuthorizationUrl)
    assert.equal(url.origin + url.pathname, 'https://slack.com/openid/connect/authorize')
    assert.equal(url.searchParams.get('team'), 'T12345')
    assert.equal(url.searchParams.get('scope'), 'openid profile')
    nonce = url.searchParams.get('nonce')
    return url.searchParams.get('state')
  }
  const mismatched = await startIdentity()
  claimedTeam = 'T99999'
  assert.match(await callback(slackIdentityOAuthPath, { state: mismatched, code: 'identity.fixture-code' }), /status=failed$/)
  assert.equal((await view(member)).slackIdentity.identity, undefined)
  const state = await startIdentity()
  claimedTeam = 'T12345'
  assert.match(await callback(slackWorkspaceOAuthPath, { state, code: 'identity.fixture-code' }), /status=expired$/)
  assert.match(await callback(slackIdentityOAuthPath, { state, code: 'identity.fixture-code' }), /status=connected$/)
  assert.match(await callback(slackIdentityOAuthPath, { state, code: 'identity.fixture-code' }), /status=expired$/)
  const personal = (await view(member)).slackIdentity.identity
  assert.equal(personal.id, memberSlackId)
  assert.equal(personal.name, 'Member Slack Profile')
  assert.equal((await view(owner)).slackIdentity.identity, undefined)
  assert.equal(requests.filter(url => url.endsWith('openid.connect.token')).length, 2)
  const persisted = await readFile(file, 'utf8')
  for (const value of [state, nonce, privateAccessToken, env.CREWMESH_SLACK_CLIENT_SECRET]) assert.ok(!persisted.includes(value))
  assert.equal((await command(owner, { type: 'slack.workspace.disconnect' })).status, 200)
  assert.equal((await view(member)).slackIdentity.identity, undefined)
})
