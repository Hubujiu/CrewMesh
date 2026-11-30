import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { TeamStore } from './fixtures/team-store.mjs'

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-agent-entries-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'state.json')
  let store = new TeamStore(file)
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member')
  const organization = store.snapshot(owner.token, null).organizationId
  const view = user => store.snapshot(user.token, organization)
  const command = (user, input) => store.command(user.token, organization, input)
  const space = view(owner).spaces[0].id
  const invite = command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [space] })
  command(member, { type: 'organization.join', code: invite.code })
  const saveAgent = name => store.saveAgent(owner.token, organization, { id: null, spaceId: space, visibility: 'public', config: {
    name, description: 'Existing description', avatar: 'code', instructions: 'Keep this instruction', runtime: { runtimeId: 'codex', access: 'read-only' },
  } })
  const agent = saveAgent('Review Agent')
  const toggle = (entry, enabled, id = agent) => command(owner, { type: 'agent.entryControl', id, entry, enabled })
  const task = (user, title, assignee) => command(user, { type: 'task.create', spaceId: space, input: { title, description: '', assignee } }).id
  const begin = (user, input = {}) => store.beginTurn(user.token, organization, { conversationId: null, agentId: agent, prompt: 'Review this', attachments: [], ...input })
  const finish = (user, ticket) => store.finishTurn(user.token, { conversationId: ticket.chat.id, lease: ticket.lease, state: 'completed', reply: 'Done' })
  return { owner, member, space, agent, saveAgent, view, command, toggle, task, begin, finish, store: () => store, restart: () => { store = new TeamStore(file) },
    persisted: () => JSON.parse(readFileSync(file, 'utf8')) }
}

test('permanent deletion removes the archived agent while preserving authorized task identity snapshots', async t => {
  const f = await fixture(t)
  const { owner, member, agent, space, view, command } = f
  const assignee = { kind: 'agent', id: agent }
  const assigned = f.task(member, 'Assigned task', assignee)
  const past = f.task(member, 'Previously assigned task', assignee)
  command(member, { type: 'task.update', id: past, patch: { assignee: null } })
  const runOnly = f.task(member, 'Task with a private run')
  const ticket = f.begin(member, { taskId: runOnly })
  f.finish(member, ticket)
  const unrelated = f.task(member, 'Unrelated task')
  assert.throws(() => command(owner, { type: 'agent.delete', id: agent }), /已归档/)
  command(owner, { type: 'agent.archive', id: agent, archived: true })
  assert.throws(() => command(member, { type: 'agent.delete', id: agent }), /管理权限/)
  command(owner, { type: 'agent.delete', id: agent })
  f.restart()

  const snapshot = { id: agent, name: 'Review Agent', avatar: 'code', description: 'Existing description' }
  const task = (user, id) => view(user).project.tasks.find(item => item.id === id)
  assert.equal(view(owner).agents.some(item => item.id === agent), false)
  assert.equal(f.persisted().agents.some(item => item.id === agent), false)
  assert.deepEqual(f.persisted().deletedTaskAgents[0].identity, snapshot)
  assert.deepEqual(JSON.parse(JSON.stringify(task(member, assigned).agentSnapshots)), [snapshot])
  assert.deepEqual(task(member, assigned).assignee, assignee)
  assert.ok(task(member, past).activity.some(item => item.detail.includes(snapshot.name)))
  assert.equal(task(member, runOnly).agentSnapshots[0].name, snapshot.name)
  assert.equal(task(owner, runOnly).agentSnapshots, undefined)
  assert.equal(task(member, unrelated).agentSnapshots, undefined)
  assert.equal(view(member).conversations.find(chat => chat.id === ticket.chat.id).turns[0].reply, 'Done')
  assert.throws(() => command(owner, { type: 'agent.archive', id: agent, archived: false }))
  assert.throws(() => command(member, { type: 'task.create', spaceId: space, input: { title: 'New task', assignee } }))
  assert.throws(() => f.begin(member, { taskId: assigned }))
  command(member, { type: 'task.update', id: assigned, patch: { assignee: null } })
  assert.equal(task(member, assigned).assignee, undefined)
  assert.equal(task(member, assigned).agentSnapshots[0].name, snapshot.name)

  const privateAgent = f.saveAgent('Private')
  const privateTask = f.task(owner, 'Private agent task', { kind: 'agent', id: privateAgent })
  command(owner, { type: 'agent.policy', id: privateAgent, spaceId: space, visibility: 'private', grants: [], clone: 'use', variant: 'use' })
  command(owner, { type: 'agent.archive', id: privateAgent, archived: true })
  command(owner, { type: 'agent.delete', id: privateAgent })
  assert.equal(task(owner, privateTask).agentSnapshots[0].name, 'Private')
  assert.equal(task(member, privateTask).agentSnapshots, undefined)
  assert.equal(task(member, privateTask).hasHiddenAssignees, true)
})

