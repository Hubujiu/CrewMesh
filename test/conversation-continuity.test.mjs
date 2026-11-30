import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Client } from 'pg'
import { executeRun } from '../out/team-server/cli/runner.js'
import { PostgresStatePersistence } from '../out/team-server/team/postgres-persistence.js'
import { createTeamServer } from '../out/team-server/team/server.js'
import { TeamStore } from '../out/team-server/team/store.js'
import { pairedConversationTarget } from '../out/team-server/shared/machines.js'
import { conversationAttachmentPath, machineConversationAttachmentPath, machineConversationClaimPath } from '../out/team-server/shared/conversation-execution.js'
import { conversationGitInstructions, describeConversationGit } from '../out/team-server/runtime/conversation-git-context.js'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'
import { piFixtureModels, startPiModelServer } from './fixtures/pi-model-server.mjs'

const password = 'local-fixture-password'
const postgres = process.env.CREWMESH_TEST_POSTGRES_URL
const bytes = Buffer.from('Authoritative attachment conclusion: the order is inverted. 🚦')
const oldBytes = Buffer.from([0, 17, 255, 2])

async function exercise() {
  const root = mkdtempSync(join(tmpdir(), 'crewmesh-continuity-'))
  let admin
  let pgName
  let connection
  let live
  let server
  let model
  const env = { PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR, CREWMESH_MACHINE_STATE_DIR: process.env.CREWMESH_MACHINE_STATE_DIR }
  const open = () => new TeamStore({ attachmentDirectory: root, persistence: new PostgresStatePersistence(connection) })
  const register = (name) => live.authenticate({ type: 'register', name, email: name.toLowerCase() + '@example.test', password })
  const shutdown = async () => {
    if (server) {
      const closed = new Promise(resolve => server.close(resolve))
      server.closeAllConnections()
      await closed
      server = undefined
    }
    live?.close()
    live = undefined
  }
  try {
    admin = new Client({ connectionString: postgres })
    await admin.connect()
    pgName = 'crewmesh_test_' + randomUUID().replaceAll('-', '')
    await admin.query('CREATE DATABASE "' + pgName + '"')
    const url = new URL(postgres)
    url.pathname = '/' + pgName
    connection = url.href
    live = open()
    const owner = await register('Owner')
    const member = await register('Member')
    assert.equal(owner.account.instanceOwner, true)
    assert.equal(member.account.instanceOwner, undefined)
    assert.equal(live.snapshot(owner.token, null).organizations[0].role, 'owner')
    const vectors = new Client({ connectionString: connection })
    await vectors.connect()
    try {
      await vectors.query('CREATE TEMP TABLE probe (id integer, embedding vector(3))')
      await vectors.query('INSERT INTO probe VALUES (1, $1), (2, $2)', ['[1,0,0]', '[0,1,0]'])
      const result = await vectors.query('SELECT id, embedding <-> $1 AS distance FROM probe ORDER BY distance', ['[1,0,0]'])
      assert.deepEqual(result.rows.map(row => row.id), [1, 2])
      assert.equal(result.rows[0].distance, 0)
      assert.ok(Math.abs(result.rows[1].distance - Math.SQRT2) < 1e-6)
    } finally { await vectors.end() }
    const org = live.snapshot(owner.token, null).organizationId
    const command = (input, account = owner) => live.command(account.token, org, input)
    const view = (account = owner) => live.snapshot(account.token, org)
    const spaceId = view().spaces[0].id
    const { code } = command({ type: 'organization.invite', role: 'member', spaces: [spaceId] })
    command({ type: 'organization.join', code }, member)
    const { id: taskId } = command({ type: 'task.create', spaceId, input: { title: 'Legacy task with file', description: '' } })
    const old = live.uploadTaskAttachment(owner.token, org, { kind: 'task', taskId }, 'old.bin', oldBytes)
    const legacy = live.beginTurn(owner.token, org, { conversationId: null, prompt: 'Original requirement', attachments: ['only-name.png'] })
    const chatId = legacy.chat.id
    live.finishTurn(owner.token, { conversationId: chatId, lease: legacy.lease, state: 'completed', reply: 'Initial context' })
    await shutdown()

    live = open()
    assert.equal(view().conversations[0].id, chatId)
    assert.deepEqual(view().conversations[0].turns[0].attachments, ['only-name.png'])
    assert.deepEqual(Buffer.from(live.downloadTaskAttachment(owner.token, org, taskId, old.id)), oldBytes)

    server = await listenForTestHttp(createTeamServer(live))
    const address = 'http://127.0.0.1:' + server.address().port
    const post = async (path, input, token) => {
      const response = await fetch(address + path, { method: 'POST', headers: { 'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(input) })
      return { status: response.status, body: await response.json() }
    }
    const api = (method, input, account = owner) => post('/api/workspace', { method, organizationId: org, input }, account.token)
    const upload = async (requestId, payload = bytes) => {
      const response = await fetch(address + conversationAttachmentPath + '?organizationId=' + org + '&requestId=' + requestId, {
        method: 'POST', headers: { Authorization: 'Bearer ' + owner.token, 'Content-Type': 'application/octet-stream',
          'X-CrewMesh-File-Name': 'evidence.txt' }, body: payload,
      })
      return { status: response.status, body: await response.json() }
    }
    const uploadId = randomUUID()
    const file = (await upload(uploadId)).body.result
    assert.equal(file.name, 'evidence.txt')
    assert.deepEqual((await upload(uploadId)).body.result, file)
    assert.equal((await upload(uploadId, Buffer.from('different file'))).status, 400)
    const download = (account = owner) => fetch(address + conversationAttachmentPath + '/' + file.id +
      '?organizationId=' + org + '&conversationId=' + chatId, { headers: { Authorization: 'Bearer ' + account.token } })
    assert.equal((await download()).status, 404)

    const first = { conversationId: chatId, prompt: 'A Codex checked the ordering', attachments: [], attachmentIds: [file.id],
      executionRuntime: 'codex', executionMachine: { id: randomUUID(), name: 'Machine A' }, requestId: randomUUID() }
    const ticket = (await api('beginTurn', first)).body.result
    assert.equal(ticket.chat.id, chatId)
    assert.equal((await api('beginTurn', first)).body.result.turnId, ticket.turnId)
    assert.equal((await api('beginTurn', { ...first, prompt: 'different request' })).status, 400)
    assert.equal((await api('finishTurn', { conversationId: chatId, lease: ticket.lease, state: 'completed', reply: 'A identified a regression' })).status, 200)
    assert.equal((await api('beginTurn', first)).status, 400)
    assert.equal((await download(member)).status, 404)
    assert.deepEqual(Buffer.from(await (await download()).arrayBuffer()), bytes)

    const pair = async (name, runtimes, capability) => {
      const { code } = command({ type: 'machine.pair' }).machinePair
      const result = await post('/api/machines/enroll', { code, name, platform: 'linux', architecture: 'x64' })
      assert.equal(result.status, 201)
      const presence = await post('/api/machines/presence', { acceptsRuns: true, runtimes, conversationRuns: capability }, result.body.token)
      assert.equal(presence.status, 200)
      return result.body
    }
    const target = await pair('Machine B', ['pi'], true)
    const other = await pair('Legacy machine', ['codex'], false)
    const request = { type: 'chat.runOnMachine', conversationId: chatId, machineId: target.machineId,
      runtimeId: 'pi', requestId: randomUUID(), prompt: 'Read the evidence on B', git: { localOnly: true } }
    assert.equal((await api('command', { ...request, machineId: other.machineId })).status, 400)
    assert.equal((await api('command', { ...request, runtimeId: 'codex' })).status, 400)
    assert.equal((await post('/api/machines/presence', { acceptsRuns: false, conversationRuns: true, runtimes: ['pi'] }, target.token)).status, 200)
    assert.equal((await api('command', request)).status, 400)
    assert.equal(view().conversations.find(item => item.id === chatId).turns.length, 2)
    await post('/api/machines/presence', { acceptsRuns: true, conversationRuns: true, runtimes: ['pi'] }, target.token)
    const submissions = await Promise.all([api('command', request), api('command', request)])
    assert.deepEqual(submissions.map(item => item.body.result.id), [chatId, chatId])
    assert.equal((await post('/api/machines/runs/claim-with-policy', { allowWorkflows: false }, target.token)).body.job, null)
    const { job } = (await post(machineConversationClaimPath, { allowWorkflows: false }, target.token)).body
    assert.equal(job.runtimeId, 'pi')
    assert.match(job.prompt, /A identified a regression/)
    assert.match(job.prompt, /only-name.png/)
    assert.deepEqual(job.conversationFiles, [file])
    const read = (attachmentId = file.id, token = target.token) => post(machineConversationAttachmentPath,
      { id: job.id, lease: job.lease, attachmentId }, token)
    assert.equal((await read(randomUUID())).status, 400)
    assert.equal((await read(file.id, other.token)).status, 400)

    model = await startPiModelServer(input => {
      if (input.messages.some(item => item.role === 'tool')) return { chunks: [{ content: 'B confirmed the inverted order' }] }
      return { finishReason: 'tool_calls', chunks: [{ tool_calls: [{ index: 0, id: 'read1', type: 'function',
        function: { name: 'read_conversation_attachment', arguments: JSON.stringify({ id: file.id }) } }] }] }
    })
    const profile = join(root, 'pi')
    mkdirSync(profile)
    writeFileSync(join(profile, 'models.json'), JSON.stringify(piFixtureModels(model.baseUrl)))
    process.env.PI_CODING_AGENT_DIR = profile
    process.env.CREWMESH_MACHINE_STATE_DIR = join(root, 'runner')
    const output = await executeRun({ ...job, modelId: 'crewmesh-test/fixture' }, new AbortController().signal, undefined, undefined, undefined,
      async ref => Buffer.from((await read(ref.id)).body.content, 'base64'))
    assert.equal(output, 'B confirmed the inverted order')
    assert.ok(model.requests[1].messages.some(item => item.role === 'tool' && JSON.stringify(item.content).includes('the order is inverted')))
    const next = await pair('Next paired machine', ['codex'], true)
    const resume = { type: 'chat.runOnMachine', conversationId: chatId, machineId: next.machineId,
      runtimeId: 'codex', requestId: randomUUID(), prompt: 'A Codex continues after B' }
    assert.equal((await api('command', resume)).status, 400)
    assert.equal(view().conversations.find(chat => chat.id === chatId).turns.at(-1).runSource.machineId, target.machineId)
    const finish = (text) => post('/api/machines/runs/finish', { id: job.id, lease: job.lease, state: 'completed', output: text }, target.token)
    assert.equal((await finish(output)).body.accepted, true)
    assert.equal((await read()).status, 400)
    assert.equal((await api('command', resume)).body.result.id, chatId)
    const third = (await post(machineConversationClaimPath, { allowWorkflows: false }, next.token)).body.job
    assert.equal(third.runtimeId, 'codex')
    assert.match(third.prompt, /B confirmed the inverted order/)
    assert.equal((await finish('late and wrong')).body.accepted, false)
    assert.equal((await post('/api/machines/runs/finish', {
      id: third.id, lease: third.lease, state: 'completed', output: 'A used B’s result',
    }, next.token)).body.accepted, true)
    assert.equal(view().conversations.find(chat => chat.id === chatId).turns.at(-1).runSource.machineId, next.machineId)
    const { code: shareCode } = command({ type: 'organization.invite', role: 'member', spaces: [spaceId] })
    assert.ok(shareCode)
    command({ type: 'chat.invite', id: chatId, accountId: member.account.id, note: '' })
    command({ type: 'chat.decide', id: view(member).chatInvitations[0].id, accept: true }, member)
    assert.deepEqual(Buffer.from(await (await download(member)).arrayBuffer()), bytes)
    assert.deepEqual(view(member).conversations.find(item => item.id === chatId).turns.slice(1).map(turn => turn.runSource.runtimeId), ['codex', 'pi', 'codex'])
    await shutdown()

    live = open()
    assert.deepEqual(Buffer.from(live.downloadConversationAttachment(owner.token, org, chatId, file.id)), bytes)
    assert.deepEqual(Buffer.from(live.downloadTaskAttachment(owner.token, org, taskId, old.id)), oldBytes)
    assert.equal(view(member).conversations.find(item => item.id === chatId).turns.at(-1).reply, 'A used B’s result')
  } finally {
    await model?.close()
    await shutdown()
    for (const [key, value] of Object.entries(env)) if (value === undefined) delete process.env[key]; else process.env[key] = value
    if (admin) {
      if (pgName) await admin.query('DROP DATABASE IF EXISTS "' + pgName + '" WITH (FORCE)')
      await admin.end()
    }
    rmSync(root, { recursive: true, force: true })
  }
}

test('PostgreSQL 17 preserves permissions, files and paired runtime handoffs; pgvector ranks stored embeddings', { skip: !postgres }, exercise)

test('subsequent turns use the previous paired target until the sender chooses again', () => {
  const owner = 'owner'
  const first = { id: 'first', ownerId: owner, conversationRuns: true }
  const second = { ...first, id: 'second' }
  const other = { ...first, id: 'other', ownerId: 'member' }
  const prior = { runId: 'run', machineId: second.id, runtimeId: 'pi' }
  assert.deepEqual(pairedConversationTarget([first], owner, undefined, 'codex'), { machineId: first.id, runtimeId: 'codex' })
  assert.equal(pairedConversationTarget([first, second], owner, undefined, 'codex'), undefined)
  assert.deepEqual(pairedConversationTarget([first, second], owner, first.id, 'codex', prior), { machineId: second.id, runtimeId: 'pi' })
  assert.deepEqual(pairedConversationTarget([first, other], owner, first.id, 'codex', { ...prior, machineId: other.id }), { machineId: first.id, runtimeId: 'codex' })
})

test('Git handoff reads the verified commit and leaves private workspace changes on the source', async () => {
  const root = mkdtempSync(join(tmpdir(), 'crewmesh-git-handoff-'))
  const source = join(root, 'source'), target = join(root, 'target')
  const origin = 'https://git.example.test/team/work'
  const git = (directory, ...args) => execFileSync('git', ['-C', directory, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const signal = new AbortController().signal
  try {
    mkdirSync(source)
    git(source, 'init', '--initial-branch=main')
    git(source, 'remote', 'add', 'origin', origin + '.git')
    writeFileSync(join(source, 'known.txt'), 'Committed version')
    git(source, 'add', 'known.txt')
    git(source, '-c', 'user.email=handoff@example.test', '-c', 'user.name=Handoff', 'commit', '-m', 'Fixture commit')
    git(root, 'clone', source, target)
    git(target, 'remote', 'set-url', 'origin', origin + '.git')
    writeFileSync(join(source, 'known.txt'), 'Uncommitted content remains local')
    mkdirSync(join(source, 'subdir'))
    writeFileSync(join(source, 'subdir', 'draft.txt'), 'Private scratch content')
    const gitContext = await describeConversationGit(source)
    assert.ok(gitContext.localOnly)
    assert.equal(gitContext.origin, origin)
    assert.deepEqual(gitContext.paths, ['known.txt', 'subdir/draft.txt'])
    const unavailable = await conversationGitInstructions(gitContext, signal, '{}')
    assert.equal(unavailable.tool, undefined)
    const available = await conversationGitInstructions(gitContext, signal, JSON.stringify({ [origin]: target }))
    assert.match(available.prompt, /该提交中缺少：\["subdir\/draft.txt"\]/)
    assert.equal((await available.tool.invoke({ path: 'known.txt' })).text, 'Committed version')
    await assert.rejects(available.tool.invoke({ path: 'subdir/draft.txt' }))
  } finally { rmSync(root, { recursive: true, force: true }) }
})
