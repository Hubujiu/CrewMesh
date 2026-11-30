import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import { writeMachineRuntimeCli } from './fixtures/machine-runtime-cli.mjs'

const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { Assistant } = await vite.ssrLoadModule('/src/main/assistant.ts')
const { History } = await vite.ssrLoadModule('/src/main/history.ts')
const { SkillLibrary } = await vite.ssrLoadModule('/src/main/ecosystem.ts')
const { TeamStore } = await vite.ssrLoadModule('/test/fixtures/source-team-store.mjs')
const { defaultLocalRunPolicy } = await vite.ssrLoadModule('/src/shared/local-run-policy.ts')
const { builtInAssistantBasePrompt } = await vite.ssrLoadModule('/src/shared/assistant.ts')

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-turn-execution-'))
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  const store = new TeamStore(join(directory, 'team.json'), '本机')
  const owner = await store.registerFixtureOwner()
  const organizationId = store.snapshot(owner.token, null).organizationId
  const spaceId = store.snapshot(owner.token, organizationId).spaces[0].id
  const historyFile = join(directory, 'history.json')

  function start() {
    const workspace = {
      // This transport exercises the direct beginTurn protocol. Paired dispatch is covered by conversation-continuity.
      get view() { return { ...store.snapshot(owner.token, organizationId), requiresPairedConversationRuns: undefined } },
      get context() { return `${owner.account.id}:${organizationId}` },
      get account() { return { current: owner.account, remembered: [] } },
      async saveAgent(input) { return store.saveAgent(owner.token, organizationId, input) },
      async beginTurn(input) { return store.beginTurn(owner.token, organizationId, input) },
      async finishTurn(input) { return store.finishTurn(owner.token, input) },
      async checkRun(id, lease) { return store.checkRun(owner.token, id, lease) },
      async refresh() { return false },
    }
    return new Assistant(new History(historyFile), workspace, join(directory, 'runtime'), new SkillLibrary(join(directory, 'skills')), () => {})
  }
  return { owner, organizationId, spaceId, start, directory, store, historyFile }
}

const turnFor = (app, id) => app.snapshot().conversations.find(chat => chat.id === id)?.turns.at(-1)

async function finishedTurn(app, id) {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const turn = turnFor(app, id)
    if (turn?.execution?.finishedAt) return turn
    await delay(20)
  }
  assert.fail('Timed out waiting for a persisted execution result')
}

const runtime = { runtimeId: 'codex', access: 'read-only', workspaceMode: 'temporary' }
const input = { conversationId: null, prompt: 'Run the fixture', attachmentIds: [], runtime }

test('the built-in guide combines its fixed instructions with saved additions and defaults to full access', async t => {
  const { start, historyFile } = await fixture(t)
  const assistant = start()
  assistant.requireInstallation = async () => ({})
  assistant.openConversation = async () => { throw new Error('Fixture stops before contacting Codex') }
  const identity = { name: '使用向导', avatar: 'book' }
  const additions = '请按步骤回答。'
  try {
    assistant.setBuiltInAssistantInstructions(additions, identity)
    assert.deepEqual(assistant.snapshot().builtInAssistantIdentity, identity)
    assert.equal(assistant.snapshot().builtInAssistantInstructions, additions)
    assert.throws(() => assistant.setBuiltInAssistantInstructions('', { ...identity, avatar: 'invalid' }), /名称或头像无效/)
    assert.equal(assistant.snapshot().builtInAssistantInstructions, additions)

    const request = { conversationId: null, prompt: '如何开始使用 CrewMesh？', attachmentIds: [] }
    await assert.rejects(assistant.send(request), /需要在会话中确认完全访问/)
    assert.equal(assistant.snapshot().conversations.length, 0)
    const id = await assistant.send({ ...request, confirmFullAccess: true })
    await finishedTurn(assistant, id)
    const history = JSON.parse(await readFile(historyFile, 'utf8'))
    const chat = history.conversations.find(item => item.id === id)
    assert.equal(chat.runtime.access, 'full-access')
    assert.equal(chat.agentInstructions, [builtInAssistantBasePrompt, additions].join('\n\n'))
  } finally {
    await assistant.close()
  }
})

