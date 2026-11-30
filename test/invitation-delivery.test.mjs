import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, watch: null },
})
after(() => vite.close())
const { TeamStore } = await vite.ssrLoadModule('/test/fixtures/source-team-store.mjs')
const { createTeamServer } = await vite.ssrLoadModule('/src/team/server.ts')
const { parseInvitationEmails } = await vite.ssrLoadModule('/src/shared/workspace.ts')

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-invite-delivery-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'workspace.json')
  const store = new TeamStore(file)
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const organizationId = store.snapshot(owner.token, null).organizationId
  return { store, owner, organizationId, file }
}

test('local delivery is explicit and invalid requests cannot create invitations', async t => {
  const { store, owner, organizationId, file } = await fixture(t)
  const command = input => store.command(owner.token, organizationId, input)
  const input = { type: 'organization.invite', role: 'member', spaces: [] }
  assert.throws(() => command({ ...input, deliverEmail: true }), /邮箱/)
  assert.throws(() => command({ ...input, email: 'person@example.test', deliverEmail: 'yes' }), /投递/)
  assert.throws(() => command({ ...input, ifOrganizationId: 'another-organization' }), /切换/)
  assert.throws(() => command({ ...input, ifActorId: 'another-account' }), /切换/)
  assert.equal(store.snapshot(owner.token, organizationId).teamInvitations.length, 0)

  const manual = command({ ...input, email: 'person@example.test' })
  assert.equal(manual.delivery, undefined)
  const requested = command({ ...input, email: 'other@example.test', deliverEmail: true })
  assert.equal(requested.delivery, 'unavailable')
  assert.ok(requested.code)
  assert.equal(store.snapshot(owner.token, organizationId).teamInvitations.length, 2)
  assert.ok(!readFileSync(file, 'utf8').includes(requested.code))
  store.command(owner.token, organizationId, { type: 'organization.revoke', id: requested.id })
  assert.equal(store.snapshot(owner.token, organizationId).teamInvitations.length, 1)
})

test('batch email input reports invalid addresses and removes repeated recipients', () => {
  assert.deepEqual(parseInvitationEmails('a@EXAMPLE.test，b@example.test\na@Example.test;invalid'), {
    addresses: ['a@example.test', 'b@example.test'], invalid: ['invalid'],
  })
})

test('HTTP delivery overwrites the local fallback with provider result', async t => {
  const { store, owner, organizationId } = await fixture(t)
  const previousKey = process.env.CREWMESH_RESEND_API_KEY
  const previousFrom = process.env.CREWMESH_INVITE_FROM
  const realFetch = globalThis.fetch
  process.env.CREWMESH_RESEND_API_KEY = 'fixture-key'
  process.env.CREWMESH_INVITE_FROM = 'team@example.test'
  let providerStatus = 200
  let providerCalls = 0
  globalThis.fetch = async (input, init) => {
    if (String(input) === 'https://api.resend.com/emails') {
      providerCalls++
      return new Response('{}', { status: providerStatus })
    }
    return realFetch(input, init)
  }
  t.after(() => {
    globalThis.fetch = realFetch
    if (previousKey === undefined) delete process.env.CREWMESH_RESEND_API_KEY
    else process.env.CREWMESH_RESEND_API_KEY = previousKey
    if (previousFrom === undefined) delete process.env.CREWMESH_INVITE_FROM
    else process.env.CREWMESH_INVITE_FROM = previousFrom
  })
  const server = createTeamServer(store)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const send = async email => {
    const response = await realFetch(`http://127.0.0.1:${server.address().port}/api/workspace`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({ method: 'command', organizationId, input: { type: 'organization.invite', role: 'member', spaces: [], email, deliverEmail: true } }),
    })
    assert.equal(response.status, 200)
    return (await response.json()).result
  }
  const accepted = await send('one@example.test')
  assert.equal(accepted.delivery, 'accepted')
  assert.ok(accepted.code)
  providerStatus = 503
  const uncertain = await send('two@example.test')
  assert.equal(uncertain.delivery, 'uncertain')
  assert.ok(uncertain.code)
  assert.equal(providerCalls, 3)
  assert.equal(store.snapshot(owner.token, organizationId).teamInvitations.length, 2)
})
