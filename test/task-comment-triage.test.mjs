import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-comment-triage-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'state.json'), store = new TeamStore(file)
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member'), other = await register('Other'), outsider = await register('Outsider')
  const org = store.snapshot(owner.token, null).organizationId, space = store.snapshot(owner.token, org).spaces[0].id
  const command = (user, input) => store.command(user.token, org, input), view = user => store.snapshot(user.token, org)
  for (const user of [member, other]) { const { code } = command(owner, { type: 'organization.invite', email: user.account.email, role: 'member', spaces: [space] }); command(user, { type: 'organization.join', code }) }
  const create = (user, title, status = 'todo', target = space, extra = {}) => command(user, { type: 'task.create', spaceId: target, input: { title, description: '', status, ...extra } }).id
  const task = (user, id) => view(user).project.tasks.find(item => item.id === id)
  return { file, store, owner, member, other, outsider, org, space, command, view, create, task }
}

test('comment edit and tombstone enforce authorship, revisions and persisted thread integrity', async t => {
  const f = await fixture(t), id = f.create(f.owner, 'Discussion')
  assert.equal(f.view(f.owner).supportsTaskCommentActions, true)
  const root = f.command(f.member, { type: 'task.comment', id, body: 'Original' }).id
  const reply = f.command(f.other, { type: 'task.comment', id, parentId: root, body: 'Reply remains' }).id
  const get = () => f.task(f.owner, id).comments.find(item => item.id === root)
  assert.equal(get().revision ?? 0, 0)
  assert.throws(() => f.command(f.other, { type: 'task.commentEdit', id, commentId: root, ifRevision: 0, body: 'Unauthorized' }))
  assert.throws(() => f.command(f.owner, { type: 'task.commentEdit', id, commentId: root, ifRevision: 0, body: 'Moderator cannot edit' }))
  f.command(f.member, { type: 'task.commentEdit', id, commentId: root, ifRevision: 0, body: 'Edited' })
  assert.equal(get().body, 'Edited'); assert.equal(get().revision, 1); assert.ok(get().editedAt)
  assert.throws(() => f.command(f.member, { type: 'task.commentEdit', id, commentId: root, ifRevision: 0, body: 'Stale' }))
  assert.throws(() => f.command(f.other, { type: 'task.commentDelete', id, commentId: root, ifRevision: 1 }))
  assert.throws(() => f.command(f.owner, { type: 'task.commentDelete', id, commentId: root, ifRevision: 0 }))
  f.command(f.owner, { type: 'task.commentDelete', id, commentId: root, ifRevision: 1 })
  assert.ok(get().deletedAt); assert.equal(get().revision, 2)
  assert.equal(f.task(f.owner, id).comments.find(item => item.id === reply).body, 'Reply remains')
  assert.throws(() => f.command(f.member, { type: 'task.comment', id, parentId: root, body: 'New reply' }))
  assert.throws(() => f.command(f.member, { type: 'task.commentEdit', id, commentId: root, ifRevision: 2, body: 'Restore' }))
  const restarted = new TeamStore(f.file), persisted = restarted.snapshot(f.owner.token, f.org).project.tasks.find(item => item.id === id)
  assert.ok(persisted.comments.find(item => item.id === root).deletedAt)
  assert.equal(persisted.comments.find(item => item.id === reply).parentId, root)
})

test('resolving with reply is atomic and stale-safe while legacy resolve still works', async t => {
  const f = await fixture(t), id = f.create(f.owner, 'Resolve')
  const root = f.command(f.member, { type: 'task.comment', id, body: 'Question' }).id
  const resolve = { type: 'task.resolveComment', id, commentId: root, resolved: true, body: 'Resolution', ifRevision: 0 }
  assert.throws(() => f.command(f.other, { ...resolve, ifRevision: 1 }))
  let comments = f.task(f.owner, id).comments
  assert.equal(comments.length, 1); assert.notEqual(comments[0].resolved, true)
  f.command(f.other, resolve)
  comments = f.task(f.owner, id).comments
  assert.equal(comments.length, 2); assert.equal(comments.find(item => item.id === root).resolved, true)
  assert.equal(comments.find(item => item.parentId === root).body, 'Resolution')
  assert.throws(() => f.command(f.other, resolve))
  assert.equal(f.task(f.owner, id).comments.length, 2)
  const legacy = f.command(f.owner, { type: 'task.comment', id, body: 'Legacy' }).id
  f.command(f.owner, { type: 'task.resolveComment', id, commentId: legacy, resolved: true })
  assert.equal(f.task(f.owner, id).comments.find(item => item.id === legacy).resolved, true)
  const restarted = new TeamStore(f.file)
  assert.equal(restarted.snapshot(f.owner.token, f.org).project.tasks.find(item => item.id === id).comments.filter(item => item.parentId === root).length, 1)
})

