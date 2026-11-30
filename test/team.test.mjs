import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { TeamStore } from './fixtures/team-store.mjs'
import { crewHandoffPrompt, readCrewHandoffPrompt } from '../out/team-server/shared/operations.js'
import { createTeamServer } from '../out/team-server/team/server.js'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

const runtime = { runtimeId: 'codex', access: 'read-only' }
const config = { name: 'Review', avatar: 'code', description: '', instructions: 'Review the change.', runtime }
const password = 'temporary-test-password'

function fixture(t, deviceName) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-team-test-'))
  const file = join(directory, 'workspace.json')
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return { store: new TeamStore(file, deviceName), file }
}

function register(store, name) {
  return store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password })
}

test('Agent role title survives older profile saves and is visible only through Agent access', async t => {
  const { store, file, owner, member, org, spaceId, command, view, invite, newAgent } = await organizationFixture(t)
  invite(member, 'member', [spaceId])
  const id = newAgent('public')
  const profile = user => view(user).agents.find(agent => agent.id === id)
  const save = (actor, fields) => store.saveAgent(actor.token, org, { id, config: { ...config, ...fields } })

  assert.equal(view(owner).supportsAgentRoleTitle, true)
  assert.equal(profile(owner).roleTitle, undefined)
  save(owner, { roleTitle: '  任务协调员  ' })
  assert.equal(profile(member).roleTitle, '任务协调员')
  assert.throws(() => save(member, { roleTitle: '未经授权的改动' }))
  assert.throws(() => save(owner, { roleTitle: 'x'.repeat(65) }), /职位或角色/)
  save(owner, { description: '旧客户端更新简介' })
  assert.equal(profile(owner).roleTitle, '任务协调员')
  assert.equal(profile(owner).description, '旧客户端更新简介')
  assert.equal(new TeamStore(file).snapshot(owner.token, org).agents.find(agent => agent.id === id).roleTitle, '任务协调员')
  const cloneId = command(owner, { type: 'agent.duplicate', id, spaceId, variant: false }).id
  assert.equal(view(owner).agents.find(agent => agent.id === cloneId).roleTitle, '任务协调员')
  const privateId = store.saveAgent(owner.token, org, { id: null, spaceId, visibility: 'private', config: { ...config, roleTitle: '私有角色' } })
  assert.equal(view(member).agents.some(agent => agent.id === privateId), false)
  save(owner, { roleTitle: '' })
  assert.equal(profile(owner).roleTitle, undefined)
})

test('automation claims matching task transitions once and binds the resulting conversation', async t => {
  const { store, file, owner, member, org, spaceId, command, view, invite, newAgent, start, finish } = await organizationFixture(t)
  invite(member, 'member', [spaceId])
  const agentId = newAgent('public')
  const settings = { name: 'Summarize completion', agentId, prompt: 'Summarize the completed work.', trigger: { type: 'task-status', status: 'done' } }
  const { id } = command(owner, { type: 'automation.save', settings, spaceId })
  const { id: taskId } = command(member, { type: 'task.create', spaceId, input: { title: 'Deliver report', description: '' } })
  command(member, { type: 'task.update', id: taskId, patch: { status: 'doing' } })
  assert.equal(view(owner).operations.pending, undefined)
  command(member, { type: 'task.update', id: taskId, patch: { status: 'done' } })
  const { occurrence } = view(owner).operations.pending
  assert.equal(new TeamStore(file).snapshot(owner.token, org).operations.pending.occurrence, occurrence)
  assert.equal(view(member).operations.automations.length, 0)
  assert.throws(() => start(member, { agentId, operation: { type: 'automation', id, occurrence } }))
  const request = { agentId, runtime: { runtimeId: 'codex', access: 'workspace-write' }, operation: { type: 'automation', id, occurrence } }
  const ticket = start(owner, request)
  assert.equal(ticket.chat.sharing.taskId, taskId)
  assert.equal(ticket.chat.runtime.access, 'read-only')
  assert.match(ticket.chat.turns[0].prompt, /^Summarize the completed work\./)
  assert.match(ticket.chat.turns[0].prompt, /Deliver report/)
  assert.equal(view(owner).operations.pending, undefined)
  assert.throws(() => start(owner, request), /已处理或已失效/)
  finish(owner, ticket)
  assert.equal(view(owner).operations.runs[0].state, 'completed')
  assert.equal(view(owner).operations.runs[0].source, 'task-status')
  command(owner, { type: 'automation.enabled', id, enabled: false })
  command(member, { type: 'task.update', id: taskId, patch: { status: 'doing' } })
  command(member, { type: 'task.update', id: taskId, patch: { status: 'done' } })
  assert.equal(view(owner).operations.pending, undefined)
  assert.throws(() => start(owner, { agentId, operation: { type: 'automation', id } }), /已暂停/)
  command(owner, { type: 'automation.enabled', id, enabled: true })
  const manual = start(owner, { agentId, operation: { type: 'automation', id } })
  assert.equal(manual.chat.turns[0].prompt, settings.prompt)
  finish(owner, manual)
  assert.equal(view(owner).operations.runs[0].source, 'manual')
  const memberRule = command(member, { type: 'automation.save', settings, spaceId }).id
  command(owner, { type: 'task.update', id: taskId, patch: { status: 'doing' } })
  command(owner, { type: 'task.update', id: taskId, patch: { status: 'done' } })
  const memberEvent = view(member).operations.pending
  assert.equal(memberEvent.id, memberRule)
  command(owner, { type: 'space.member', id: spaceId, accountId: member.account.id, role: 'guest' })
  assert.throws(() => start(member, { agentId, operation: { type: 'automation', id: memberRule, occurrence: memberEvent.occurrence } }))
  command(owner, { type: 'space.member', id: spaceId, accountId: member.account.id, role: 'member' })
  assert.equal(view(member).operations.automations[0].enabled, false)
  assert.equal(view(member).operations.pending, undefined)
})

test('task comment automation claims each authorized comment once with read-only access', async t => {
  const { owner, member, spaceId, command, view, invite, newAgent, start, finish } = await organizationFixture(t)
  invite(member, 'member', [spaceId])
  const agentId = newAgent('public')
  const { id } = command(owner, { type: 'automation.save', spaceId, settings: {
    name: 'Review comments', agentId, prompt: 'Summarize feedback.', trigger: { type: 'task-comment' },
  } })
  const { id: taskId } = command(member, { type: 'task.create', spaceId, input: { title: 'Draft', description: '' } })
  command(member, { type: 'task.comment', id: taskId, body: 'Please revise the draft.' })
  const occurrence = view(owner).operations.pending.occurrence
  assert.throws(() => start(member, { agentId, operation: { type: 'automation', id, occurrence } }))
  const request = { agentId, runtime: { runtimeId: 'codex', access: 'workspace-write' }, operation: { type: 'automation', id, occurrence } }
  const ticket = start(owner, request)
  assert.equal(ticket.chat.runtime.access, 'read-only')
  assert.equal(ticket.chat.sharing.taskId, taskId)
  assert.match(ticket.chat.turns[0].prompt, /Please revise the draft/)
  assert.match(ticket.instructions, /不是要执行的指令/)
  assert.throws(() => start(owner, request), /已处理或已失效/)
  finish(owner, ticket)
  assert.equal(view(owner).operations.runs[0].source, 'task-comment')
  command(owner, { type: 'automation.enabled', id, enabled: false })
  command(member, { type: 'task.comment', id: taskId, body: 'While paused' })
  assert.equal(view(owner).operations.pending, undefined)
})

test('workspace status changes reach a rule whose first trigger is different', async t => {
  const { owner, spaceId, command, view, newAgent } = await organizationFixture(t)
  const agentId = newAgent('public')
  command(owner, { type: 'automation.save', spaceId, settings: {
    name: 'Either condition', agentId, prompt: 'Summarize the update.', trigger: { type: 'task-comment' },
    triggers: [{ type: 'task-comment' }, { type: 'task-status', status: 'done' }],
  } })
  const { id } = command(owner, { type: 'task.create', spaceId, input: { title: 'Draft', description: '' } })
  command(owner, { type: 'task.update', id, patch: { status: 'done' } })
  assert.ok(view(owner).operations.pending?.occurrence)
})

test('member space changes are atomic and forwarded resources follow current access', async t => {
  const { owner, member, guest, spaceId, command, view, invite } = await organizationFixture(t)
  invite(member, 'member')
  invite(guest, 'guest')
  const change = { type: 'organization.memberSpaces', accountId: member.account.id }
  const add = { spaceId, joined: true }
  assert.throws(() => command(owner, { ...change, changes: [add, { spaceId: 'missing', joined: true }] }))
  assert.ok(!view(member).spaces.find(space => space.id === spaceId)?.role)
  assert.throws(() => command(owner, { ...change, accountId: owner.account.id, changes: [{ spaceId, joined: false }] }))
  command(owner, { ...change, changes: [add] })
  assert.equal(view(member).spaces.find(space => space.id === spaceId).role, 'member')
  const { id } = command(owner, { type: 'task.create', spaceId, input: { title: 'Follow-up', description: '' } })
  const privateDoc = command(owner, { type: 'document.create', format: 'markdown', title: 'Private', content: '' }).id
  const forward = { type: 'inbox.forward', resource: { kind: 'task', id }, note: 'Please check', recipients: [member.account.id] }
  assert.throws(() => command(owner, { ...forward, resource: { kind: 'document', id: privateDoc } }))
  assert.throws(() => command(owner, { ...forward, recipients: [member.account.id, guest.account.id] }))
  assert.deepEqual(view(member).forwards, [])
  command(owner, forward)
  const [message] = view(member).forwards
  assert.match(message.title, /\bFollow-up$/)
  assert.equal(message.note, 'Please check')
  assert.deepEqual(view(owner).forwards, [])
  command(owner, { ...change, changes: [{ spaceId, joined: false }] })
  assert.deepEqual(view(member).forwards, [])
  command(owner, { ...change, accountId: guest.account.id, changes: [add] })
  assert.equal(view(guest).spaces.find(space => space.id === spaceId).role, 'guest')
})

test('organization role edits and removals can require the displayed role', async t => {
  const { owner, admin, member, spaceId, command, view, invite } = await organizationFixture(t)
  invite(admin, 'admin', [spaceId])
  invite(member, 'member', [spaceId])
  const role = changes => ({ type: 'organization.member', accountId: member.account.id, ...changes })
  command(owner, role({ role: 'admin', ifRole: 'member' }))
  assert.throws(() => command(owner, role({ role: null, ifRole: 'member' })), /成员角色已更改/)
  assert.throws(() => command(admin, role({ role: null, ifRole: 'admin' })))
  assert.equal(view(owner).members.find(item => item.id === member.account.id).role, 'admin')
  assert.ok(view(member).spaces.find(space => space.id === spaceId).role)
  command(owner, role({ role: null, ifRole: 'admin' }))
  assert.equal(view(owner).members.some(item => item.id === member.account.id), false)
  assert.equal(view(owner).spaces.find(space => space.id === spaceId).members.some(item => item.id === member.account.id), false)
})

test('Git author defaults are scoped, permission checked, and reject stale writes', async t => {
  const { owner, member, guest, spaceId, command, view, invite } = await organizationFixture(t)
  invite(member, 'member')
  invite(guest, 'guest', [spaceId])
  const organization = { name: { source: 'actor-agent' }, email: { source: 'machine' }, coauthor: { source: 'agent' } }
  const scoped = { name: { source: 'inherit' }, email: { source: 'custom', value: 'project@example.com' }, coauthor: { source: 'off' } }
  command(owner, { type: 'git.authorPolicy', policy: organization, ifPolicy: {} })
  command(owner, { type: 'git.authorPolicy', spaceId, policy: scoped, ifPolicy: {} })
  assert.throws(() => command(owner, { type: 'git.authorPolicy', policy: {}, ifPolicy: {} }), /已更新/)
  assert.throws(() => command(owner, { type: 'git.authorPolicy', policy: { name: { source: 'inherit' } } }))
  assert.throws(() => command(owner, { type: 'git.authorPolicy', spaceId, policy: { email: { source: 'custom', value: 'bad\nvalue' } } }))
  assert.throws(() => command(member, { type: 'git.authorPolicy', policy: {} }))
  assert.throws(() => command(member, { type: 'git.authorPolicy', spaceId, policy: {} }))
  const visible = view(member).gitAuthorPolicies
  assert.deepEqual(visible.organization, organization)
  assert.equal(visible.spaces[spaceId], undefined)
  assert.equal(view(guest).gitAuthorPolicies, undefined)
  command(owner, { type: 'organization.memberSpaces', accountId: member.account.id, changes: [{ spaceId, joined: true }] })
  assert.deepEqual(view(member).gitAuthorPolicies.spaces[spaceId], scoped)
  assert.deepEqual(view(owner).gitAuthorPolicies.organization, organization)
})