test('advanced Codex overrides reach the native Agent turn and stop before prompting when the CLI ignores them', async t => {
  const { start, directory, spaceId, store, owner, organizationId } = await fixture(t)
  const assistant = start()
  const wire = join(directory, 'parameters-wire.jsonl')
  const ignored = join(directory, 'ignore-config.flag')
  const command = await writeMachineRuntimeCli(directory, 'codex', wire)
  const script = join(directory, 'codex.cjs')
  const original = await readFile(script, 'utf8')
  await writeFile(script, original
    .replace('log({ method, params })', 'log({ method, params, args })')
    .replace("else if (method === 'config/read') result({ config: { model: runtime, sandbox_mode: 'read-only' } })", `
      else if (method === 'config/read') {
        const config = { model: runtime, sandbox_mode: 'read-only' }
        for (let index = 0; index < args.length - 1; index++) {
          if (args[index] !== '-c') continue
          const [key, value] = args[++index].split(/=(.*)/s)
          if (['compact_prompt', 'tool_output_token_limit'].includes(key)) config[key] = JSON.parse(value)
        }
        if (require('node:fs').existsSync(${JSON.stringify(ignored)})) delete config.tool_output_token_limit
        result({ config })
      }`)
  )
  assistant.requireInstallation = async () => ({ kind: 'available', via: 'executable', command, version: '0.169.1' })
  assistant.history.data.codexRuntimeSettings = { parameters: [{ key: 'tool_output_token_limit', value: '2048' }] }
  const profile = name => ({ name, avatar: 'bot', description: '', instructions: '', runtime, machineId: 'local', skillPaths: [], mcpConnectionNames: [], spaceId })
  const send = async (agentId, prompt) => {
    const id = await assistant.send({ conversationId: null, agentId, attachmentIds: [], prompt })
    await assistant.active.get(id)?.done
    return finishedTurn(assistant, id)
  }
  const nativeTurns = async () => (await readFile(wire, 'utf8')).trim().split('\n').map(JSON.parse).filter(item => item.method === 'turn/start')
  const prompt = 'Keep project decisions and "next steps".'
  try {
    const a = await assistant.saveAgent(null, profile('Override fixture'))
    const b = await assistant.saveAgent(null, profile('Machine default fixture'))
    const variant = store.command(owner.token, organizationId, { type: 'agent.duplicate', id: a.id, variant: true, spaceId }).id
    assistant.setAgentLocalRuntime(a.id, { parameters: [{ key: 'tool_output_token_limit', value: '511' }, { key: 'compact_prompt', value: prompt }] })
    assert.equal((await send(a.id, 'Use local overrides')).state, 'completed')
    assert.equal((await send(b.id, 'Use machine defaults')).state, 'completed')
    assert.equal((await send(variant, 'Use source overrides')).state, 'completed')
    const [first, second, inherited] = await nativeTurns()
    assert.ok(first.args.includes('tool_output_token_limit=511'))
    assert.ok(first.args.includes('compact_prompt=' + JSON.stringify(prompt)))
    assert.equal(first.args.filter(item => item.startsWith('tool_output_token_limit=')).length, 1)
    assert.ok(second.args.includes('tool_output_token_limit=2048'))
    assert.ok(!second.args.some(item => item.startsWith('compact_prompt=')))
    assert.ok(inherited.args.includes('tool_output_token_limit=511'))
    assert.ok(inherited.args.includes('compact_prompt=' + JSON.stringify(prompt)))

    await writeFile(ignored, '')
    const refused = await send(a.id, 'Require native readback')
    assert.equal(refused.state, 'failed')
    assert.match(refused.error, /未采用参数 tool_output_token_limit/)
    assert.equal((await nativeTurns()).length, 3)
  } finally { await assistant.close() }
})