test('duplicate triage selects allowed duplicate group, falls back to canceled and protects destinations', async t => {
  const f = await fixture(t), c = input => f.command(f.owner, input)
  c({ type: 'project.triageSettings', spaceId: f.space, enabled: true })
  const duplicate = c({ type: 'project.status', spaceId: f.space, name: 'Duplicate', group: 'duplicate' }).id
  const source = f.create(f.owner, 'Source', 'triage'), target = f.create(f.owner, 'Target')
  const before = f.task(f.owner, source).activity.length
  for (const targetId of [source, 'missing']) assert.throws(() => c({ type: 'task.triage', id: source, action: 'duplicate', duplicateId: targetId }))
  const archived = f.create(f.owner, 'Archived'); c({ type: 'task.archive', id: archived, archived: true })
  assert.throws(() => c({ type: 'task.triage', id: source, action: 'duplicate', duplicateId: archived }))
  const hiddenSpace = c({ type: 'space.create', name: 'Private', key: 'PRIV', description: '', visibility: 'private' }).id
  const hidden = f.create(f.owner, 'Hidden', 'todo', hiddenSpace)
  const memberSource = f.create(f.member, 'Member source', 'triage')
  assert.throws(() => f.command(f.member, { type: 'task.triage', id: memberSource, action: 'duplicate', duplicateId: hidden }))
  assert.equal(f.task(f.owner, source).activity.length, before)
  c({ type: 'task.triage', id: source, action: 'duplicate', duplicateId: target })
  const task = f.task(f.owner, source)
  assert.equal(task.status, duplicate); assert.equal(task.triage.duplicateId, target)
  assert.ok(task.relations.some(item => item.typeId === 'duplicates' && item.taskId === target))
  assert.equal(task.activity.length, before + 2)
  assert.deepEqual(task.activity.slice(-2).map(item => item.detail), ['将待分拣任务标记为重复', '将状态从「待分拣」改为「Duplicate」'])
  const legacyType = c({ type: 'project.type', spaceId: f.space, name: 'Legacy', fieldIds: [], statusIds: ['triage', 'todo', 'canceled'] }).id
  const legacy = f.create(f.owner, 'Legacy', 'triage', f.space, { typeId: legacyType })
  c({ type: 'task.triage', id: legacy, action: 'duplicate', duplicateId: target })
  assert.equal(f.task(f.owner, legacy).status, 'canceled')
  const restarted = new TeamStore(f.file)
  assert.equal(restarted.snapshot(f.owner.token, f.org).project.tasks.find(item => item.id === source).status, duplicate)
})

test('forwarded comment anchors require current task and comment access', async t => {
  const f = await fixture(t), id = f.create(f.owner, 'Forwarded task')
  const commentId = f.command(f.owner, { type: 'task.comment', id, body: 'Specific discussion' }).id
  const resource = { kind: 'task-comment', id, commentId }
  const forward = { type: 'inbox.forward', resource, note: 'Review this comment', recipients: [f.member.account.id] }
  assert.throws(() => f.command(f.owner, { ...forward, resource: { ...resource, commentId: 'missing' } }))
  assert.throws(() => f.command(f.owner, { ...forward, recipients: [f.member.account.id, f.outsider.account.id] }))
  assert.deepEqual(f.view(f.member).forwards, [])
  f.command(f.owner, forward)
  assert.deepEqual(f.view(f.member).forwards[0].resource, resource)
  f.command(f.owner, { type: 'organization.memberSpaces', accountId: f.member.account.id, changes: [{ spaceId: f.space, joined: false }] })
  assert.deepEqual(f.view(f.member).forwards, [])
  assert.throws(() => f.command(f.owner, forward))
  f.command(f.owner, { type: 'organization.memberSpaces', accountId: f.member.account.id, changes: [{ spaceId: f.space, joined: true }] })
  assert.equal(f.view(f.member).forwards.length, 1)
  f.command(f.owner, { type: 'task.commentDelete', id, commentId, ifRevision: 0 })
  assert.deepEqual(f.view(f.member).forwards, [])
  assert.throws(() => f.command(f.owner, forward))
})