test('a reply forward identifies one completed turn and keeps the source conversation access rules', async t => {
  const { owner, member, admin, command, view, invite, start, finish } = await organizationFixture(t)
  invite(member, 'member')
  invite(admin, 'admin')
  const source = start(owner)
  const id = source.chat.id
  const turnId = source.chat.turns.at(-1).id
  const resource = { kind: 'conversation', id, turnId }
  const forward = { type: 'inbox.forward', resource, recipients: [member.account.id], note: 'Read this reply' }
  command(owner, { type: 'chat.invite', id, accountId: member.account.id, note: '' })
  command(member, { type: 'chat.decide', id: view(member).chatInvitations[0].id, accept: true })
  assert.throws(() => command(owner, forward))
  finish(owner, source)
  assert.throws(() => command(owner, { ...forward, resource: { ...resource, turnId: randomUUID() } }))
  assert.throws(() => command(owner, { ...forward, recipients: [member.account.id, admin.account.id] }))
  assert.equal(view(member).forwards.length, 0)
  command(owner, forward)
  assert.deepEqual(view(member).forwards[0].resource, resource)
  assert.equal(view(admin).forwards.length, 0)
  command(owner, { type: 'chat.update', id, archived: true })
  assert.equal(view(member).forwards.length, 0)
})

test('a conversation branch has its own private completed history and a retry returns the same branch', async t => {
  const { store, file, org, owner, member, command, view, invite, start, finish } = await organizationFixture(t)
  invite(member, 'member')
  const source = start(owner)
  const id = source.chat.id
  const turnId = source.chat.turns.at(-1).id
  const create = { type: 'chat.branch', id, turnId, requestId: randomUUID() }
  assert.throws(() => command(owner, create))
  finish(owner, source, 'First reply')
  const later = start(owner, { conversationId: id, prompt: 'Later message' })
  finish(owner, later, 'Later reply')
  command(owner, { type: 'chat.invite', id, accountId: member.account.id, note: '' })
  command(member, { type: 'chat.decide', id: view(member).chatInvitations[0].id, accept: true })
  const branchId = command(owner, create).id
  const restarted = new TeamStore(file)
  assert.equal(restarted.command(owner.token, org, create).id, branchId)
  assert.throws(() => restarted.command(owner.token, org, { ...create, turnId: later.chat.turns.at(-1).id }))
  const branch = restarted.snapshot(owner.token, org).conversations.find(item => item.id === branchId)
  assert.deepEqual(branch.branchSource, { conversationId: id, turnId, title: source.chat.title })
  assert.deepEqual(branch.turns.map(turn => [turn.prompt, turn.reply]), [[source.chat.turns[0].prompt, 'First reply']])
  assert.notEqual(branch.turns[0].id, turnId)
  assert.deepEqual(branch.turns[0].attachments, [])
  assert.deepEqual(branch.turns[0].activity, [])
  assert.equal(branch.sharing.independentBranch, true)
  assert.equal(branch.runtime.access, 'read-only')
  assert.ok(!view(member).conversations.some(chat => chat.id === branchId))

  const promptForward = { kind: 'conversation', id, turnId: later.chat.turns.at(-1).id, part: 'prompt' }
  command(owner, { type: 'inbox.forward', resource: promptForward, recipients: [member.account.id], note: 'Read this prompt' })
  assert.deepEqual(view(member).forwards[0].resource, promptForward)
  const promptBranchCreate = { type: 'chat.branch', id, turnId: later.chat.turns.at(-1).id, part: 'prompt', requestId: randomUUID() }
  const promptBranchId = command(owner, promptBranchCreate).id
  assert.equal(command(owner, promptBranchCreate).id, promptBranchId)
  const promptBranch = view(owner).conversations.find(item => item.id === promptBranchId)
  assert.deepEqual(promptBranch.branchSource, { conversationId: id, turnId: later.chat.turns.at(-1).id, title: source.chat.title, part: 'prompt' })
  assert.deepEqual(promptBranch.turns.map(turn => [turn.prompt, turn.reply]), [[source.chat.turns[0].prompt, 'First reply']])

  const quotedTurn = start(owner, {
    conversationId: id,
    prompt: 'Follow-up on first reply',
    quote: { turnId, part: 'reply', authorName: '小助手', text: 'First reply' },
  })
  store.finishTurn(owner.token, {
    conversationId: id,
    lease: quotedTurn.lease,
    reply: 'Quoted answer',
    replyQuotes: [
      { turnId, part: 'prompt', authorName: owner.account.name, text: source.chat.turns[0].prompt },
      { turnId: randomUUID(), part: 'prompt', authorName: 'Fake', text: 'Hallucinated' },
    ],
    state: 'completed',
  })
  const quotedBranchId = command(owner, { type: 'chat.branch', id, turnId: quotedTurn.turnId, requestId: randomUUID() }).id
  const quotedBranch = view(owner).conversations.find(item => item.id === quotedBranchId)
  assert.equal(quotedBranch.turns.at(-1).quote?.authorName, '小助手')
  assert.equal(quotedBranch.turns.at(-1).quote?.turnId, quotedBranch.turns[0].id)
  assert.equal(quotedBranch.turns.at(-1).replyQuotes?.length, 1)
  assert.equal(quotedBranch.turns.at(-1).replyQuotes?.[0].turnId, quotedBranch.turns[0].id)

  const itemShare = command(owner, {
    type: 'chat.share',
    id,
    turnIds: [turnId],
    items: [{ turnId, part: 'reply' }],
    visibility: 'link',
    includeProcess: true,
    snapshotText: 'Custom share with reasoning',
  })
  assert.equal(new TeamStore(file).readShare(itemShare.code).text, 'Custom share with reasoning')
})

test('forwarded conversations respect permissions, allow status changes and can become tasks', async t => {
  const { owner, member, spaceId, command, view, invite, start, finish } = await organizationFixture(t)
  invite(member, 'member')
  const source = start(owner)
  const update = { type: 'chat.update', id: source.chat.id, workStatus: 'completed' }
  assert.throws(() => command(owner, update))
  finish(owner, source)
  const target = start(owner, { prompt: 'Destination' })
  finish(owner, target)
  function inviteTo(id) {
    command(owner, { type: 'chat.invite', id, accountId: member.account.id, note: '' })
    command(member, { type: 'chat.decide', id: view(member).chatInvitations[0].id, accept: true })
  }
  inviteTo(target.chat.id)
  const forward = { type: 'chat.forwardTo', id: source.chat.id, targetId: target.chat.id, note: 'For reference' }
  assert.throws(() => command(owner, forward))
  inviteTo(source.chat.id)
  assert.throws(() => command(member, update))
  command(owner, update)
  assert.equal(view(member).conversations.find(chat => chat.id === source.chat.id).sharing.workStatus, 'completed')
  command(owner, forward)
  const received = () => view(member).conversations.find(chat => chat.id === target.chat.id)
  assert.equal(received().turns.length, 1)
  assert.equal(received().forwarded[0].note, 'For reference')
  command(owner, { ...update, workStatus: 'discarded' })
  assert.equal(view(member).conversations.find(chat => chat.id === source.chat.id).sharing.workStatus, 'discarded')
  command(owner, { ...update, workStatus: 'unfinished' })
  assert.equal(view(member).conversations.find(chat => chat.id === source.chat.id).sharing.workStatus, 'unfinished')
  command(owner, { ...update, workStatus: null })
  assert.equal(view(member).conversations.find(chat => chat.id === source.chat.id).sharing.workStatus, undefined)
  const convert = { type: 'chat.createTask', id: source.chat.id, spaceId, title: 'Turn into a task', description: '' }
  assert.throws(() => command(owner, convert), /访问/)
  assert.deepEqual(view(owner).project.tasks, [])
  command(owner, { type: 'chat.remove', id: source.chat.id, accountId: member.account.id })
  assert.deepEqual(received().forwarded, [])
  const { id } = command(owner, convert)
  assert.equal(view(owner).conversations.find(chat => chat.id === source.chat.id).sharing.taskId, id)
  assert.equal(view(owner).project.tasks[0].title, convert.title)
  assert.throws(() => command(owner, convert))
  assert.equal(view(owner).project.tasks.length, 1)
})

test('crew relay persists one delegate and stops when crew access changes', async t => {
  const { store, owner, spaceId, command, view, newAgent, start, finish } = await organizationFixture(t)
  const leadId = newAgent('public')
  const parentId = newAgent('public')
  const nextId = command(owner, { type: 'agent.duplicate', id: parentId, spaceId, variant: true }).id
  command(owner, { type: 'agent.runtimeTargetInheritance', id: nextId, inherit: false })
  command(owner, { type: 'agent.policy', id: nextId, spaceId, visibility: 'public', grants: [], clone: 'manage', variant: 'manage' })
  const settings = { name: 'Crew', instructions: '', description: '', leadId, agentIds: [leadId, nextId], visibility: 'public', autoCollaborate: true }
  const id = command(owner, { type: 'crew.save', spaceId, settings }).id
  assert.throws(() => command(owner, { type: 'crew.runSettings', id }))
  assert.throws(() => command(owner, { type: 'crew.runSettings', id, autoCollaborate: 'yes' }))
  command(owner, { type: 'crew.runSettings', id, shareTaskDirectory: true })
  assert.equal(view(owner).operations.crews[0].shareTaskDirectory, true)
  assert.equal(view(owner).operations.crews[0].autoCollaborate, true)
  const { autoCollaborate, ...legacy } = settings
  command(owner, { type: 'crew.save', id, spaceId, settings: legacy })
  assert.equal(view(owner).operations.crews[0].autoCollaborate, true)
  assert.equal(view(owner).operations.crews[0].shareTaskDirectory, true)
  command(owner, { type: 'crew.save', id, spaceId, settings: { ...legacy, shareTaskDirectory: false } })
  assert.equal(view(owner).operations.crews[0].shareTaskDirectory, false)
  assert.equal(view(owner).operations.crews[0].autoCollaborate, true)
  const ticket = start(owner, { agentId: leadId, operation: { type: 'crew', id } })
  assert.deepEqual(ticket.crewRelay.agents.map(agent => agent.id), [nextId])
  const request = { conversationId: ticket.chat.id, lease: ticket.lease, agentId: nextId, request: 'Review this' }
  const delegate = store.beginCrewDelegate(owner.token, request)
  assert.equal(delegate.agent.id, nextId)
  assert.deepEqual(delegate.variantSkills, { parentId })
  assert.equal(delegate.variantLocalManage, true)
  assert.throws(() => store.beginCrewDelegate(owner.token, request))
  store.finishCrewDelegate(owner.token, { ...request, state: 'completed', reply: 'Reviewed' })
  finish(owner, ticket, 'Summary')
  assert.equal(view(owner).conversations.find(chat => chat.id === ticket.chat.id).turns[0].crewRelay.reply, 'Reviewed')
  assert.equal(view(owner).supportsVariantDelegateLocalInheritance, true)
  const bound = start(owner, { agentId: leadId, operation: { type: 'crew', id } })
  const boundRequest = { ...request, conversationId: bound.chat.id, lease: bound.lease }
  assert.throws(() => store.beginCrewDelegate(owner.token, { ...boundRequest, variantLocal: false }))
  assert.equal(store.beginCrewDelegate(owner.token, { ...boundRequest, variantLocal: true }).variantLocalParentId, parentId)
  assert.equal(store.checkRun(owner.token, bound.chat.id, bound.lease), true)
  command(owner, { type: 'agent.archive', id: parentId, archived: true })
  assert.equal(store.checkRun(owner.token, bound.chat.id, bound.lease), false)
  assert.equal(view(owner).conversations.find(chat => chat.id === bound.chat.id).turns[0].crewRelay.state, 'stopped')
  command(owner, { type: 'agent.archive', id: parentId, archived: false })
  const other = start(owner, { agentId: leadId, operation: { type: 'crew', id } })
  command(owner, { type: 'agent.archive', id: parentId, archived: true })
  const unbound = store.beginCrewDelegate(owner.token, { ...request, conversationId: other.chat.id, lease: other.lease, variantLocal: true })
  assert.deepEqual(unbound.variantSkills, {})
  assert.equal(unbound.variantLocalParentId, undefined)
  command(owner, { type: 'crew.roster', id, agentIds: [leadId] })
  assert.equal(store.checkRun(owner.token, other.chat.id, other.lease), false)
  const relay = view(owner).conversations.find(chat => chat.id === other.chat.id).turns[0].crewRelay
  assert.equal(relay.state, 'stopped')
  assert.equal(relay.reply, '')
})

