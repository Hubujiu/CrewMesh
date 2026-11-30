import assert from 'node:assert/strict'
import test from 'node:test'
import { createSlackWorkspaceOAuth } from '../out/team-server/team/slack-workspace-oauth.js'

const env = { CREWMESH_SLACK_CLIENT_ID: '123456.789012', CREWMESH_SLACK_CLIENT_SECRET: '0123456789abcdef0123456789abcdef',
  CREWMESH_SLACK_PUBLIC_URL: 'https://team.example.test', CREWMESH_SLACK_TOKEN_KEY: Buffer.alloc(32, 3).toString('base64') }
const token = 'xoxb-1234567890-fixture-secret'
const payload = { ok: true, token_type: 'bot', access_token: token, scope: 'chat:write', team: { id: 'T12345', name: 'Fixture Team' }, is_enterprise_install: false }
const json = value => new Response(JSON.stringify(value))

test('configuration requires a key, client credentials and an HTTPS origin', () => {
  for (const patch of [{ CREWMESH_SLACK_CLIENT_ID: '' }, { CREWMESH_SLACK_CLIENT_SECRET: '' }, { CREWMESH_SLACK_TOKEN_KEY: '' },
    { CREWMESH_SLACK_PUBLIC_URL: 'http://example.test' }, { CREWMESH_SLACK_PUBLIC_URL: 'https://u:p@example.test' },
    { CREWMESH_SLACK_PUBLIC_URL: 'https://example.test/path' }, { CREWMESH_SLACK_PUBLIC_URL: 'https://example.test/?x=1' }]) {
    assert.equal(createSlackWorkspaceOAuth({ ...env, ...patch }), undefined)
  }
})

test('OAuth requests use fixed endpoints, one bot scope, exact callback and validate workspace', async () => {
  const calls = []
  const provider = createSlackWorkspaceOAuth(env, async (url, options) => {
    calls.push({ url, options })
    return url.endsWith('auth.test') ? json({ ok: true, team_id: 'T12345', bot_id: 'B12345' }) : json(payload)
  })
  const state = Buffer.alloc(32, 5).toString('base64url')
  const authorization = new URL(provider.authorizationUrl(state))
  assert.equal(authorization.origin + authorization.pathname, 'https://slack.com/oauth/v2/authorize')
  assert.equal(authorization.searchParams.get('scope'), 'chat:write')
  assert.equal(authorization.searchParams.get('redirect_uri'), 'https://team.example.test/integrations/slack/oauth/callback')
  assert.equal(authorization.searchParams.get('state'), state)
  assert.deepEqual(await provider.exchange('fixture.code-123'), { workspaceId: 'T12345', workspaceName: 'Fixture Team', botToken: token })
  assert.equal(calls[0].url, 'https://slack.com/api/oauth.v2.access')
  assert.equal(calls[0].options.redirect, 'error')
  const form = new URLSearchParams(calls[0].options.body)
  assert.equal(form.get('redirect_uri'), authorization.searchParams.get('redirect_uri'))
  assert.equal(form.get('code'), 'fixture.code-123')
  assert.equal(calls[1].url, 'https://slack.com/api/auth.test')
  assert.ok(!provider.seal(token, 'scope').includes(token))
  assert.throws(() => provider.authorizationUrl('bad'))
  assert.throws(() => provider.authorizationUrl('A'.repeat(42) + 'B'))
})

test('invalid exchange metadata, auth mismatch and network errors are sanitized', async () => {
  for (const change of [{ ok: false }, { token_type: 'user' }, { access_token: 'xoxp-invalid' }, { scope: 'channels:read' },
    { is_enterprise_install: true }, { is_enterprise_install: 'false' }, { refresh_token: 'secret' }, { expires_in: 3600 },
    { team: null }, { team: { id: 'T12345', name: '' } }, { team: { id: 'T12345', name: 'bad\u0000name' } }]) {
    const provider = createSlackWorkspaceOAuth(env, async () => json({ ...payload, ...change }))
    await assert.rejects(provider.exchange('fixture'), error => !error.message.includes(token))
  }
  const mismatch = createSlackWorkspaceOAuth(env, async url => url.endsWith('auth.test') ? json({ ok: true, team_id: 'T99999', bot_id: 'B12345' }) : json(payload))
  await assert.rejects(mismatch.exchange('fixture'), /授权失败/)
  const failure = createSlackWorkspaceOAuth(env, async () => { throw new Error(`${token} ${env.CREWMESH_SLACK_CLIENT_SECRET}`) })
  await assert.rejects(failure.exchange('fixture'), error => !error.message.includes(token) && !error.message.includes(env.CREWMESH_SLACK_CLIENT_SECRET))
  const oversized = createSlackWorkspaceOAuth(env, async () => new Response('x'.repeat(65537)))
  await assert.rejects(oversized.exchange('fixture'), /授权失败/)
})

test('the task command deployment requires commands scope and the same Slack app', async () => {
  let installed = { ...payload, app_id: 'A12345', scope: 'chat:write,commands' }
  const provider = createSlackWorkspaceOAuth(env, async url => url.endsWith('auth.test') ? json({ ok: true, team_id: 'T12345', bot_id: 'B12345' }) : json(installed), 'A12345')
  const authorization = new URL(provider.authorizationUrl(Buffer.alloc(32, 9).toString('base64url')))
  assert.equal(authorization.searchParams.get('scope'), 'chat:write,commands')
  assert.equal((await provider.exchange('valid-code')).workspaceId, 'T12345')
  installed = { ...installed, app_id: 'A99999' }
  await assert.rejects(provider.exchange('valid-code'), /授权失败/)
  installed = { ...installed, app_id: 'A12345', scope: 'chat:write' }
  await assert.rejects(provider.exchange('valid-code'), /授权失败/)
})

test('composer previews require explicit read and write grants without changing legacy installs', async () => {
  let installed = { ...payload, app_id: 'A12345', scope: 'chat:write,commands,links:read' }
  const request = async url => url.endsWith('auth.test') ? json({ ok: true, team_id: 'T12345', bot_id: 'B12345' }) : json(installed)
  assert.equal(createSlackWorkspaceOAuth(env, request, 'A12345', false, true), undefined)
  const legacy = createSlackWorkspaceOAuth(env, request, 'A12345', true)
  const state = Buffer.alloc(32, 11).toString('base64url')
  assert.equal(new URL(legacy.authorizationUrl(state)).searchParams.get('scope'), 'chat:write,commands,links:read')
  assert.equal((await legacy.exchange('fixture')).composerPreviews, undefined)
  const composer = createSlackWorkspaceOAuth(env, request, 'A12345', true, true)
  assert.equal(new URL(composer.authorizationUrl(state)).searchParams.get('scope'), 'chat:write,commands,links:read,links:write')
  await assert.rejects(composer.exchange('fixture'), /授权失败/)
  installed = { ...installed, scope: 'chat:write,commands,links:write' }
  await assert.rejects(composer.exchange('fixture'), /授权失败/)
  installed = { ...installed, scope: 'chat:write,commands,links:read,links:write' }
  assert.equal((await composer.exchange('fixture')).composerPreviews, true)
  assert.equal((await legacy.exchange('fixture')).composerPreviews, undefined)
})