test('enhanced triage accept validates and applies all properties atomically, including a separate comment', async t => {
  const f = await fixture(t), c = input => f.command(f.owner, input)
  assert.equal(f.view(f.owner).supportsTaskTriageAcceptDetails, true)
  c({ type: 'project.triageSettings', spaceId: f.space, enabled: true })
  const field = c({ type: 'project.field', spaceId: f.space, name: 'Effort', kind: 'number' }).id
  const hiddenField = c({ type: 'project.field', spaceId: f.space, name: 'Hidden field', kind: 'text' }).id
  const type = c({ type: 'project.type', spaceId: f.space, name: 'Review', fieldIds: [field], statusIds: ['triage', 'todo', 'doing', 'done', 'canceled'] }).id
  const label = c({ type: 'project.label', spaceId: f.space, name: 'Priority label' }).id
  const epic = c({ type: 'epic.save', spaceId: f.space, name: 'Epic', description: '', status: 'planned', priority: 'none' }).id
  const iteration = c({ type: 'iteration.save', spaceId: f.space, name: 'Cycle', description: '', startDate: '2026-01-01', endDate: '2026-01-14' }).id
  const foreign = c({ type: 'space.create', name: 'Hidden', key: 'HIDD', description: '', visibility: 'private' }).id
  const hiddenEpic = c({ type: 'epic.save', spaceId: foreign, name: 'Private epic', description: '', status: 'planned', priority: 'none' }).id
  const id = f.create(f.owner, 'Triage incoming', 'triage', f.space, { typeId: type })
  const before = f.task(f.owner, id)
  const request = { type: 'task.triage', id, action: 'accept', ifUpdatedAt: before.updatedAt, reason: 'Reviewed by triage', comment: 'Separate discussion', accept: { status: 'doing', assignee: { kind: 'member', id: f.member.account.id }, priority: 'high', epicId: epic, iterationId: iteration, labels: [label], fields: { [field]: 8 } } }
  for (const invalid of [
    { ...request, ifUpdatedAt: before.updatedAt - 1 },
    { ...request, accept: { ...request.accept, status: 'triage' } },
    { ...request, accept: { ...request.accept, status: 'done' } },
    { ...request, accept: { ...request.accept, status: 'canceled' } },
    { ...request, accept: { ...request.accept, assignee: { kind: 'member', id: f.outsider.account.id } } },
    { ...request, accept: { ...request.accept, fields: { [hiddenField]: 'not allowed' } } },
    { ...request, accept: { ...request.accept, epicId: 'missing' } },
    { ...request, accept: { ...request.accept, epicId: hiddenEpic } },
  ]) { assert.throws(() => c(invalid)); assert.deepEqual(f.task(f.owner, id), before) }
  c(request)
  const after = f.task(f.owner, id)
  assert.equal(after.status, 'doing'); assert.deepEqual(after.assignee, request.accept.assignee)
  assert.equal(after.priority, 'high'); assert.equal(after.epicId, epic); assert.equal(after.iterationId, iteration)
  assert.deepEqual(after.labels, [label]); assert.equal(after.fields[field], 8)
  assert.equal(after.triage.reason, 'Reviewed by triage')
  assert.equal(after.comments.filter(item => item.body === 'Separate discussion').length, 1)
  assert.throws(() => c(request))
  const restarted = new TeamStore(f.file), persisted = restarted.snapshot(f.owner.token, f.org).project.tasks.find(task => task.id === id)
  assert.equal(persisted.status, 'doing'); assert.equal(persisted.comments.filter(item => item.body === 'Separate discussion').length, 1)
  const legacy = f.create(f.owner, 'Legacy accept', 'triage')
  c({ type: 'task.triage', id: legacy, action: 'accept' })
  assert.equal(f.task(f.owner, legacy).status, 'todo')
})

