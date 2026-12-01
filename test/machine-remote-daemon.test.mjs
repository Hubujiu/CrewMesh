import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createTeamServer } from '../out/team-server/team/server.js'
import { teamStorageDirectory } from '../out/team-server/main/storage-location.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { defaultLocalRunPolicy } from '../src/shared/local-run-policy.ts'
import { ManagedStorageCleanup } from '../src/main/managed-storage.ts'

async function until(read, label, milliseconds = 20_000) {
  const deadline = Date.now() + milliseconds
  while (Date.now() < deadline) {
    const value = await read()
    if (value) return value
    await delay(100)
  }
  assert.fail(label)
}

test('paired Windows daemon runs a remote Agent with checked Codex permissions and stops on cancellation', { skip: process.platform !== 'win32', timeout: 110_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-remote-runtime-'))
  const script = join(root, 'codex.cjs')
  const transcript = join(root, 'calls.jsonl')
  const unsafe = join(root, 'mismatched-sandbox.flag')
  const finishTool = join(root, 'finish-tool.flag')
  const finishReply = join(root, 'finish-reply.flag')
  await writeFile(script, String.raw`
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const readline = require('node:readline')
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('codex-cli 0.169.1'); process.exit(0) }
if (args.includes('--help')) { console.log('Usage: codex app-server --listen <ADDRESS>'); process.exit(0) }
const logFile = ${JSON.stringify(transcript)}
const unsafeFile = ${JSON.stringify(unsafe)}
const finishTool = ${JSON.stringify(finishTool)}
const finishReply = ${JSON.stringify(finishReply)}
const send = value => console.log(JSON.stringify(value))
const turn = (status, items = []) => ({ id: 'fixture-turn', status, items })
const threadId = 'fixture-thread'
let taskMcp
readline.createInterface({ input: process.stdin }).on('line', async line => {
  const message = JSON.parse(line)
  fs.appendFileSync(logFile, JSON.stringify({ args, cwd: process.cwd(), method: message.method, params: message.params, hasAppToken: 'CREWMESH_TOKEN' in process.env, hasRunAuth: 'CREWMESH_RUN_AUTH' in process.env }) + '\n')
  const reply = result => send({ id: message.id, result })
  if (message.method === 'initialize') reply({ userAgent: 'codex-cli/0.169.1' })
  else if (message.method === 'config/read') reply({ config: { mcp_servers: { testConnector: { command: 'never-start-this-connector' } } } })
  else if (message.method === 'thread/start') {
    taskMcp = message.params.config.mcp_servers.crewmesh_crew
    reply({ thread: { id: threadId }, model: 'fixture-model', reasoningEffort: 'medium', sandbox: { type: fs.existsSync(unsafeFile) ? 'workspaceWrite' : 'readOnly' }, approvalPolicy: 'never' })
  } else if (message.method === 'thread/name/set') reply({})
  else if (message.method === 'turn/start') {
    reply({ turn: turn('inProgress') })
    send({ method: 'turn/started', params: { threadId, turn: turn('inProgress') } })
    if (message.params.input.some(item => item.text === 'wait for cancellation')) return
    if (message.params.input.some(item => item.text.includes('stream a paired conversation'))) {
      const update = (method, fields) => send({ method, params: { threadId, turnId: 'fixture-turn', ...fields } })
      const thought = { id: 'thought', type: 'reasoning', summary: ['Inspect the workspace'] }
      const tool = { id: 'tool', type: 'commandExecution', command: 'git status', status: 'inProgress' }
      update('item/started', { item: thought })
      update('item/reasoning/summaryTextDelta', { itemId: thought.id, delta: thought.summary[0] })
      update('item/completed', { item: thought })
      update('item/agentMessage/delta', { itemId: 'narration', delta: 'Checking now.' })
      update('item/started', { item: tool })
      while (!fs.existsSync(finishTool)) await new Promise(resolve => setTimeout(resolve, 30))
      update('item/completed', { item: { ...tool, status: 'completed', aggregatedOutput: 'clean', exitCode: 0 } })
      update('item/agentMessage/delta', { itemId: 'answer', delta: 'The workspace' })
      while (!fs.existsSync(finishReply)) await new Promise(resolve => setTimeout(resolve, 30))
      update('item/agentMessage/delta', { itemId: 'answer', delta: ' is clean.' })
      send({ method: 'turn/completed', params: { threadId, turn: turn('completed') } })
      return
    }
    let text = 'Result from the paired daemon'
    if (message.params.input.some(item => item.text.includes('create a task through the paired CLI'))) {
      try {
        const cli = (...args) => JSON.parse(execFileSync(process.env.CREWMESH_CLI_NODE, [process.env.CREWMESH_CLI_PATH, ...args, '--output', 'json'], { encoding: 'utf8', timeout: 5000 }))
        const catalog = cli('space', 'list')
        if (catalog.organizations.length !== 1 || catalog.organizations[0].spaces.length !== 1) throw new Error('Unexpected task CLI scope')
        const fields = { title: 'Created through the paired CLI', description: '中'.repeat(5000), requestId: 'paired-test-task' }
        const result = cli('task', 'create', '--title', fields.title, '--body', fields.description, '--request-id', fields.requestId)
        const response = await fetch(taskMcp.url, {
          method: 'POST', headers: { ...taskMcp.http_headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_crewmesh_task', arguments: fields } }),
        })
        const payload = await response.json()
        const retry = JSON.parse(payload.result.content[0].text)
        if (!result.task.id || retry.task.id !== result.task.id || !retry.replayed) throw new Error('Task creation returned an invalid receipt')
        if (!cli('task', 'list').tasks.some(task => task.id === result.task.id)) throw new Error('Created task is missing from task list')
        text = 'Created task ' + result.task.id
      } catch (error) { text = 'Task CLI failed: ' + error.message }
    }
    const item = { id: 'fixture-message', type: 'agentMessage', text }
    send({ method: 'item/completed', params: { threadId, turnId: 'fixture-turn', item } })
    send({ method: 'turn/completed', params: { threadId, turn: turn('completed', [item]) } })
  } else if (message.method === 'turn/interrupt') {
    reply({})
    send({ method: 'turn/completed', params: { threadId, turn: turn('interrupted') } })
  } else if (message.id !== undefined) reply({})
})`)
  await writeFile(join(root, 'codex.cmd'), `@"${process.execPath}" "${script}" %*\r\n`)

  const portable = process.env.CREWMESH_TEST_PORTABLE_DIR
  const executable = portable ? join(portable, 'CrewMesh.exe') : process.execPath
  const cli = portable ? join(portable, 'resources/app/out/team-server/cli/main.js') : join(process.cwd(), 'out/team-server/cli/main.js')
  const env = { ...process.env, LOCALAPPDATA: join(root, 'local'), APPDATA: join(root, 'roaming'), USERPROFILE: join(root, 'home') }
  const daemonDir = join(env.USERPROFILE, '.crewmesh', 'data', 'machine-daemon')
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') ?? 'Path'
  env[pathKey] = `${root}${delimiter}${env[pathKey] ?? ''}`
  delete env.CREWMESH_MACHINE_CODE
  delete env.CREWMESH_TOKEN
  if (portable) env.ELECTRON_RUN_AS_NODE = '1'
  else delete env.ELECTRON_RUN_AS_NODE

  function run(args, input) {
    return new Promise((resolve, reject) => {
      const child = execFile(executable, [cli, ...args], { env, timeout: 17_000, windowsHide: true }, (error, stdout, stderr) => {
        if (error) reject(new Error(`CLI ${args.join(' ')} failed: ${stderr.trim()}`))
        else resolve(stdout)
      })
      child.stdin.end(input === undefined ? undefined : `${input}\n`)
    })
  }

  const store = new TeamStore(join(root, 'team.json'))
  const account = await store.authenticate({ type: 'register', name: 'Owner', email: 'remote-owner@example.test', password: 'temporary-test-password' })
  const first = store.snapshot(account.token, null)
  const organizationId = first.organizationId
  const spaceId = first.spaces[0].id
  const command = input => store.command(account.token, organizationId, input)
  const view = () => store.snapshot(account.token, organizationId)
  const agentId = store.saveAgent(account.token, organizationId, { id: null, spaceId, config: {
    name: 'Remote fixture Agent', description: '', avatar: 'bot', instructions: 'Use the portable Agent instructions.',
    runtime: { runtimeId: 'codex', access: 'read-only', modelId: 'fixture-model' },
  } })
  const server = createTeamServer(store)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await run(['machine', 'daemon', 'stop']).catch(() => undefined)
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  async function calls() {
    const contents = await readFile(transcript, 'utf8').catch(error => {
      if (error.code === 'ENOENT') return ''
      throw error
    })
    return contents.trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
  }
  const pair = command({ type: 'machine.pair' }).machinePair
  const serverUrl = `http://127.0.0.1:${server.address().port}`
  const pairing = JSON.parse(await run(['machine', 'pair', '--server', serverUrl, '--name', 'Remote run fixture'], pair.code))
  const storage = teamStorageDirectory(join(env.USERPROFILE, '.crewmesh', 'data'), serverUrl)
  const skillDirectory = join(storage, 'skills', 'local-daemon-skill')
  const skillPath = join(skillDirectory, 'SKILL.md')
  await mkdir(skillDirectory, { recursive: true })
  await writeFile(skillPath, 'Machine-local skill body with a unique marker.')
  await writeFile(join(storage, 'execution-cache.json'), JSON.stringify({
    agents: [{ id: agentId, accountId: account.account.id, skills: [{ name: 'Local Daemon Skill', path: skillPath }] }],
  }))
  const machineId = pairing.machineId
  const enqueue = prompt => command({ type: 'machine.run.create', machineId, agentId, prompt }).id
  const status = id => view().machineRuns.find(run => run.id === id)?.status
  assert.deepEqual(JSON.parse(await run(['machine', 'runner', 'status'])), { enabled: false })
  assert.throws(() => enqueue('refuse while missing consent'))
  await run(['machine', 'runner', 'enable'])
  assert.equal(JSON.parse(await run(['machine', 'daemon', 'status'])).runnerEnabled, true)
  await run(['machine', 'daemon', 'start'])
  await until(() => view().machines.some(machine => machine.id === machineId && machine.acceptsRuns && machine.status === 'online'), 'daemon did not advertise the remote runner')

  const firstRun = enqueue('run this remotely')
  await until(() => status(firstRun) === 'completed' || status(firstRun) === 'failed', 'remote Codex job did not settle')
  const result = command({ type: 'machine.run.open', id: firstRun }).machineRun
  assert.equal(result.status, 'completed', JSON.stringify(await calls()))
  assert.equal(result.output, 'Result from the paired daemon')
  const initialCalls = await calls()
  const opening = initialCalls.find(call => call.method === 'thread/start')
  assert.equal(opening.params.sandbox, 'read-only')
  assert.equal(opening.params.approvalPolicy, 'never')
  assert.deepEqual(opening.params.config.mcp_servers, { testConnector: { enabled: false } })
  assert.match(JSON.stringify(opening.params), /Use the portable Agent instructions\./)
  assert.ok(initialCalls.every(call => !call.hasAppToken && !call.hasRunAuth))
  assert.ok(initialCalls.filter(call => call.method === 'thread/start' || call.method === 'turn/start')
    .every(call => call.cwd.includes('runner-workspaces')))

  await writeFile(unsafe, '')
  const badRun = enqueue('reject mismatched sandbox')
  await until(() => status(badRun) === 'failed', 'daemon did not reject the unchecked sandbox')
  assert.equal((await calls()).filter(call => call.method === 'turn/start').length, 1)
  await rm(unsafe)

  const waiting = enqueue('wait for cancellation')
  await until(async () => (await calls()).some(call => call.method === 'turn/start' && call.params.input.some(item => item.text === 'wait for cancellation')), 'second job did not start its native turn')
  command({ type: 'machine.run.cancel', id: waiting })
  await until(async () => (await calls()).some(call => call.method === 'turn/interrupt'), 'daemon did not interrupt a revoked lease')
  assert.equal(status(waiting), 'cancelled')
  const cancelledCall = (await calls()).find(call => call.method === 'turn/start' && call.params.input.some(item => item.text === 'wait for cancellation'))
  const marker = join(cancelledCall.cwd, '.crewmesh-disposable.json')
  const receipt = await until(async () => readFile(marker, 'utf8').then(JSON.parse).catch(() => undefined), 'disposed cancelled run did not create a cleanup receipt')
  assert.deepEqual({ schema: receipt.schema, terminal: receipt.terminal }, { schema: 1, terminal: true })
  const cleanup = new ManagedStorageCleanup({ workspaceRoot: join(root, 'unused-workspaces'),
    daemonRoot: join(daemonDir, 'runner-workspaces'), statePath: join(root, 'cleanup-test-policy.json'), workspaceCandidates: () => [] })
  const preview = await cleanup.preview({ mode: 'cache' })
  assert.equal(preview.cacheCount, 1)
  assert.equal((await cleanup.apply(preview.token)).removedCaches, 1)
  await assert.rejects(readFile(marker), { code: 'ENOENT' })

  command({ type: 'agent.remoteMachine', id: agentId, machineId })
  const conversation = command({ type: 'chat.sendRemote', conversationId: null, agentId, machineId,
    prompt: 'start a regular remote conversation', requestId: randomUUID() }).id
  const readConversation = () => view().conversations.find(chat => chat.id === conversation)
  assert.ok(readConversation().sharing.remoteRun)
  await until(() => readConversation().turns[0].state === 'completed', 'ordinary remote conversation did not receive its reply')
  assert.equal(readConversation().turns[0].reply, 'Result from the paired daemon')
  assert.equal(readConversation().sharing.remoteRun, undefined)

  const pairedConversation = command({ type: 'chat.runOnMachine', conversationId: null, agentId, machineId, runtimeId: 'codex',
    prompt: 'stream a paired conversation', requestId: randomUUID() }).id
  const readPairedTurn = () => view().conversations.find(chat => chat.id === pairedConversation).turns[0]
  const beforeProgress = store.executionEvent(account.token, organizationId).value.revision
  const toolRunning = await until(() => {
    const turn = readPairedTurn()
    return turn.activity[0]?.state === 'running' && turn
  }, 'paired conversation did not receive the tool start during execution')
  assert.equal(toolRunning.state, 'running')
  assert.equal(toolRunning.reply, 'Checking now.')
  assert.equal(toolRunning.reasoning[0].parts[0], 'Inspect the workspace')
  assert.equal(toolRunning.reasoning[0].replyOffset, 0)
  assert.equal(toolRunning.activity[0].replyOffset, toolRunning.reply.length)
  const toolRevision = store.executionEvent(account.token, organizationId).value.revision
  assert.notEqual(toolRevision, beforeProgress)

  await writeFile(finishTool, '')
  const partial = await until(() => {
    const turn = readPairedTurn()
    return turn.streamPhase === 'replying' && turn
  }, 'paired conversation did not receive the partial reply')
  assert.equal(partial.state, 'running')
  assert.equal(partial.reply, 'Checking now.\n\nThe workspace')
  assert.equal(partial.activity[0].state, 'completed')
  assert.notEqual(store.executionEvent(account.token, organizationId).value.revision, toolRevision)

  await writeFile(finishReply, '')
  await until(() => readPairedTurn().state === 'completed', 'paired conversation did not receive its completed reply')
  assert.equal(readPairedTurn().reply, 'Checking now.\n\nThe workspace is clean.')
  assert.equal(readPairedTurn().activity[0].state, 'completed')
  assert.equal(readPairedTurn().reasoning[0].parts[0], 'Inspect the workspace')
  assert.equal(readPairedTurn().streamPhase, undefined)

  await writeFile(skillPath, 'Updated machine-local skill body.')
  command({ type: 'chat.runOnMachine', conversationId: pairedConversation, machineId, runtimeId: 'codex',
    prompt: 'confirm the earlier reply and local skill', requestId: randomUUID(), options: { access: 'read-only', directory: root } })
  const latest = () => view().conversations.find(chat => chat.id === pairedConversation).turns.at(-1)
  await until(() => latest().state === 'completed' || latest().state === 'failed', 'paired continuation did not finish')
  assert.equal(latest().state, 'completed', latest().reply)
  const pairedCalls = await calls()
  const openings = pairedCalls.filter(call => call.method === 'thread/start').slice(-2)
  assert.match(openings[0].params.developerInstructions, /Use the portable Agent instructions\./)
  assert.match(openings[0].params.developerInstructions, /Machine-local skill body with a unique marker\./)
  assert.match(openings[1].params.developerInstructions, /Updated machine-local skill body\./)
  assert.doesNotMatch(openings[1].params.developerInstructions, /unique marker/)
  const continuation = pairedCalls.findLast(call => call.method === 'turn/start').params.input[0].text
  assert.match(continuation, /The workspace is clean\./)
  assert.match(continuation, /confirm the earlier reply and local skill/)

  const taskCliConversation = command({ type: 'chat.runOnMachine', conversationId: null, agentId, machineId, runtimeId: 'codex',
    prompt: 'create a task through the paired CLI', requestId: randomUUID() }).id
  const taskCliTurn = await until(() => {
    const turn = view().conversations.find(chat => chat.id === taskCliConversation).turns[0]
    return ['completed', 'failed'].includes(turn.state) && turn
  }, 'paired CLI task run did not finish')
  assert.equal(taskCliTurn.state, 'completed')
  const cliTasks = view().project.tasks.filter(task => task.title === 'Created through the paired CLI')
  assert.equal(cliTasks.length, 1, taskCliTurn.reply)
  assert.equal(cliTasks[0].spaceId, spaceId)
  assert.equal(taskCliTurn.reply, 'Created task ' + cliTasks[0].id)
  const cliOpening = (await calls()).findLast(call => call.method === 'thread/start')
  assert.equal(cliOpening.hasAppToken, false)
  assert.equal(cliOpening.hasRunAuth, true)
  assert.match(cliOpening.params.developerInstructions, /only after a result contains a nonempty task\.id/)

  const taskId = command({ type: 'task.create', spaceId, input: { title: 'Daemon automation fixture', description: '' } }).id
  const automationId = command({ type: 'automation.save', spaceId, settings: { name: 'Review new comments', prompt: 'Summarize the new comment.',
    agentId, execution: 'remote', trigger: { type: 'task-comment' } } }).id
  command({ type: 'task.comment', id: taskId, body: 'Confirm the linked task context.' })
  // A fresh standalone daemon has no saved desktop policy: do not consume workflows.
  const bypass = enqueue('ordinary work bypasses disabled workflow')
  await until(() => status(bypass) === 'completed', 'ordinary job did not bypass queued workflow')
  assert.equal(command({ type: 'machine.run.open', id: bypass }).machineRun.output, 'Result from the paired daemon')
  const callsBeforeWorkflow = (await calls()).filter(call => call.method === 'turn/start').length
  await delay(4500)
  assert.equal((await calls()).filter(call => call.method === 'turn/start').length, callsBeforeWorkflow)
  assert.ok(!view().operations.runs.some(item => item.operationId === automationId && item.state === 'completed'))
  await writeFile(join(daemonDir, 'run-policy.json'), JSON.stringify({ ...defaultLocalRunPolicy, allowWorkflows: true }))
  const completed = await until(() => view().operations.runs.find(item => item.operationId === automationId && item.state === 'completed'),
    'standalone daemon did not run the automation linked to the task')
  const automaticChat = view().conversations.find(chat => chat.id === completed.conversationId)
  assert.equal(completed.source, 'task-comment')
  assert.equal(completed.taskId, taskId)
  assert.equal(automaticChat.sharing.taskId, taskId)
  assert.equal(automaticChat.sharing.remoteAutomation, true)
  assert.equal(automaticChat.sharing.canSend, false)
  assert.equal(automaticChat.turns[0].reply, 'Result from the paired daemon')
  const automationTurn = (await calls()).filter(call => call.method === 'turn/start').at(-1)
  assert.match(automationTurn.params.input[0].text, /Summarize the new comment/)
  assert.match(automationTurn.params.input[0].text, /Confirm the linked task context/)

  const currentTask = view().project.tasks.find(task => task.id === taskId)
  const taskConversation = command({ type: 'task.runRemote', taskId, agentId, machineId, requestId: randomUUID(), assignTaskRevision: currentTask.updatedAt }).id
  const readTaskConversation = () => view().conversations.find(chat => chat.id === taskConversation)
  await until(() => readTaskConversation().turns[0].state === 'completed', 'assigned task did not receive a remote answer')
  assert.equal(readTaskConversation().sharing.taskId, taskId)
  assert.equal(readTaskConversation().sharing.remoteTask, true)
  assert.deepEqual(view().project.tasks.find(task => task.id === taskId).assignee, { kind: 'agent', id: agentId })

  const followUp = command({ type: 'task.continueRemote', conversationId: taskConversation, machineId, prompt: 'Check the linked task once more.', requestId: randomUUID() })
  assert.equal(followUp.id, taskConversation)
  await until(() => readTaskConversation().turns[1].state === 'completed', 'linked task follow-up did not receive a remote answer')
  const followUpPrompt = (await calls()).filter(call => call.method === 'turn/start').at(-1).params.input[0].text
  assert.match(followUpPrompt, /Daemon automation fixture/)
  assert.match(followUpPrompt, /Check the linked task once more\./)
  assert.match(followUpPrompt, /Result from the paired daemon/)

  await run(['machine', 'runner', 'disable'])
  assert.equal(JSON.parse(await run(['machine', 'daemon', 'status'])).runnerEnabled, false)
})