test('an Agent can disable and restore inherited Codex MCP on the next turn without changing another Agent', async t => {
  const { start, directory, store, owner, organizationId } = await fixture(t)
  const assistant = start()
  const wire = join(directory, 'mcp-wire.jsonl')
  const command = await writeMachineRuntimeCli(directory, 'codex', wire)
  const script = join(directory, 'codex.cjs')
  const original = await readFile(script, 'utf8')
  const inherited = { 'native.fixture': { command: 'fixture' }, other: { command: 'fixture' } }
  await writeFile(script, original.replace("sandbox_mode: 'read-only'", `sandbox_mode: 'read-only', mcp_servers: ${JSON.stringify(inherited)}`))
  assistant.requireInstallation = async () => ({ kind: 'available', via: 'executable', command, version: '0.169.1' })
  const calls = async () => (await readFile(wire, 'utf8')).trim().split('\n').map(JSON.parse)
  const profile = name => ({ name, avatar: 'bot', description: '', instructions: '', runtime, machineId: 'local', skillPaths: [], mcpConnectionNames: [] })
  const send = async (agentId, conversationId) => {
    const id = await assistant.send({ conversationId, ...(conversationId === null ? { agentId } : {}), attachmentIds: [], prompt: 'Run local fixture' })
    await assistant.active.get(id)?.done
    const turn = await finishedTurn(assistant, id)
    assert.equal(turn.state, 'completed', turn.error)
    return id
  }
  try {
    const a = await assistant.saveAgent(null, { ...profile('Agent A'), spaceId: assistant.workspace.view.spaces[0].id })
    const b = await assistant.saveAgent(null, { ...profile('Agent B'), spaceId: assistant.workspace.view.spaces[0].id })
    const custom = { mcpServers: { custom: { command: 'fixture' } } }
    assistant.saveLocalAgentSettings(a.id, { mcpConfig: JSON.stringify(custom) })
    assert.throws(() => assistant.setAgentCodexMcp(a.id, '__proto__', false), /名称或状态无效/)
    assistant.setAgentCodexMcp(a.id, 'native.fixture', false)
    await assistant.saveAgent(a.id, { ...profile('Agent A renamed'), mcpConnectionNames: ['custom'] })
    assert.deepEqual(assistant.snapshot().agents.find(item => item.id === a.id).disabledCodexMcp, ['native.fixture'])
    assert.equal(assistant.snapshot().agents.find(item => item.id === b.id).disabledCodexMcp, undefined)
    const chat = await send(a.id, null)
    const first = (await calls()).filter(call => call.method === 'thread/start').at(-1)
    assert.deepEqual(first.params.config.mcp_servers, { 'native.fixture': { enabled: false }, custom: { command: 'fixture', args: [], env: {} } })

    await send(b.id, null)
    const second = (await calls()).filter(call => call.method === 'thread/start').at(-1)
    assert.equal(second.params.config?.mcp_servers, undefined)
    assistant.setAgentCodexMcp(a.id, 'native.fixture', true)
    assert.equal(await send(a.id, chat), chat)
    const resumed = (await calls()).filter(call => call.method === 'thread/resume').at(-1)
    assert.equal(resumed.params.threadId, 'codex-thread-' + first.pid)
    assert.deepEqual(resumed.params.config.mcp_servers, { custom: { command: 'fixture', args: [], env: {} } })
    assistant.setAgentCodexMcp(a.id, 'native.fixture', false)
    await send(a.id, chat)
    const disabledAgain = (await calls()).filter(call => call.method === 'thread/resume').at(-1)
    assert.equal(disabledAgain.params.threadId, resumed.params.threadId)
    assert.equal(disabledAgain.params.config.mcp_servers['native.fixture'].enabled, false)
    assert.ok((await assistant.runtimeMcp({ agentId: a.id })).find(item => item.name === 'native.fixture' && item.enabled))
    store.command(owner.token, organizationId, { type: 'agent.archive', id: a.id, archived: true })
    assert.throws(() => assistant.setAgentCodexMcp(a.id, 'native.fixture', true), /无法配置/)
    store.command(owner.token, organizationId, { type: 'agent.archive', id: a.id, archived: false })
  } finally { await assistant.close() }
  const reopened = start()
  try {
    assert.deepEqual(reopened.snapshot().agents.find(item => item.name === 'Agent A renamed').disabledCodexMcp, ['native.fixture'])
  } finally { await reopened.close() }
})