test('enhanced acceptance routes status and comment triggers once after the atomic mutation', async t => {
  const f = await fixture(t), c = input => f.command(f.owner, input)
  c({ type: 'project.triageSettings', spaceId: f.space, enabled: true })
  const config = { name: 'Reviewer', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' } }
  const agent = f.store.saveAgent(f.owner.token, f.org, { id: null, spaceId: f.space, visibility: 'private', config })
  const statusRule = c({ type: 'automation.save', spaceId: f.space, settings: { name: 'Status', agentId: agent, prompt: 'Status review', trigger: { type: 'task-status', status: 'doing' } } }).id
  const commentRule = c({ type: 'automation.save', spaceId: f.space, settings: { name: 'Comments', agentId: agent, prompt: 'Comment review', trigger: { type: 'task-comment' } } }).id
  const id = f.create(f.owner, 'Triggered', 'triage'), before = f.task(f.owner, id)
  c({ type: 'task.triage', id, action: 'accept', ifUpdatedAt: before.updatedAt, accept: { status: 'doing' }, comment: 'Trigger once' })
  const sources = []
  for (let i = 0; i < 2; i++) {
    const pending = f.view(f.owner).operations.pending
    assert.ok(pending); assert.ok([statusRule, commentRule].includes(pending.id))
    const ticket = f.store.beginTurn(f.owner.token, f.org, { conversationId: null, agentId: agent, prompt: 'Trigger', attachments: [], operation: { type: 'automation', id: pending.id, occurrence: pending.occurrence } })
    assert.equal(ticket.chat.sharing.taskId, id)
    f.store.finishTurn(f.owner.token, { conversationId: ticket.chat.id, lease: ticket.lease, reply: 'done', state: 'completed' })
    sources.push(f.view(f.owner).operations.runs[0].source)
  }
  assert.deepEqual(new Set(sources), new Set(['task-status', 'task-comment']))
  assert.equal(f.view(f.owner).operations.pending, undefined)
})


test('comment reactions are actor-scoped, idempotent, authorized and persist without changing task history', async t => {
  const f = await fixture(t), id = f.create(f.owner, 'Reactions')
  assert.equal(f.view(f.owner).supportsTaskCommentReactions, true)
  const commentId = f.command(f.member, { type: 'task.comment', id, body: 'React here' }).id
  const guest = await f.store.authenticate({ type: 'register', name: 'Guest', email: 'guest@example.test', password: 'temporary-test-password' })
  const { code } = f.command(f.owner, { type: 'organization.invite', email: guest.account.email, role: 'guest', spaces: [f.space] })
  f.command(guest, { type: 'organization.join', code })
  const before = f.task(f.owner, id), original = before.comments.find(item => item.id === commentId)
  const react = (user, active, emoji = '👍', target = commentId) => f.command(user, { type: 'task.commentReaction', id, commentId: target, emoji, active })
  react(f.member, true); react(f.member, true); react(f.other, true)
  let task = f.task(f.owner, id), reaction = task.comments.find(item => item.id === commentId).reactions.find(item => item.emoji === '👍')
  assert.deepEqual(new Set(reaction.memberIds), new Set([f.member.account.id, f.other.account.id]))
  assert.equal(task.updatedAt, before.updatedAt); assert.equal(task.activity.length, before.activity.length)
  assert.equal(task.comments.find(item => item.id === commentId).revision ?? 0, original.revision ?? 0)
  react(f.member, false); react(f.member, false)
  task = f.task(f.owner, id); reaction = task.comments.find(item => item.id === commentId).reactions.find(item => item.emoji === '👍')
  assert.deepEqual(reaction.memberIds, [f.other.account.id])
  assert.throws(() => react(f.outsider, true))
  assert.throws(() => react(guest, true))
  assert.throws(() => react(f.member, true, '👍', 'missing-comment'))
  assert.throws(() => react(f.member, true, 'invalid-emoji'))
  const restarted = new TeamStore(f.file), persisted = restarted.snapshot(f.owner.token, f.org).project.tasks.find(item => item.id === id)
  assert.deepEqual(persisted.comments.find(item => item.id === commentId).reactions.find(item => item.emoji === '👍').memberIds, [f.other.account.id])
  f.command(f.member, { type: 'task.commentDelete', id, commentId, ifRevision: original.revision ?? 0 })
  assert.throws(() => react(f.other, true))
})
