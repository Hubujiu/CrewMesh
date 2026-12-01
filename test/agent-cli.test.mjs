import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { openAgentCli } from '../src/runtime/agent-cli.ts'

test('turn CLI broker scopes requests and closes on abort', async t => {
  const cliFile = fileURLToPath(new URL('../src/cli/main.ts', import.meta.url))
  const calls = []
  const workspace = {
    cliRunSpaces: async (...args) => {
      calls.push(['spaces', ...args])
      return { organizations: [{ id: 'org', name: 'Org', spaces: [{ id: 'space', name: 'Space', canCreate: true, types: [], statuses: [] }] }] }
    },
    listCliRunTasks: async (...args) => {
      calls.push(['list', ...args])
      return { tasks: [{ id: 'task', key: 'SPC-1', title: 'Example' }], truncated: false, nextCursor: null }
    },
    createCliRunTask: async (...args) => {
      calls.push(['create', ...args])
      return { task: { id: 'task', title: args[2].title } }
    },
  }
  const controller = new AbortController()
  const originalToken = process.env.CREWMESH_TOKEN
  const open = (chat, lease) => openAgentCli({
    spaces: () => workspace.cliRunSpaces(chat, lease, 'space'),
    list: (...args) => workspace.listCliRunTasks(chat, lease, ...args),
    create: input => workspace.createCliRunTask(chat, lease, input),
  }, 'org', 'space', cliFile, controller.signal)
  const cli = await open('chat', 'lease')
  t.after(cli.close)
  assert.ok(Number(new URL(cli.env.CREWMESH_SERVER).port) >= 49152)
  assert.match(cli.env.CREWMESH_TOKEN, /^run_/)
  assert.equal(process.env.CREWMESH_TOKEN, originalToken)
  const execute = promisify(execFile)
  const result = await execute(process.execPath, [cliFile, 'task', 'create', '--title', 'Example', '--body', 'Details'], { env: { ...process.env, ...cli.env } })
  assert.match(result.stdout, /Example/)
  assert.deepEqual(calls[0], ['spaces', 'chat', 'lease', 'space'])
  assert.equal(calls[1][3].spaceId, 'space')
  const authorization = `Bearer ${cli.env.CREWMESH_TOKEN}`
  const large = await fetch(`${cli.env.CREWMESH_SERVER}/api/tasks`, { method: 'POST', headers: { authorization }, body: JSON.stringify({ organizationId: 'org', spaceId: 'space', title: 'Large', description: '中'.repeat(24000) }) })
  assert.equal(large.status, 200)
  const oversized = await fetch(`${cli.env.CREWMESH_SERVER}/api/tasks`, { method: 'POST', headers: { authorization }, body: JSON.stringify({ organizationId: 'org', spaceId: 'space', title: 'Large', description: '中'.repeat(45000) }) })
  assert.equal(oversized.status, 400)
  const forbidden = await fetch(`${cli.env.CREWMESH_SERVER}/api/tasks`, { method: 'POST', headers: { authorization }, body: JSON.stringify({ organizationId: 'other-org', spaceId: 'space' }) })
  assert.equal(forbidden.status, 403)
  const listed = await execute(process.execPath, [cliFile, 'task', 'list'], { env: { ...process.env, ...cli.env } })
  assert.match(listed.stdout, /Example/)
  assert.equal((await fetch(`${cli.env.CREWMESH_SERVER}/api/tasks`, { headers: { authorization } })).status, 403)
  assert.equal((await fetch(`${cli.env.CREWMESH_SERVER}/api/cli/spaces`)).status, 401)
  for (const invalid of ['Bearer pat_somepersonaltoken', `Bearer ${cli.env.CREWMESH_TOKEN}x`, cli.env.CREWMESH_TOKEN]) {
    assert.equal((await fetch(`${cli.env.CREWMESH_SERVER}/api/cli/spaces`, { headers: { authorization: invalid } })).status, 401)
  }
  const other = await open('other-chat', 'other-lease')
  t.after(other.close)
  assert.notEqual(other.env.CREWMESH_TOKEN, cli.env.CREWMESH_TOKEN)
  assert.equal((await fetch(`${other.env.CREWMESH_SERVER}/api/cli/spaces`, { headers: { authorization } })).status, 401)
  assert.equal(calls.length, 5)
  controller.abort()
  await assert.rejects(fetch(`${cli.env.CREWMESH_SERVER}/api/cli/spaces`, { headers: { authorization } }))
})