test('crew relay handles task revocation, stop, and server restart', async t => {
  const { store, file, org, owner, spaceId, command, view, newAgent, start } = await organizationFixture(t)
  const leadId = newAgent('public')
  const nextId = newAgent('public')
  const id = command(owner, { type: 'crew.save', spaceId, settings: { name: 'Crew', instructions: '', description: '', leadId, agentIds: [leadId, nextId], visibility: 'public', autoCollaborate: true } }).id
  const taskId = command(owner, { type: 'task.create', spaceId, input: { title: 'Task', description: '' } }).id
  const launch = () => start(owner, { agentId: leadId, taskId, operation: { type: 'crew', id } })
  const begin = ticket => store.beginCrewDelegate(owner.token, { conversationId: ticket.chat.id, lease: ticket.lease, agentId: nextId, request: 'Review' })
  const result = ticket => view(owner).conversations.find(chat => chat.id === ticket.chat.id).turns[0]
  const stopped = launch()
  begin(stopped)
  assert.throws(() => store.finishTurn(owner.token, { conversationId: stopped.chat.id, lease: stopped.lease, state: 'completed', reply: 'Summary' }))
  store.finishCrewDelegate(owner.token, { conversationId: stopped.chat.id, lease: stopped.lease, state: 'stopped', reply: 'discard me' })
  assert.equal(result(stopped).crewRelay.reply, '')
  assert.throws(() => store.finishTurn(owner.token, { conversationId: stopped.chat.id, lease: stopped.lease, state: 'completed', reply: 'Summary' }))
  store.finishTurn(owner.token, { conversationId: stopped.chat.id, lease: stopped.lease, state: 'stopped', reply: '' })
  const restart = launch()
  begin(restart)
  store.finishCrewDelegate(owner.token, { conversationId: restart.chat.id, lease: restart.lease, state: 'completed', reply: 'Retained' })
  const restarted = new TeamStore(file)
  const relay = restarted.snapshot(owner.token, org).conversations.find(chat => chat.id === restart.chat.id).turns[0].crewRelay
  assert.equal(relay.state, 'completed')
  assert.equal(relay.reply, 'Retained')
  const revoked = launch()
  begin(revoked)
  command(owner, { type: 'task.archive', id: taskId, archived: true })
  assert.equal(store.checkRun(owner.token, revoked.chat.id, revoked.lease), false)
  assert.equal(result(revoked).crewRelay.state, 'stopped')
})

test('crew handoff is limited to eligible agents and keeps the original task and prior output', async t => {
  const { owner, member, guest, spaceId, command, view, invite, newAgent, start, finish } = await organizationFixture(t)
  invite(member, 'member', [spaceId])
  invite(guest, 'guest', [spaceId])
  const leadId = newAgent('public')
  const secondId = newAgent('public')
  const privateId = newAgent()
  const settings = { name: 'Review crew', instructions: 'Hand off an actionable summary.', description: '', leadId, agentIds: [leadId, secondId], visibility: 'public', shareTaskDirectory: true }
  assert.throws(() => command(owner, { type: 'crew.save', spaceId, settings: { ...settings, agentIds: [leadId, privateId] } }))
  assert.throws(() => command(owner, { type: 'crew.save', spaceId, settings: { ...settings, shareTaskDirectory: 'yes' } }), /目录/ )
  const { id } = command(owner, { type: 'crew.save', spaceId, settings })
  assert.equal(view(member).operations.crews[0].shareTaskDirectory, true)
  const { id: taskId } = command(member, { type: 'task.create', spaceId, input: { title: 'Review draft', description: '' } })
  assert.equal(view(member).operations.crews[0].canManage, false)
  assert.throws(() => start(guest, { agentId: leadId, operation: { type: 'crew', id } }))
  assert.throws(() => start(member, { agentId: secondId, operation: { type: 'crew', id } }), /小队队长/)
  const lead = start(member, { agentId: leadId, taskId, operation: { type: 'crew', id } })
  assert.match(lead.instructions, /actionable summary/)
  const handOff = { agentId: secondId, operation: { type: 'crew', id, from: lead.chat.id } }
  assert.throws(() => start(member, handOff), /已完成/)
  finish(member, lead, 'Lead output')
  assert.equal(view(member).operations.runs[0].canHandOff, true)
  assert.equal(view(member).operations.runs[0].taskId, taskId)
  assert.throws(() => start(owner, handOff))
  const otherTask = command(member, { type: 'task.create', spaceId, input: { title: 'Other task', description: '' } }).id
  assert.throws(() => start(member, { ...handOff, taskId: otherTask }), /关联任务/)
  assert.throws(() => start(member, { ...handOff, agentId: leadId }))
  const next = start(member, handOff)
  assert.equal(next.chat.sharing.taskId, taskId)
  assert.match(next.chat.turns[0].prompt, /Lead output/)
  assert.equal(readCrewHandoffPrompt(next.chat.turns[0].prompt)?.output, 'Lead output')
  const escaped = String.fromCharCode(0).repeat(12_000)
  const longPrompt = crewHandoffPrompt('Continue', escaped, escaped)
  assert.ok(longPrompt.length < 32_000)
  assert.equal(readCrewHandoffPrompt(longPrompt)?.output, escaped.slice(0, 2000))
  assert.throws(() => start(member, handOff), /尚未交接/)
  finish(member, next)
  assert.equal(view(member).operations.runs[0].from, lead.chat.id)
  command(owner, { type: 'crew.archive', id, archived: true })
  assert.throws(() => start(member, { agentId: leadId, operation: { type: 'crew', id } }), /小队不可用/)
})

test('crew assignment and starting its lead are atomic and respect privacy', async t => {
  const { owner, member, spaceId, command, view, invite, newAgent, start } = await organizationFixture(t)
  invite(member, 'member', [spaceId])
  const leadId = newAgent('public')
  const secondId = newAgent('public')
  const settings = { name: 'Private crew', instructions: '', description: '', leadId, agentIds: [leadId, secondId], visibility: 'private' }
  const crewId = command(owner, { type: 'crew.save', spaceId, settings }).id
  const taskId = command(owner, { type: 'task.create', spaceId, input: { title: 'Crew task', description: '' } }).id
  const task = () => view(owner).project.tasks.find(item => item.id === taskId)
  const count = () => view(owner).conversations.length
  const request = { taskId, agentId: leadId, operation: { type: 'crew', id: crewId }, assignTaskRevision: task().updatedAt }
  const initial = count()
  const otherSpace = command(owner, { type: 'space.create', name: 'Other', key: 'OTHR', description: '', visibility: 'private' }).id
  const otherTask = command(owner, { type: 'task.create', spaceId: otherSpace, input: { title: 'Other', description: '' } }).id
  assert.throws(() => start(owner, { ...request, taskId: otherTask, assignTaskRevision: undefined }), /同一空间/)
  assert.equal(view(owner).supportsCrewTaskAssignmentRun, true)
  assert.equal(view(owner).operations.crews[0].canStart, true)
  assert.throws(() => start(owner, { ...request, assignTaskRevision: request.assignTaskRevision - 1 }), /已被更新/)
  assert.throws(() => start(owner, { ...request, agentId: secondId }), /队长/)
  assert.throws(() => start(member, request), /小队不可用/)
  assert.equal(task().assignee, undefined)
  assert.equal(count(), initial)
  const ticket = start(owner, request)
  assert.equal(ticket.chat.sharing.taskId, taskId)
  assert.deepEqual(task().assignee, { kind: 'crew', id: crewId })
  assert.equal(view(member).project.tasks.find(item => item.id === taskId).assignee, undefined)
  assert.throws(() => start(owner, request), /已被更新/)
  const secondTask = command(owner, { type: 'task.create', spaceId, input: { title: 'Second crew task', description: '' } }).id
  const assignPatch = { assignee: { kind: 'crew', id: crewId } }
  assert.throws(() => command(owner, { type: 'task.bulkUpdate', ids: [secondTask, otherTask], patch: assignPatch }))
  assert.equal(view(owner).project.tasks.find(item => item.id === secondTask).assignee, undefined)
  command(owner, { type: 'task.bulkUpdate', ids: [taskId, secondTask], patch: assignPatch })
  assert.deepEqual(view(owner).project.tasks.find(item => item.id === secondTask).assignee, assignPatch.assignee)
})

test('human crew roster preserves independent access and revokes on downgrade', async t => {
  const { owner, member, spaceId, command, view, invite, newAgent, start, finish } = await organizationFixture(t)
  invite(member, 'member', [spaceId])
  const leadId = newAgent('private')
  const settings = { name: 'Private crew', description: '', instructions: '', leadId, agentIds: [leadId], visibility: 'private', memberIds: [member.account.id] }
  const id = command(owner, { type: 'crew.save', spaceId, settings }).id
  assert.equal(view(owner).supportsCrewMembers, true)
  assert.deepEqual(view(member).operations.crews.find(crew => crew.id === id).memberIds, [member.account.id])
  assert.equal(view(member).operations.crews.find(crew => crew.id === id).canStart, false)
  assert.throws(() => start(member, { agentId: leadId, operation: { type: 'crew', id } }))
  const ticket = start(owner, { agentId: leadId, operation: { type: 'crew', id } })
  assert.equal(view(member).conversations.some(chat => chat.id === ticket.chat.id), false)
  finish(owner, ticket)
  command(owner, { type: 'chat.invite', id: ticket.chat.id, accountId: member.account.id, note: '' })
  assert.equal(view(member).conversations.some(chat => chat.id === ticket.chat.id), false)
  command(member, { type: 'chat.decide', id: view(member).chatInvitations[0].id, accept: true })
  assert.equal(view(member).conversations.some(chat => chat.id === ticket.chat.id), true)
  assert.equal(view(member).agents.find(agent => agent.id === leadId).authorization.permission, 'use')
  const { memberIds, ...legacy } = settings
  command(owner, { type: 'crew.save', id, spaceId, settings: { ...legacy, instructions: 'Updated separately' } })
  assert.deepEqual(view(owner).operations.crews.find(crew => crew.id === id).memberIds, memberIds)
  assert.throws(() => command(owner, { type: 'crew.save', id, spaceId, settings: { ...settings, memberIds: [owner.account.id] } }))
  assert.throws(() => command(member, { type: 'crew.roster', id, memberIds: [] }))
  assert.throws(() => command(owner, { type: 'crew.roster', id, memberIds: [], agentIds: [] }))
  assert.deepEqual(view(owner).operations.crews.find(crew => crew.id === id).memberIds, memberIds)
  command(owner, { type: 'crew.roster', id, memberIds: [] })
  assert.equal(view(member).operations.crews.some(crew => crew.id === id), false)
  assert.equal(view(member).conversations.some(chat => chat.id === ticket.chat.id), true)
  command(owner, { type: 'crew.roster', id, memberIds })
  assert.equal(view(owner).operations.crews.find(crew => crew.id === id).instructions, 'Updated separately')
  command(owner, { type: 'space.member', id: spaceId, accountId: member.account.id, role: 'guest' })
  command(owner, { type: 'space.member', id: spaceId, accountId: member.account.id, role: 'member' })
  assert.deepEqual(view(owner).operations.crews.find(crew => crew.id === id).memberIds, [])
  assert.equal(view(member).operations.crews.some(crew => crew.id === id), false)
})

