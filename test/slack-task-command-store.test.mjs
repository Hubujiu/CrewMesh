import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

test('Slack task commands use current personal identity and space access with durable write receipts', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-slack-task-command-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'state.json')
  const workspaceProvider = { authorizationUrl: state => `https://example.test/?state=${state}`, exchange: async () => ({ workspaceId: 'T12345', workspaceName: 'Example', botToken: 'token' }), seal: () => 'sealed' }
  const identityProvider = { authorizationUrl: ({ state }) => `https://example.test/?state=${state}`, exchange: async () => ({ workspaceId: 'T12345', userId: 'U12345' }) }
  let store = new TeamStore(file, undefined, undefined, undefined, workspaceProvider, identityProvider)
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const org = store.snapshot(owner.token, null).organizationId
  const space = store.snapshot(owner.token, org).spaces[0]
  const command = input => store.command(owner.token, org, input)
  const installed = store.slackWorkspaceCommand(owner.token, org, { type: 'slack.workspace.start' })
  await store.completeSlackWorkspaceAuthorization({ state: new URL(installed.slackAuthorizationUrl).searchParams.get('state'), code: 'ok' })
  const linked = store.slackIdentityCommand(owner.token, org, { type: 'slack.identity.start' })
  await store.completeSlackIdentityAuthorization({ state: new URL(linked.slackAuthorizationUrl).searchParams.get('state'), code: 'ok' })
  const invoke = (triggerId, action, userId = 'U12345') => store.executeSlackTaskCommand({ workspaceId: 'T12345', userId, triggerId, action })
  const created = invoke('create1', { kind: 'create', spaceKey: space.key, title: 'Created in Slack' })
  assert.ok(created.task?.id)
  const key = created.task.key
  assert.match(invoke('list1', { kind: 'list', spaceKey: space.key }).text, /Created in Slack/)
  assert.equal(invoke('show1', { kind: 'show', taskKey: key }).task.id, created.task.id)
  assert.equal(invoke('rename1', { kind: 'rename', taskKey: key, title: 'Renamed' }).task.id, created.task.id)
  assert.match(invoke('show2', { kind: 'show', taskKey: key }).text, /Renamed/)
  assert.equal(invoke('rename1', { kind: 'rename', taskKey: key, title: 'Renamed' }).task, undefined)
  assert.equal(invoke('rename1', { kind: 'rename', taskKey: key, title: 'Other' }).task, undefined)
  store = new TeamStore(file, undefined, undefined, undefined, workspaceProvider, identityProvider)
  assert.equal(invoke('create1', { kind: 'create', spaceKey: space.key, title: 'Created in Slack' }).task, undefined)
  assert.equal(store.snapshot(owner.token, org).project.tasks.length, 1)
  const task = store.snapshot(owner.token, org).project.tasks[0]
  assert.equal(invoke('status1', { kind: 'status', taskKey: key, status: 'doing' }).task.id, task.id)
  assert.equal(invoke('show3', { kind: 'show', taskKey: key }, 'U99999').task, undefined)
  command({ type: 'task.archive', id: task.id, archived: true })
  assert.equal(invoke('show4', { kind: 'show', taskKey: key }).task, undefined)
  assert.equal(invoke('rename2', { kind: 'rename', taskKey: key, title: 'Denied' }).task, undefined)
  store.slackIdentityCommand(owner.token, org, { type: 'slack.identity.disconnect' })
  assert.equal(invoke('show5', { kind: 'show', taskKey: key }).task, undefined)
})
