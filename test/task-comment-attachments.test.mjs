import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { TeamStore } from './fixtures/team-store.mjs'
import { createTeamServer } from '../out/team-server/team/server.js'

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-comment-files-')), file = join(directory, 'state.json')
  let store = new TeamStore(file), server, base
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member'), guest = await register('Guest'), outsider = await register('Outsider')
  const org = store.snapshot(owner.token, null).organizationId, space = store.snapshot(owner.token, org).spaces[0].id
  const command = (user, input) => store.command(user.token, org, input), view = user => store.snapshot(user.token, org)
  for (const [user, role] of [[member, 'member'], [guest, 'guest']]) { const { code } = command(owner, { type: 'organization.invite', email: user.account.email, role, spaces: [space] }); command(user, { type: 'organization.join', code }) }
  const task = command(owner, { type: 'task.create', spaceId: space, input: { title: 'Files', description: '' } }).id
  const otherTask = command(owner, { type: 'task.create', spaceId: space, input: { title: 'Other', description: '' } }).id
  async function start() { server = createTeamServer(store); server.listen(0, '127.0.0.1'); await once(server, 'listening'); base = `http://127.0.0.1:${server.address().port}` }
  await start()
  t.after(async () => { await new Promise(resolve => server.close(resolve)); rmSync(directory, { recursive: true, force: true }) })
  const restart = async () => { await new Promise(resolve => server.close(resolve)); store = new TeamStore(file); await start() }
  const stage = (user, taskId, name, bytes) => store.stageTaskCommentAttachment(user.token, org, taskId, name, bytes)
  const download = (user, taskId, commentId, attachmentId) => store.downloadTaskCommentAttachment(user.token, org, taskId, commentId, attachmentId)
  const post = (user, taskId, name, bytes) => fetch(`${base}/api/task-comment-attachments/stage?organizationId=${encodeURIComponent(org)}&taskId=${encodeURIComponent(taskId)}`, { method: 'POST', headers: { authorization: `Bearer ${user.token}`, 'content-type': 'application/octet-stream', 'x-crewmesh-file-name': encodeURIComponent(name) }, body: bytes })
  const get = (user, taskId, commentId, attachmentId) => fetch(`${base}/api/task-comment-attachments/${encodeURIComponent(attachmentId)}?organizationId=${encodeURIComponent(org)}&taskId=${encodeURIComponent(taskId)}&commentId=${encodeURIComponent(commentId)}`, { headers: user ? { authorization: `Bearer ${user.token}` } : {} })
  return { directory, file, owner, member, guest, outsider, org, space, task, otherTask, command, view, restart, stage, download, post, get }
}

test('attachments are authorized, scoped and durable binary objects, with tombstone revocation', async t => {
  const f = await fixture(t), bytes = Uint8Array.from([0, 255, 127, 10, 128, 42])
  assert.equal(f.view(f.owner).supportsTaskCommentAttachments, true)
  const staged = await f.stage(f.member, f.task, '测试.bin', bytes)
  assert.equal(staged.name, '测试.bin'); assert.equal(staged.size, bytes.length)
  await assert.rejects(async () => f.download(f.member, f.task, 'missing', staged.id))
  assert.throws(() => f.command(f.owner, { type: 'task.comment', id: f.task, body: '', attachmentIds: [staged.id] }))
  assert.throws(() => f.command(f.member, { type: 'task.comment', id: f.otherTask, body: '', attachmentIds: [staged.id] }))
  assert.throws(() => f.command(f.member, { type: 'task.comment', id: f.task, body: '', attachmentIds: [staged.id, staged.id] }))
  const commentId = f.command(f.member, { type: 'task.comment', id: f.task, body: '', attachmentIds: [staged.id] }).id
  const reply = f.command(f.owner, { type: 'task.comment', id: f.task, parentId: commentId, body: 'Keep reply' }).id
  const comment = f.view(f.owner).project.tasks.find(item => item.id === f.task).comments.find(item => item.id === commentId)
  assert.deepEqual(comment.attachments, [staged])
  for (const user of [f.owner, f.member, f.guest]) assert.deepEqual(Uint8Array.from(await f.download(user, f.task, commentId, staged.id)), bytes)
  await assert.rejects(async () => f.download(f.outsider, f.task, commentId, staged.id))
  await assert.rejects(async () => f.download(f.member, f.otherTask, commentId, staged.id))
  assert.ok(!readFileSync(f.file, 'utf8').includes(Buffer.from(bytes).toString('base64')))
  await f.restart()
  assert.deepEqual(Uint8Array.from(await f.download(f.guest, f.task, commentId, staged.id)), bytes)
  f.command(f.owner, { type: 'task.archive', id: f.task, archived: true })
  await assert.rejects(async () => f.download(f.guest, f.task, commentId, staged.id))
  f.command(f.owner, { type: 'task.archive', id: f.task, archived: false })
  assert.deepEqual(Uint8Array.from(await f.download(f.guest, f.task, commentId, staged.id)), bytes)
  f.command(f.member, { type: 'task.commentDelete', id: f.task, commentId, ifRevision: 0 })
  await assert.rejects(async () => f.download(f.owner, f.task, commentId, staged.id))
  assert.equal(f.view(f.owner).project.tasks.find(item => item.id === f.task).comments.find(item => item.id === reply).body, 'Keep reply')
})

