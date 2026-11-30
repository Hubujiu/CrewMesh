import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, verify } from 'node:crypto'
import { createGitHubAppProvider } from '../out/team-server/team/github-app.js'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const env = { CREWMESH_GITHUB_APP_ID: '123', CREWMESH_GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: 'pkcs1', format: 'pem' }), CREWMESH_GITHUB_APP_SLUG: 'my-app', CREWMESH_GITHUB_APP_BINDINGS: JSON.stringify({ acme: 'team-a' }) }
const response = (body, headers = {}) => new Response(JSON.stringify(body), { status: 200, headers })
const rawIssue = { number: 1, title: 'Test', body: null, state: 'open', updated_at: '2026-01-01T00:00:00Z' }
function fixture(handler) {
  const calls = []
  const provider = createGitHubAppProvider({ env, fetch: async (url, options) => {
    calls.push({ url, options })
    if (url.endsWith('/installation')) return response({ id: 42 })
    if (url.endsWith('/access_tokens')) return response({ token: 'secret-token', expires_at: new Date(Date.now() + 3600000).toISOString() })
    return handler(url, options)
  } })
  return { provider, calls }
}
test('checks tenant binding before network and creates scoped tokens with signed JWT', async () => {
  const { provider, calls } = fixture(() => response({ private: true }))
  await assert.rejects(provider.check('team-b', 'Acme/repo'), { status: 403 })
  assert.equal(calls.length, 0)
  assert.deepEqual(provider.setup('team-a', 'Acme'), { configured: true, installUrl: 'https://github.com/apps/my-app/installations/new' })
  assert.deepEqual(await provider.check('team-a', 'Acme/repo'), { private: true })
  const jwt = calls[0].options.headers.Authorization.slice(7).split('.')
  assert.equal(verify('RSA-SHA256', Buffer.from(`${jwt[0]}.${jwt[1]}`), publicKey, Buffer.from(jwt[2], 'base64url')), true)
  assert.deepEqual(JSON.parse(calls[1].options.body), { repositories: ['repo'], permissions: { issues: 'read' } })
  assert.equal(calls[0].options.redirect, 'error')
  await provider.check('team-a', 'Acme/repo')
  assert.equal(calls.length, 4)
  await assert.rejects(provider.check('team-a', 'acme/../other'), { status: 400 })
})
test('lists only issues and reports pagination', async () => {
  const { provider } = fixture(() => response([rawIssue, { ...rawIssue, pull_request: {} }], { link: '<https://api.github.com/next>; rel="next"' }))
  const result = await provider.issues('team-a', 'acme/repo', 1)
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].body, '')
  assert.equal(result.hasNext, true)
})
test('backlink marker only trusts this GitHub App and write token is scoped', async () => {
  let posted = 0
  const { provider, calls } = fixture((_url, options) => {
    if (options.method === 'POST') { posted++; return response({}) }
    return response([{ body: '<!-- marker -->', performed_via_github_app: { id: 999 } }])
  })
  await provider.ensureBacklink('team-a', 'acme/repo', 1, { marker: '<!-- marker -->', body: 'link <!-- marker -->' })
  assert.equal(posted, 1)
  assert.deepEqual(JSON.parse(calls[1].options.body).permissions, { issues: 'write' })
  const existing = fixture(() => response([{ body: '<!-- marker -->', performed_via_github_app: { id: 123 } }]))
  await existing.provider.ensureBacklink('team-a', 'acme/repo', 1, { marker: '<!-- marker -->', body: 'link <!-- marker -->' })
  assert.equal(existing.calls.length, 3)
})
test('sanitizes remote error bodies', async () => {
  const { provider } = fixture(() => new Response('secret-token', { status: 500 }))
  await assert.rejects(provider.check('team-a', 'acme/repo'), error => error.status === 502 && !error.message.includes('secret-token'))
})

