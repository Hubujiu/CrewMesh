import test from 'node:test'
import assert from 'node:assert/strict'
import { createGitHubUserAuth } from '../out/team-server/team/github-user-auth.js'

const env = { CREWMESH_GITHUB_APP_CLIENT_ID: 'client', CREWMESH_GITHUB_USER_TOKEN_KEY: Buffer.alloc(32, 7).toString('base64') }
const json = value => new Response(JSON.stringify(value), { status: 200 })
const token = { access_token: 'ghu_secret', token_type: 'bearer', scope: '', expires_in: 28800, refresh_token: 'ghr_secret', refresh_token_expires_in: 15897600 }

test('device flow and refresh use fixed endpoints and validate responses', async () => {
  const requests = []
  const replies = [{ device_code: 'device', user_code: 'CODE', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5 }, { error: 'authorization_pending' }, token, token, { id: 123, login: 'octocat' }]
  const auth = createGitHubUserAuth({ env, fetch: async (url, init) => { requests.push({ url, init }); return json(replies.shift()) } })
  assert.equal(auth.configured, true)
  assert.deepEqual(await auth.start(), { deviceCode: 'device', userCode: 'CODE', verificationUrl: 'https://github.com/login/device', expiresIn: 900, interval: 5 })
  assert.deepEqual(await auth.poll('device'), { state: 'pending' })
  const result = await auth.poll('device')
  assert.equal(result.state, 'authorized')
  assert.equal(result.authorization.accessToken, 'ghu_secret')
  assert.ok(result.authorization.expiresAt > Date.now())
  assert.equal((await auth.refresh('ghr_secret')).refreshToken, 'ghr_secret')
  assert.deepEqual(await auth.identity('ghu_secret'), { id: 123, login: 'octocat' })
  assert.equal(new URLSearchParams(requests[0].init.body).get('scope'), 'offline_access')
  assert.equal(new URLSearchParams(requests[3].init.body).get('grant_type'), 'refresh_token')
  assert.equal(requests[4].url, 'https://api.github.com/user')
  assert.equal(requests[4].init.redirect, 'error')
})

test('maps terminal device errors and rejects malformed or oversized responses without leaking secrets', async () => {
  for (const [error, state] of [['slow_down', 'slow_down'], ['expired_token', 'expired'], ['access_denied', 'denied']]) {
    const auth = createGitHubUserAuth({ env, fetch: async () => json({ error }) })
    assert.deepEqual(await auth.poll('secret'), { state })
  }
  for (const reply of [{ ...token, scope: 'repo' }, { ...token, token_type: 'basic' }, { error: 'secret' }, 'x'.repeat(70000)]) {
    const auth = createGitHubUserAuth({ env, fetch: async () => json(reply) })
    await assert.rejects(auth.poll('secret'), error => !error.message.includes('secret'))
  }
  const wrongUrl = createGitHubUserAuth({ env, fetch: async () => json({ device_code: 'x', user_code: 'x', verification_uri: 'https://evil.example/', expires_in: 1, interval: 1 }) })
  await assert.rejects(wrongUrl.start())
})

test('encrypts authorization bound to the account and rejects tampering', () => {
  const auth = createGitHubUserAuth({ env })
  const value = { accessToken: 'ghu_secret', refreshToken: 'ghr_secret', expiresAt: Date.now() + 10000 }
  const sealed = auth.seal(value, 'account-1')
  assert.ok(!sealed.includes('secret'))
  assert.deepEqual(auth.open(sealed, 'account-1'), value)
  assert.notEqual(auth.seal(value, 'account-1'), sealed)
  assert.throws(() => auth.open(sealed, 'account-2'))
  const parts = sealed.split('.'); parts[2] = Buffer.alloc(16).toString('base64url')
  assert.throws(() => auth.open(parts.join('.'), 'account-1'))
  assert.equal(createGitHubUserAuth({ env: { ...env, CREWMESH_GITHUB_USER_TOKEN_KEY: 'bad' } }).configured, false)
})
