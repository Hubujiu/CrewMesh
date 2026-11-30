import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import test from 'node:test'
import { TeamStore } from './fixtures/team-store.mjs'
import { createTeamServer } from '../out/team-server/team/server.js'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

const executable = resolve('out/team-server/cli/main.js')
function cli(base, token, args) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [executable, ...args], { env: { ...process.env, CREWMESH_SERVER: base, CREWMESH_TOKEN: token, CREWMESH_ORGANIZATION: '', CREWMESH_SPACE: '' } })
    let stdout = '', stderr = ''
    child.stdout.on('data', value => { stdout += value })
    child.stderr.on('data', value => { stderr += value })
    child.on('error', reject)
    child.on('close', code => resolvePromise({ code, stdout, stderr }))
  })
}
async function serve(store, t) {
  const server = await listenForTestHttp(createTeamServer(store))
  t.after(() => server.close())
  return `http://127.0.0.1:${server.address().port}`
}

test('real CLI respects scoped credentials, durable idempotency and current membership', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-cli-access-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'state.json')
  const store = new TeamStore(file)
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-password' })
  const member = await store.authenticate({ type: 'register', name: 'Member', email: 'member@example.test', password: 'temporary-password' })
  const org = store.snapshot(owner.token, null).organizationId
  const space = store.command(owner.token, org, { type: 'space.create', name: 'Private', key: 'SEC', description: '', visibility: 'private' }).id
  const other = store.command(owner.token, org, { type: 'space.create', name: 'Other', key: 'OTH', description: '', visibility: 'private' }).id
  const type = store.command(owner.token, org, { type: 'project.type', spaceId: space, name: 'Delivery', fieldIds: [], statusIds: ['todo', 'doing', 'done'] }).id
  const invite = store.command(owner.token, org, { type: 'organization.invite', role: 'member', spaces: [space, other], email: 'member@example.test' })
  store.command(member.token, null, { type: 'organization.join', code: invite.code })
  const ownerPat = store.command(owner.token, org, { type: 'personalToken.create', name: 'owner CLI', days: 1, writeSpaceId: space }).personalToken
  const memberPat = store.command(member.token, org, { type: 'personalToken.create', name: 'member CLI', days: 1, writeSpaceId: space }).personalToken
  const readPat = store.command(member.token, org, { type: 'personalToken.create', name: 'old read token', days: 1 }).personalToken
  const base = await serve(store, t)
  const list = await cli(base, ownerPat, ['space', 'list', '--output', 'json'])
  assert.equal(list.code, 0, list.stderr)
  const organizations = JSON.parse(list.stdout).organizations
  assert.equal(organizations.length, 1)
  assert.equal(organizations[0].id, org)
  assert.deepEqual(organizations[0].spaces.map(item => item.id), [space])
  const createArgs = ['task', 'create', '--title', 'Ship release', '--body', 'Release notes', '--space', 'SEC', '--type', 'Delivery', '--status', 'todo', '--request-id', 'request-1', '--output', 'json']
  const created = await cli(base, memberPat, createArgs)
  assert.equal(created.code, 0, created.stderr)
  const task = JSON.parse(created.stdout).task
  assert.equal(task.title, 'Ship release')
  assert.equal(task.description, 'Release notes')
  assert.equal(task.typeId, type)
  assert.equal(task.status, 'todo')
  assert.equal(task.spaceId, space)
  const reopened = new TeamStore(file)
  const reopenedBase = await serve(reopened, t)
  const replay = await cli(reopenedBase, memberPat, createArgs)
  assert.equal(replay.code, 0, replay.stderr)
  assert.equal(JSON.parse(replay.stdout).task.id, task.id)
  assert.equal(JSON.parse(replay.stdout).replayed, true)
  const conflictArgs = [...createArgs]; conflictArgs[conflictArgs.indexOf('Ship release')] = 'Different title'
  assert.notEqual((await cli(reopenedBase, memberPat, conflictArgs)).code, 0)
  assert.notEqual((await cli(reopenedBase, readPat, createArgs)).code, 0)
  const tasks = await cli(reopenedBase, memberPat, ['task', 'list', '--space', 'SEC', '--output', 'json'])
  assert.equal(tasks.code, 0, tasks.stderr)
  assert.equal(JSON.parse(tasks.stdout).tasks.filter(item => item.id === task.id).length, 1)
  reopened.command(owner.token, org, { type: 'space.member', id: space, accountId: member.account.id, role: null })
  assert.notEqual((await cli(reopenedBase, memberPat, ['task', 'list', '--space', 'SEC'])).code, 0)
  assert.notEqual((await cli(reopenedBase, memberPat, createArgs)).code, 0)
})

test('run lease consent permits one atomic task binding and expires with the turn', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-cli-lease-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const store = new TeamStore(join(directory, 'state.json'))
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-password' })
  const outsider = await store.authenticate({ type: 'register', name: 'Outsider', email: 'outsider@example.test', password: 'temporary-password' })
  const org = store.snapshot(owner.token, null).organizationId
  const space = store.command(owner.token, org, { type: 'space.create', name: 'Private', key: 'SEC', description: '', visibility: 'private' }).id
  const ticket = store.beginTurn(owner.token, org, { conversationId: null, prompt: 'Create a task', attachments: [], taskCli: { spaceId: space } })
  assert.equal(store.cliRunSpaces(owner.token, ticket.chat.id, ticket.lease, space).organizations[0].spaces[0].id, space)
  assert.throws(() => store.cliRunSpaces(outsider.token, ticket.chat.id, ticket.lease, space))
  const request = { organizationId: org, spaceId: space, title: 'Agent task', description: 'Details', requestId: 'agent-request' }
  assert.throws(() => store.createCliRunTask(outsider.token, ticket.chat.id, ticket.lease, request))
  const result = store.createCliRunTask(owner.token, ticket.chat.id, ticket.lease, request)
  const snapshot = store.snapshot(owner.token, org)
  assert.equal(snapshot.project.tasks.find(item => item.id === result.task.id).title, 'Agent task')
  assert.equal(snapshot.conversations.find(item => item.id === ticket.chat.id).sharing.taskId, result.task.id)
  const replay = store.createCliRunTask(owner.token, ticket.chat.id, ticket.lease, request)
  assert.equal(replay.task.id, result.task.id)
  assert.equal(replay.replayed, true)
  const second = store.createCliRunTask(owner.token, ticket.chat.id, ticket.lease, { ...request, title: 'Another task', requestId: 'different' })
  assert.notEqual(second.task.id, result.task.id)
  const listed = store.listCliRunTasks(owner.token, ticket.chat.id, ticket.lease, org, space)
  assert.equal(listed.tasks.length, 2)
  store.finishTurn(owner.token, { conversationId: ticket.chat.id, lease: ticket.lease, state: 'completed', reply: 'Done' })
  assert.throws(() => store.cliRunSpaces(owner.token, ticket.chat.id, ticket.lease, space))
  assert.throws(() => store.createCliRunTask(owner.token, ticket.chat.id, ticket.lease, request))
  const noConsent = store.beginTurn(owner.token, org, { conversationId: null, prompt: 'No task access', attachments: [] })
  assert.throws(() => store.cliRunSpaces(owner.token, noConsent.chat.id, noConsent.lease, space))
})

