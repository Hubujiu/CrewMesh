import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import test from 'node:test'
import { createSlackIdentityProvider } from '../out/team-server/team/slack-identity.js'

const env = { CREWMESH_SLACK_CLIENT_ID: '123456.789012', CREWMESH_SLACK_CLIENT_SECRET: '0123456789abcdef0123456789abcdef', CREWMESH_SLACK_PUBLIC_URL: 'https://team.example.test' }
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'fixture', use: 'sig', alg: 'RS256' }
const nonce = Buffer.alloc(32, 9).toString('base64url'), state = Buffer.alloc(32, 5).toString('base64url')
const nonceHash = createHash('sha256').update(nonce).digest('hex')
const now = Math.floor(Date.now() / 1000)
const claims = { iss: 'https://slack.com', aud: env.CREWMESH_SLACK_CLIENT_ID, exp: now + 300, iat: now, nonce,
  sub: 'U12345', 'https://slack.com/user_id': 'U12345', 'https://slack.com/team_id': 'T12345', name: ' Fixture User ' }
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
function jwt(changes = {}, header = {}) {
  const data = `${encode({ alg: 'RS256', kid: 'fixture', ...header })}.${encode({ ...claims, ...changes })}`
  return `${data}.${sign('RSA-SHA256', Buffer.from(data), privateKey).toString('base64url')}`
}
const json = data => new Response(JSON.stringify(data))
function fixture(idToken = jwt(), keys = [jwk]) {
  const calls = []
  const provider = createSlackIdentityProvider(env, async (url, options) => {
    calls.push({ url, options })
    return url.endsWith('/keys') ? json({ keys }) : json({ ok: true, id_token: idToken, access_token: 'secret-not-returned' })
  })
  return { provider, calls }
}
const input = { code: 'fixture.code', nonceHash, workspaceId: 'T12345' }

test('OIDC authorization is identity only and uses exact HTTPS callback', () => {
  assert.equal(createSlackIdentityProvider({ ...env, CREWMESH_SLACK_PUBLIC_URL: 'http://example.test' }), undefined)
  const { provider } = fixture()
  const url = new URL(provider.authorizationUrl({ state, nonce, workspaceId: 'T12345' }))
  assert.equal(url.origin + url.pathname, 'https://slack.com/openid/connect/authorize')
  assert.equal(url.searchParams.get('scope'), 'openid profile')
  assert.equal(url.searchParams.get('response_type'), 'code')
  assert.equal(url.searchParams.get('redirect_uri'), 'https://team.example.test/integrations/slack/identity/callback')
  assert.equal(url.searchParams.get('team'), 'T12345')
  assert.throws(() => provider.authorizationUrl({ state: 'bad', nonce, workspaceId: 'T12345' }))
})

test('RS256 identity validated against fixed JWKS returns only matching identity', async () => {
  const { provider, calls } = fixture()
  assert.deepEqual(await provider.exchange(input), { workspaceId: 'T12345', userId: 'U12345', name: 'Fixture User' })
  assert.deepEqual(calls.map(call => call.url), ['https://slack.com/api/openid.connect.token', 'https://slack.com/openid/connect/keys'])
  assert.ok(calls.every(call => call.options.redirect === 'error'))
  assert.equal(new URLSearchParams(calls[0].options.body).get('redirect_uri'), 'https://team.example.test/integrations/slack/identity/callback')
})

test('rejects untrusted key and forged, expired, mismatched or malformed claims without leaking tokens', async () => {
  const cases = [jwt({ iss: 'https://evil.test' }), jwt({ aud: 'wrong' }), jwt({ exp: now - 1 }), jwt({ iat: now + 120 }),
    jwt({ nonce: 'other' }), jwt({ 'https://slack.com/team_id': 'T99999' }), jwt({ sub: 'U99999' }), jwt({}, { alg: 'none' }), `${jwt().slice(0, -1)}x`]
  for (const value of cases) await assert.rejects(fixture(value).provider.exchange(input), /身份验证失败/)
  await assert.rejects(fixture(jwt(), [{ ...jwk, kid: 'other' }]).provider.exchange(input), /身份验证失败/)
  const failing = createSlackIdentityProvider(env, async () => { throw new Error('secret-not-returned') })
  await assert.rejects(failing.exchange(input), error => !error.message.includes('secret-not-returned'))
})