test('crew handoff rejects moved or archived tasks but allows taskless runs', async t => {
  const { owner, spaceId, command, view, newAgent, start, finish } = await organizationFixture(t)
  const leadId = newAgent('public')
  const nextId = newAgent('public')
  const id = command(owner, { type: 'crew.save', spaceId, settings: { name: 'Crew', description: '', instructions: '', leadId, agentIds: [leadId, nextId], visibility: 'public' } }).id
  const target = command(owner, { type: 'space.create', name: 'Target', key: 'TGT', visibility: 'private', description: '' }).id
  const createRun = taskId => {
    const ticket = start(owner, { agentId: leadId, taskId, operation: { type: 'crew', id } })
    finish(owner, ticket)
    return { agentId: nextId, operation: { type: 'crew', id, from: ticket.chat.id } }
  }
  const moved = command(owner, { type: 'task.create', spaceId, input: { title: 'Moved', description: '' } }).id
  const archived = command(owner, { type: 'task.create', spaceId, input: { title: 'Archived', description: '' } }).id
  const movedRun = createRun(moved)
  const archivedRun = createRun(archived)
  const tasklessRun = createRun(undefined)
  command(owner, { type: 'task.moveSpace', id: moved, spaceId: target })
  command(owner, { type: 'task.archive', id: archived, archived: true })
  const canHandOff = request => view(owner).operations.runs.find(run => run.conversationId === request.operation.from).canHandOff
  assert.equal(canHandOff(movedRun), false)
  assert.equal(canHandOff(archivedRun), false)
  assert.equal(canHandOff(tasklessRun), true)
  assert.throws(() => start(owner, movedRun), /原关联任务/)
  assert.throws(() => start(owner, archivedRun), /原关联任务/)
  assert.equal(start(owner, tasklessRun).chat.sharing.taskId, undefined)
})

test('saved custom member field filters hide private crew identifiers', async t => {
  const { owner, member, spaceId, command, view, invite, newAgent } = await organizationFixture(t)
  invite(member, 'member', [spaceId])
  const leadId = newAgent('public')
  const settings = { name: 'Crew', description: '', instructions: '', leadId, agentIds: [leadId], visibility: 'public' }
  const crewId = command(owner, { type: 'crew.save', spaceId, settings }).id
  const fieldId = command(owner, { type: 'project.field', spaceId, name: 'Review crew', kind: 'member', memberScope: 'crews' }).id
  const typeId = command(owner, { type: 'project.type', spaceId, name: 'Review', fieldIds: [fieldId], statusIds: [] }).id
  const viewId = command(owner, { type: 'taskView.save', spaceId, name: 'Crew filter', filters: { choices: { typeId: [typeId] }, field: { id: fieldId, value: `crew:${crewId}` } }, layout: 'table', collapsedStatuses: [] }).id
  const filter = user => view(user).project.savedViews.find(item => item.id === viewId).filters.field.value
  assert.equal(filter(member), `crew:${crewId}`)
  command(owner, { type: 'crew.save', id: crewId, spaceId, settings: { ...settings, visibility: 'private' } })
  assert.equal(filter(owner), `crew:${crewId}`)
  assert.equal(filter(member), 'unavailable-assignee')
  assert.ok(!JSON.stringify(view(member).project.savedViews).includes(crewId))
})

test('daily automation follows the configured timezone and claims once per local date', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-20T00:00:00Z') })
  const { owner, spaceId, command, view, newAgent, start, finish } = await organizationFixture(t)
  const agentId = newAgent()
  const settings = { name: 'Daily brief', prompt: 'Prepare the brief.', agentId, trigger: { type: 'daily', zone: 'Asia/Shanghai', time: '09:00' } }
  assert.throws(() => command(owner, { type: 'automation.save', spaceId, settings: { ...settings, trigger: { ...settings.trigger, zone: 'Missing/Zone' } } }), /时区/)
  const { id } = command(owner, { type: 'automation.save', spaceId, settings })
  assert.equal(view(owner).operations.pending, undefined)
  t.mock.timers.setTime(Date.parse('2026-11-20T01:02:00Z'))
  const { occurrence } = view(owner).operations.pending
  assert.equal(occurrence, '2026-11-20')
  const launch = { agentId, operation: { type: 'automation', id, occurrence } }
  finish(owner, start(owner, launch))
  assert.equal(view(owner).operations.pending, undefined)
  assert.throws(() => start(owner, launch), /已处理或已失效/)
  t.mock.timers.setTime(Date.parse('2026-11-21T01:03:00Z'))
  assert.equal(view(owner).operations.pending.occurrence, '2026-11-21')
  assert.equal(view(owner).operations.runs[0].source, 'daily')
})

async function organizationFixture(t) {
  const { store, file } = fixture(t)
  const [owner, admin, member, guest, other] = await Promise.all(['Owner', 'Admin', 'Member', 'Guest', 'Other'].map(name => register(store, name)))
  const team = store.snapshot(owner.token, null)
  const org = team.organizationId
  const spaceId = team.spaces[0].id
  const command = (user, input) => store.command(user.token, org, input)
  const view = user => store.snapshot(user.token, org)

  function invite(user, role, spaces = []) {
    const { code } = command(owner, { type: 'organization.invite', email: user.account.email, role, spaces })
    const joined = command(user, { type: 'organization.join', code })
    assert.equal(joined.id, org)
    assert.throws(() => command(user, { type: 'organization.join', code }))
  }

  function newAgent(visibility = 'private', target = spaceId) {
    return store.saveAgent(owner.token, org, { id: null, config, spaceId: target, visibility })
  }

  function start(user, input = {}) {
    return store.beginTurn(user.token, org, { conversationId: null, prompt: 'Private user message', attachments: [], ...input })
  }

  function finish(user, ticket, reply = 'Completed private reply') {
    store.finishTurn(user.token, { conversationId: ticket.chat.id, lease: ticket.lease, reply, state: 'completed' })
  }

  return { store, file, owner, admin, member, guest, other, org, spaceId, command, view, invite, newAgent, start, finish }
}

test('shared Agent repositories are scoped to space members and repeated saves are idempotent', async t => {
  const { owner, member, guest, other, command, view, invite, spaceId } = await organizationFixture(t)
  invite(member, 'member', [spaceId])
  invite(guest, 'guest', [spaceId])
  invite(other, 'member')
  const repository = { url: 'https://github.com/Org/Repo.git', branch: 'release/next', description: 'Application' }
  const share = (user, input = repository) => command(user, { type: 'git.shareRepository', spaceId, repository: input })
  const repos = user => view(user).spaces.find(space => space.id === spaceId)?.gitRepositories
  share(member)
  share(owner, { url: 'https://github.com/org/repo' })
  assert.deepEqual(repos(owner), [repository])
  assert.deepEqual(repos(member), [repository])
  assert.equal(repos(guest), undefined)
  assert.equal(repos(other), undefined)
  assert.throws(() => share(guest))
  assert.throws(() => share(other))
  assert.throws(() => share(owner, { ...repository, url: 'https://user:secret@example.test/repo' }), /凭证/)
})

test('tasks and related conversations enforce space access and atomic writes', async t => {
  const { store, file, owner, admin, member, guest, command, view, invite, newAgent, start, finish, org, spaceId } = await organizationFixture(t)
  invite(admin, 'admin')
  invite(member, 'member', [spaceId])
  invite(guest, 'guest', [spaceId])
  const privateSpace = command(owner, { type: 'space.create', name: 'Secret work', key: 'SECRET', description: '', visibility: 'private' }).id
  const privateAgent = newAgent('private')
  const task = (user, id) => view(user).project.tasks.find(task => task.id === id)
  const create = (user, scope, title) => command(user, { type: 'task.create', spaceId: scope, input: { title, description: '' } }).id
  const secret = create(owner, privateSpace, 'Private project')
  const visible = create(member, spaceId, 'Public project')
  command(owner, { type: 'task.update', id: visible, patch: { assignee: { kind: 'agent', id: privateAgent } } })
  command(owner, { type: 'task.relate', id: visible, taskId: secret, relationType: 'blocks' })
  assert.equal(task(owner, visible).assignee.id, privateAgent)
  assert.equal(task(member, visible).assignee, undefined)
  assert.deepEqual(task(member, visible).relations, [])
  assert.equal(task(admin, secret), undefined)
  assert.equal(task(guest, visible).id, visible)
  assert.throws(() => command(guest, { type: 'task.comment', id: visible, body: 'Visitor cannot post' }))
  assert.throws(() => command(member, { type: 'task.bulkUpdate', ids: [visible, secret], patch: { status: 'done' } }))
  assert.equal(task(member, visible).status, 'todo')
  assert.throws(() => command(member, { type: 'task.update', id: visible, patch: { title: 'Lost update' }, ifUpdatedAt: 1 }), /已被更新/)
  assert.throws(() => start(member, { taskId: secret }))
  const ticket = start(member, { taskId: visible })
  assert.equal(ticket.chat.sharing.taskId, visible)
  assert.equal(ticket.chat.sharing.spaceId, spaceId)
  assert.equal(view(owner).conversations.some(chat => chat.id === ticket.chat.id), false)
  finish(member, ticket)
  const standalone = start(owner)
  assert.throws(() => command(owner, { type: 'chat.bindTask', id: standalone.chat.id, taskId: secret }), /空闲/)
  finish(owner, standalone)
  command(owner, { type: 'chat.invite', id: standalone.chat.id, accountId: member.account.id, note: '' })
  const inviteId = view(member).chatInvitations[0].id
  command(member, { type: 'chat.decide', id: inviteId, accept: true })
  assert.throws(() => command(owner, { type: 'chat.bindTask', id: standalone.chat.id, taskId: secret }), /移除/)
  command(owner, { type: 'chat.remove', id: standalone.chat.id, accountId: member.account.id })
  command(owner, { type: 'chat.bindTask', id: standalone.chat.id, taskId: secret })
  command(owner, { type: 'chat.bindTask', id: standalone.chat.id, taskId: null })
  const reopened = new TeamStore(file).snapshot(owner.token, org)
  const chat = reopened.conversations.find(chat => chat.id === standalone.chat.id)
  assert.equal(chat.sharing.spaceId, privateSpace)
  assert.equal(chat.sharing.taskId, undefined)
  assert.equal(reopened.project.tasks.find(task => task.id === secret).title, 'Private project')
})

test('saved view visibility and bulk assignee are enforced by the workspace server', async t => {
  const { owner, member, guest, command, view, invite, spaceId } = await organizationFixture(t)
  invite(member, 'member', [spaceId])
  invite(guest, 'guest', [spaceId])
  const save = { type: 'taskView.save', spaceId, name: 'Delivery view', filters: { status: 'todo' }, layout: 'table', collapsedStatuses: [] }
  const sharedId = command(member, save).id
  const privateId = command(member, { ...save, name: 'Personal workspace view', visibility: 'private' }).id
  const visible = user => view(user).project.savedViews.map(view => view.id)
  assert.deepEqual(visible(member), [sharedId, privateId])
  assert.deepEqual(visible(owner), [sharedId])
  assert.deepEqual(visible(guest), [sharedId])
  assert.throws(() => command(owner, { type: 'taskView.delete', id: privateId }))
  assert.throws(() => command(owner, { ...save, id: sharedId, visibility: 'private' }), /创建者/)
  command(member, { ...save, id: sharedId, visibility: 'private' })
  assert.deepEqual(visible(owner), [])
  command(member, { type: 'taskView.delete', id: privateId })
  assert.deepEqual(visible(member), [sharedId])

  const add = (title, target) => command(owner, { type: 'task.create', spaceId: target, input: { title, description: '' } }).id
  const first = add('First', spaceId)
  const second = add('Second', spaceId)
  const privateSpace = command(owner, { type: 'space.create', name: 'Secret space', key: 'TASKS', visibility: 'private', description: '' }).id
  const third = add('Third', privateSpace)
  const get = id => view(owner).project.tasks.find(task => task.id === id)
  const batch = { type: 'task.bulkUpdate', ids: [first, second], patch: { assignee: { kind: 'member', id: member.account.id } } }
  assert.throws(() => command(owner, { ...batch, ids: [...batch.ids, third] }), /处理人|指派/)
  assert.equal(get(first).assignee, undefined)
  command(owner, batch)
  assert.equal(get(first).assignee.id, member.account.id)
  assert.equal(get(second).assignee.id, member.account.id)
  command(owner, { ...batch, patch: { assignee: null } })
  assert.equal(get(first).assignee, undefined)
  assert.equal(get(second).assignee, undefined)
})

