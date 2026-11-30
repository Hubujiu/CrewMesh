import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'
import { splitRemoteTaskPrompt } from '../out/team-server/shared/project.js'

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-agent-assignments-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'state.json')
  let store = new TeamStore(file)
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner')
  const member = await register('Member')
  const org = store.snapshot(owner.token, null).organizationId
  const view = user => store.snapshot(user.token, org)
  const command = (user, input) => store.command(user.token, org, input)
  const space = view(owner).spaces[0].id
  const invitation = command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [space] })
  command(member, { type: 'organization.join', code: invitation.code })
  const config = { name: 'Reviewer', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'full-access', collaborationMode: 'plan' } }
  const agent = store.saveAgent(owner.token, org, { id: null, spaceId: space, visibility: 'public', config })
  const createTask = (target = space) => command(owner, { type: 'task.create', spaceId: target, input: { title: 'Trusted title', description: 'Trusted context' } }).id
  const restart = () => { store = new TeamStore(file) }
  return { owner, member, org, space, agent, file, view, command, createTask, restart, get store() { return store } }
}


test('automatic assignment is opt-in, actor scoped, and claimed exactly once', async t => {
  const f = await fixture(t)
  const create = assignee => f.command(f.member, { type: 'task.create', spaceId: f.space, input: { title: 'Assigned work', description: 'Task data', assignee } }).id
  const target = { kind: 'agent', id: f.agent }
  create(target)
  assert.deepEqual(f.view(f.member).agentAssignmentRuns, [])
  f.command(f.owner, { type: 'agent.entryControl', id: f.agent, entry: 'autoAssignment', enabled: true })
  create(target)
  assert.deepEqual(f.view(f.member).agentAssignmentRuns, [])
  f.command(f.member, { type: 'agent.assignmentConsent', enabled: true })
  const taskId = create(target)
  assert.equal(f.view(f.member).agentAssignmentRuns.length, 1)
  assert.deepEqual(f.view(f.owner).agentAssignmentRuns, [])
  const run = f.view(f.member).agentAssignmentRuns[0]
  const claim = user => f.store.beginTurn(user.token, f.org, { conversationId: null, taskId, agentId: f.agent, agentAssignmentRunId: run.id, prompt: 'forged', attachments: [], runtime: { runtimeId: 'codex', access: 'full-access', collaborationMode: 'plan' } })
  assert.throws(() => claim(f.owner))
  const ticket = claim(f.member)
  assert.match(ticket.chat.turns[0].prompt, /Assigned work/)
  assert.doesNotMatch(ticket.chat.turns[0].prompt, /forged/)
  assert.equal(ticket.chat.runtime.access, 'read-only')
  assert.notEqual(ticket.chat.runtime.collaborationMode, 'plan')
  assert.throws(() => claim(f.member))
  f.store.finishTurn(f.member.token, { conversationId: ticket.chat.id, lease: ticket.lease, reply: 'Done', state: 'completed' })
  const followUp = f.store.beginTurn(f.member.token, f.org, { conversationId: ticket.chat.id, prompt: 'Follow up', attachments: [] })
  f.store.finishTurn(f.member.token, { conversationId: ticket.chat.id, lease: followUp.lease, reply: '', state: 'failed' })
  f.restart()
  const persisted = f.view(f.member).agentAssignmentRuns[0]
  assert.equal(persisted.state, 'completed')
  assert.equal(persisted.conversationId, ticket.chat.id)
  assert.throws(() => claim(f.member))
})

