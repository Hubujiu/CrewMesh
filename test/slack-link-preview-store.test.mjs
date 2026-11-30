import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

test('Slack link previews are scoped, deduplicated and never replay uncertain sends', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-slack-preview-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const workspaceProvider = { authorizationUrl: state => `https://example.test/?state=${state}`, exchange: async () => ({ workspaceId: 'T12345', workspaceName: 'Example', botToken: 'token' }), seal: () => 'sealed' }
  const identityProvider = { authorizationUrl: ({ state }) => `https://example.test/?state=${state}`, exchange: async () => ({ workspaceId: 'T12345', userId: 'U12345' }) }
  const posts = []
  const previewProvider = { open: (credential, scope) => { assert.equal(credential, 'sealed'); assert.match(scope, /^slack-workspace:/); return 'token' }, post: async (token, input) => { posts.push({ token, ...input }); return 'sent' } }
  const file = join(dir, 'state.json')
  let store = new TeamStore(file, undefined, undefined, undefined, workspaceProvider, identityProvider, previewProvider)
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const org = store.snapshot(owner.token, null).organizationId
  const space = store.snapshot(owner.token, org).spaces[0]
  const installation = store.slackWorkspaceCommand(owner.token, org, { type: 'slack.workspace.start' })
  await store.completeSlackWorkspaceAuthorization({ state: new URL(installation.slackAuthorizationUrl).searchParams.get('state'), code: 'ok' })
  const link = store.slackIdentityCommand(owner.token, org, { type: 'slack.identity.start' })
  await store.completeSlackIdentityAuthorization({ state: new URL(link.slackAuthorizationUrl).searchParams.get('state'), code: 'ok' })
  const create = title => store.command(owner.token, org, { type: 'task.create', spaceId: space.id, input: { title, description: '' } }).id
  const taskId = create('First task')
  const event = { eventId: 'Ev123', workspaceId: 'T12345', channelId: 'C12345', userId: 'U12345', threadTs: '123.000001', tasks: [{ organizationId: org, taskId }] }
  assert.equal(store.enqueueSlackLinkPreview({ ...event, userId: 'U99999' }).accepted, false)
  assert.equal(store.enqueueSlackLinkPreview({ ...event, tasks: [{ organizationId: 'other', taskId }] }).accepted, false)
  assert.deepEqual(store.enqueueSlackLinkPreview(event), { accepted: true, duplicate: false })
  assert.deepEqual(store.enqueueSlackLinkPreview(event), { accepted: true, duplicate: true })
  await store.processSlackLinkPreviews()
  assert.equal(posts.length, 1)
  assert.equal(posts[0].tasks[0].title, 'First task')
  assert.equal(posts[0].threadTs, event.threadTs)
  await store.processSlackLinkPreviews()
  assert.equal(posts.length, 1)
  const archived = create('Archived')
  store.command(owner.token, org, { type: 'task.archive', id: archived, archived: true })
  assert.equal(store.enqueueSlackLinkPreview({ ...event, eventId: 'Ev2', tasks: [{ organizationId: org, taskId: archived }] }).accepted, false)
  const revoked = { ...event, eventId: 'Ev3' }
  assert.equal(store.enqueueSlackLinkPreview(revoked).accepted, true)
  store.slackIdentityCommand(owner.token, org, { type: 'slack.identity.disconnect' })
  const relink = store.slackIdentityCommand(owner.token, org, { type: 'slack.identity.start' })
  await store.completeSlackIdentityAuthorization({ state: new URL(relink.slackAuthorizationUrl).searchParams.get('state'), code: 'ok' })
  await store.processSlackLinkPreviews()
  assert.equal(posts.length, 1)
  previewProvider.post = async () => new Promise(() => {})
  assert.equal(store.enqueueSlackLinkPreview({ ...event, eventId: 'Ev4' }).accepted, true)
  void store.processSlackLinkPreviews()
  await store.processSlackLinkPreviews()
  store = new TeamStore(file, undefined, undefined, undefined, workspaceProvider, identityProvider, previewProvider)
  await store.processSlackLinkPreviews()
  assert.equal(posts.length, 1)
  assert.deepEqual(store.enqueueSlackLinkPreview({ ...event, eventId: 'Ev4' }), { accepted: true, duplicate: true })
})