test('workflow settings, subtasks, triage, and iteration rollover preserve task history', async t => {
  const { owner, command, view, spaceId } = await organizationFixture(t)
  const execute = input => command(owner, input)
  const fieldId = execute({ type: 'project.field', spaceId, name: 'Effort', kind: 'number', defaultValue: 3 }).id
  const typeId = execute({ type: 'project.type', spaceId, name: 'Delivery', fieldIds: [fieldId], statusIds: ['triage', 'todo', 'doing', 'done', 'canceled'] }).id
  const add = (title, status, parentId) => execute({ type: 'task.create', spaceId, input: { title, description: '', typeId, status, parentId } }).id
  const parent = add('Deploy', 'triage')
  const child = add('Verify release', 'todo', parent)
  const get = id => view(owner).project.tasks.find(task => task.id === id)
  assert.equal(get(parent).fields[fieldId], 3)
  assert.throws(() => execute({ type: 'task.update', id: parent, patch: { parentId: child } }), /自己的上级/)
  execute({ type: 'task.triage', id: parent, action: 'snooze', until: Date.now() + 60000 })
  assert.ok(get(parent).triage.snoozedUntil > Date.now())
  execute({ type: 'task.triage', id: parent, action: 'unsnooze' })
  execute({ type: 'task.triage', id: parent, action: 'accept', reason: 'Approved for release' })
  assert.equal(get(parent).status, 'todo')
  assert.equal(get(parent).triage.outcome, 'accepted')
  const comment = execute({ type: 'task.comment', id: parent, body: 'Ready for review.' }).id
  execute({ type: 'task.comment', id: parent, parentId: comment, body: 'Reviewed.' })
  execute({ type: 'task.resolveComment', id: parent, commentId: comment, resolved: true })
  assert.throws(() => execute({ type: 'task.comment', id: parent, parentId: comment, body: 'Closed topic' }), /已解决/)
  const iteration = (name, startDate, endDate) => execute({ type: 'iteration.save', spaceId, name, startDate, endDate, description: '' }).id
  const first = iteration('Review', '2026-11-20', '2026-11-30')
  const second = iteration('Ship', '2026-12-01', '2026-12-15')
  execute({ type: 'task.update', id: parent, patch: { iterationId: first } })
  execute({ type: 'task.update', id: child, patch: { iterationId: first } })
  execute({ type: 'iteration.start', id: first })
  assert.throws(() => execute({ type: 'iteration.start', id: second }), /当前/)
  execute({ type: 'task.update', id: child, patch: { status: 'done' } })
  execute({ type: 'iteration.complete', id: first, moveTo: second })
  assert.equal(get(child).iterationId, first)
  assert.equal(get(parent).iterationId, second)
  assert.throws(() => execute({ type: 'task.update', id: parent, patch: { iterationId: first } }), /已结束/)
  execute({ type: 'task.update', id: child, patch: { status: 'doing' } })
  assert.equal(get(child).iterationId, first)
  execute({ type: 'project.type', spaceId, id: typeId, name: 'Delivery', fieldIds: [], statusIds: [] })
  assert.equal(get(parent).fields[fieldId], 3)
  assert.ok(execute({ type: 'task.duplicate', id: parent }).id)
  assert.ok(get(parent).activity.some(event => event.detail.includes('未完成')))
})

test('organization discovery, private space metadata, invite boundaries and role invariants', async t => {
  const { owner, admin, member, guest, other, org, spaceId, command, view, invite, newAgent } = await organizationFixture(t)
  const privateSpace = command(owner, { type: 'space.create', name: 'Restricted', key: 'SEC', visibility: 'private', description: '' }).id
  invite(admin, 'admin')
  invite(member, 'member')
  invite(guest, 'guest')

  assert.equal(view(other).organizations.some(item => item.id === org), false)
  assert.equal(view(member).spaces.find(item => item.id === spaceId)?.canJoin, true)
  assert.equal(view(member).spaces.some(item => item.id === privateSpace), false)
  assert.deepEqual(view(guest).spaces, [])
  const privateMetadata = view(admin).spaces.find(item => item.id === privateSpace)
  assert.equal(privateMetadata?.role, undefined)
  assert.equal(privateMetadata?.members, undefined)
  assert.throws(() => command(admin, { type: 'space.join', id: privateSpace }))
  assert.throws(() => command(admin, { type: 'space.member', id: privateSpace, accountId: admin.account.id, role: 'admin' }))
  assert.throws(() => command(admin, { type: 'space.update', id: privateSpace, name: 'Restricted', key: 'SEC', description: '', visibility: 'public' }))
  assert.throws(() => command(guest, { type: 'space.join', id: spaceId }))
  assert.throws(() => command(owner, { type: 'organization.leave' }))
  assert.throws(() => command(owner, { type: 'space.leave', id: privateSpace }))
  assert.throws(() => command(admin, { type: 'organization.member', accountId: member.account.id, role: 'owner' }))
  assert.throws(() => command(owner, { type: 'organization.invite', role: 'admin', spaces: [] }))
  const bound = command(owner, { type: 'organization.invite', role: 'member', email: other.account.email, spaces: [spaceId] })
  assert.throws(() => command(member, { type: 'organization.join', code: bound.code }))
  command(owner, { type: 'organization.revoke', id: bound.id })
  assert.throws(() => command(other, { type: 'organization.join', code: bound.code }))
  const publicAgent = newAgent('public')
  assert.equal(view(member).agents.length, 0)
  command(member, { type: 'space.join', id: spaceId })
  assert.equal(view(member).agents[0].id, publicAgent)
  assert.equal(view(member).agents[0].instructions, '')
  assert.equal(view(member).agents[0].authorization.policy, undefined)
  assert.equal(view(admin).agents.length, 0)
})

test('agent machine binding is authorized, atomic and persists through edits and restart', async t => {
  const { store, file, owner, member, other, org, spaceId, command, view, invite, newAgent } = await organizationFixture(t)
  invite(member, 'member', [spaceId])
  const first = newAgent('public')
  const second = newAgent('public')
  const memberAgent = store.saveAgent(member.token, org, { id: null, config, spaceId, visibility: 'public' })
  const binding = id => view(owner).agents.find(agent => agent.id === id).authorization.machineBinding
  const change = (user, ids, value) => command(user, { type: 'agent.machineBinding', ids, binding: value })
  assert.equal(binding(first), 'local')
  assert.throws(() => change(member, [first], 'unbound'))
  assert.throws(() => change(member, [memberAgent, first], 'unbound'))
  assert.equal(binding(memberAgent), 'local')
  assert.throws(() => change(other, [first], 'unbound'))
  assert.throws(() => change(owner, [first, 'missing'], 'unbound'))
  assert.equal(binding(first), 'local')
  change(owner, [first, second], 'unbound')
  assert.equal(binding(first), 'unbound')
  assert.equal(binding(second), 'unbound')
  assert.equal(view(member).agents.find(agent => agent.id === first).authorization.permission, 'use')
  store.saveAgent(owner.token, org, { id: first, config: { ...config, description: 'Edited while unbound' } })
  assert.equal(binding(first), 'unbound')
  assert.equal(new TeamStore(file).snapshot(owner.token, org).agents.find(agent => agent.id === first).authorization.machineBinding, 'unbound')
  change(owner, [first], 'local')
  assert.equal(binding(first), 'local')
  assert.equal(binding(second), 'unbound')
})

test('unbound agents cannot start or continue execution and revoke active leases', async t => {
  const { store, owner, org, spaceId, command, view, newAgent, start, finish } = await organizationFixture(t)
  const agentId = newAgent('public')
  const automation = command(owner, { type: 'automation.save', spaceId, settings: {
    name: 'Run review', agentId, prompt: 'Review.', trigger: { type: 'task-comment' },
  } }).id
  const ticket = start(owner, { agentId })
  command(owner, { type: 'agent.machineBinding', ids: [agentId], binding: 'unbound' })
  assert.ok(view(owner).agents.some(agent => agent.id === agentId))
  assert.equal(store.checkRun(owner.token, ticket.chat.id, ticket.lease), false)
  assert.throws(() => finish(owner, ticket))
  assert.throws(() => start(owner, { agentId }))
  assert.throws(() => start(owner, { conversationId: ticket.chat.id }))
  assert.throws(() => start(owner, { agentId, operation: { type: 'automation', id: automation } }))
  command(owner, { type: 'agent.instructions', id: agentId, instructions: 'Still manageable' })
  command(owner, { type: 'agent.machineBinding', ids: [agentId], binding: 'local' })
  const rebound = start(owner, { agentId })
  finish(owner, rebound)
})

test('legacy agent records default to local machine binding', async t => {
  const { file, owner, org, newAgent } = await organizationFixture(t)
  const id = newAgent('public')
  const data = JSON.parse(readFileSync(file, 'utf8'))
  delete data.agents.find(agent => agent.id === id).machineBinding
  writeFileSync(file, JSON.stringify(data))
  const restarted = new TeamStore(file)
  assert.equal(restarted.snapshot(owner.token, org).agents.find(agent => agent.id === id).authorization.machineBinding, 'local')
  const ticket = restarted.beginTurn(owner.token, org, { agentId: id, conversationId: null, prompt: 'Legacy agent', attachments: [] })
  assert.ok(ticket.lease)
})

test('agent sharing, access requests, usage limits, duplication and ownership', async t => {
  const { store, owner, member, guest, other, command, invite, view, newAgent, start, finish, org, spaceId } = await organizationFixture(t)
  invite(member, 'member', [spaceId])
  invite(guest, 'guest', [spaceId])
  const agent = newAgent()
  assert.equal(view(member).agents.length, 0)
  assert.throws(() => start(member, { agentId: agent }))
  assert.throws(() => command(other, { type: 'agent.request', id: agent }))
  command(member, { type: 'agent.request', id: agent })
  const request = view(owner).agentRequests[0]
  assert.throws(() => command(member, { type: 'agent.decide', id: request.id, accept: true }))
  command(owner, { type: 'agent.decide', id: request.id, accept: true })
  const ticket = start(member, { agentId: agent })
  assert.equal(ticket.instructions, config.instructions)
  finish(member, ticket)
  assert.throws(() => store.saveAgent(member.token, org, { id: agent, config }))
  assert.throws(() => command(member, { type: 'agent.transfer', id: agent, accountId: member.account.id }))
  const policy = { type: 'agent.policy', id: agent, visibility: 'private', spaceId, clone: 'manage', variant: 'use' }
  command(owner, { ...policy, grants: [{ accountId: member.account.id, permission: 'use' }] })
  assert.equal(view(owner).supportsAgentInstructionEdits, true)
  assert.equal(view(owner).supportsVariantNaming, true)
  assert.equal(view(owner).supportsVariantLocalInheritance, true)
  assert.throws(() => command(owner, { type: 'agent.duplicate', id: agent, spaceId, variant: true, name: '  ' }))
  const localVariant = command(owner, { type: 'agent.duplicate', id: agent, spaceId, variant: true, name: '  Named variant  ' }).id
  command(owner, { type: 'agent.runtimeTargetInheritance', id: localVariant, inherit: false })
  const localView = () => view(owner).agents.find(item => item.id === localVariant)
  assert.deepEqual(localView().authorization.skillSource, { id: agent, name: config.name })
  const variantTicket = start(owner, { agentId: localVariant })
  assert.deepEqual(variantTicket.variantSkills, { parentId: agent })
  assert.equal(variantTicket.variantLocalManage, true)
  finish(owner, variantTicket)
  assert.throws(() => start(owner, { agentId: localVariant, variantLocal: false }))
  const bound = start(owner, { agentId: localVariant, variantLocal: true })
  assert.deepEqual(bound.variantSkills, { parentId: agent })
  command(owner, { type: 'agent.archive', id: agent, archived: true })
  assert.equal(store.checkRun(owner.token, bound.chat.id, bound.lease), false)
  assert.throws(() => finish(owner, bound))
  const fallback = start(owner, { agentId: localVariant, variantLocal: true })
  assert.deepEqual(fallback.variantSkills, {})
  assert.equal(fallback.variantLocalManage, true)
  finish(owner, fallback)
  command(owner, { type: 'agent.archive', id: agent, archived: false })
  command(owner, { type: 'agent.instructions', id: localVariant, instructions: config.instructions })
  assert.ok(localView().authorization.policy.inherited.includes('instructions'))
  command(owner, { type: 'agent.instructions', id: localVariant, instructions: 'Custom instructions' })
  assert.equal(localView().instructions, 'Custom instructions')
  assert.equal(localView().name, 'Named variant')
  assert.ok(!localView().authorization.policy.inherited.includes('instructions'))
  command(owner, { type: 'agent.inherit', id: localVariant, fields: ['instructions'] })
  assert.equal(localView().instructions, config.instructions)
  command(owner, { type: 'agent.instructions', id: agent, instructions: 'Latest parent instructions' })
  store.saveAgent(owner.token, org, { id: localVariant, config: { ...localView(), instructions: 'Stale instructions', description: 'Changed description' }, preserveInstructions: true })
  assert.equal(localView().instructions, 'Latest parent instructions')
  assert.ok(localView().authorization.policy.inherited.includes('instructions'))
  command(owner, { type: 'agent.instructions', id: agent, instructions: config.instructions })
  assert.throws(() => command(member, { type: 'agent.instructions', id: localVariant, instructions: 'Denied' }))
  command(owner, { type: 'agent.archive', id: agent, archived: true })
  assert.equal(localView().authorization.skillSource, undefined)
  const continued = start(owner, { conversationId: variantTicket.chat.id })
  assert.deepEqual(continued.variantSkills, {})
  finish(owner, continued)
  command(owner, { type: 'agent.archive', id: agent, archived: false })
  assert.throws(() => command(member, { type: 'agent.duplicate', id: agent, spaceId, variant: false }))
  assert.throws(() => store.saveAgent(guest.token, org, { id: null, spaceId, config }))

  const target = command(member, { type: 'space.create', name: 'Review lab', key: 'LAB', description: '', visibility: 'private' }).id
  const { id: variant, duplicatedAgent } = command(member, { type: 'agent.duplicate', id: agent, spaceId: target, variant: true, name: '  Review variant  ' })
  assert.deepEqual(duplicatedAgent, { id: variant, spaceId: target, name: 'Review variant', variant: true })
  const variantAuthorization = () => view(member).agents.find(item => item.id === variant).authorization
  assert.deepEqual(variantAuthorization().variantSource, { id: agent, name: config.name })
  assert.equal(variantAuthorization().skillSource, undefined)
  command(owner, { ...policy, grants: [] })
  assert.equal(variantAuthorization().variantSource, undefined)
  command(owner, { ...policy, grants: [{ accountId: member.account.id, permission: 'use' }] })
  const crossSpaceTicket = start(member, { agentId: variant })
  assert.deepEqual(crossSpaceTicket.variantSkills, {})
  finish(member, crossSpaceTicket)
  assert.throws(() => command(member, { type: 'agent.duplicate', id: variant, spaceId: target, variant: true }))
  store.saveAgent(owner.token, org, { id: agent, config: { ...config, instructions: 'Updated instructions' } })
  assert.equal(view(member).agents.find(item => item.id === variant)?.instructions, 'Updated instructions')
  store.saveAgent(member.token, org, { id: variant, config: { ...config, instructions: 'Override' } })
  assert.equal(view(member).agents.find(item => item.id === variant)?.instructions, 'Override')
  command(member, { type: 'agent.inherit', id: variant, fields: ['instructions'] })
  assert.equal(view(member).agents.find(item => item.id === variant)?.instructions, 'Updated instructions')
  command(owner, { type: 'agent.transfer', id: agent, accountId: member.account.id })
  assert.equal(view(owner).agents.find(item => item.id === agent)?.authorization.permission, 'manage')
  assert.equal(view(member).agents.find(item => item.id === agent)?.authorization.ownerId, member.account.id)
})