test('assignment and private chat admission persists and keeps established tasks and runs', async t => {
  const f = await fixture(t)
  const { owner, member, agent, space, view, command, toggle, begin, finish } = f
  assert.equal(view(owner).supportsAgentEntryControls, true)
  assert.equal(view(owner).agents.find(item => item.id === agent).authorization.entryControls, undefined)
  assert.throws(() => command(member, { type: 'agent.entryControl', id: agent, entry: 'assignment', enabled: false }))
  assert.throws(() => toggle('__proto__', false), /设置无效/)
  assert.throws(() => toggle('assignment', 'false'), /设置无效/)
  const assignee = { kind: 'agent', id: agent }
  const assigned = f.task(member, 'Already assigned', assignee)
  const unassigned = f.task(member, 'Unassigned')
  const direct = begin(member)
  toggle('assignment', false)
  toggle('directChat', false)
  assert.equal(view(member).conversations.find(chat => chat.id === direct.chat.id).sharing.canSend, false)
  finish(member, direct)
  assert.throws(() => begin(member, { conversationId: direct.chat.id }), /停用私聊/)
  assert.throws(() => begin(member), /停用私聊/)
  assert.throws(() => f.task(member, 'Blocked new task', assignee), /停用任务指派/)
  assert.throws(() => command(member, { type: 'task.update', id: unassigned, patch: { assignee } }), /停用任务指派/)
  assert.throws(() => command(member, { type: 'task.bulkUpdate', ids: [assigned, unassigned], patch: { assignee } }), /停用任务指派/)
  command(member, { type: 'task.update', id: assigned, patch: { assignee, title: 'Still assigned' } })
  const before = view(member).project.tasks.find(task => task.id === unassigned)
  assert.throws(() => begin(member, { taskId: unassigned, assignTaskRevision: before.updatedAt }), /停用任务指派/)
  const taskRun = begin(member, { taskId: assigned })
  assert.equal(taskRun.chat.sharing.taskId, assigned)
  finish(member, taskRun)
  f.restart()
  const visible = view(owner).agents.find(item => item.id === agent)
  assert.deepEqual(visible.authorization.entryControls, { assignment: false, directChat: false })
  assert.equal(visible.instructions, 'Keep this instruction')
  assert.equal(visible.description, 'Existing description')
  assert.equal(view(member).project.tasks.find(task => task.id === unassigned).assignee, undefined)
  assert.equal(view(member).conversations.find(chat => chat.id === direct.chat.id).turns[0].reply, 'Done')
  const copy = command(owner, { type: 'agent.duplicate', id: agent, spaceId: space, variant: false }).id
  assert.deepEqual(view(owner).agents.find(item => item.id === copy).authorization.entryControls, visible.authorization.entryControls)
  toggle('assignment', true)
  toggle('directChat', true)
  command(member, { type: 'task.update', id: unassigned, patch: { assignee } })
  assert.deepEqual(view(member).project.tasks.find(task => task.id === unassigned).assignee, assignee)
  finish(member, begin(member, { conversationId: direct.chat.id }))
})

