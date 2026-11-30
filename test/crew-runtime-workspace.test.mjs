import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { stageCrewWorkspace } from '../out/team-server/cli/crew-workspace.js'
import { openCrewWorkspaceMcp } from '../out/team-server/cli/crew-workspace-mcp.js'
import { executeRun } from '../out/team-server/cli/runner.js'
import { prepareManagedCrew } from '../out/team-server/cli/crew-managed-tools.js'
import { detectCopilot, openCopilot } from '../out/team-server/runtime/copilot.js'
import { piFixtureModels, startPiModelServer } from './fixtures/pi-model-server.mjs'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-workspace-tool-'))
  const controller = new AbortController()
  t.after(async () => { controller.abort(); await rm(root, { recursive: true, force: true }) })
  const text = `${'x'.repeat(9000)}secret after the first page 🚦`
  const file = { id: randomUUID(), name: 'facts.txt', size: Buffer.byteLength(text), source: 'task' }
  const reads = []
  let revoked = false
  const read = async id => {
    assert.equal(id, file.id)
    if (revoked) throw new Error('Lease was revoked')
    reads.push(id)
    return { content: Buffer.from(text).toString('base64') }
  }
  return { root, controller, file, text, reads, read, revoke: () => { revoked = true } }
}

test('workspace MCP is private, only exposes leased files, and pages UTF-8 excerpts', async t => {
  const f = await fixture(t)
  const workspace = await stageCrewWorkspace(f.root, 'Current request', [f.file], f.controller.signal, f.read)
  assert.ok(!workspace.prompt.includes('secret after the first page'))
  assert.equal(await readFile(join(f.root, 'crew-files', f.file.id, 'file.txt'), 'utf8'), f.text)
  const bridge = await openCrewWorkspaceMcp(workspace.readText, f.controller.signal)
  const rpc = (method, params, headers = bridge.mcp.headers) => fetch(bridge.mcp.url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  assert.equal((await rpc('tools/list', {}, {})).status, 404)
  assert.equal((await rpc('tools/list', {}, { ...bridge.mcp.headers, Origin: 'https://untrusted.invalid' })).status, 403)
  const { result: { tools } } = await (await rpc('tools/list')).json()
  assert.deepEqual(tools.map(tool => tool.name), ['read_crew_file'])
  const call = async (id, offset) => (await (await rpc('tools/call', { name: 'read_crew_file', arguments: { id, offset } })).json()).result
  const first = JSON.parse((await call(f.file.id)).content[0].text)
  assert.equal(first.nextOffset, 8_000)
  const second = JSON.parse((await call(f.file.id, 9_000)).content[0].text)
  assert.equal(second.text, 'secret after the first page 🚦')
  assert.ok(!('nextOffset' in second))
  assert.equal((await call('../outside')).isError, true)
  assert.equal((await call(randomUUID())).isError, true)
  f.revoke()
  assert.equal((await call(f.file.id)).isError, true)
  f.controller.abort()
  await assert.rejects(() => rpc('tools/list'))
})

test('the bundled Pi runtime calls the leased file tool and sees no ambient tools', async t => {
  const f = await fixture(t)
  const server = await startPiModelServer(request => {
    if (request.messages.some(message => message.role === 'tool')) return { chunks: [{ content: 'Pi read the right file' }] }
    return { finishReason: 'tool_calls', chunks: [{ tool_calls: [{ index: 0, id: 'read1', type: 'function',
      function: { name: 'read_crew_file', arguments: JSON.stringify({ id: f.file.id, offset: 9_000 }) } }] }] }
  })
  t.after(() => server.close())
  const profile = join(f.root, 'pi')
  await mkdir(profile)
  await writeFile(join(profile, 'models.json'), JSON.stringify(piFixtureModels(server.baseUrl)))
  const old = { PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR, CREWMESH_MACHINE_STATE_DIR: process.env.CREWMESH_MACHINE_STATE_DIR }
  process.env.PI_CODING_AGENT_DIR = profile
  process.env.CREWMESH_MACHINE_STATE_DIR = join(f.root, 'machine')
  t.after(() => { for (const [key, value] of Object.entries(old)) { if (value === undefined) delete process.env[key]; else process.env[key] = value } })
  const reply = await executeRun({ id: randomUUID(), lease: 'test-lease', workflow: true, agentName: 'Pi Crew worker', instructions: '', prompt: 'Read evidence.',
    runtimeId: 'pi', modelId: 'crewmesh-test/fixture', crewFiles: [f.file] }, f.controller.signal, undefined, f.read)
  assert.equal(reply, 'Pi read the right file')
  assert.equal(server.requests.length, 2)
  for (const request of server.requests) assert.deepEqual(request.tools.map(tool => tool.function.name), ['read_crew_file'])
  assert.ok(server.requests[1].messages.some(message => message.role === 'tool' && JSON.stringify(message.content).includes('secret after the first page')))
  assert.deepEqual(f.reads, [f.file.id, f.file.id])
})

test('Copilot exposes only the bundled workspace reads and one-request managed writes', async t => {
  const f = await fixture(t)
  const workspace = await stageCrewWorkspace(f.root, 'Current request', [f.file], f.controller.signal, f.read)
  const revision = { commit: 'a'.repeat(40), ref: 'refs/heads/main' }
  const queued = []
  const { tools } = await prepareManagedCrew({ repository: { remote: 'https://github.com/example/test.git', branch: 'main' } }, async (method, args) => {
    if (method === 'prepare_repository') return { revision, conflicts: [] }
    queued.push({ method, args })
    return { suspended: true }
  })
  const bridge = await openCrewWorkspaceMcp(workspace.readText, f.controller.signal, tools)
  const script = fileURLToPath(new URL('./fixtures/copilot-rpc-fixture.mjs', import.meta.url))
  const path = join(f.root, process.platform === 'win32' ? 'copilot.cmd' : 'copilot')
  await writeFile(path, process.platform === 'win32' ? `@"${process.execPath}" "${script}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o700 })
  const detected = await detectCopilot(f.root, path)
  assert.equal(detected.status.state, 'ready')
  const session = await openCopilot(detected.installation, { cwd: f.root, signal: f.controller.signal, name: 'Crew test', model: 'fixture-fast',
    access: 'read-only', launch: { parameters: [], environment: {} }, crewMcp: bridge.mcp, crewMcpTools: bridge.toolNames })
  try {
    const result = JSON.parse(await session.send(`crew-mcp-fixture:read_crew_file:${f.file.id}`, [], 5_000))
    assert.equal(result.name, 'facts.txt')
    assert.equal(result.nextOffset, 8_000)
    const denied = await session.send(`crew-mcp-fixture:write_crew_file:${f.file.id}`, [], 5_000)
    assert.match(denied, /denied-interactively-by-user/)
    assert.deepEqual(f.reads, [f.file.id, f.file.id])
    const args = { expectedCommit: revision.commit, checkpoint: 'Verify the patch', message: 'Update proof', changes: [{ path: 'README.md', content: 'New content' }] }
    const encoded = Buffer.from(JSON.stringify(args)).toString('base64url')
    assert.deepEqual(JSON.parse(await session.send(`crew-mcp-fixture:commit_crew_repository:${encoded}`, [], 5000)), { suspended: true })
    assert.deepEqual(queued, [{ method: 'commit_crew_repository', args }])
  } finally { await session.dispose() }
})
