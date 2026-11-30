import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

test('Slack identity is personal, single-use and tied to current workspace membership', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-slack-identity-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const workspaceProvider = {
    authorizationUrl: state => `https://example.test/install?state=${state}`,
    exchange: async () => ({ workspaceId: 'T12345', workspaceName: 'Example', botToken: 'bot-secret' }),
    seal: () => 'ciphertext',
  }
  let result = { workspaceId: 'T12345', userId: 'U11111', name: 'Slack User' }
  let exchange = async () => result
  const identityProvider = {
    authorizationUrl: ({ state, nonce }) => `https://example.test/identity?state=${state}&nonce=${nonce}`,
    exchange: async input => { assert.match(input.nonceHash, /^[a-f0-9]{64}$/); return exchange(input) },
  }
  const file = join(dir, 'state.json')
  let store = new TeamStore(file, undefined, undefined, undefined, workspaceProvider, identityProvider)
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner')
  const member = await register('Member')
  const org = store.snapshot(owner.token, null).organizationId
  const space = store.snapshot(owner.token, org).spaces[0].id
  const command = (user, input) => store.command(user.token, org, input)
  const invitation = command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [space] })
  command(member, { type: 'organization.join', code: invitation.code })
  const workspaceStart = store.slackWorkspaceCommand(owner.token, org, { type: 'slack.workspace.start' }).slackAuthorizationUrl
  assert.equal(await store.completeSlackWorkspaceAuthorization({ state: new URL(workspaceStart).searchParams.get('state'), code: 'ok' }), 'connected')
  const view = user => store.snapshot(user.token, org).slackIdentity
  const start = user => new URL(store.slackIdentityCommand(user.token, org, { type: 'slack.identity.start' }).slackAuthorizationUrl)
  const first = start(owner)
  assert.equal(first.searchParams.get('state').length, 43)
  assert.equal(first.searchParams.get('nonce').length, 43)
  assert.equal(view(owner).authorization.state, 'pending')
  assert.ok(!JSON.stringify(view(owner)).includes(first.searchParams.get('nonce')))
  assert.equal(await store.completeSlackIdentityAuthorization({ state: first.searchParams.get('state'), code: 'ok' }), 'connected')
  assert.equal(await store.completeSlackIdentityAuthorization({ state: first.searchParams.get('state'), code: 'ok' }), 'expired')
  assert.equal(view(owner).identity.id, 'U11111')
  assert.equal(view(member).identity, undefined)
  assert.deepEqual(store.snapshot(owner.token, org).externalAccounts, [{ id: 'T12345:U11111', provider: 'slack', account: 'U11111', displayName: 'Slack User', sources: ['authorization'], member: { id: owner.account.id, name: 'Owner' } }])
  assert.equal(store.snapshot(member.token, org).externalAccounts, undefined)
  assert.ok(!JSON.stringify(store.snapshot(owner.token, org).externalAccounts).includes('bot-secret'))
  const duplicate = start(member)
  assert.equal(await store.completeSlackIdentityAuthorization({ state: duplicate.searchParams.get('state'), code: 'ok' }), 'failed')
  result = { workspaceId: 'T99999', userId: 'U22222' }
  const wrongWorkspace = start(member)
  assert.equal(await store.completeSlackIdentityAuthorization({ state: wrongWorkspace.searchParams.get('state'), code: 'ok' }), 'failed')
  result = { workspaceId: 'T12345', userId: 'U22222' }
  const cancelled = start(member)
  store.slackIdentityCommand(member.token, org, { type: 'slack.identity.cancel' })
  assert.equal(await store.completeSlackIdentityAuthorization({ state: cancelled.searchParams.get('state'), code: 'ok' }), 'expired')
  const expired = start(member)
  const realNow = Date.now
  try {
    Date.now = () => realNow() + 11 * 60_000
    assert.equal(await store.completeSlackIdentityAuthorization({ state: expired.searchParams.get('state'), code: 'ok' }), 'expired')
  } finally {
    Date.now = realNow
  }
  const denied = start(member)
  assert.equal(await store.completeSlackIdentityAuthorization({ state: denied.searchParams.get('state'), error: 'access_denied' }), 'denied')
  let resolveExchange
  exchange = () => new Promise(resolve => { resolveExchange = resolve })
  const racing = start(member)
  const pending = store.completeSlackIdentityAuthorization({ state: racing.searchParams.get('state'), code: 'ok' })
  assert.equal(await store.completeSlackIdentityAuthorization({ state: racing.searchParams.get('state'), code: 'ok' }), 'expired')
  store.slackWorkspaceCommand(owner.token, org, { type: 'slack.workspace.disconnect' })
  assert.deepEqual(store.snapshot(owner.token, org).externalAccounts, [])
  resolveExchange(result)
  assert.equal(await pending, 'expired')
  assert.equal(view(owner).identity, undefined)
  const reinstall = store.slackWorkspaceCommand(owner.token, org, { type: 'slack.workspace.start' }).slackAuthorizationUrl
  assert.equal(await store.completeSlackWorkspaceAuthorization({ state: new URL(reinstall).searchParams.get('state'), code: 'ok' }), 'connected')
  assert.equal(view(owner).identity, undefined)
  exchange = async () => result
  const memberState = start(member)
  assert.equal(await store.completeSlackIdentityAuthorization({ state: memberState.searchParams.get('state'), code: 'ok' }), 'connected')
  command(owner, { type: 'organization.member', accountId: member.account.id, role: 'guest' })
  assert.equal(view(member).identity, undefined)
  assert.throws(() => start(member))
  command(owner, { type: 'organization.member', accountId: member.account.id, role: 'member' })
  assert.equal(view(member).identity, undefined)
})