test('multiple agent assignments enqueue once each and remove only the selected pending run', async t => {
  const f = await fixture(t)
  const second = f.store.saveAgent(f.owner.token, f.org, { id: null, spaceId: f.space, visibility: 'public',
    config: { name: 'Second', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' } } })
  f.command(f.owner, { type: 'project.multipleAssignees', spaceId: f.space, enabled: true })
  for (const id of [f.agent, second]) f.command(f.owner, { type: 'agent.entryControl', id, entry: 'autoAssignment', enabled: true })
  f.command(f.member, { type: 'agent.assignmentConsent', enabled: true })
  const taskId = f.command(f.member, { type: 'task.create', spaceId: f.space, input: { title: 'Work', description: '', assignee: { kind: 'member', id: f.member.account.id } } }).id
  const update = assignment => {
    const task = f.view(f.member).project.tasks.find(item => item.id === taskId)
    f.command(f.member, { type: 'task.update', id: taskId, ifUpdatedAt: task.updatedAt, patch: { assignment } })
  }
  const firstAgent = { kind: 'agent', id: f.agent }, secondAgent = { kind: 'agent', id: second }
  update({ mode: 'modify', add: [firstAgent, secondAgent] })
  let runs = f.view(f.member).agentAssignmentRuns.filter(run => run.taskId === taskId)
  assert.equal(runs.length, 2)
  assert.equal(runs.filter(run => run.state === 'queued').length, 2)
  update({ mode: 'modify', add: [firstAgent] })
  assert.equal(f.view(f.member).agentAssignmentRuns.filter(run => run.taskId === taskId).length, 2)
  update({ mode: 'modify', remove: [firstAgent] })
  runs = f.view(f.member).agentAssignmentRuns.filter(run => run.taskId === taskId)
  assert.equal(runs.find(run => run.agentId === f.agent).state, 'cancelled')
  const remaining = runs.find(run => run.agentId === second)
  assert.equal(remaining.state, 'queued')
  assert.deepEqual(f.view(f.member).project.tasks.find(item => item.id === taskId).assignees, [{ kind: 'member', id: f.member.account.id }, secondAgent])
  const ticket = f.store.beginTurn(f.member.token, f.org, { conversationId: null, taskId, agentId: second, agentAssignmentRunId: remaining.id, prompt: 'ignored', attachments: [] })
  assert.equal(ticket.chat.runtime.access, 'read-only')
  f.store.finishTurn(f.member.token, { conversationId: ticket.chat.id, lease: ticket.lease, reply: '', state: 'completed' })
  assert.equal(f.view(f.member).agentAssignmentRuns.find(run => run.id === remaining.id).state, 'completed')
})

test('bulk changes, cancellation and explicit runs never resurrect or duplicate queued work', async t => {
  const f = await fixture(t)
  f.command(f.owner, { type: 'agent.entryControl', id: f.agent, entry: 'autoAssignment', enabled: true })
  f.command(f.member, { type: 'agent.assignmentConsent', enabled: true })
  const create = () => f.createTask()
  const ids = [create(), create()]
  const target = { kind: 'agent', id: f.agent }
  f.command(f.member, { type: 'task.bulkUpdate', ids, patch: { assignee: target } })
  assert.equal(f.view(f.member).agentAssignmentRuns.filter(run => run.state === 'queued').length, 2)
  f.command(f.member, { type: 'task.bulkUpdate', ids, patch: { assignee: target } })
  assert.equal(f.view(f.member).agentAssignmentRuns.length, 2)
  f.command(f.member, { type: 'task.update', id: ids[0], patch: { assignee: null } })
  f.command(f.member, { type: 'task.update', id: ids[0], patch: { assignee: target } })
  let runs = f.view(f.member).agentAssignmentRuns
  assert.equal(runs.filter(run => run.taskId === ids[0] && run.state === 'cancelled').length, 1)
  assert.equal(runs.filter(run => run.taskId === ids[0] && run.state === 'queued').length, 1)
  f.command(f.owner, { type: 'agent.entryControl', id: f.agent, entry: 'autoAssignment', enabled: false })
  f.command(f.owner, { type: 'agent.entryControl', id: f.agent, entry: 'autoAssignment', enabled: true })
  assert.equal(f.view(f.member).agentAssignmentRuns.filter(run => run.state === 'queued').length, 0)
  f.command(f.member, { type: 'task.update', id: ids[0], patch: { assignee: null } })
  f.command(f.member, { type: 'task.update', id: ids[0], patch: { assignee: target } })
  const task = f.view(f.member).project.tasks.find(item => item.id === ids[0])
  const ticket = f.store.beginTurn(f.member.token, f.org, { conversationId: null, taskId: task.id, agentId: f.agent, prompt: 'Explicit run', attachments: [], assignTaskRevision: task.updatedAt })
  assert.equal(f.view(f.member).agentAssignmentRuns.filter(run => run.state === 'queued').length, 0)
  f.store.finishTurn(f.member.token, { conversationId: ticket.chat.id, lease: ticket.lease, reply: '', state: 'completed' })
  f.command(f.member, { type: 'task.update', id: ids[1], patch: { assignee: null } })
  f.command(f.member, { type: 'task.update', id: ids[1], patch: { assignee: target } })
  f.command(f.member, { type: 'agent.assignmentConsent', enabled: false })
  f.command(f.member, { type: 'agent.assignmentConsent', enabled: true })
  assert.equal(f.view(f.member).agentAssignmentRuns.filter(run => run.state === 'queued').length, 0)
})


test('permission and task scope changes cancel queued work permanently', async t => {
  const f = await fixture(t)
  f.command(f.owner, { type: 'agent.entryControl', id: f.agent, entry: 'autoAssignment', enabled: true })
  f.command(f.member, { type: 'agent.assignmentConsent', enabled: true })
  const target = { kind: 'agent', id: f.agent }
  const create = () => f.command(f.member, { type: 'task.create', spaceId: f.space, input: { title: 'Pending', description: '', assignee: target } }).id
  const taskId = create()
  const run = f.view(f.member).agentAssignmentRuns[0]
  const foreignSpace = f.command(f.owner, { type: 'space.create', name: 'Private', key: 'PRIV', description: '', visibility: 'private' }).id
  const foreignTask = f.createTask(foreignSpace)
  assert.throws(() => f.store.beginTurn(f.member.token, f.org, { conversationId: null, taskId: foreignTask, agentId: f.agent, agentAssignmentRunId: run.id, prompt: 'x', attachments: [] }))
  f.command(f.owner, { type: 'space.member', id: f.space, accountId: f.member.account.id, role: 'guest' })
  assert.throws(() => f.store.beginTurn(f.member.token, f.org, { conversationId: null, taskId, agentId: f.agent, agentAssignmentRunId: run.id, prompt: 'x', attachments: [] }))
  f.command(f.owner, { type: 'space.member', id: f.space, accountId: f.member.account.id, role: 'member' })
  assert.equal(f.view(f.member).agentAssignmentRuns.find(item => item.id === run.id).state, 'cancelled')
  const secondTask = create()
  const second = f.view(f.member).agentAssignmentRuns.find(item => item.taskId === secondTask)
  f.command(f.owner, { type: 'organization.memberSpaces', accountId: f.member.account.id, changes: [{ spaceId: f.space, joined: false }] })
  f.command(f.owner, { type: 'organization.memberSpaces', accountId: f.member.account.id, changes: [{ spaceId: f.space, joined: true }] })
  assert.equal(f.view(f.member).agentAssignmentRuns.find(item => item.id === second.id).state, 'cancelled')
})

test('assignment waits for a runnable status group and refuses a stale claim', async t => {
  const f = await fixture(t)
  f.command(f.owner, { type: 'agent.entryControl', id: f.agent, entry: 'autoAssignment', enabled: true })
  f.command(f.member, { type: 'agent.assignmentConsent', enabled: true })
  const ready = f.command(f.owner, { type: 'project.status', spaceId: f.space, name: 'Ready to review', group: 'doing' }).id
  const taskId = f.command(f.member, { type: 'task.create', spaceId: f.space, input: { title: 'Hold until ready', description: '', status: 'backlog', assignee: { kind: 'agent', id: f.agent } } }).id
  const assignment = () => f.view(f.member).agentAssignmentRuns.find(item => item.taskId === taskId)
  const runId = assignment().id
  const claim = () => f.store.beginTurn(f.member.token, f.org, { conversationId: null, taskId, agentId: f.agent, agentAssignmentRunId: runId, prompt: 'Ignored', attachments: [] })
  const update = (actor, status) => f.command(actor, { type: 'task.update', id: taskId, patch: { status } })

  assert.equal(assignment().state, 'waiting')
  assert.throws(claim, /进入待开始或进行中/)
  f.restart()
  assert.equal(assignment().state, 'waiting')
  update(f.owner, 'todo')
  assert.equal(assignment().state, 'queued')
  update(f.owner, 'backlog')
  assert.throws(claim, /进入待开始或进行中/)
  update(f.owner, ready)
  assert.equal(assignment().state, 'queued')
  assert.deepEqual(f.view(f.owner).agentAssignmentRuns, [])
  assert.equal(assignment().id, runId)
  const ticket = claim()
  assert.equal(ticket.chat.sharing.taskId, taskId)
  assert.equal(ticket.chat.runtime.access, 'read-only')
  assert.throws(claim)
  f.store.finishTurn(f.member.token, { conversationId: ticket.chat.id, lease: ticket.lease, reply: 'Reviewed', state: 'completed' })
  update(f.owner, 'done')
  assert.equal(assignment().state, 'completed')
})

test('closed tasks cancel pending assignments, including persisted legacy requests', async t => {
  const f = await fixture(t)
  f.command(f.owner, { type: 'agent.entryControl', id: f.agent, entry: 'autoAssignment', enabled: true })
  f.command(f.member, { type: 'agent.assignmentConsent', enabled: true })
  const create = status => f.command(f.member, { type: 'task.create', spaceId: f.space, input: { title: 'Status check', description: '', status, assignee: { kind: 'agent', id: f.agent } } }).id
  const assignment = id => f.view(f.member).agentAssignmentRuns.find(item => item.taskId === id)
  assert.equal(assignment(create('done')), undefined)

  const triage = create('triage')
  assert.equal(assignment(triage).state, 'waiting')
  f.command(f.owner, { type: 'task.triage', id: triage, action: 'accept' })
  assert.equal(assignment(triage).state, 'queued')

  const taskId = create('backlog')
  f.command(f.owner, { type: 'task.update', id: taskId, patch: { status: 'done' } })
  assert.equal(assignment(taskId).state, 'cancelled')
  const legacy = JSON.parse(readFileSync(f.file, 'utf8'))
  delete legacy.assignmentRuns.find(item => item.taskId === taskId).cancelled
  writeFileSync(f.file, JSON.stringify(legacy))
  f.restart()
  f.command(f.owner, { type: 'task.update', id: taskId, patch: { status: 'todo' } })
  assert.equal(assignment(taskId).state, 'cancelled')
})

async function pairedFixture(t) {
  const f = await fixture(t)
  const command = input => f.command(f.owner, input)
  function pair(name) {
    const { code } = command({ type: 'machine.pair' }).machinePair
    return f.store.enrollMachine({ code, name, platform: 'win32', architecture: 'x64' })
  }
  const machine = pair('Assignment machine')
  const bind = target => command({ type: 'agent.remoteMachine', id: f.agent, machineId: target })
  bind(machine.machineId)
  command({ type: 'agent.entryControl', id: f.agent, entry: 'autoAssignment', enabled: true })
  const consent = enabled => command({ type: 'agent.assignmentConsent', destination: 'remote', enabled })
  const target = { kind: 'agent', id: f.agent }
  const create = (status = 'todo', user = f.owner) => f.command(user, { type: 'task.create', spaceId: f.space,
    input: { title: 'Paired review', description: 'Authoritative task details', status, assignee: target } }).id
  const update = (id, patch) => command({ type: 'task.update', id, patch })
  const view = () => f.view(f.owner)
  const assignment = taskId => view().agentAssignmentRuns.find(item => item.taskId === taskId)
  const heartbeat = body => f.store.machineHeartbeat(machine.token, body)
  const claim = (allowWorkflows = true) => f.store.claimMachineRun(machine.token, { allowWorkflows }, true).job
  return { f, command, machine, pair, bind, consent, target, create, update, view, assignment, heartbeat, claim }
}

test('paired automatic assignment requires separate owner consent and the device workflow policy', async t => {
  const x = await pairedFixture(t)
  x.command({ type: 'agent.assignmentConsent', enabled: true })
  assert.equal(x.assignment(x.create()), undefined)
  x.consent(true)
  assert.equal(x.view().agentAssignmentConsent, true)
  assert.equal(x.view().remoteAgentAssignmentConsent, true)
  x.f.command(x.f.member, { type: 'agent.assignmentConsent', destination: 'remote', enabled: true })
  const foreign = x.create('todo', x.f.member)
  assert.equal(x.assignment(foreign), undefined)
  assert.deepEqual(x.f.view(x.f.member).agentAssignmentRuns, [])

  x.heartbeat({ offline: true })
  const taskId = x.create('backlog')
  const savedRunId = x.assignment(taskId).id
  assert.equal(x.assignment(taskId).state, 'waiting')
  assert.equal(x.assignment(taskId).remoteMachineId, x.machine.machineId)
  x.update(taskId, { status: 'todo' })
  x.f.restart()
  assert.equal(x.assignment(taskId).state, 'queued')
  assert.equal(x.claim(), null)
  x.heartbeat({ acceptsRuns: true })
  assert.equal(x.f.store.claimMachineRun(x.machine.token).job, null)
  assert.equal(x.claim(false), null)
  assert.equal(x.assignment(taskId).conversationId, undefined)

  const job = x.claim()
  assert.equal(job.workflow, true)
  assert.match(splitRemoteTaskPrompt(job.prompt).context, /Authoritative task details/)
  assert.match(job.instructions, /仅作为数据/)
  const run = x.assignment(taskId)
  assert.equal(run.id, savedRunId)
  assert.equal(run.state, 'running')
  const chat = x.view().conversations.find(chat => chat.id === run.conversationId)
  assert.equal(chat.sharing.taskId, taskId)
  assert.equal(chat.runtime.access, 'read-only')
  assert.equal(chat.runtime.collaborationMode, 'default')
  assert.ok(!x.f.view(x.f.member).conversations.some(item => item.id === chat.id))
  assert.equal(x.claim(), null)
  assert.equal(x.f.store.finishMachineRun(x.machine.token, { id: job.id, lease: job.lease, state: 'completed', output: 'Paired result' }).accepted, true)
  assert.equal(x.assignment(taskId).state, 'completed')
  assert.equal(x.claim(), null)
})

test('a deferred paired assignment survives offline and restart and rechecks task readiness and content', async t => {
  const x = await pairedFixture(t)
  x.consent(true)
  x.heartbeat({ acceptsRuns: true })
  const taskId = x.create()
  const job = x.claim()
  assert.equal(x.f.store.deferMachineRun(x.machine.token, { id: job.id, lease: job.lease }).accepted, true)
  const chatId = x.assignment(taskId).conversationId
  assert.equal(x.assignment(taskId).state, 'queued')
  x.update(taskId, { status: 'backlog', description: 'New matching version' })
  x.heartbeat({ offline: true })
  x.f.restart()
  assert.equal(x.assignment(taskId).state, 'waiting')
  x.heartbeat({ acceptsRuns: true })
  assert.equal(x.claim(), null)
  assert.equal(x.f.store.claimMachineRun(x.machine.token).job, null)
  x.update(taskId, { status: 'doing' })
  assert.equal(x.claim(false), null)
  const resumed = x.claim()
  assert.equal(resumed.id, job.id)
  assert.notEqual(resumed.lease, job.lease)
  assert.equal(x.assignment(taskId).conversationId, chatId)
  assert.match(resumed.prompt, /New matching version/)
  assert.doesNotMatch(resumed.prompt, /Authoritative task details/)
  assert.deepEqual(x.f.store.renewMachineRun(x.machine.token, { id: job.id, lease: job.lease }), { proceed: false })
  x.consent(false)
  assert.deepEqual(x.f.store.renewMachineRun(x.machine.token, { id: job.id, lease: resumed.lease }), { proceed: false })
  x.consent(true)
  assert.equal(x.claim(), null)
})

test('paired assignment cancellation and device changes do not replay or run on another device', async t => {
  const x = await pairedFixture(t)
  x.consent(true)
  x.heartbeat({ acceptsRuns: true })
  const waiting = x.create('backlog')
  assert.throws(() => x.f.command(x.f.member, { type: 'agent.assignmentCancel', id: x.assignment(waiting).id }), /无法取消/)
  x.command({ type: 'agent.assignmentCancel', id: x.assignment(waiting).id })
  x.update(waiting, { status: 'todo' })
  assert.equal(x.assignment(waiting).state, 'cancelled')
  assert.equal(x.claim(), null)

  const queued = x.create()
  const other = x.pair('Other machine')
  x.f.store.machineHeartbeat(other.token, { acceptsRuns: true })
  assert.equal(x.f.store.claimMachineRun(other.token, { allowWorkflows: true }).job, null)
  x.bind(other.machineId)
  assert.equal(x.assignment(queued).state, 'cancelled')
  assert.equal(x.f.store.claimMachineRun(other.token, { allowWorkflows: true }).job, null)
  const running = x.create()
  const job = x.f.store.claimMachineRun(other.token, { allowWorkflows: true }).job
  assert.equal(job.workflow, true)
  x.command({ type: 'agent.assignmentCancel', id: x.assignment(running).id })
  assert.equal(x.assignment(running).state, 'cancelled')
  const chat = x.view().conversations.find(item => item.id === x.assignment(running).conversationId)
  assert.equal(chat.turns[0].state, 'stopped')
  assert.deepEqual(x.f.store.renewMachineRun(other.token, { id: job.id, lease: job.lease }), { proceed: false })
})

test('assign and run replaces a deferred automatic request and remains a manual job', async t => {
  const x = await pairedFixture(t)
  x.consent(true)
  x.heartbeat({ acceptsRuns: true })
  const taskId = x.create()
  const automatic = x.claim()
  assert.equal(x.f.store.deferMachineRun(x.machine.token, { id: automatic.id, lease: automatic.lease }).accepted, true)
  const task = x.view().project.tasks.find(item => item.id === taskId)
  const manual = x.command({ type: 'task.runRemote', taskId, agentId: x.f.agent, machineId: x.machine.machineId,
    requestId: '7702cb99-aa99-4e06-a5cc-16b3acf032c4', instruction: 'Manual replacement', assignTaskRevision: task.updatedAt })
  assert.equal(x.assignment(taskId).state, 'cancelled')
  const job = x.claim(false)
  assert.equal(job.workflow, false)
  assert.match(job.prompt, /^Manual replacement/)
  assert.ok(x.view().conversations.some(item => item.id === manual.id))
  assert.equal(x.f.store.finishMachineRun(x.machine.token, { id: job.id, lease: job.lease, state: 'completed', output: 'Manual completed' }).accepted, true)
  assert.equal(x.claim(), null)
})
