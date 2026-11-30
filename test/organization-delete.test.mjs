import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'
import { CommentBlobStore } from '../out/team-server/team/comment-blobs.js'
import { createTeamServer } from '../out/team-server/team/server.js'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

const password = 'temporary-test-password'
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-org-delete-')), file = join(root, 'team.json')
  const store = new TeamStore(file)
  const server = await listenForTestHttp(createTeamServer(store))
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(root, { recursive: true, force: true }) })
  const base = `http://127.0.0.1:${server.address().port}`
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password })
  const post = async (path, token, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
  const workspace = (user, org, command) => post('/api/workspace', user.token, { method: 'command', organizationId: org, input: command })
  return { root, file, store, server, base, register, post, workspace }
}

test('only current organization owner may delete with exact id and name; other organizations survive', async t => {
  const f = await fixture(t), owner = await f.register('Owner'), admin = await f.register('Admin'), member = await f.register('Member')
  const org = f.store.snapshot(owner.token, null).organizationId, first = f.store.snapshot(owner.token, org)
  const name = first.organizations.find(x => x.id === org).name, space = first.spaces[0].id
  const command = (user, target, input) => f.store.command(user.token, target, input)
  for (const [user, role] of [[admin, 'admin'], [member, 'member']]) {
    const invite = command(owner, org, { type: 'organization.invite', email: user.account.email, role, spaces: [space] })
    command(user, null, { type: 'organization.join', code: invite.code })
  }
  const other = command(owner, org, { type: 'organization.create', name: 'Survivor organization', description: '' }).id
  const otherSpace = f.store.snapshot(owner.token, other).spaces[0].id
  const survivor = command(owner, other, { type: 'task.create', spaceId: otherSpace, input: { title: 'Survivor task', description: '' } }).id
  const removed = command(owner, org, { type: 'task.create', spaceId: space, input: { title: 'Deleted organization task', description: '' } }).id
  const document = command(owner, org, { type: 'document.create', format: 'markdown', title: 'Deleted document', content: 'private fixture content' }).id
  const deletedFile = await f.store.uploadTaskAttachment(owner.token, org, { kind: 'task', taskId: removed }, 'deleted.bin', Buffer.from('deleted task attachment'))
  const stagedFile = await f.store.uploadTaskAttachment(owner.token, org, { kind: 'draft', spaceId: space, draftId: randomUUID() }, 'staged.bin', Buffer.from('deleted staged attachment'))
  const survivorFile = await f.store.uploadTaskAttachment(owner.token, other, { kind: 'task', taskId: survivor }, 'survivor.bin', Buffer.from('surviving attachment'))
  const blobs = new CommentBlobStore(dirname(f.file), basename(f.file))
  assert.equal(Buffer.from(blobs.read(deletedFile.id, deletedFile.size)).toString(), 'deleted task attachment')
  assert.equal(Buffer.from(blobs.read(stagedFile.id, stagedFile.size)).toString(), 'deleted staged attachment')
  assert.equal(Buffer.from(blobs.read(survivorFile.id, survivorFile.size)).toString(), 'surviving attachment')
  const pending = command(owner, org, { type: 'organization.invite', role: 'member', spaces: [space] }).code
  const pat = command(member, org, { type: 'personalToken.create', name: 'fixture token', days: 1 }).personalToken
  const pair = command(owner, org, { type: 'machine.pair' }).machinePair
  const enroll = await f.post('/api/machines/enroll', undefined, { code: pair.code, name: 'Fixture machine', platform: 'win32', architecture: 'x64' })
  assert.equal(enroll.status, 201); const machine = await enroll.json()
  assert.equal((await f.post('/api/machines/presence', machine.token, { acceptsRuns: true })).status, 200)
  const agent = f.store.saveAgent(owner.token, org, { id: null, spaceId: space, config: { name: 'Fixture Agent', description: '', avatar: 'bot', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' } } })
  const run = command(owner, org, { type: 'machine.run.create', machineId: machine.machineId, agentId: agent, prompt: 'Fixture running lease' }).id
  const claimResponse = await f.post('/api/machines/runs/claim', machine.token, {})
  assert.equal(claimResponse.status, 200); const lease = (await claimResponse.json()).job; assert.equal(lease.id, run)
  const taskUrl = `${f.base}/api/tasks?organizationId=${org}&spaceId=${space}`
  assert.equal((await fetch(taskUrl, { headers: { authorization: `Bearer ${pat}` } })).status, 200)
  for (const [user, id, confirm] of [[admin, org, name], [member, org, name], [owner, other, name], [owner, org, `${name} `], [owner, org, 'wrong']]) {
    const response = await f.workspace(user, org, { type: 'organization.delete', id, name: confirm })
    assert.notEqual(response.status, 200)
    assert.ok(f.store.snapshot(owner.token, org).project.tasks.some(x => x.id === removed))
  }
  const pendingWrite = `${f.file}.tmp`
  await mkdir(pendingWrite)
  try {
    assert.throws(() => command(owner, org, { type: 'organization.delete', id: org, name }))
    assert.ok(f.store.snapshot(owner.token, org).project.tasks.some(x => x.id === removed))
    assert.equal(Buffer.from(blobs.read(deletedFile.id, deletedFile.size)).length, deletedFile.size)
  } finally { await rmdir(pendingWrite) }
  assert.equal((await f.workspace(owner, org, { type: 'organization.delete', id: org, name })).status, 200)
  assert.notEqual((await f.workspace(owner, org, { type: 'organization.delete', id: org, name })).status, 200)
  assert.notEqual((await fetch(taskUrl, { headers: { authorization: `Bearer ${pat}` } })).status, 200)
  assert.equal((await f.post('/api/machines/presence', machine.token, {})).status, 401)
  assert.equal((await f.post('/api/machines/runs/renew', machine.token, { id: lease.id, lease: lease.lease })).status, 401)
  assert.equal((await f.post('/api/machines/runs/finish', machine.token, { id: lease.id, lease: lease.lease, state: 'completed', output: 'late' })).status, 401)
  assert.throws(() => command(member, null, { type: 'organization.join', code: pending }))
  assert.throws(() => blobs.read(deletedFile.id, deletedFile.size)); assert.throws(() => blobs.read(stagedFile.id, stagedFile.size))
  assert.equal(Buffer.from(await f.store.downloadTaskAttachment(owner.token, other, survivor, survivorFile.id)).toString(), 'surviving attachment')
  const surviving = f.store.snapshot(owner.token, other)
  assert.ok(surviving.project.tasks.some(x => x.id === survivor)); assert.ok(!surviving.project.tasks.some(x => x.id === removed))
  const persisted = await readFile(f.file, 'utf8'); assert.ok(!persisted.includes('Deleted organization task')); assert.ok(!persisted.includes('private fixture content')); assert.ok(!persisted.includes(document))
  const restored = new TeamStore(f.file); assert.ok(restored.snapshot(owner.token, other).project.tasks.some(x => x.id === survivor))
})

test('deleting the final organization remains empty after restart', async t => {
  const f = await fixture(t), session = await f.register('Owner'), view = f.store.snapshot(session.token, null)
  const org = view.organizationId, name = view.organizations.find(x => x.id === org).name
  assert.equal((await f.workspace(session, org, { type: 'organization.delete', id: org, name })).status, 200)
  const empty = f.store.snapshot(session.token, null); assert.equal(empty.organizationId, null); assert.deepEqual(empty.organizations, [])
  const restored = new TeamStore(f.file), next = session
  const again = restored.snapshot(next.token, null); assert.equal(again.organizationId, null); assert.deepEqual(again.organizations, [])
  const second = new TeamStore(f.file); assert.deepEqual(second.snapshot(session.token, null).organizations, [])
})
