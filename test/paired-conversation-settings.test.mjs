import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import test from 'node:test'
import { executeRun, machineConversationCatalogs } from '../out/team-server/cli/runner.js'
import { preparePairedConversationJob } from '../out/team-server/cli/paired-workspace.js'
import { teamStorageDirectory } from '../out/team-server/main/storage-location.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { writeMachineRuntimeCli } from './fixtures/machine-runtime-cli.mjs'

test('a paired conversation applies the selected directory, permission and model, then switches targets on its next turn', async t => {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-paired-options-'))
  t.after(() => rm(root, { force: true, recursive: true, maxRetries: 8, retryDelay: 100 }))
  const store = new TeamStore(join(root, 'team.json'))
  t.after(() => store.close())
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-fixture-password' })
  const other = await store.authenticate({ type: 'register', name: 'Member', email: 'member@example.test', password: 'temporary-fixture-password' })
  const org = store.snapshot(owner.token, null).organizationId
  const command = (input, user = owner) => store.command(user.token, org, input)
  const view = (user = owner) => store.snapshot(user.token, org)
  const invite = command({ type: 'organization.invite', role: 'member', spaces: [view().spaces[0].id] })
  command({ type: 'organization.join', code: invite.code }, other)
  const wire = join(root, 'wire.jsonl')
  await writeMachineRuntimeCli(root, 'codex', wire)
  const mock = join(root, 'codex.cjs')
  const script = (await readFile(mock, 'utf8')).replace(
    'displayName: runtime, isDefault: true',
    "displayName: runtime, isDefault: true, supportedReasoningEfforts: ['low', { reasoningEffort: 'high' }], defaultReasoningEffort: 'low', additionalSpeedTiers: ['fast']",
  ).replace(
    "    result({ thread: { id }, model: runtime, sandbox: { type: 'readOnly' }, approvalPolicy: 'never' })",
    `    const type = { 'read-only': 'readOnly', 'workspace-write': 'workspaceWrite', 'danger-full-access': 'dangerFullAccess' }[params.sandbox]
    result({ thread: { id }, model: params.model ?? runtime, sandbox: { type }, approvalPolicy: params.approvalPolicy, approvalsReviewer: params.approvalsReviewer })`,
  ).replace(
    "    send({ method: 'item/completed', params: { threadId: id, turnId: turn('inProgress').id, item } })",
    `    if (params.input[0].text.includes('first prompt')) {
      send({ id: 'approval', method: 'item/commandExecution/requestApproval', params: {
        threadId: id, turnId: turn('inProgress').id, itemId: 'status', command: 'git status', cwd: process.cwd(),
        availableDecisions: ['accept', 'decline']
      } })
      return
    }
    send({ method: 'item/completed', params: { threadId: id, turnId: turn('inProgress').id, item } })`,
  ).replace(
    '  } else if (requestId !== undefined) result({})',
    `  } else if (requestId === 'approval') {
    const { result: approval } = JSON.parse(line)
    const item = { id: 'approved-reply', type: 'agentMessage', text: 'Approval: ' + approval.decision }
    send({ method: 'item/completed', params: { threadId: id, turnId: turn('inProgress').id, item } })
    send({ method: 'turn/completed', params: { threadId: id, turn: turn('completed', [item]) } })
  } else if (requestId !== undefined) result({})`,
  )
  await writeFile(mock, script)
  const env = { PATH: process.env.PATH, CREWMESH_MACHINE_STATE_DIR: process.env.CREWMESH_MACHINE_STATE_DIR }
  process.env.PATH = root + delimiter + env.PATH
  process.env.CREWMESH_MACHINE_STATE_DIR = join(root, 'runner')
  t.after(() => {
    process.env.PATH = env.PATH
    if (env.CREWMESH_MACHINE_STATE_DIR === undefined) delete process.env.CREWMESH_MACHINE_STATE_DIR
    else process.env.CREWMESH_MACHINE_STATE_DIR = env.CREWMESH_MACHINE_STATE_DIR
  })

  const signal = AbortSignal.timeout(30_000)
  const catalogs = await machineConversationCatalogs(['codex'], signal)
  assert.deepEqual(catalogs.codex, [{ id: 'codex', label: 'codex', default: true, efforts: ['low', 'high'], defaultEffort: 'low', fastTier: 'fast' }])
  function pair(name, tuning) {
    const { code } = command({ type: 'machine.pair' }).machinePair
    const machine = store.enrollMachine({ code, name, platform: process.platform, architecture: process.arch })
    store.machineHeartbeat(machine.token, { acceptsRuns: true, runtimes: ['codex'], conversationRuns: true,
      conversationCatalogs: catalogs, ...(tuning ? { conversationModelTuning: true } : {}) })
    return machine
  }
  const first = pair('第一台', true)
  const second = pair('第二台', false)
  command({ type: 'machine.update', id: first.machineId, visibility: 'organization' })
  assert.deepEqual(view().machines.find(machine => machine.id === first.machineId).conversationCatalogs, catalogs)
  assert.equal(view().machines.find(machine => machine.id === first.machineId).conversationModelTuning, true)
  assert.equal(view(other).machines.find(machine => machine.id === first.machineId)?.conversationCatalogs, undefined)

  const directory = await realpath(root)
  const nextDirectory = join(directory, 'next')
  await mkdir(nextDirectory)
  const request = { type: 'chat.runOnMachine', requestId: randomUUID(), conversationId: null, machineId: first.machineId, runtimeId: 'codex', prompt: 'first prompt' }
  assert.throws(() => command({ ...request, options: { access: 'full-access' } }), /确认/)
  const options = { modelId: 'codex', directory, access: 'request-approval', reasoningEffort: 'high', serviceTier: 'fast' }
  assert.throws(() => command({ ...request, machineId: second.machineId, options }), /升级/)
  const { id } = command({ ...request, options })
  assert.equal(command({ ...request, options: { serviceTier: 'fast', reasoningEffort: 'high', access: options.access, directory, modelId: 'codex' } }).id, id)
  assert.throws(() => command({ ...request, options: { ...options, directory: nextDirectory } }), /请求编号/)

  const claim = (machine, configured = true) => store.claimMachineRun(machine.token, { allowWorkflows: false }, true, true, true, true, true, configured).job
  assert.equal(claim(first, false), null)
  assert.equal(claim(second), null)
  const firstJob = claim(first)
  assert.deepEqual(firstJob.conversationOptions, options)
  assert.equal(firstJob.modelId, 'codex')
  const firstTurn = view().conversations.find(chat => chat.id === id).turns[0]
  const taskSpaceId = view().spaces[0].id
  const outsideSpaceId = command({ type: 'space.create', name: 'Other space', key: 'OUT', description: '', visibility: 'private' }).id
  assert.deepEqual(firstJob.taskCli, { organizationId: org, spaceId: taskSpaceId })
  const taskAccess = { id: firstJob.id, lease: firstJob.lease, action: 'spaces' }
  assert.deepEqual(store.machineConversationTaskCli(first.token, taskAccess).organizations[0].spaces.map(space => space.id), [taskSpaceId])
  assert.throws(() => store.machineConversationTaskCli(second.token, taskAccess), /失效/)
  const taskRequest = { ...taskAccess, action: 'create', request: { organizationId: org, spaceId: taskSpaceId, title: 'Paired task', description: '' } }
  assert.throws(() => store.machineConversationTaskCli(first.token, {
    ...taskRequest, request: { ...taskRequest.request, spaceId: outsideSpaceId },
  }), /未授权/)
  const { task } = store.machineConversationTaskCli(first.token, taskRequest)
  assert.ok(task.id)
  assert.equal(store.machineConversationTaskCli(first.token, taskRequest).task.id, task.id)
  assert.equal(view().project.tasks.filter(item => item.title === task.title).length, 1)
  const finish = (machine, job, output) => store.finishMachineRun(machine.token, { id: job.id, lease: job.lease, state: 'completed', output })
  const before = store.executionEvent(owner.token, org).value.revision
  let approvalFailure
  const roundTrip = (approval, respond) => {
    const polling = { id: firstJob.id, lease: firstJob.lease, request: approval }
    assert.equal(approval.command, 'git status')
    assert.throws(() => store.machineConversationApproval(second.token, polling), /失效/)
    assert.deepEqual(store.machineConversationApproval(first.token, polling), {})
    assert.notEqual(store.executionEvent(owner.token, org).value.revision, before)
    assert.deepEqual(view().pairedConversationApprovals, [{ ...approval, conversationId: id, turnId: firstTurn.id }])
    assert.deepEqual(view(other).pairedConversationApprovals, [])
    const input = { conversationId: id, turnId: firstTurn.id, id: approval.id, decision: 'accept' }
    assert.throws(() => command({ type: 'chat.answerPairedApproval', input }, other))
    command({ type: 'chat.answerPairedApproval', input })
    assert.deepEqual(view().pairedConversationApprovals, [])
    const { answer } = store.machineConversationApproval(first.token, polling)
    respond(answer.decision, answer.grantIds)
  }
  const reply = await executeRun(firstJob, signal, undefined, undefined, undefined, undefined, (approval, respond) => {
    try { roundTrip(approval, respond) }
    catch (error) { respond('decline'); approvalFailure = error }
  })
  assert.ifError(approvalFailure)
  assert.equal(reply, 'Approval: accept')
  assert.equal(finish(first, firstJob, reply).accepted, true)
  assert.throws(() => store.machineConversationTaskCli(first.token, taskRequest), /失效/)
  assert.deepEqual(firstTurn.runSource.options, options)

  const switched = { access: 'read-only', modelId: null, directory: nextDirectory }
  command({ ...request, requestId: randomUUID(), conversationId: id, machineId: second.machineId, prompt: 'next prompt', options: switched })
  const nextJob = claim(second)
  assert.equal(nextJob.modelId, undefined)
  assert.deepEqual(nextJob.conversationOptions, switched)
  assert.equal(nextJob.conversationWorkspace, undefined)
  assert.match(nextJob.prompt, /Approval: accept/)
  assert.equal(finish(second, nextJob, await executeRun(nextJob, signal)).accepted, true)
  const startCalls = (await readFile(wire, 'utf8')).trim().split('\n').map(JSON.parse).filter(event => event.method === 'thread/start')
  assert.deepEqual(startCalls.map(call => [call.params.cwd, call.params.sandbox, call.params.approvalPolicy]), [
    [directory, 'workspace-write', 'on-request'],
    [nextDirectory, 'read-only', 'never'],
  ])
  assert.equal(startCalls[0].params.config.model_reasoning_effort, 'high')
  assert.equal(startCalls[0].params.serviceTier, 'fast')
  assert.equal(startCalls[1].params.config?.model_reasoning_effort, undefined)
  assert.equal(startCalls[1].params.serviceTier, undefined)
  await assert.rejects(executeRun({ ...nextJob, conversationOptions: { ...switched, directory: 'relative' } }, signal), /绝对路径/)
  await writeFile(join(nextDirectory, 'still-here.txt'), 'user directory was kept')

  command({ ...request, requestId: randomUUID(), conversationId: id, machineId: second.machineId,
    prompt: 'follow the agent defaults', options: { access: 'read-only' } })
  const defaultJob = claim(second)
  const server = new URL('https://team.example.test')
  const storage = teamStorageDirectory(root, server.origin)
  await mkdir(storage, { recursive: true })
  const scope = defaultJob.conversationWorkspace
  assert.equal(scope.organizationId, org)
  assert.ok(scope.accountId)
  const context = scope.accountId + ':' + org
  const skillDirectory = join(root, 'local-skill')
  await mkdir(skillDirectory)
  const skillPath = join(skillDirectory, 'SKILL.md')
  await writeFile(skillPath, 'Local skill fixture.')
  await writeFile(join(storage, 'execution-cache.json'), JSON.stringify({
    builtInAssistantRuntime: { [context]: { workspaceOverride: nextDirectory } },
    agents: [
      { id: 'agent', accountId: 'other', runtime: { workspaceOverride: 'other-account' }, skills: [{ name: 'Other', path: 'wrong-account' }] },
      { id: 'agent', accountId: scope.accountId, runtime: { workspaceOverride: directory }, skills: [{ name: 'Local', path: skillPath }] },
      { id: 'inherit', accountId: scope.accountId, skills: [] },
      { id: 'override', accountId: scope.accountId, skills: [], localVariantSkills: true },
    ],
    runtimeWorkspaces: { [scope.accountId]: root },
  }))
  const prepare = (fields, data = defaultJob) =>
    preparePairedConversationJob(server, { ...data, conversationWorkspace: { ...scope, ...fields } }, root)
  assert.equal((await prepare({})).conversationOptions.directory, nextDirectory)
  const own = await prepare({ agentId: 'agent' })
  assert.equal(own.conversationOptions.directory, directory)
  assert.match(own.instructions, /Local skill fixture\./)
  const inherited = await prepare({ agentId: 'inherit', parentAgentId: 'agent' }, { ...defaultJob, conversationOptions: switched })
  assert.match(inherited.instructions, /Local skill fixture\./)
  assert.deepEqual(inherited.conversationOptions, switched)
  assert.equal((await prepare({ agentId: 'override', parentAgentId: 'agent' })).instructions, defaultJob.instructions)
  assert.equal((await prepare({ agentId: 'inherit' })).instructions, defaultJob.instructions)
  await rm(skillPath)
  await assert.rejects(prepare({ agentId: 'agent' }), /无法读取执行机器上的 Agent 本机技能/)
})
