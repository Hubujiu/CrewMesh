import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { slackIdentityOAuthPath } from '../out/team-server/shared/slack-identity.js'
import { slackSignInApiPath, slackSignInLifetime, slackSignInLoopbackPath } from '../out/team-server/shared/slack-signin.js'
import { createTeamServer } from '../out/team-server/team/server.js'
import { createSlackIdentityProvider } from '../out/team-server/team/slack-identity.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

test('Slack sign-in needs consent, a signed identity, and both one-time desktop proofs', async t => {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-slack-signin-http-'))
  const file = join(root, 'workspace.json')
  const env = { CREWMESH_SLACK_CLIENT_ID: '123456.789012', CREWMESH_SLACK_CLIENT_SECRET: '01234567890123456789012345678901',
    CREWMESH_SLACK_PUBLIC_URL: 'https://team.example.test' }
  const teamId = 'T12345', slackUser = 'U12345', accountEmail = 'member@example.test'
  const password = 'temporary-member-password', upstreamToken = 'xoxp-identity-fixture-never-stored'
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'auth-fixture', alg: 'RS256', use: 'sig' }
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const tickets = new Map()
  let callsToSlack = 0
  const identityProvider = createSlackIdentityProvider(env, async (url, options) => {
    if (url === 'https://slack.com/openid/connect/keys') return Response.json({ keys: [jwk] })
    assert.equal(url, 'https://slack.com/api/openid.connect.token')
    callsToSlack++
    const params = new URLSearchParams(options.body)
    assert.equal(params.get('redirect_uri'), env.CREWMESH_SLACK_PUBLIC_URL + slackIdentityOAuthPath)
    const claims = tickets.get(params.get('code'))
    if (!claims) return Response.json({ ok: false })
    const now = Math.floor(Date.now() / 1000)
    const input = `${encode({ alg: 'RS256', kid: jwk.kid })}.${encode({ iss: 'https://slack.com', aud: env.CREWMESH_SLACK_CLIENT_ID,
      sub: slackUser, iat: now, exp: now + 300, 'https://slack.com/team_id': teamId, 'https://slack.com/user_id': slackUser,
      email: accountEmail, ...claims })}`
    return Response.json({ ok: true, access_token: upstreamToken, id_token: input + '.' + sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url') })
  })
  const workspaceProvider = {
    authorizationUrl: state => `https://slack.com/oauth/v2/authorize?state=${state}`,
    exchange: async () => ({ workspaceId: teamId, workspaceName: 'Slack login fixture', botToken: 'fixture-workspace-token' }),
    seal: token => Buffer.from(token).toString('base64'),
  }
  const storeFor = enabled => new TeamStore(file, undefined, undefined, undefined, workspaceProvider, identityProvider, undefined, undefined, undefined, enabled)
  const store = storeFor(true)
  assert.equal(storeFor(false).slackSignInAvailable(), false)
  assert.throws(() => storeFor(false).startSlackSignIn({ port: 49152, challenge: '0'.repeat(64) }), /未启用/)
  const server = await listenForTestHttp(createTeamServer(store))
  const origin = `http://127.0.0.1:${server.address().port}`
  t.after(async () => {
    await new Promise(done => server.close(done))
    assert.equal(dirname(resolve(root)), resolve(tmpdir()))
    assert.match(basename(root), /^crewmesh-slack-signin-http-/)
    await rm(root, { recursive: true, force: true })
  })

  const register = name => store.authenticate({ type: 'register', email: `${name}@example.test`, name, password })
  const owner = await register('owner'), member = await register('member')
  const organizationId = store.snapshot(owner.token, null).organizationId
  const invite = store.command(owner.token, organizationId, { type: 'organization.invite', role: 'member', email: member.account.email, spaces: [] })
  store.command(member.token, null, { type: 'organization.join', code: invite.code })
  const workspace = store.slackWorkspaceCommand(owner.token, organizationId, { type: 'slack.workspace.start' })
  assert.equal(await store.completeSlackWorkspaceAuthorization({ state: new URL(workspace.slackAuthorizationUrl).searchParams.get('state'), code: 'fixture' }), 'connected')

  async function post(path, input, token) {
    const response = await fetch(`${origin}${path}`, { method: 'POST', headers: {
      'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}),
    }, body: JSON.stringify(input) })
    return { status: response.status, ...await response.json() }
  }
  const command = (input, token = member.token) => post('/api/workspace', { method: 'command', organizationId, input }, token)
  const enable = (value = password) => command({ type: 'slack.identity.signin', enabled: true, password: value })
  const disable = () => command({ type: 'slack.identity.signin', enabled: false })
  const get = path => fetch(`${origin}${path}`)
  const fresh = () => randomBytes(32).toString('base64url')
  const challengeOf = verifier => createHash('sha256').update(verifier).digest('hex')
  const ok = async result => { const response = await result; assert.equal(response.status, 200); return response.result }
  const start = async () => {
    const verifier = fresh()
    const result = await ok(post(`${slackSignInApiPath}/start`, { port: 49152, challenge: challengeOf(verifier) }))
    const authorization = new URL(result.authorizationUrl)
    assert.equal(authorization.searchParams.get('state'), result.attempt)
    assert.equal(authorization.searchParams.get('team'), null)
    assert.ok(result.expiresAt > Date.now())
    return { authorization, verifier, attempt: result.attempt }
  }
  async function callback(authorization, claims = {}, cancelled = false) {
    const code = fresh()
    tickets.set(code, { nonce: authorization.searchParams.get('nonce'), ...claims })
    const query = new URLSearchParams({ state: authorization.searchParams.get('state'), ...(cancelled ? { error: 'access_denied' } : { code }) })
    const result = await fetch(`${origin}${slackIdentityOAuthPath}?${query}`, { redirect: 'manual' })
    tickets.delete(code)
    assert.equal(result.status, 303)
    assert.equal(result.headers.get('referrer-policy'), 'no-referrer')
    return result.headers.get('location')
  }
  async function handoff(input, claims, cancelled) {
    const location = new URL(await callback(input.authorization, claims, cancelled))
    assert.equal(location.origin, 'http://127.0.0.1:49152')
    assert.equal(location.pathname, slackSignInLoopbackPath)
    assert.equal(location.searchParams.get('attempt'), input.attempt)
    assert.deepEqual([...location.searchParams.keys()], ['attempt', 'handoff'])
    return { attempt: input.attempt, verifier: input.verifier, handoff: location.searchParams.get('handoff') }
  }
  const redeem = proof => post(`${slackSignInApiPath}/redeem`, proof)
  const snapshot = token => post('/api/workspace', { method: 'snapshot', organizationId }, token)

  assert.deepEqual(await (await get(slackSignInApiPath)).json(), { result: true })
  assert.equal((await post(`${slackSignInApiPath}/start`, { port: 'example.test', challenge: challengeOf(fresh()) })).status, 400)
  assert.equal((await enable()).status, 400)
  const linked = await ok(command({ type: 'slack.identity.start' }))
  assert.match(await callback(new URL(linked.slackAuthorizationUrl)), /status=connected$/)
  assert.deepEqual((await ok(snapshot(member.token))).slackIdentity.signIn, { enabled: false })
  assert.equal((await redeem(await handoff(await start()))).status, 400)
  assert.equal((await enable('wrong-password')).status, 400)
  assert.equal((await enable()).status, 200)
  assert.deepEqual((await ok(snapshot(member.token))).slackIdentity.signIn, { enabled: true })
  assert.equal((await redeem(await handoff(await start(), { 'https://slack.com/team_id': 'T99999' }))).status, 400)
  assert.equal((await redeem(await handoff(await start(), { nonce: fresh() }))).status, 400)
  assert.equal((await redeem(await handoff(await start(), {}, true))).status, 400)

  const active = await start()
  await post(`${slackSignInApiPath}/cancel`, { attempt: active.attempt, verifier: fresh() })
  const proof = await handoff(active)
  assert.equal((await redeem({ ...proof, verifier: fresh() })).status, 400)
  assert.equal((await redeem({ ...proof, handoff: fresh() })).status, 400)
  assert.match(await callback(active.authorization), /status=expired$/)
  const results = await Promise.all([redeem(proof), redeem(proof)])
  assert.deepEqual(results.map(item => item.status).sort(), [200, 400])
  const login = results.find(item => item.status === 200).result
  assert.deepEqual(login.account, member.account)
  assert.equal(login.organizationId, organizationId)
  assert.equal((await ok(snapshot(login.token))).account.id, member.account.id)
  assert.equal(storeFor(true).snapshot(login.token, organizationId).account.id, member.account.id)
  assert.throws(() => storeFor(false).snapshot(login.token, organizationId), /失效/)
  const saved = await readFile(file, 'utf8')
  for (const secret of [proof.attempt, proof.verifier, proof.handoff, login.token, password, upstreamToken]) assert.ok(!saved.includes(secret))
  assert.ok(!JSON.parse(saved).sessions.some(session => session.digest === challengeOf(login.token)))

  const pendingRevoke = await handoff(await start())
  assert.equal((await disable()).status, 200)
  assert.equal((await snapshot(login.token)).status, 401)
  assert.equal((await snapshot(member.token)).status, 200)
  assert.equal((await enable()).status, 200)
  assert.equal((await snapshot(login.token)).status, 401)
  assert.equal((await redeem(pendingRevoke)).status, 400)

  const pendingCancel = await start()
  const beforeCancel = callsToSlack
  await post(`${slackSignInApiPath}/cancel`, { attempt: pendingCancel.attempt, verifier: pendingCancel.verifier })
  assert.match(await callback(pendingCancel.authorization), /status=expired$/)
  assert.equal(callsToSlack, beforeCancel)
  const pendingDisconnect = await handoff(await start())
  assert.equal((await command({ type: 'slack.identity.disconnect' })).status, 200)
  assert.equal((await redeem(pendingDisconnect)).status, 400)

  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const expired = await start()
  t.mock.timers.tick(slackSignInLifetime + 1)
  assert.match(await callback(expired.authorization), /status=expired$/)
})