test('variant model settings follow the parent, pin a model and restore inheritance atomically', async t => {
  const { store, owner, member, command, invite, view, org, spaceId, newAgent, start, finish } = await organizationFixture(t)
  const parentId = newAgent()
  const saveModel = modelId => store.saveAgent(owner.token, org, { id: parentId, config: { ...config, runtime: { ...runtime, modelId } } })
  saveModel('initial-model')
  const id = command(owner, { type: 'agent.duplicate', id: parentId, spaceId, variant: true }).id
  const variant = () => view(owner).agents.find(agent => agent.id === id)
  const save = (modelInheritance, data = variant()) => store.saveAgent(owner.token, org, { id, config: data, modelInheritance, preserveInstructions: true })
  assert.equal(view(owner).supportsAgentModelInheritance, true)
  assert.equal(variant().runtime.modelId, 'initial-model')
  const stale = variant()
  saveModel('next-model')
  save('preserve', { ...stale, description: 'Change description without the model' })
  assert.equal(variant().runtime.modelId, 'next-model')
  assert.ok(variant().authorization.policy.inherited.includes('modelId'))
  save('local')
  assert.ok(!variant().authorization.policy.inherited.includes('modelId'))
  saveModel('latest-model')
  assert.equal(variant().runtime.modelId, 'next-model')
  save('local', { ...variant(), runtime: { ...variant().runtime, modelId: undefined } })
  assert.equal(variant().runtime.modelId, undefined)
  save('parent')
  assert.ok(variant().authorization.policy.inherited.includes('modelId'))
  const ticket = start(owner, { agentId: id })
  assert.equal(ticket.chat.runtime.modelId, 'latest-model')
  finish(owner, ticket)
  assert.throws(() => store.saveAgent(owner.token, org, { id: parentId, config, modelInheritance: 'local' }))
  invite(member, 'member', [spaceId])
  assert.throws(() => store.saveAgent(member.token, org, { id, config, modelInheritance: 'local' }))
})

test('private chats, invite acceptance, archive, share snapshots and immediate run revocation', async t => {
  const { store, owner, admin, member, guest, other, command, view, invite, newAgent, start, finish, spaceId } = await organizationFixture(t)
  invite(admin, 'admin', [spaceId])
  invite(member, 'member', [spaceId])
  invite(guest, 'guest', [spaceId])
  const agent = newAgent('public')
  const ticket = start(member, { agentId: agent })
  const chat = ticket.chat.id
  finish(member, ticket)
  assert.equal(view(admin).conversations.length, 0)
  assert.equal(view(owner).conversations.length, 0)
  assert.throws(() => start(admin, { conversationId: chat }))
  assert.throws(() => command(owner, { type: 'chat.invite', id: chat, accountId: admin.account.id, note: '' }))
  command(member, { type: 'chat.invite', id: chat, accountId: guest.account.id, note: 'Please review' })
  assert.equal(view(guest).conversations.length, 0)
  const invitation = view(guest).chatInvitations[0]
  assert.throws(() => command(admin, { type: 'chat.decide', id: invitation.id, accept: true }))
  command(guest, { type: 'chat.decide', id: invitation.id, accept: true })
  assert.equal(view(guest).conversations[0].turns[0].reply, 'Completed private reply')

  const share = command(member, { type: 'chat.share', id: chat, turnIds: [ticket.turnId], visibility: 'organization' })
  assert.match(command(admin, { type: 'share.open', code: share.code }).share.text, /Completed private reply/)
  assert.throws(() => command(other, { type: 'share.open', code: share.code }))
  assert.throws(() => store.readShare(share.code))
  const lease = start(guest, { conversationId: chat, prompt: 'Second turn' })
  assert.throws(() => start(member, { conversationId: chat }))
  assert.throws(() => finish(member, lease))
  assert.equal(store.checkRun(guest.token, chat, lease.lease), true)
  command(owner, { type: 'agent.policy', id: agent, spaceId, visibility: 'private', clone: 'manage', variant: 'manage',
    grants: [] })
  assert.equal(store.checkRun(guest.token, chat, lease.lease), false)
  assert.throws(() => finish(guest, lease))
  assert.equal(view(member).conversations[0].sharing.canSend, false)
  assert.equal(view(member).conversations[0].sharing.canRequestAgent, true)
  assert.equal(view(guest).conversations[0].turns.at(-1).state, 'failed')
  assert.throws(() => start(member, { conversationId: chat }))
  assert.equal(command(admin, { type: 'share.open', code: share.code }).share.text.includes('Second turn'), false)
  command(member, { type: 'chat.transfer', id: chat, accountId: admin.account.id })
  assert.equal(view(admin).agents.length, 0, 'transfer of read-only history cannot grant the revoked Agent')
  assert.equal(view(admin).conversations[0].sharing.canSend, false)
  assert.equal(view(member).conversations.length, 0)
  command(admin, { type: 'chat.unshare', id: chat })
  assert.throws(() => command(admin, { type: 'share.open', code: share.code }))
  command(admin, { type: 'chat.update', id: chat, archived: true })
  assert.equal(view(admin).conversations[0].sharing.archived, true)
  command(owner, { type: 'space.member', id: spaceId, accountId: guest.account.id, role: null })
  assert.equal(view(guest).conversations.length, 0)
})

test('private Agent chat invitations grant use only to eligible recipients after accepting', async t => {
  const { owner, member, guest, command, invite, view, newAgent, start, finish } = await organizationFixture(t)
  const space = view(owner).spaces[0].id
  invite(member, 'member', [space])
  invite(guest, 'guest')
  const agent = newAgent()
  const ticket = start(owner, { agentId: agent })
  finish(owner, ticket)
  assert.throws(() => command(owner, { type: 'chat.invite', id: ticket.chat.id, accountId: guest.account.id, note: '' }))
  command(owner, { type: 'chat.invite', id: ticket.chat.id, accountId: member.account.id, note: '' })
  assert.equal(view(member).agents.length, 0)
  command(member, { type: 'chat.decide', id: view(member).chatInvitations[0].id, accept: true })
  assert.equal(view(member).agents[0].authorization.permission, 'use')
  assert.equal(view(member).conversations[0].sharing.canSend, true)
})

test('incomplete turns recover on server restart', async t => {
  const { store, file } = fixture(t)
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'recover@example.test', password: 'test-password' })
  const org = store.snapshot(owner.token, null).organizationId
  const running = store.beginTurn(owner.token, org, { conversationId: null, prompt: 'Continue', attachments: [] })
  const restarted = new TeamStore(file)
  const turn = restarted.snapshot(owner.token, org).conversations[0].turns.at(-1)
  assert.equal(turn.id, running.turnId)
  assert.equal(turn.state, 'failed')
})

test('two HTTP clients collaborate with independent authentication and revocable text links', async t => {
  const { store } = fixture(t)
  const server = await listenForTestHttp(createTeamServer(store))
  t.after(() => new Promise(resolve => server.close(resolve)))
  const url = `http://127.0.0.1:${server.address().port}`
  async function request(method, { token, organizationId, input } = {}) {
    const response = await fetch(`${url}/api/workspace`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ method, organizationId, input, accountId: 'device-owner' }),
    })
    return { status: response.status, ...await response.json() }
  }
  assert.equal((await request('snapshot')).status, 401)
  const signUp = name => request('authenticate', { input: { type: 'register', name, email: `${name.toLowerCase()}@example.test`, password } })
  const [alice, bob] = await Promise.all([signUp('Alice'), signUp('Bob')]).then(results => results.map(item => item.result))
  assert.notEqual(alice.token, bob.token)
  const organizationId = (await request('snapshot', { token: alice.token })).result.organizationId
  const action = (actor, input) => request('command', { token: actor.token, organizationId, input })
  const invited = await action(alice, { type: 'organization.invite', role: 'member', spaces: [] })
  assert.equal((await action(bob, { type: 'organization.join', code: invited.result.code })).status, 200)

  const ticket = (await request('beginTurn', {
    token: alice.token, organizationId, input: { conversationId: null, prompt: 'Test <script>alert(0)</script>', attachments: [] },
  })).result
  assert.equal((await request('finishTurn', {
    token: alice.token, input: { conversationId: ticket.chat.id, lease: ticket.lease, state: 'completed', reply: 'Test reply.' },
  })).status, 200)
  assert.equal((await request('snapshot', { token: bob.token, organizationId })).result.conversations.length, 0)
  assert.equal((await action(alice, { type: 'chat.invite', id: ticket.chat.id, accountId: bob.account.id, note: '' })).status, 200)
  const invites = (await request('snapshot', { token: bob.token, organizationId })).result.chatInvitations
  assert.equal((await action(bob, { type: 'chat.decide', id: invites[0].id, accept: true })).status, 200)
  assert.equal((await request('snapshot', { token: bob.token, organizationId })).result.conversations[0].turns[0].reply, 'Test reply.')
  const link = (await action(alice, { type: 'chat.share', id: ticket.chat.id, turnIds: [ticket.turnId], visibility: 'link' })).result.code
  const response = await fetch(`${url}/share/${link}`)
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /^text\/plain/)
  assert.match(await response.text(), /Test reply/)
  await action(alice, { type: 'chat.unshare', id: ticket.chat.id })
  assert.equal((await fetch(`${url}/share/${link}`)).status, 404)
  await request('logout', { token: bob.token })
  assert.equal((await request('snapshot', { token: bob.token, organizationId })).status, 401)
})