test('recognizes the configured bot account and rejects invalid installation tokens', async () => {
  const existing = fixture(() => response([{ body: '<!-- marker -->', user: { type: 'Bot', login: 'My-App[bot]' } }]))
  await existing.provider.ensureBacklink('team-a', 'acme/repo', 1, { marker: '<!-- marker -->', body: 'link <!-- marker -->' })
  assert.equal(existing.calls.length, 3)
  const badToken = createGitHubAppProvider({ env, fetch: async url => url.endsWith('/installation') ? response({ id: 42 }) : response({ token: 'bad\r\ntoken', expires_at: new Date(Date.now() + 3600000).toISOString() }) })
  await assert.rejects(badToken.check('team-a', 'acme/repo'), { status: 502 })
})
test('bounds actual response bytes and rejects invalid UTF-8', async () => {
  const large = fixture(() => new Response('x'.repeat(12 * 1024 * 1024 + 1)))
  await assert.rejects(large.provider.check('team-a', 'acme/repo'), { status: 502 })
  const invalid = fixture(() => new Response(Uint8Array.from([0xff])))
  await assert.rejects(invalid.provider.check('team-a', 'acme/repo'), { status: 502 })
})

test('user writes retain binding, normalize assignees, and never fall back to an installation token', async () => {
  const { provider, calls } = fixture((_url, options) => options.headers.Authorization === 'Bearer user-token' ? response({ ...rawIssue, assignees: [{ id: 7, login: 'Alice', extra: true }] }) : new Response('', { status: 403 }))
  const actor = { accessToken: 'user-token', id: 7 }
  await assert.rejects(provider.createIssue('team-b', 'acme/repo', { title: 'x', body: '' }, actor), { status: 403 })
  assert.equal(calls.length, 0)
  const result = await provider.createIssue('team-a', 'acme/repo', { title: 'x', body: '', assignees: ['Alice'] }, actor)
  assert.deepEqual(result.assignees, [{ id: 7, login: 'Alice' }])
  await provider.updateIssue('team-a', 'acme/repo', 1, { assignees: [] }, actor)
  assert.deepEqual(JSON.parse(calls[1].options.body), { assignees: [] })
  await assert.rejects(provider.createIssue('team-a', 'acme/repo', { title: 'x', body: '' }, { ...actor, accessToken: 'bad' }), { status: 403 })
  assert.equal(calls.length, 3)
})
test('user comment deduplication follows trusted links and checks actor and app identity', async () => {
  const actor = { accessToken: 'user-token', id: 7 }, input = { marker: '<!-- m -->', body: 'hello <!-- m -->' }
  const { provider, calls } = fixture((url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer user-token')
    if (new URL(url).searchParams.get('page') === '1') return response([{ user: { id: 8 }, body: input.marker }], { link: '<https://api.github.com/repos/acme/repo/issues/1/comments?per_page=100&page=3>; rel="next"' })
    return response([{ user: { id: 7 }, performed_via_github_app: { id: 123 }, body: input.marker }])
  })
  await provider.ensureUserComment('team-a', 'acme/repo', 1, input, actor)
  assert.equal(calls.length, 2)
  assert.match(calls[1].url, /page=3/)
  const hostile = fixture(() => response([], { link: '<https://evil.example/comments?page=2>; rel="next"' }))
  await assert.rejects(hostile.provider.ensureUserComment('team-a', 'acme/repo', 1, input, actor), { status: 502 })
  assert.equal(hostile.calls.length, 1)
})


test('assignee endpoints use scoped installation write token and individual usernames', async () => {
  const { provider, calls } = fixture(() => response({ ...rawIssue, assignees: [{ id: 7, login: 'Alice' }] }))
  await assert.rejects(provider.addAssignee('team-b', 'acme/repo', 1, 'Alice'), { status: 403 })
  await provider.addAssignee('team-a', 'acme/repo', 1, 'Alice')
  await provider.removeAssignee('team-a', 'acme/repo', 1, 'Alice')
  assert.deepEqual(calls.slice(2).map(c => [c.options.method, c.options.headers.Authorization, JSON.parse(c.options.body)]), [['POST', 'Bearer secret-token', { assignees: ['Alice'] }], ['DELETE', 'Bearer secret-token', { assignees: ['Alice'] }]])
  assert.match(calls[2].url, /issues\/1\/assignees$/)
})