test('raw HTTP stages and downloads binary with authorization, size and attachment count guards', async t => {
  const f = await fixture(t), bytes = Uint8Array.from([0, 1, 2, 255, 0, 128])
  assert.equal((await f.post(f.guest, f.task, 'guest.bin', bytes)).status >= 400, true)
  assert.equal((await f.post(f.outsider, f.task, 'other.bin', bytes)).status >= 400, true)
  const response = await f.post(f.owner, f.task, 'binary.bin', bytes)
  assert.equal(response.status, 201)
  const { result: staged } = await response.json()
  assert.equal((await f.get(null, f.task, 'missing', staged.id)).status, 401)
  assert.ok((await f.get(f.owner, f.task, 'missing', staged.id)).status >= 400)
  const id = f.command(f.owner, { type: 'task.comment', id: f.task, body: '', attachmentIds: [staged.id] }).id
  const fetched = await f.get(f.guest, f.task, id, staged.id)
  assert.equal(fetched.status, 200); assert.deepEqual(new Uint8Array(await fetched.arrayBuffer()), bytes)
  assert.ok((await f.get(f.outsider, f.task, id, staged.id)).status >= 400)
  assert.ok((await f.post(f.owner, f.task, 'large.bin', new Uint8Array(5 * 1024 * 1024 + 1))).status >= 400)
  const attachments = await Promise.all(Array.from({ length: 5 }, (_, i) => f.stage(f.owner, f.task, `file${i}.bin`, bytes)))
  assert.throws(() => f.command(f.owner, { type: 'task.comment', id: f.task, body: '', attachmentIds: attachments.map(item => item.id) }))
  const valid = f.command(f.owner, { type: 'task.comment', id: f.task, body: '', attachmentIds: attachments.slice(0, 4).map(item => item.id) }).id
  assert.equal(f.view(f.owner).project.tasks.find(item => item.id === f.task).comments.find(item => item.id === valid).attachments.length, 4)
  assert.throws(() => f.command(f.member, { type: 'task.discardCommentAttachment', id: f.task, attachmentId: attachments[4].id }))
  f.command(f.owner, { type: 'task.discardCommentAttachment', id: f.task, attachmentId: attachments[4].id })
  assert.throws(() => f.command(f.owner, { type: 'task.comment', id: f.task, body: '', attachmentIds: [attachments[4].id] }))
})

test('attachment-only resolution and staged expiry remain atomic across restart', async t => {
  const f = await fixture(t), bytes = Uint8Array.from([2, 0, 3])
  const root = f.command(f.owner, { type: 'task.comment', id: f.task, body: 'Question' }).id
  const staged = await f.stage(f.member, f.task, 'resolution.bin', bytes)
  await f.restart()
  assert.throws(() => f.command(f.member, { type: 'task.resolveComment', id: f.task, commentId: root, resolved: true, body: '', attachmentIds: [staged.id], ifRevision: 1 }))
  const result = f.command(f.member, { type: 'task.resolveComment', id: f.task, commentId: root, resolved: true, body: '', attachmentIds: [staged.id], ifRevision: 0 })
  const task = f.view(f.owner).project.tasks.find(item => item.id === f.task)
  const reply = task.comments.find(item => item.parentId === root)
  assert.ok(reply); assert.equal(reply.attachments[0].id, staged.id)
  assert.deepEqual(Uint8Array.from(await f.download(f.owner, f.task, reply.id, staged.id)), bytes)
  const expiring = await f.stage(f.owner, f.task, 'expires.bin', bytes)
  const originalNow = Date.now
  try {
    const now = originalNow(); Date.now = () => now + 24 * 60 * 60 * 1000 + 1
    assert.throws(() => f.command(f.owner, { type: 'task.comment', id: f.task, body: '', attachmentIds: [expiring.id] }))
  } finally { Date.now = originalNow }
  assert.ok(result)
})