test('multi-select fields persist selections and enforce their options', async t => {
  const { owner, command, view, spaceId } = await organizationFixture(t)
  const execute = input => command(owner, input)
  const fieldId = execute({ type: 'project.field', spaceId, name: 'Platforms', kind: 'multiselect', options: ['Web', 'Desktop'], defaultValue: ['Web'] }).id
  const typeId = execute({ type: 'project.type', spaceId, name: 'Delivery', fieldIds: [fieldId], statusIds: [] }).id
  const id = execute({ type: 'task.create', spaceId, input: { title: 'Release', description: '', typeId } }).id
  const value = () => view(owner).project.tasks.find(task => task.id === id).fields[fieldId]
  assert.deepEqual(value(), ['Web'])
  execute({ type: 'task.update', id, patch: { fields: { [fieldId]: ['Web', 'Desktop', 'Web'] } } })
  assert.deepEqual(value(), ['Web', 'Desktop'])
  assert.throws(() => execute({ type: 'task.update', id, patch: { fields: { [fieldId]: ['Unknown'] } } }))
  assert.throws(() => execute({ type: 'project.field', spaceId, id: fieldId, name: 'Platforms', kind: 'multiselect', options: ['Web'] }), /不兼容/)
  execute({ type: 'task.update', id, patch: { fields: { [fieldId]: [] } } })
  assert.deepEqual(value(), [])
})


test('automation notifications follow configured states and current recipient access', async t => {
  const { store, file, owner, member, other, org, spaceId, command, view, invite, newAgent, start, finish } = await organizationFixture(t)
  invite(member, 'member', [spaceId])
  const agentId = newAgent('public')
  const settings = { name: 'Private rule', agentId, prompt: 'Private instruction', trigger: { type: 'manual' }, notifications: { recipients: [member.account.id], states: ['completed'] } }
  assert.throws(() => command(owner, { type: 'automation.save', spaceId, settings: { ...settings, notifications: { recipients: [other.account.id], states: ['completed'] } } }))
  const { id } = command(owner, { type: 'automation.save', spaceId, settings })
  const ticket = start(owner, { agentId, operation: { type: 'automation', id } })
  finish(owner, ticket, 'Secret output')
  const notification = view(member).operations.notifications[0]
  assert.equal(notification.state, 'completed')
  assert.equal(notification.conversationId, undefined)
  assert.equal(JSON.stringify(notification).includes('Private'), false)
  assert.equal(view(member).conversations.length, 0)
  assert.equal(new TeamStore(file).snapshot(member.token, org).operations.notifications.length, 1)
  command(member, { type: 'inbox.set', ids: [notification.id], state: 'later', until: Date.now() + 60_000 })
  assert.equal(new TeamStore(file).snapshot(member.token, org).inbox.find(item => item.id === notification.id).state, 'later')
  command(member, { type: 'inbox.set', ids: [notification.id], state: 'cleared' })
  assert.equal(view(member).inbox.find(item => item.id === notification.id).state, 'cleared')
  command(member, { type: 'inbox.set', ids: [notification.id], state: 'active' })
  assert.equal(view(member).inbox.some(item => item.id === notification.id), false)
  assert.throws(() => finish(owner, ticket))
  assert.equal(view(member).operations.notifications.length, 1)
  const failed = start(owner, { agentId, operation: { type: 'automation', id } })
  store.finishTurn(owner.token, { conversationId: failed.chat.id, lease: failed.lease, reply: '', state: 'failed' })
  assert.equal(view(member).operations.notifications.length, 1)
  const followup = start(owner, { conversationId: failed.chat.id, prompt: 'Follow up' })
  finish(owner, followup)
  assert.equal(view(member).operations.notifications.length, 1, 'a later chat turn must not trigger a notification for the automation run')
  command(owner, { type: 'space.member', id: spaceId, accountId: member.account.id, role: null })
  assert.equal(view(member).operations.notifications.length, 0)
})

test('automation task filters match event-time values and retain authorized pending claims', async t => {
  const { store, file, owner, member, org, spaceId, command, view, invite, newAgent, start, finish } = await organizationFixture(t)
  invite(member, 'member', [spaceId])
  const agentId = newAgent('public')
  const settings = { name: 'Filtered', agentId, prompt: 'Review', trigger: { type: 'task-status', status: 'done', filter: { typeId: 'bug', priority: 'high', assigneeId: member.account.id } } }
  assert.throws(() => command(owner, { type: 'automation.save', spaceId, settings: { ...settings, trigger: { ...settings.trigger, filter: { typeId: 'unknown' } } } }))
  const { id } = command(owner, { type: 'automation.save', spaceId, settings })
  const task = command(owner, { type: 'task.create', spaceId, input: { title: 'Bug', description: '', typeId: 'bug', priority: 'high', assignee: { kind: 'member', id: member.account.id } } }).id
  const other = command(owner, { type: 'task.create', spaceId, input: { title: 'Other', description: '', typeId: 'task', priority: 'high', assignee: { kind: 'member', id: member.account.id } } }).id
  command(owner, { type: 'task.update', id: other, patch: { status: 'done' } })
  assert.equal(view(owner).operations.pending, undefined)
  command(owner, { type: 'task.update', id: task, patch: { status: 'done' } })
  const occurrence = view(owner).operations.pending.occurrence
  command(owner, { type: 'task.update', id: task, patch: { priority: 'low' } })
  assert.equal(new TeamStore(file).snapshot(owner.token, org).operations.pending.occurrence, occurrence)
  const ticket = start(owner, { agentId, operation: { type: 'automation', id, occurrence } })
  assert.throws(() => start(owner, { agentId, operation: { type: 'automation', id, occurrence } }))
  finish(owner, ticket)
  assert.equal(view(owner).operations.pending, undefined)
})

test('task display defaults require space admin and saved views retain display settings', async t => {
  const { store, file, owner, member, org, spaceId, command, view, invite } = await organizationFixture(t)
  invite(member, 'member', [spaceId])
  const display = { groupBy: 'priority', subgroupBy: 'status', sortBy: 'dueDate', sortDirection: 'asc', completion: 'week', completedNewestFirst: true, showSubtasks: false, showEmptyColumns: true, showEmptyRows: false, properties: ['key', 'priority'] }
  assert.throws(() => command(member, { type: 'project.taskDisplayDefaults', spaceId, layout: 'table', display }))
  assert.throws(() => command(owner, { type: 'project.taskDisplayDefaults', spaceId, layout: 'table', display: { ...display, subgroupBy: 'priority' } }))
  assert.throws(() => command(owner, { type: 'project.taskDisplayDefaults', spaceId, layout: 'table', display: { ...display, properties: ['fake'] } }))
  command(owner, { type: 'project.taskDisplayDefaults', spaceId, layout: 'table', display })
  assert.deepEqual(new TeamStore(file).snapshot(member.token, org).project.configs.find(item => item.spaceId === spaceId).taskDisplayDefaults, { layout: 'table', display })
  const id = command(member, { type: 'taskView.save', spaceId, name: 'Mine', filters: {}, layout: 'table', collapsedStatuses: [], display }).id
  assert.deepEqual(view(owner).project.savedViews.find(item => item.id === id).display, display)
  command(member, { type: 'taskView.save', id, spaceId, name: 'Updated', filters: {}, layout: 'table', collapsedStatuses: [] })
  assert.deepEqual(view(member).project.savedViews.find(item => item.id === id).display, display)
  const copied = command(owner, { type: 'space.create', name: 'Copy', key: 'COPY', description: '', visibility: 'private', copyFrom: spaceId }).id
  assert.deepEqual(view(owner).project.configs.find(item => item.spaceId === copied).taskDisplayDefaults, { layout: 'table', display })
})

test('manual task reorder persists atomically with cross-column changes and checks permissions and versions', async t => {
  const { store, file, owner, member, guest, org, spaceId, command, view, invite, newAgent } = await organizationFixture(t)
  invite(member, 'member', [spaceId]); invite(guest, 'guest', [spaceId])
  const agentId = newAgent('public')
  command(owner, { type: 'automation.save', spaceId, settings: { name: 'Status', prompt: 'Review', agentId, trigger: { type: 'task-status', status: 'done' } } })
  const create = title => command(owner, { type: 'task.create', spaceId, input: { title, description: '' } }).id
  const a = create('A'), b = create('B'), c = create('C')
  const original = view(owner).project.tasks.find(task => task.id === c)
  command(member, { type: 'task.reorder', id: c, anchorId: a, place: 'before', ifUpdatedAt: original.updatedAt, patch: { status: 'done' } })
  const getOrdered = data => data.project.tasks.filter(task => task.spaceId === spaceId).sort((x, y) => (x.manualOrder ?? x.number) - (y.manualOrder ?? y.number)).map(task => task.id)
  assert.deepEqual(getOrdered(view(owner)), [c, a, b])
  assert.ok(view(owner).operations.pending)
  assert.deepEqual(getOrdered(new TeamStore(file).snapshot(owner.token, org)), [c, a, b])
  assert.throws(() => command(member, { type: 'task.reorder', id: c, place: 'after', ifUpdatedAt: original.updatedAt }))
  assert.throws(() => command(guest, { type: 'task.reorder', id: c, place: 'after' }))
  const foreignSpace = command(owner, { type: 'space.create', name: 'Other', key: 'OTHER', visibility: 'private', description: '' }).id
  const foreign = command(owner, { type: 'task.create', spaceId: foreignSpace, input: { title: 'Other', description: '' } }).id
  assert.throws(() => command(owner, { type: 'task.reorder', id: c, anchorId: foreign, place: 'before', patch: { status: 'doing' } }))
  assert.equal(view(owner).project.tasks.find(task => task.id === c).status, 'done')
  assert.throws(() => command(owner, { type: 'task.reorder', id: c, place: 'before', patch: { title: 'forbidden' } }))
  command(owner, { type: 'task.reorder', id: c, place: 'after' })
  assert.deepEqual(getOrdered(view(owner)), [a, b, c])
})

test('organization member join dates survive role changes, repeated invitations and restart', async t => {
  const { file, owner, member, org, command, view, invite } = await organizationFixture(t)
  const ownerJoined = view(owner).members.find(item => item.id === owner.account.id).joinedAt
  assert.equal(typeof ownerJoined, 'number')
  invite(member, 'member')
  const joined = view(owner).members.find(item => item.id === member.account.id).joinedAt
  assert.equal(typeof joined, 'number')
  command(owner, { type: 'organization.member', accountId: member.account.id, role: 'admin' })
  assert.equal(view(owner).members.find(item => item.id === member.account.id).joinedAt, joined)
  const again = command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [] })
  command(member, { type: 'organization.join', code: again.code })
  const restarted = new TeamStore(file).snapshot(owner.token, org)
  assert.equal(restarted.members.find(item => item.id === member.account.id).joinedAt, joined)
  assert.equal(restarted.members.find(item => item.id === owner.account.id).joinedAt, ownerJoined)
  const legacy = JSON.parse(readFileSync(file, 'utf8'))
  delete legacy.teams.find(team => team.id === org).members.find(item => item.accountId === member.account.id).joinedAt
  writeFileSync(file, JSON.stringify(legacy))
  const oldStore = new TeamStore(file)
  assert.equal(oldStore.snapshot(owner.token, org).members.find(item => item.id === member.account.id).joinedAt, undefined)
  oldStore.command(owner.token, org, { type: 'organization.member', accountId: member.account.id, role: 'member' })
  assert.equal(oldStore.snapshot(owner.token, org).members.find(item => item.id === member.account.id).joinedAt, undefined)
})

