import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

test('Slack workspace authorization is single-use, durable, scoped and locally detachable', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-slack-workspace-'))
  t.after(() => {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()))
    assert.match(basename(directory), /^crewmesh-slack-workspace-/)
    rmSync(directory, { recursive: true, force: true })
  })
  const file = join(directory, 'state.json')
  let calls = 0
  let exchange = async () => ({ workspaceId: 'T12345', workspaceName: 'Fixture', botToken: 'secret-fixture-token' })
  const provider = {
    authorizationUrl: state => `https://example.test/oauth?state=${state}`,
    exchange: async code => { calls++; return exchange(code) },
    seal: (token, scope) => Buffer.from(`${scope}|${token}`).toString('base64'),
  }
  let store = new TeamStore(file, undefined, undefined, undefined, provider)
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner')
  const outsider = await register('Outsider')
  const org = store.snapshot(owner.token, null).organizationId
  const otherOrg = store.snapshot(outsider.token, null).organizationId
  const view = () => store.snapshot(owner.token, org).slackWorkspace
  const start = (user = owner, target = org) => new URL(store.slackWorkspaceCommand(user.token, target, { type: 'slack.workspace.start' }).slackAuthorizationUrl).searchParams.get('state')
  assert.equal(view().available, true)
  assert.throws(() => start(outsider, org))
  const pending = start()
  assert.equal(pending.length, 43)
  assert.equal(view().authorization.state, 'pending')
  assert.ok(!JSON.stringify(view()).includes(pending))
  store = new TeamStore(file, undefined, undefined, undefined, provider)
  assert.equal(await store.completeSlackWorkspaceAuthorization({ state: pending, code: 'valid' }), 'connected')
  assert.equal(await store.completeSlackWorkspaceAuthorization({ state: pending, code: 'valid' }), 'expired')
  assert.equal(calls, 1)
  assert.deepEqual(view().workspace.id, 'T12345')
  assert.ok(!readFileSync(file, 'utf8').includes('secret-fixture-token'))
  assert.throws(() => start())
  const duplicate = start(outsider, otherOrg)
  assert.equal(await store.completeSlackWorkspaceAuthorization({ state: duplicate, code: 'valid' }), 'failed')
  assert.equal(store.snapshot(outsider.token, otherOrg).slackWorkspace.workspace, undefined)
  store.slackWorkspaceCommand(owner.token, org, { type: 'slack.workspace.disconnect' })
  assert.equal(view().workspace, undefined)
  const denial = start()
  assert.equal(await store.completeSlackWorkspaceAuthorization({ state: denial, error: 'access_denied' }), 'denied')
  assert.equal(view().authorization.state, 'denied')
  const cancelled = start()
  store.slackWorkspaceCommand(owner.token, org, { type: 'slack.workspace.cancel' })
  assert.equal(await store.completeSlackWorkspaceAuthorization({ state: cancelled, code: 'valid' }), 'expired')
  let resolveExchange
  exchange = () => new Promise(resolve => { resolveExchange = resolve })
  const racing = start()
  const first = store.completeSlackWorkspaceAuthorization({ state: racing, code: 'valid' })
  assert.equal(await store.completeSlackWorkspaceAuthorization({ state: racing, code: 'valid' }), 'expired')
  store.slackWorkspaceCommand(owner.token, org, { type: 'slack.workspace.cancel' })
  resolveExchange({ workspaceId: 'T12345', workspaceName: 'Fixture', botToken: 'secret-fixture-token' })
  assert.equal(await first, 'expired')
  assert.equal(view().workspace, undefined)
  const restartState = start()
  void store.completeSlackWorkspaceAuthorization({ state: restartState, code: 'valid' })
  assert.equal(view().authorization.state, 'exchanging')
  store = new TeamStore(file, undefined, undefined, undefined, provider)
  assert.equal(view().authorization.state, 'failed')
  assert.equal(await store.completeSlackWorkspaceAuthorization({ state: restartState, code: 'valid' }), 'expired')
  const outsiderState = start(outsider, otherOrg)
  const outsiderExchange = store.completeSlackWorkspaceAuthorization({ state: outsiderState, code: 'valid' })
  store.logout(outsider.token)
  resolveExchange({ workspaceId: 'T99999', workspaceName: 'Other', botToken: 'secret-fixture-token' })
  assert.equal(await outsiderExchange, 'expired')
  const expiring = start()
  const expiresAt = view().authorization.expiresAt
  const clock = t.mock.method(Date, 'now', () => expiresAt + 1)
  try { assert.equal(await store.completeSlackWorkspaceAuthorization({ state: expiring, code: 'valid' }), 'expired') }
  finally { clock.mock.restore() }
  exchange = async () => ({ workspaceId: 'T12345', workspaceName: 'Fixture', botToken: 'secret-fixture-token' })
  assert.equal(await store.completeSlackWorkspaceAuthorization({ state: start(), code: 'valid' }), 'connected')
  const noProvider = new TeamStore(file)
  assert.equal(noProvider.snapshot(owner.token, org).slackWorkspace.available, false)
  assert.equal(noProvider.snapshot(owner.token, org).slackWorkspace.workspace.id, 'T12345')
  assert.throws(() => noProvider.slackWorkspaceCommand(owner.token, org, { type: 'slack.workspace.start' }))
  noProvider.slackWorkspaceCommand(owner.token, org, { type: 'slack.workspace.disconnect' })
  assert.equal(noProvider.snapshot(owner.token, org).slackWorkspace.workspace, undefined)
})