test('local Codex reuses the worker, reclaims it at each limit and resumes the original thread', async t => {
  const { start, directory, historyFile } = await fixture(t)
  const assistant = start()
  const wire = join(directory, 'retention-wire.jsonl')
  const command = await writeMachineRuntimeCli(directory, 'codex', wire)
  const script = join(directory, 'codex.cjs')
  const continueFile = join(directory, 'continue')
  const fixtureCode = (await readFile(script, 'utf8')).replace(
    "    send({ method: 'turn/completed', params: { threadId: id, turn: turn('completed', [item]) } })",
    `    function complete() {
      if (params.input[0].text.includes('active across the limit') && !require('node:fs').existsSync(${JSON.stringify(continueFile)})) {
        setTimeout(complete, 20)
      } else send({ method: 'turn/completed', params: { threadId: id, turn: turn('completed', [item]) } })
    }
    complete()`,
  )
  await writeFile(script, fixtureCode)
  assistant.requireInstallation = async () => ({ kind: 'available', via: 'executable', command, version: '0.169.1' })
  const readWire = async () => (await readFile(wire, 'utf8')).trim().split('\n').map(JSON.parse)
  const localRecord = async id => JSON.parse(await readFile(historyFile, 'utf8')).conversations.find(chat => chat.id === id)
  const run = async (conversationId, prompt) => {
    const id = await assistant.send({ conversationId, prompt, attachmentIds: [],
      ...(conversationId === null ? { runtime: { ...runtime, access: 'runtime' } } : {}) })
    await assistant.active.get(id)?.done
    const turn = await finishedTurn(assistant, id)
    assert.equal(turn.state, 'completed', turn.error)
    assert.equal(turn.reply, 'Runtime 回执 codex')
    return id
  }
  const isLive = pid => {
    try { process.kill(pid, 0); return true }
    catch (error) { if (error.code === 'ESRCH') return false; throw error }
  }
  const pool = assistant.codexSessions
  try {
    const id = await run(null, 'first')
    const first = pool.idle.get(id)
    assert.ok(first)
    const nativeId = first.session.id
    await run(id, 'second')
    const second = pool.idle.get(id)
    assert.equal(second.session, first.session)
    const turns = (await readWire()).filter(call => call.method === 'turn/start')
    assert.equal(turns.length, 2)
    assert.equal(turns[0].pid, turns[1].pid)
    assert.equal(isLive(turns[0].pid), true)
    assert.equal((await localRecord(id)).managedRuntimePending, true)

    const monotonic = pool.now
    let now = second.idleSince + 599_999
    pool.now = () => now
    await pool.applyPolicy()
    assert.equal(isLive(turns[0].pid), true)
    now++
    await pool.applyPolicy()
    assert.equal(isLive(turns[0].pid), false)
    const saved = await localRecord(id)
    assert.equal(saved.managedRuntimePending, undefined)
    assert.equal(saved.sessionId, nativeId)

    pool.now = monotonic
    assistant.setLocalRunPolicy({ ...defaultLocalRunPolicy, sessionIdleMinutes: 20, sessionLifetimeMinutes: 1 })
    await run(id, 'continues after idle reclamation')
    const replacement = pool.idle.get(id)
    const resumes = (await readWire()).filter(call => call.method === 'thread/resume')
    assert.equal(resumes.length, 1)
    assert.equal(resumes[0].params.threadId, nativeId)
    assert.notEqual(resumes[0].pid, turns[0].pid)
    assert.equal(isLive(resumes[0].pid), true)
    pool.now = () => replacement.openedAt + 60_000
    await pool.applyPolicy()
    assert.equal(isLive(resumes[0].pid), false)
    assert.equal((await localRecord(id)).sessionId, nativeId)

    pool.now = monotonic
    await run(id, 'continues after lifetime')
    const reopened = (await readWire()).filter(call => call.method === 'thread/resume').at(-1)
    assert.equal(reopened.params.threadId, nativeId)
    const warm = pool.idle.get(id)
    const active = run(id, 'active across the limit')
    const waitingUntil = Date.now() + 5_000
    while (!(await readWire()).some(call => call.method === 'turn/start' && call.params.input[0].text.includes('active across the limit'))) {
      assert.ok(Date.now() < waitingUntil, 'Timed out waiting for the active fixture turn')
      await delay(20)
    }
    pool.now = () => warm.openedAt + 60_000
    await pool.applyPolicy()
    assert.equal(isLive(reopened.pid), true)
    await writeFile(continueFile, '')
    await active
    assert.equal(isLive(reopened.pid), false)
    assert.equal((await localRecord(id)).managedRuntimePending, undefined)

    pool.now = monotonic
    await run(id, 'returns after active expiry')
    const latestResume = (await readWire()).filter(call => call.method === 'thread/resume').at(-1)
    assistant.setLocalRunPolicy({ ...defaultLocalRunPolicy, sessionIdleMinutes: 0 })
    await pool.closeMatching(() => true)
    assert.equal(isLive(latestResume.pid), false)
    assert.equal((await localRecord(id)).managedRuntimePending, undefined)
  } finally {
    await assistant.close()
  }
})