test('crew admission preserves the existing roster and checks again when starting a handoff', async t => {
  const f = await fixture(t)
  const { owner, space, agent, view, command, toggle, begin, finish } = f
  const delegate = f.saveAgent('Delegate')
  const settings = { name: 'Review crew', description: '', instructions: '', leadId: agent, agentIds: [agent, delegate], visibility: 'private', autoCollaborate: true }
  const id = command(owner, { type: 'crew.save', spaceId: space, settings }).id
  const operation = { type: 'crew', id }
  const ticket = begin(owner, { operation })
  assert.ok(ticket.crewRelay.agents.some(item => item.id === delegate))
  toggle('crew', false, delegate)
  assert.throws(() => f.store().beginCrewDelegate(owner.token, { conversationId: ticket.chat.id, lease: ticket.lease, agentId: delegate, request: 'Review' }), /停用小队/)
  finish(owner, ticket)
  assert.deepEqual(view(owner).operations.crews.find(crew => crew.id === id).agentIds, [agent, delegate])
  command(owner, { type: 'crew.save', spaceId: space, id, settings: { ...settings, description: 'Edited' } })
  assert.throws(() => command(owner, { type: 'crew.save', spaceId: space, settings }))
  assert.throws(() => begin(owner, { agentId: delegate, operation: { ...operation, from: ticket.chat.id } }))
  const withoutDelegate = begin(owner, { operation })
  assert.equal(withoutDelegate.crewRelay, undefined)
  finish(owner, withoutDelegate)
  toggle('crew', true, delegate)
  const started = begin(owner, { operation })
  f.store().beginCrewDelegate(owner.token, { conversationId: started.chat.id, lease: started.lease, agentId: delegate, request: 'Review' })
  toggle('crew', false, delegate)
  f.store().finishCrewDelegate(owner.token, { conversationId: started.chat.id, lease: started.lease, state: 'completed', reply: 'Reviewed' })
  finish(owner, started)
  toggle('crew', false)
  assert.equal(view(owner).operations.crews.find(crew => crew.id === id).canStart, false)
  assert.throws(() => begin(owner, { operation }))
})

test('workflow admission drops pending events and keeps rules and completed results', async t => {
  const f = await fixture(t)
  const { owner, space, agent, view, command, toggle, begin, finish } = f
  const task = f.task(owner, 'Task for a rule')
  const settings = { name: 'Review comments', agentId: agent, prompt: 'Review', trigger: { type: 'task-comment' } }
  const id = command(owner, { type: 'automation.save', spaceId: space, settings }).id
  const operation = { type: 'automation', id }
  const comment = body => command(owner, { type: 'task.comment', id: task, body })
  const active = begin(owner, { operation })
  comment('Before the switch')
  const stale = view(owner).operations.pending.occurrence
  toggle('workflow', false)
  finish(owner, active)
  assert.equal(view(owner).operations.pending, undefined)
  assert.throws(() => begin(owner, { operation }))
  assert.throws(() => command(owner, { type: 'automation.save', spaceId: space, settings }))
  command(owner, { type: 'automation.save', spaceId: space, id, settings: { ...settings, name: 'Still editable' } })
  comment('While the switch is off')
  toggle('workflow', true)
  assert.equal(view(owner).operations.pending, undefined)
  assert.throws(() => begin(owner, { operation: { ...operation, occurrence: stale } }))
  comment('After the switch')
  const pending = view(owner).operations.pending
  assert.equal(pending.id, id)
  const next = begin(owner, { operation: { ...operation, occurrence: pending.occurrence } })
  assert.equal(next.chat.sharing.taskId, task)
  finish(owner, next)
  assert.equal(view(owner).operations.runs.filter(run => run.operationId === id && run.state === 'completed').length, 2)
})
