import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { slackWorkspaceOAuthPath } from '../out/team-server/shared/slack-workspace.js'
import { createTeamServer } from '../out/team-server/team/server.js'
import { createSlackWorkspaceOAuth } from '../out/team-server/team/slack-workspace-oauth.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

test('workspace installation uses the authenticated command and one-time Slack callback over HTTP', async t => {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-slack-install-'))
  const file = join(root, 'workspace.json')
  const botToken = 'xoxb-12345678-http-fixture'
  const env = {
    CREWMESH_SLACK_CLIENT_ID: '123456.789012',
    CREWMESH_SLACK_CLIENT_SECRET: '01234567890123456789012345678901',
    CREWMESH_SLACK_PUBLIC_URL: 'https://team.example.test',
    CREWMESH_SLACK_TOKEN_KEY: Buffer.alloc(32, 3).toString('base64'),
  }
  const requests = []
  const provider = createSlackWorkspaceOAuth(env, async (url, init) => {
    requests.push(String(url))
    if (String(url) === 'https://slack.com/api/oauth.v2.access') {
      assert.equal(new URLSearchParams(init.body).get('code'), 'fixture.code-123')
      assert.equal(new URLSearchParams(init.body).get('redirect_uri'), env.CREWMESH_SLACK_PUBLIC_URL + slackWorkspaceOAuthPath)
      return Response.json({ ok: true, token_type: 'bot', access_token: botToken, scope: 'chat:write',
        is_enterprise_install: false, team: { id: 'T12345', name: 'Workspace fixture' } })
    }
    assert.equal(String(url), 'https://slack.com/api/auth.test')
    assert.equal(new Headers(init.headers).get('authorization'), `Bearer ${botToken}`)
    return Response.json({ ok: true, team_id: 'T12345', bot_id: 'B12345' })
  })
  assert.ok(provider)
  const server = await listenForTestHttp(createTeamServer(new TeamStore(file, undefined, undefined, undefined, provider)))
  const origin = `http://127.0.0.1:${server.address().port}`
  t.after(async () => {
    await new Promise(resolveClose => server.close(resolveClose))
    assert.equal(dirname(resolve(root)), resolve(tmpdir()))
    assert.match(basename(root), /^crewmesh-slack-install-/)
    await rm(root, { recursive: true, force: true })
  })
  async function request(method, input, token, organizationId) {
    const response = await fetch(`${origin}/api/workspace`, { method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ method, organizationId, input }) })
    return { status: response.status, ...await response.json() }
  }
  const { result: owner } = await request('authenticate', { type: 'register', name: 'Installation owner',
    email: 'installer@example.test', password: 'loopback-install-password' })
  const { result: initial } = await request('snapshot', undefined, owner.token)
  const org = initial.organizationId
  const getView = async () => (await request('snapshot', undefined, owner.token, org)).result.slackWorkspace
  const command = type => request('command', { type }, owner.token, org)
  const start = async () => {
    const { status, result } = await command('slack.workspace.start')
    assert.equal(status, 200)
    const url = new URL(result.slackAuthorizationUrl)
    assert.equal(url.origin + url.pathname, 'https://slack.com/oauth/v2/authorize')
    return url.searchParams.get('state')
  }
  assert.equal((await request('command', { type: 'slack.workspace.start' }, undefined, org)).status, 401)
  assert.deepEqual(await getView(), { available: true, canManage: true })
  const callback = query => fetch(`${origin}${slackWorkspaceOAuthPath}?${query}`, { redirect: 'manual' })
  const deniedState = await start()
  assert.equal((await callback(new URLSearchParams({ state: deniedState, error: 'access_denied' }))).headers.get('location'),
    '/integrations/slack/oauth/result?status=denied')
  assert.equal((await getView()).authorization.state, 'denied')
  assert.deepEqual(requests, [])
  const state = await start()
  const query = new URLSearchParams({ state, code: 'fixture.code-123' })
  assert.equal((await callback(`${query}&state=${state}`)).headers.get('location'), '/integrations/slack/oauth/result?status=expired')
  const pendingFile = await stat(file)
  assert.equal((await callback(new URLSearchParams({ state: 'x'.repeat(43), code: 'fixture.code-123' }))).headers.get('location'),
    '/integrations/slack/oauth/result?status=expired')
  assert.equal((await stat(file)).mtimeMs, pendingFile.mtimeMs)
  assert.equal((await getView()).authorization.state, 'pending')
  const returns = await Promise.all([callback(query), callback(query)])
  assert.ok(returns.every(response => response.status === 303 && response.headers.get('referrer-policy') === 'no-referrer'))
  const locations = returns.map(response => response.headers.get('location')).sort()
  assert.deepEqual(locations, ['/integrations/slack/oauth/result?status=connected', '/integrations/slack/oauth/result?status=expired'])
  assert.deepEqual(requests, ['https://slack.com/api/oauth.v2.access', 'https://slack.com/api/auth.test'])
  const resultPage = await fetch(origin + locations[0])
  const body = await resultPage.text()
  assert.match(body, /返回 CrewMesh/)
  assert.match(resultPage.headers.get('content-security-policy'), /default-src 'none'/)
  assert.equal(resultPage.headers.get('cache-control'), 'no-store')
  for (const privateValue of [state, 'fixture.code-123', botToken]) assert.ok(!body.includes(privateValue))
  const binding = (await getView()).workspace
  assert.equal(binding.id, 'T12345')
  assert.equal(binding.name, 'Workspace fixture')
  assert.ok(binding.connectedAt > 0)
  const stored = await readFile(file, 'utf8')
  for (const privateValue of [state, botToken, env.CREWMESH_SLACK_CLIENT_SECRET]) assert.ok(!stored.includes(privateValue))
  assert.equal((await command('slack.workspace.disconnect')).status, 200)
  assert.deepEqual(await getView(), { available: true, canManage: true })
  assert.equal(requests.length, 2)
})