test('local failures persist elapsed time and never invent environment or processing events', async t => {
  const { start } = await fixture(t)
  const assistant = start()
  assistant.requireInstallation = async () => ({})
  assistant.openConversation = async () => { throw new Error('Fixture connection refused') }

  const id = await assistant.send(input)
  const turn = await finishedTurn(assistant, id)
  assert.equal(turn.state, 'failed')
  assert.ok(turn.execution.startedAt > 0)
  assert.ok(turn.execution.finishedAt >= turn.execution.startedAt)
  assert.equal(turn.execution.environmentReadyAt, undefined)
  assert.equal(turn.execution.processingStartedAt, undefined)
  await assistant.close()

  const reopened = start()
  assert.deepEqual(turnFor(reopened, id).execution, turn.execution)
  await reopened.close()
})

test('local and shared skills reach Codex, and changed shared instructions start a fresh native thread', async t => {
  const { start, owner, organizationId, spaceId, directory, store, historyFile } = await fixture(t)
  const assistant = start()
  const log = join(directory, 'wire.json')
  const script = join(directory, 'server.cjs')
  const launcher = join(directory, process.platform === 'win32' ? 'codex.cmd' : 'codex')
  const body = 'Return the fixed fixture response.'
  const skill = await assistant.saveSpaceSkillBatchItem(spaceId, owner.account.id, organizationId, randomUUID(), {
    name: 'Harmless Fixture', description: '', body,
  })
  const agent = await assistant.saveAgent(null, {
    name: 'Fixture Agent', avatar: 'code', description: '', instructions: '', spaceId, machineId: 'local',
    runtime, skillPaths: [skill.path], mcpConnectionNames: [],
  })
  const shared = { name: 'Shared fixture', description: 'Native turn test', body: 'Shared fixture version one.' }
  const changeTeam = value => store.command(owner.token, organizationId, value)
  const sharedId = changeTeam({ type: 'spaceSkill.create', spaceId, input: shared }).id
  changeTeam({ type: 'agent.sharedSkills', id: agent.id, skillIds: [sharedId], ifRevision: 0 })

  await writeFile(script, `
    const readline = require('node:readline')
    const { writeFileSync } = require('node:fs')
    const send = value => console.log(JSON.stringify(value))
    const turn = (status, items = []) => ({ id: 'turn-1', status, items })
    readline.createInterface({ input: process.stdin }).on('line', line => {
      const request = JSON.parse(line)
      const respond = result => send({ id: request.id, result })
      if (request.method === 'initialize') respond({ userAgent: 'codex-cli/0.169.1' })
      else if (request.method === 'config/read') respond({ config: { mcp_servers: {} } })
      else if (request.method === 'thread/start') {
        writeFileSync(${JSON.stringify(log)}, JSON.stringify(request.params))
        respond({ thread: { id: 'thread-1' }, model: 'fixture', sandbox: { type: 'readOnly' }, approvalPolicy: 'never' })
      } else if (request.method === 'turn/start') {
        respond({ turn: turn('inProgress') })
        send({ method: 'turn/started', params: { threadId: 'thread-1', turn: turn('inProgress') } })
        const item = { id: 'item-1', type: 'agentMessage', text: 'fixture reply' }
        send({ method: 'item/completed', params: { threadId: 'thread-1', turnId: 'turn-1', item } })
        send({ method: 'turn/completed', params: { threadId: 'thread-1', turn: turn('completed', [item]) } })
      } else if (request.id !== undefined) respond({})
    })
  `)
  const command = process.platform === 'win32' ? `@"${process.execPath}" "${script}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`
  await writeFile(launcher, command, { mode: 0o755 })
  assistant.requireInstallation = async () => ({ kind: 'available', via: 'executable', command: launcher })

  const id = await assistant.send({ ...input, agentId: agent.id })
  const turn = await finishedTurn(assistant, id)
  assert.equal(turn.state, 'completed', turn.error)
  const { startedAt, environmentReadyAt, processingStartedAt, finishedAt } = turn.execution
  assert.ok(startedAt <= environmentReadyAt && environmentReadyAt <= processingStartedAt && processingStartedAt <= finishedAt)
  assert.equal(turn.reply, 'fixture reply')
  const wireInstructions = async () => JSON.parse(await readFile(log, 'utf8')).developerInstructions
  const firstInstructions = await wireInstructions()
  assert.ok(firstInstructions.includes(body))
  assert.ok(firstInstructions.includes(shared.body))
  assert.ok(!(await readFile(historyFile, 'utf8')).includes(shared.body))

  const updated = { ...shared, body: 'Shared fixture version two.' }
  changeTeam({ type: 'spaceSkill.update', spaceId, id: sharedId, ifRevision: 1, input: updated })
  assert.equal(assistant.snapshot().conversations.find(chat => chat.id === id).canCompact, false)
  await assistant.send({ ...input, conversationId: id, prompt: 'Continue with updated settings' })
  const updatedTurn = await finishedTurn(assistant, id)
  assert.equal(updatedTurn.state, 'completed', updatedTurn.error)
  const secondInstructions = await wireInstructions()
  assert.ok(secondInstructions.includes(body))
  assert.ok(secondInstructions.includes(updated.body))
  assert.ok(!secondInstructions.includes(shared.body))
  assert.ok(!(await readFile(historyFile, 'utf8')).includes(updated.body))

  changeTeam({ type: 'agent.sharedSkills', id: agent.id, skillIds: [], ifRevision: 1 })
  await assistant.send({ ...input, conversationId: id, prompt: 'Continue without shared skill' })
  const lastTurn = await finishedTurn(assistant, id)
  assert.equal(lastTurn.state, 'completed', lastTurn.error)
  const lastInstructions = await wireInstructions()
  assert.ok(lastInstructions.includes(body))
  assert.ok(!lastInstructions.includes(updated.body))
  await assistant.close()
  await rm(skill.path)

  const reopened = start()
  assert.deepEqual(turnFor(reopened, id).execution, lastTurn.execution)
  assert.equal(turnFor(reopened, id).reply, lastTurn.reply)
  await reopened.close()
})