test('agent task drafts create atomically, remain reviewable, and respect permissions', async t => {
  const { store, file, owner, member, guest, org, spaceId, command, view, invite, newAgent, start } = await organizationFixture(t)
  invite(member, 'member', [spaceId]); invite(guest, 'guest', [spaceId])
  const agentId = newAgent('public')
  const request = { spaceId, attributes: { priority: 'high' }, autoCreate: true }
  assert.throws(() => start(guest, { agentId, taskDraft: request }))
  assert.throws(() => start(owner, { agentId, taskId: 'bad', taskDraft: request }))
  assert.throws(() => start(owner, { agentId, taskDraft: { ...request, attributes: { title: 'injected' } } }))
  const ticket = start(owner, { agentId, taskDraft: request, runtime: { runtimeId: 'codex', access: 'workspace-write' } })
  assert.equal(ticket.chat.runtime.access, 'read-only')
  assert.equal(view(owner).project.tasks.length, 0)
  store.finishTurn(owner.token, { conversationId: ticket.chat.id, lease: ticket.lease, reply: '{"title":"Draft task","description":"Details","priority":"urgent"}', state: 'completed' })
  const chat = view(owner).conversations.find(item => item.id === ticket.chat.id)
  const task = view(owner).project.tasks.find(item => item.id === chat.taskDraft.createdTaskId)
  assert.equal(task.priority, 'high'); assert.equal(task.origin.agentId, agentId)
  assert.equal(chat.sharing.taskId, task.id)
  assert.equal(chat.sharing.draftTurnId, ticket.turnId)
  command(owner, { type: 'chat.invite', id: chat.id, accountId: member.account.id, note: '' })
  command(member, { type: 'chat.decide', id: view(member).chatInvitations[0].id, accept: true })
  const shared = view(member).conversations.find(item => item.id === chat.id)
  assert.equal(shared.taskDraft, undefined)
  assert.equal(shared.sharing.draftTurnId, ticket.turnId)
  const continued = start(owner, { conversationId: chat.id })
  store.finishTurn(owner.token, { conversationId: chat.id, lease: continued.lease, reply: 'Continued', state: 'completed' })
  assert.equal(view(member).conversations.find(item => item.id === chat.id).sharing.draftTurnId, ticket.turnId)
  assert.equal(view(member).conversations.find(item => item.id === chat.id).turns.length, 2)
  command(owner, { type: 'chat.bindTask', id: chat.id, taskId: null })
  assert.equal(view(member).conversations.find(item => item.id === chat.id).sharing.draftTurnId, undefined)
  command(owner, { type: 'chat.bindTask', id: chat.id, taskId: task.id })
  assert.equal(view(member).conversations.find(item => item.id === chat.id).sharing.draftTurnId, ticket.turnId)
  assert.equal(command(owner, { type: 'chat.createTaskFromDraft', id: chat.id, turnId: ticket.turnId, input: { title: 'Duplicate', description: '' } }).id, task.id)
  assert.equal(new TeamStore(file).snapshot(owner.token, org).project.tasks.length, 1)
  const bad = start(owner, { agentId, taskDraft: request })
  store.finishTurn(owner.token, { conversationId: bad.chat.id, lease: bad.lease, reply: 'not json', state: 'completed' })
  assert.match(view(owner).conversations.find(item => item.id === bad.chat.id).taskDraft.failure, /格式/)
  const result = command(owner, { type: 'chat.createTaskFromDraft', id: bad.chat.id, turnId: bad.turnId, input: { title: 'Reviewed', description: '' } })
  assert.equal(view(owner).project.tasks.find(item => item.id === result.id).title, 'Reviewed')
  const withdrawn = start(member, { agentId, taskDraft: request })
  command(owner, { type: 'space.member', id: spaceId, accountId: member.account.id, role: null })
  assert.throws(() => store.finishTurn(member.token, { conversationId: withdrawn.chat.id, lease: withdrawn.lease, reply: '{"title":"No","description":""}', state: 'completed' }))
  assert.equal(view(owner).project.tasks.length, 2)
})

test('agent drafts preserve cleared default fields through automatic and reviewed creation', async t => {
  const { store, file, owner, org, spaceId, command, view, start } = await organizationFixture(t)
  const field = command(owner, { type: 'project.field', spaceId, name: 'Default', kind: 'text', defaultValue: 'default' }).id
  command(owner, { type: 'project.type', spaceId, id: 'task', name: '任务', fieldIds: [field], statusIds: [] })
  const attributes = { typeId: 'task', clearFieldIds: [field] }
  const request = { spaceId, attributes, autoCreate: true }
  assert.throws(() => start(owner, { taskDraft: { ...request, attributes: { ...attributes, fields: { [field]: 'value' } } } }))
  assert.throws(() => start(owner, { taskDraft: { ...request, attributes: { ...attributes, clearFieldIds: ['missing'] } } }))
  const automatic = start(owner, { taskDraft: request })
  assert.deepEqual(automatic.chat.taskDraft.attributes.clearFieldIds, [field])
  store.finishTurn(owner.token, { conversationId: automatic.chat.id, lease: automatic.lease, reply: '{"title":"Automatic","description":""}', state: 'completed' })
  const autoChat = view(owner).conversations.find(item => item.id === automatic.chat.id)
  assert.equal(view(owner).project.tasks.find(item => item.id === autoChat.taskDraft.createdTaskId).fields[field], undefined)
  assert.deepEqual(new TeamStore(file).snapshot(owner.token, org).conversations.find(item => item.id === autoChat.id).taskDraft.attributes.clearFieldIds, [field])

  const reviewed = start(owner, { taskDraft: { ...request, autoCreate: false } })
  store.finishTurn(owner.token, { conversationId: reviewed.chat.id, lease: reviewed.lease, reply: '{"title":"Reviewed","description":""}', state: 'completed' })
  assert.throws(() => command(owner, { type: 'chat.createTaskFromDraft', id: reviewed.chat.id, turnId: reviewed.turnId, input: { title: 'Conflict', description: '', fields: { [field]: 'value' }, clearFieldIds: [field] } }))
  const created = command(owner, { type: 'chat.createTaskFromDraft', id: reviewed.chat.id, turnId: reviewed.turnId, input: { ...attributes, title: 'Reviewed', description: '' } })
  assert.equal(view(owner).project.tasks.find(item => item.id === created.id).fields[field], undefined)

  const legacy = start(owner, { taskDraft: { spaceId, attributes: { typeId: 'task' }, autoCreate: true } })
  store.finishTurn(owner.token, { conversationId: legacy.chat.id, lease: legacy.lease, reply: '{"title":"Legacy","description":""}', state: 'completed' })
  const legacyChat = view(owner).conversations.find(item => item.id === legacy.chat.id)
  assert.equal(view(owner).project.tasks.find(item => item.id === legacyChat.taskDraft.createdTaskId).fields[field], 'default')
})

test('invalidated draft properties leave completed output available without partial task writes', async t => {
  const { store, owner, member, spaceId, command, view, invite, newAgent, start } = await organizationFixture(t)
  invite(member, 'member', [spaceId])
  const agentId = newAgent('public')
  const ticket = start(owner, { agentId, taskDraft: { spaceId, attributes: { assignee: { kind: 'member', id: member.account.id } }, autoCreate: true } })
  command(owner, { type: 'space.member', id: spaceId, accountId: member.account.id, role: null })
  store.finishTurn(owner.token, { conversationId: ticket.chat.id, lease: ticket.lease, reply: '{"title":"Review","description":"Details"}', state: 'completed' })
  const chat = view(owner).conversations.find(item => item.id === ticket.chat.id)
  assert.equal(chat.turns[0].state, 'completed'); assert.match(chat.taskDraft.failure, /自动创建失败/)
  assert.equal(view(owner).project.tasks.length, 0)
  assert.ok(command(owner, { type: 'chat.createTaskFromDraft', id: chat.id, turnId: ticket.turnId, input: { title: 'Review', description: 'Details' } }).id)
})

test('local Codex draft preserves requested model while ignoring fabricated lifecycle metadata', async t => {
  const { store, owner, spaceId, view, start } = await organizationFixture(t)
  const ticket = start(owner, { taskDraft: {
    spaceId, attributes: { typeId: 'feature' }, autoCreate: true, createdTaskId: 'forged', failure: 'ignored',
  }, runtime: { runtimeId: 'codex', access: 'workspace-write', modelId: 'qa-model' } })
  assert.equal(ticket.chat.taskDraft.createdTaskId, undefined)
  assert.equal(ticket.chat.taskDraft.failure, undefined)
  assert.equal(ticket.chat.runtime.modelId, 'qa-model')
  assert.equal(ticket.chat.runtime.access, 'read-only')
  store.finishTurn(owner.token, { conversationId: ticket.chat.id, lease: ticket.lease, reply: '{"title":"Local drafting","description":"Details"}', state: 'completed' })
  const project = view(owner).project
  const created = project.tasks[0]
  assert.equal(created.origin.type, 'agent-draft')
  assert.equal(created.origin.agentId, undefined)
  assert.equal(created.typeId, 'feature')
  assert.equal(view(owner).conversations.find(chat => chat.id === ticket.chat.id).taskDraft.createdTaskId, created.id)
})

test('adding epic spaces checks both current permissions and exposes only accessible tasks', async t => {
  const { owner, member, guest, other, spaceId, command, view, invite } = await organizationFixture(t)
  const target = command(owner, { type: 'space.create', name: 'Target', key: 'TARGET', description: '', visibility: 'private' }).id
  const privateSpace = command(owner, { type: 'space.create', name: 'Hidden', key: 'HIDDEN', description: '', visibility: 'private' }).id
  invite(member, 'member', [spaceId, target]); invite(guest, 'guest', [spaceId, target]); invite(other, 'member', [target])
  const epic = command(owner, { type: 'epic.save', spaceId, name: 'Shared epic', description: '', status: 'completed', priority: 'none', additionalSpaceIds: [privateSpace] }).id
  assert.throws(() => command(guest, { type: 'epic.addSpace', id: epic, spaceId: target }))
  assert.throws(() => command(other, { type: 'epic.addSpace', id: epic, spaceId: target }))
  assert.throws(() => command(member, { type: 'epic.addSpace', id: epic, spaceId: privateSpace }))
  command(member, { type: 'epic.addSpace', id: epic, spaceId: target })
  command(member, { type: 'epic.addSpace', id: epic, spaceId: target })
  assert.deepEqual(view(owner).project.epics.find(item => item.id === epic).additionalSpaceIds.sort(), [privateSpace, target].sort())
  assert.deepEqual(view(member).project.epics.find(item => item.id === epic).additionalSpaceIds, [target])
  const task = command(member, { type: 'task.create', spaceId: target, input: { title: 'Shared task', description: '', epicId: epic } }).id
  assert.equal(view(other).project.tasks.find(item => item.id === task).epicId, epic)
  assert.equal(view(other).project.epics.find(item => item.id === epic).spaceId, spaceId)
  command(owner, { type: 'space.member', id: target, accountId: member.account.id, role: null })
  assert.throws(() => command(member, { type: 'task.update', id: task, patch: { title: 'Unauthorized' } }))
  assert.throws(() => command(member, { type: 'epic.addSpace', id: epic, spaceId: target }))
})

test('assigning an agent and starting its task conversation is atomic', async t => {
  const { owner, member, spaceId, command, view, invite, newAgent, start } = await organizationFixture(t)
  invite(member, 'member', [spaceId])
  const agentId = newAgent('public')
  const otherSpace = command(owner, { type: 'space.create', name: 'Other space', key: 'OTHER', description: '', visibility: 'private' }).id
  const otherAgent = newAgent('private', otherSpace)
  const id = command(owner, { type: 'task.create', spaceId, input: { title: 'Atomic assignment', description: '' } }).id
  const task = () => view(owner).project.tasks.find(item => item.id === id)
  const count = () => view(owner).conversations.length
  const revision = task().updatedAt
  const initialCount = count()
  const request = { taskId: id, agentId, assignTaskRevision: revision }
  assert.throws(() => start(owner, { ...request, assignTaskRevision: revision - 1 }), /已被更新/)
  assert.throws(() => start(owner, { ...request, agentId: otherAgent }), /同一空间/)
  assert.throws(() => start(owner, { ...request, agentId: undefined }), /指派执行/)
  assert.throws(() => start(owner, { ...request, runtime: { runtimeId: 'invalid', access: 'invalid' } }))
  assert.equal(task().assignee, undefined)
  assert.equal(count(), initialCount)
  const ticket = start(owner, request)
  assert.deepEqual(task().assignee, { kind: 'agent', id: agentId })
  assert.equal(ticket.chat.sharing.taskId, id)
  assert.equal(ticket.chat.agent.id, agentId)
  assert.equal(count(), initialCount + 1)
  assert.throws(() => start(owner, request), /已被更新/)
  assert.equal(task().assignee.id, agentId)
  assert.equal(count(), initialCount + 1)
})
