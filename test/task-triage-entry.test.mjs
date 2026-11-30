import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'
const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { TeamStore } = await vite.ssrLoadModule('/test/fixtures/source-team-store.mjs')
const { taskTriageSortTime } = await vite.ssrLoadModule('/src/shared/project.ts')
async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-triage-entry-')), file = join(dir, 'state.json'); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = new TeamStore(file), owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const org = store.snapshot(owner.token, null).organizationId, space = store.snapshot(owner.token, org).spaces[0].id
  const c = command => store.command(owner.token, org, command), view = () => store.snapshot(owner.token, org), task = id => view().project.tasks.find(item => item.id === id)
  const create = status => c({ type: 'task.create', spaceId: space, input: { title: 'Sample', description: '', status } }).id
  return { store, owner, org, space, c, view, task, create, file }
}
test('reject subscription is atomic and omitted settings preserve the current preference', async t => {
  const f = await fixture(t), id = f.create('triage'), initial = f.task(id)
  assert.equal(f.view().supportsTaskTriageRejectSubscription, true)
  assert.throws(() => f.c({ type: 'task.triage', id, action: 'reject', ifUpdatedAt: initial.updatedAt - 1, subscribe: true, reason: 'No' }))
  assert.equal(f.task(id).status, 'triage'); assert.equal(f.task(id).subscribed, false)
  f.c({ type: 'task.triage', id, action: 'reject', ifUpdatedAt: initial.updatedAt, subscribe: true, reason: 'No' })
  assert.equal(f.task(id).status, 'canceled'); assert.equal(f.task(id).subscribed, true)
  const second = f.create('triage'); f.c({ type: 'task.subscribe', id: second, subscribed: true })
  f.c({ type: 'task.triage', id: second, action: 'reject', subscribe: false }); assert.equal(f.task(second).subscribed, false)
  const third = f.create('triage'); f.c({ type: 'task.subscribe', id: third, subscribed: true })
  f.c({ type: 'task.triage', id: third, action: 'reject' }); assert.equal(f.task(third).subscribed, true)
  const fourth = f.create('triage'); assert.throws(() => f.c({ type: 'task.triage', id: fourth, action: 'snooze', until: Date.now() + 60000, subscribe: true }))
})
test('entry time tracks group entry, retains while snoozed, and supports legacy sorting', async t => {
  const f = await fixture(t), id = f.create('triage'), first = f.task(id).triageEnteredAt
  assert.equal(first, f.task(id).createdAt)
  f.c({ type: 'task.triage', id, action: 'snooze', until: Date.now() + 60000 }); assert.equal(f.task(id).triageEnteredAt, first)
  f.c({ type: 'task.triage', id, action: 'unsnooze' }); assert.equal(f.task(id).triageEnteredAt, first)
  f.c({ type: 'task.update', id, patch: { status: 'todo' } }); assert.equal(f.task(id).triageEnteredAt, first)
  f.c({ type: 'task.update', id, patch: { status: 'triage' } }); assert.ok(f.task(id).triageEnteredAt > first)
  const entered = f.task(id).triageEnteredAt
  f.c({ type: 'task.update', id, patch: { title: 'No transition' } }); assert.equal(f.task(id).triageEnteredAt, entered)
  assert.equal(taskTriageSortTime({ createdAt: 123 }), 123)
  const restarted = new TeamStore(f.file); assert.equal(restarted.snapshot(f.owner.token, f.org).project.tasks.find(x => x.id === id).triageEnteredAt, entered)
})
test('bulk updates and status group reclassification record entry', async t => {
  const f = await fixture(t), first = f.create('todo'), second = f.create('todo')
  f.c({ type: 'task.bulkUpdate', ids: [first, second], patch: { status: 'triage' } })
  assert.ok(f.task(first).triageEnteredAt && f.task(second).triageEnteredAt)
  const custom = f.c({ type: 'project.status', spaceId: f.space, name: 'Waiting', group: 'todo' }).id
  const third = f.create(custom); assert.equal(f.task(third).triageEnteredAt, undefined)
  f.c({ type: 'project.status', spaceId: f.space, id: custom, name: 'Waiting', group: 'triage' })
  assert.ok(f.task(third).triageEnteredAt)
})
test('moving into a space whose allowed workflow starts in triage records entry', async t => {
  const f = await fixture(t), id = f.create('todo')
  const target = f.c({ type: 'space.create', name: 'Destination', key: 'DST', description: '', visibility: 'public' }).id
  f.c({ type: 'project.type', spaceId: target, id: 'task', name: '任务', fieldIds: [], statusIds: ['triage'] })
  f.c({ type: 'task.moveSpace', id, spaceId: target, ifUpdatedAt: f.task(id).updatedAt })
  assert.equal(f.task(id).spaceId, target); assert.equal(f.task(id).status, 'triage'); assert.ok(f.task(id).triageEnteredAt)
})
test('reject reason becomes an authored replyable comment atomically', async t => {
 const f = await fixture(t), id = f.create('triage'), original = f.task(id)
 assert.throws(() => f.c({ type: 'task.triage', id, action: 'reject', reason: ' Not ready ', ifUpdatedAt: original.updatedAt - 1 }))
 assert.equal(f.task(id).comments.length, 0)
 const result = f.c({ type: 'task.triage', id, action: 'reject', reason: ' Not ready ', ifUpdatedAt: original.updatedAt })
 const task = f.task(id), comment = task.comments.find(item => item.id === result.id)
 assert.equal(task.triage.reasonCommentId, comment.id)
 assert.equal(task.triage.reason, 'Not ready'); assert.equal(comment.body, 'Not ready'); assert.equal(comment.authorId, f.owner.account.id); assert.equal(comment.parentId, undefined)
 const reply = f.c({ type: 'task.comment', id, parentId: result.id, body: 'Understood' }).id
 assert.equal(f.task(id).comments.find(item => item.id === reply).parentId, result.id)
 const empty = f.create('triage'), noReason = f.c({ type: 'task.triage', id: empty, action: 'reject', reason: '   ' })
 assert.equal(noReason.id, undefined); assert.equal(f.task(empty).comments.length, 0)
 assert.equal(f.task(empty).triage.reasonCommentId, undefined)
 const accepted = f.create('triage'), accept = f.c({ type: 'task.triage', id: accepted, action: 'accept', comment: 'Accepted' })
 assert.equal(f.task(accepted).comments.find(item => item.id === accept.id).body, 'Accepted')
 assert.equal(f.task(accepted).triage.reasonCommentId, undefined)
 const duplicated = f.create('triage'), duplicate = f.c({ type: 'task.triage', id: duplicated, action: 'duplicate', duplicateId: id, reason: 'Duplicate reason' })
 assert.equal(duplicate.id, undefined); assert.equal(f.task(duplicated).comments.length, 0)
})
test('reject comment notifies another subscriber once with the comment anchor', async t => {
 const f = await fixture(t), member = await f.store.authenticate({ type: 'register', name: 'Member', email: 'member@example.test', password: 'temporary-test-password' })
 const { code } = f.c({ type: 'organization.invite', email: member.account.email, role: 'member', spaces: [f.space] })
 const c = command => f.store.command(member.token, f.org, command)
 c({ type: 'organization.join', code })
 const id = f.create('triage'); c({ type: 'task.subscribe', id, subscribed: true })
 const result = f.c({ type: 'task.triage', id, action: 'reject', reason: 'Needs details' })
 const notifications = f.store.snapshot(member.token, f.org).taskNotifications.filter(item => item.taskId === id && item.commentId === result.id)
 assert.equal(notifications.length, 1)
})
