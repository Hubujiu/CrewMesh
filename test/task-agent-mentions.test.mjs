import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-agent-mentions-'))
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
  const submit = (user, taskId, options = {}) => {
    const { body = '@Reviewer examine this', agentId = agent, requestId = randomUUID(), parentId } = options
    return command(user, { type: 'task.comment', id: taskId, body, parentId, agentMention: { agentId, requestId } })
  }
  const claim = (user, taskId, mentionId, agentId = agent, extra = {}) => store.beginTurn(user.token, org, {
    conversationId: null, taskId, agentId, agentMentionId: mentionId, prompt: 'FORGED PLACEHOLDER', attachments: [], ...extra,
  })
  const restart = () => { store = new TeamStore(file) }
  return { owner, member, org, space, agent, view, command, createTask, submit, claim, restart, get store() { return store } }
}

test('structured comments are atomic, idempotent and scoped to the author', async t => {
  const f = await fixture(t)
  const taskId = f.createTask()
  f.command(f.member, { type: 'task.comment', id: taskId, body: '@Reviewer plain text' })
  assert.deepEqual(f.view(f.member).agentMentions, [])
  const requestId = randomUUID()
  const options = { body: '@Reviewer structured request', requestId }
  const first = f.submit(f.member, taskId, options)
  assert.ok(first.id && first.agentMentionId)
  assert.deepEqual(f.submit(f.member, taskId, options), first)
  assert.throws(() => f.submit(f.member, taskId, { ...options, body: 'altered' }))
  assert.equal(f.view(f.member).project.tasks.find(task => task.id === taskId).comments.length, 2)
  assert.deepEqual(f.view(f.owner).agentMentions, [])
  assert.throws(() => f.claim(f.owner, taskId, first.agentMentionId))
  assert.throws(() => f.claim(f.member, f.createTask(), first.agentMentionId))
  assert.throws(() => f.claim(f.member, taskId, first.agentMentionId, randomUUID()))
  for (const forbidden of [
    { attachments: ['forged.png'] },
    { conversationId: randomUUID() },
    { assignTaskRevision: 1 },
    { taskDraft: { spaceId: f.space } },
    { taskCli: { spaceId: f.space } },
    { operation: { type: 'crew', id: randomUUID() } },
  ]) assert.throws(() => f.claim(f.member, taskId, first.agentMentionId, f.agent, forbidden))
  const ticket = f.claim(f.member, taskId, first.agentMentionId, f.agent, {
    runtime: { runtimeId: 'codex', access: 'full-access', collaborationMode: 'plan' },
  })
  assert.match(ticket.chat.turns[0].prompt, /Trusted title/)
  assert.match(ticket.chat.turns[0].prompt, /structured request/)
  assert.doesNotMatch(ticket.chat.turns[0].prompt, /FORGED PLACEHOLDER/)
  assert.equal(ticket.chat.runtime.access, 'read-only')
  assert.equal(ticket.chat.runtime.collaborationMode, undefined)
  assert.throws(() => f.claim(f.member, taskId, first.agentMentionId))
  f.store.finishTurn(f.member.token, { conversationId: ticket.chat.id, lease: ticket.lease, reply: 'Done', state: 'completed' })
  f.restart()
  assert.equal(f.view(f.member).agentMentions[0].conversationId, ticket.chat.id)
  assert.equal(f.view(f.member).agentMentions[0].canStart, false)
  assert.equal(f.view(f.member).conversations.filter(chat => chat.id === ticket.chat.id).length, 1)
  assert.throws(() => f.claim(f.member, taskId, first.agentMentionId))
})

test('pending mentions obey current permissions, space, switch, comment edits and replies', async t => {
  const f = await fixture(t)
  const taskId = f.createTask()
  const foreignSpace = f.command(f.owner, { type: 'space.create', name: 'Private', key: 'PRIV', description: '', visibility: 'private' }).id
  const foreignTask = f.createTask(foreignSpace)
  assert.throws(() => f.submit(f.owner, foreignTask))
  const parentId = f.command(f.member, { type: 'task.comment', id: taskId, body: 'Parent' }).id
  const reply = f.submit(f.member, taskId, { parentId, body: 'Reply to parent' })
  assert.equal(f.view(f.member).project.tasks.find(task => task.id === taskId).comments.find(comment => comment.id === reply.id).parentId, parentId)
  const replyTicket = f.claim(f.member, taskId, reply.agentMentionId)
  assert.match(replyTicket.chat.turns[0].prompt, /Reply to parent/)
  f.store.finishTurn(f.member.token, { conversationId: replyTicket.chat.id, lease: replyTicket.lease, reply: 'Done', state: 'completed' })
  const edited = f.submit(f.member, taskId)
  f.command(f.member, { type: 'task.commentEdit', id: taskId, commentId: edited.id, ifRevision: 0, body: 'Changed' })
  assert.throws(() => f.claim(f.member, taskId, edited.agentMentionId))
  const deleted = f.submit(f.member, taskId)
  f.command(f.member, { type: 'task.commentDelete', id: taskId, commentId: deleted.id, ifRevision: 0 })
  assert.throws(() => f.claim(f.member, taskId, deleted.agentMentionId))
  const disabled = f.submit(f.member, taskId)
  f.command(f.owner, { type: 'agent.entryControl', id: f.agent, entry: 'mention', enabled: false })
  assert.throws(() => f.claim(f.member, taskId, disabled.agentMentionId))
  f.command(f.owner, { type: 'agent.entryControl', id: f.agent, entry: 'mention', enabled: true })
  assert.throws(() => f.claim(f.member, taskId, disabled.agentMentionId))
  const guest = f.submit(f.member, taskId)
  f.command(f.owner, { type: 'space.member', id: f.space, accountId: f.member.account.id, role: 'guest' })
  assert.throws(() => f.claim(f.member, taskId, guest.agentMentionId))
  f.command(f.owner, { type: 'space.member', id: f.space, accountId: f.member.account.id, role: 'member' })
  const revoked = f.submit(f.member, taskId)
  f.command(f.owner, { type: 'organization.memberSpaces', accountId: f.member.account.id, changes: [{ spaceId: f.space, joined: false }] })
  assert.throws(() => f.claim(f.member, taskId, revoked.agentMentionId))
})
