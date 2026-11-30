import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createTeamServer } from '../out/team-server/team/server.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { createGitHubUserAuth } from '../out/team-server/team/github-user-auth.js'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

async function fixture(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-github-personal-'))
  const file = join(directory, 'workspace.json')
  const app = { setup: () => ({ configured: true }), check: async () => ({ private: true }), issues: async () => ({ items: [], hasNext: false }) }
  const crypto = createGitHubUserAuth({ env: { CREWMESH_GITHUB_APP_CLIENT_ID: 'fixture', CREWMESH_GITHUB_USER_TOKEN_KEY: Buffer.alloc(32, 42).toString('base64') } })
  const calls = []
  const users = {
    configured: true,
    start: async () => ({ deviceCode: 'private-device-code', userCode: 'ABCD-1234', verificationUrl: 'https://github.com/login/device', expiresIn: 900, interval: 1 }),
    poll: async code => { calls.push(['poll', code]); return { state: 'authorized', authorization: { accessToken: 'ghu_test_private', refreshToken: 'ghr_test_private', expiresAt: Date.now() + 3600000, refreshExpiresAt: Date.now() + 7200000 } } },
    identity: async token => { calls.push(['identity', token]); return { id: 12345, login: 'octocat' } },
    refresh: async () => { throw new Error('unexpected refresh') },
    seal: crypto.seal,
    open: crypto.open,
  }
  const store = new TeamStore(file, undefined, { app, users, publicUrl: 'https://tasks.example.test' })
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'fixture-password-only' })
  const member = await store.authenticate({ type: 'register', name: 'Member', email: 'member@example.test', password: 'fixture-password-only' })
  const { organizationId, spaces: [space] } = store.snapshot(owner.token, null)
  const command = (user, input) => store.command(user.token, organizationId, input)
  const invitation = command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [space.id] })
  command(member, { type: 'organization.join', code: invitation.code })
  command(owner, { type: 'githubTasks.configure', organization: 'acme', repositories: ['acme/repo'], spaceIds: [space.id], linkPullRequests: true, linkCommits: false, branchFormat: 'identifier' })
  const server = await listenForTestHttp(createTeamServer(store))
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await rm(directory, { recursive: true, force: true }) })
  const base = `http://127.0.0.1:${server.address().port}`
  const request = async (user, method, input) => {
    const response = await fetch(`${base}/api/workspace`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${user.token}` }, body: JSON.stringify({ method, organizationId, input }) })
    return { status: response.status, ...(await response.json()) }
  }
  const post = (user, input) => request(user, 'command', input)
  assert.equal((await post(owner, { type: 'githubTasks.verifyApp', repository: 'acme/repo' })).status, 200)
  command(owner, { type: 'githubTasks.saveIssueRule', repository: 'acme/repo', spaceId: space.id, enabled: true, exportTasks: options.exportTasks !== false, exportComments: !!options.exportComments, includePublic: false, importHistory: false })
  return { app, base, calls, file, users, store, owner, member, organizationId, space, request, post, command }
}

test('HTTP device authorization persists encrypted credentials and isolates each account', async t => {
  const f = await fixture(t)
  const realNow = Date.now
  let now = realNow()
  Date.now = () => now
  t.after(() => { Date.now = realNow })
  const start = await f.post(f.owner, { type: 'githubIdentity.start' })
  assert.equal(start.status, 200)
  const prompt = start.result.githubAuthorization
  assert.deepEqual(prompt, { userCode: 'ABCD-1234', verificationUrl: 'https://github.com/login/device', expiresAt: now + 900000, pollAfter: now + 1000 })
  assert.ok(!JSON.stringify(start).includes('private-device-code'))
  assert.equal((await f.post(f.owner, { type: 'githubIdentity.poll' })).result.githubAuthorizationStatus.state, 'pending')
  assert.equal(f.calls.length, 0)
  now += 1000
  assert.equal((await f.post(f.owner, { type: 'githubIdentity.poll' })).result.githubAuthorizationStatus.state, 'connected')
  const owner = (await f.request(f.owner, 'snapshot')).result
  const member = (await f.request(f.member, 'snapshot')).result
  assert.deepEqual(owner.githubIdentity, { available: true, login: 'octocat' })
  assert.deepEqual(member.githubIdentity, { available: true })
  for (const text of [JSON.stringify(owner), JSON.stringify(member), await readFile(f.file, 'utf8')]) {
    assert.ok(!text.includes('ghu_test_private'))
    assert.ok(!text.includes('ghr_test_private'))
    assert.ok(!text.includes('private-device-code'))
  }
  const persisted = JSON.parse(await readFile(f.file, 'utf8'))
  const binding = persisted.teams.find(team => team.id === f.organizationId).githubUsers[0]
  assert.match(binding.credential, /^v1\./)
  assert.equal(binding.login, 'octocat')
  const restored = new TeamStore(f.file, undefined, { app: { setup: () => ({ configured: true }) }, users: f.users })
  assert.equal(restored.snapshot(f.owner.token, f.organizationId).githubIdentity.login, 'octocat')
  await f.post(f.member, { type: 'githubIdentity.start' })
  now += 1000
  const duplicate = await f.post(f.member, { type: 'githubIdentity.poll' })
  assert.equal(duplicate.status, 400)
  assert.deepEqual((await f.request(f.member, 'snapshot')).result.githubIdentity, { available: true })
  assert.equal((await f.post(f.owner, { type: 'githubIdentity.disconnect' })).status, 200)
  assert.deepEqual((await f.request(f.owner, 'snapshot')).result.githubIdentity, { available: true })
  assert.equal(JSON.parse(await readFile(f.file, 'utf8')).teams.find(team => team.id === f.organizationId).githubUsers.length, 0)
})

test('external account directory projects verified Issue identities only to authorized administrators', async t => {
  const f = await fixture(t)
  const admin = await f.store.authenticate({ type: 'register', name: 'Other Admin', email: 'admin@example.test', password: 'fixture-password-only' })
  const guest = await f.store.authenticate({ type: 'register', name: 'Guest', email: 'guest@example.test', password: 'fixture-password-only' })
  const invite = f.command(f.owner, { type: 'organization.invite', email: admin.account.email, role: 'admin', spaces: [] })
  f.command(admin, { type: 'organization.join', code: invite.code })
  const guestInvite = f.command(f.owner, { type: 'organization.invite', email: guest.account.email, role: 'guest', spaces: [f.space.id] })
  f.command(guest, { type: 'organization.join', code: guestInvite.code })
  const hook = f.command(f.owner, { type: 'githubTasks.rotateWebhook' }).githubTaskWebhook
  const now = Date.now() + 2000
  const deliver = async (at, accounts, title = 'Issue') => {
    const body = JSON.stringify({ action: 'edited', repository: { full_name: 'acme/repo', private: true },
      issue: { number: 4, title, body: '', state: 'open', updated_at: new Date(at).toISOString(), assignees: accounts } })
    const response = await fetch(`${f.base}/api/webhooks/github/${hook.id}`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-github-event': 'issues', 'x-hub-signature-256': `sha256=${createHmac('sha256', hook.secret).update(body).digest('hex')}` } })
    assert.equal(response.status, 200)
  }
  const directory = user => f.store.snapshot(user.token, f.organizationId).externalAccounts
  assert.deepEqual(directory(f.owner), [])
  await deliver(now, [{ id: 12345, login: 'octocat' }, { id: 77, login: 'unlinked' }])
  assert.deepEqual(directory(f.owner).map(item => [item.id, item.sources]), [['12345', ['issue-sync']], ['77', ['issue-sync']]])
  assert.deepEqual(directory(admin), [])
  f.command(f.owner, { type: 'space.member', id: f.space.id, accountId: admin.account.id, role: 'member' })
  assert.equal(directory(admin).length, 2)
  f.command(f.owner, { type: 'space.member', id: f.space.id, accountId: admin.account.id, role: null })
  assert.deepEqual(directory(admin), [])
  assert.equal(directory(f.member), undefined)
  assert.equal(directory(guest), undefined)
  const realNow = Date.now
  let clock = realNow()
  Date.now = () => clock
  try {
    await f.post(f.owner, { type: 'githubIdentity.start' })
    clock += 1000
    await f.post(f.owner, { type: 'githubIdentity.poll' })
  } finally { Date.now = realNow }
  const linked = directory(f.owner).find(item => item.id === '12345')
  assert.deepEqual(linked.sources, ['issue-sync', 'authorization'])
  assert.equal(linked.member.id, f.owner.account.id)
  assert.ok(!JSON.stringify(directory(f.owner)).includes('ghu_test_private'))
  await f.post(f.owner, { type: 'githubIdentity.disconnect' })
  assert.deepEqual(directory(f.owner).find(item => item.id === '12345').sources, ['issue-sync'])
  await deliver(now + 1000, [{ id: 77, login: 'renamed' }])
  await deliver(now, [{ id: 12345, login: 'octocat' }])
  assert.deepEqual(directory(f.owner).map(item => item.account), ['renamed'])
  const task = f.store.snapshot(f.owner.token, f.organizationId).project.tasks[0]
  f.command(f.owner, { type: 'task.delete', id: task.id, ifUpdatedAt: task.updatedAt })
  assert.deepEqual(directory(f.owner), [])
  await deliver(now + 2000, [{ id: 78, login: 'newuser' }], 'Other')
  assert.deepEqual(directory(f.owner), [])
  f.command(f.owner, { type: 'githubTasks.disconnect' })
  assert.deepEqual(directory(f.owner), [])
})

test('signed Issue updates manage several imported members and preserve locally added handlers', async t => {
  const f = await fixture(t, { exportTasks: false })
  const manual = await f.store.authenticate({ type: 'register', name: 'Local', email: 'local@example.test', password: 'fixture-password-only' })
  const invite = f.command(f.owner, { type: 'organization.invite', email: manual.account.email, role: 'member', spaces: [f.space.id] })
  f.command(manual, { type: 'organization.join', code: invite.code })
  f.command(f.owner, { type: 'project.multipleAssignees', spaceId: f.space.id, enabled: true })
  const actualNow = Date.now
  let now = actualNow()
  Date.now = () => now
  const remote = [{ id: 11, login: 'first' }, { id: 22, login: 'second' }]
  try {
    for (const [index, user] of [f.owner, f.member].entries()) {
      f.users.identity = async () => remote[index]
      assert.equal((await f.post(user, { type: 'githubIdentity.start' })).status, 200)
      now += 1000
      assert.equal((await f.post(user, { type: 'githubIdentity.poll' })).result.githubAuthorizationStatus.state, 'connected')
    }
  } finally { Date.now = actualNow }
  const hook = f.command(f.owner, { type: 'githubTasks.rotateWebhook' }).githubTaskWebhook
  const deliver = async (updatedAt, assignees) => {
    const body = JSON.stringify({ action: 'edited', repository: { full_name: 'acme/repo', private: true },
      issue: { number: 6, title: 'Shared issue', body: '', state: 'open', updated_at: new Date(updatedAt).toISOString(), assignees } })
    const response = await fetch(`${f.base}/api/webhooks/github/${hook.id}`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-github-event': 'issues', 'x-hub-signature-256': `sha256=${createHmac('sha256', hook.secret).update(body).digest('hex')}` } })
    assert.equal(response.status, 200)
  }
  const task = () => f.store.snapshot(f.owner.token, f.organizationId).project.tasks.find(item => item.githubIssue?.number === 6)
  const ids = () => task().assignees.map(item => item.id).sort()
  await deliver(now, [...remote, { id: 99, login: 'outside' }])
  assert.deepEqual(ids(), [f.owner.account.id, f.member.account.id].sort())
  assert.equal(task().githubIssue.importedAssignees, undefined)
  f.command(f.owner, { type: 'task.update', id: task().id, ifUpdatedAt: task().updatedAt, patch: { assignment: { mode: 'modify', add: [{ kind: 'member', id: manual.account.id }] } } })
  await deliver(now + 1000, [remote[1]])
  assert.deepEqual(ids(), [f.member.account.id, manual.account.id].sort())
  await deliver(now + 2000, undefined)
  assert.deepEqual(ids(), [f.member.account.id, manual.account.id].sort())
  await deliver(now + 3000, [])
  await deliver(now + 1000, remote)
  assert.deepEqual(ids(), [manual.account.id])
})

test('downgrade revokes GitHub identity, queued comments and in-flight authorization', async t => {
  const f = await fixture(t, { exportComments: true })
  const realNow = Date.now
  let now = realNow()
  Date.now = () => now
  t.after(() => { Date.now = realNow })
  const connect = async () => {
    await f.post(f.member, { type: 'githubIdentity.start' })
    now += 1000
    assert.equal((await f.post(f.member, { type: 'githubIdentity.poll' })).result.githubAuthorizationStatus.state, 'connected')
  }
  await connect()
  assert.equal(f.store.snapshot(f.member.token, f.organizationId).githubIdentity.login, 'octocat')
  f.app.createIssue = async (_team, _repo, input) => ({ number: 9, title: input.title, body: input.body, state: 'open', updatedAt: now, assignees: [] })
  let comments = 0
  f.app.ensureUserComment = async () => { comments++ }
  const task = f.command(f.owner, { type: 'task.create', spaceId: f.space.id, input: { title: 'Task', description: '' } }).id
  await f.store.processGitHubJobs()
  f.command(f.member, { type: 'task.comment', id: task, body: 'Queued' })
  let finishPoll, entered
  const started = new Promise(resolve => { entered = resolve })
  f.users.poll = async () => { entered(); return new Promise(resolve => { finishPoll = resolve }) }
  await f.post(f.member, { type: 'githubIdentity.start' })
  now += 1000
  const polling = f.post(f.member, { type: 'githubIdentity.poll' })
  await started
  f.command(f.owner, { type: 'organization.member', accountId: f.member.account.id, role: 'guest' })
  assert.equal(f.store.snapshot(f.member.token, f.organizationId).githubIdentity.login, undefined)
  assert.equal((await f.post(f.member, { type: 'githubIdentity.start' })).status, 400)
  f.command(f.owner, { type: 'organization.member', accountId: f.member.account.id, role: 'member' })
  finishPoll({ state: 'authorized', authorization: { accessToken: 'ghu_test_private' } })
  assert.equal((await polling).result.githubAuthorizationStatus.state, 'expired')
  assert.equal(f.store.snapshot(f.member.token, f.organizationId).githubIdentity.login, undefined)
  await f.store.processGitHubJobs()
  assert.equal(comments, 0)
  assert.ok(!JSON.parse(await readFile(f.file, 'utf8')).githubJobs.some(job => job.kind === 'comment'))
  f.users.poll = async () => ({ state: 'authorized', authorization: { accessToken: 'ghu_test_private' } })
  await connect()
  assert.equal(f.store.snapshot(f.member.token, f.organizationId).githubIdentity.login, 'octocat')
  const legacy = JSON.parse(await readFile(f.file, 'utf8'))
  const legacyTeam = legacy.teams.find(team => team.id === f.organizationId)
  legacyTeam.members.find(item => item.accountId === f.member.account.id).role = 'guest'
  legacyTeam.slackWorkspace = { id: 'T123', name: 'Legacy', connectedAt: now, credential: 'sealed' }
  legacy.slackIdentities = [{ organizationId: f.organizationId, accountId: f.member.account.id, workspaceId: 'T123', userId: 'U123', connectedAt: now }]
  const legacyFile = `${f.file}.legacy`
  await writeFile(legacyFile, JSON.stringify(legacy))
  const old = new TeamStore(legacyFile, undefined, { app: f.app, users: f.users })
  const oldView = old.snapshot(f.member.token, f.organizationId)
  assert.equal(oldView.githubIdentity.login, undefined)
  assert.equal(oldView.slackIdentity.identity, undefined)
  old.command(f.owner.token, f.organizationId, { type: 'organization.member', accountId: f.member.account.id, role: 'member' })
  const promoted = old.snapshot(f.member.token, f.organizationId)
  assert.equal(promoted.githubIdentity.login, undefined)
  assert.equal(promoted.slackIdentity.identity, undefined)
  const cleaned = JSON.parse(await readFile(legacyFile, 'utf8'))
  assert.ok(!cleaned.teams.find(team => team.id === f.organizationId).githubUsers.some(link => link.accountId === f.member.account.id))
  assert.ok(!cleaned.slackIdentities.some(link => link.accountId === f.member.account.id))
  const unavailable = new TeamStore(f.file, undefined, { app: f.app })
  assert.deepEqual(unavailable.snapshot(f.member.token, f.organizationId).githubIdentity, { available: false, login: 'octocat' })
  await unavailable.githubIdentityCommand(f.member.token, f.organizationId, { type: 'githubIdentity.disconnect' })
  assert.equal(unavailable.snapshot(f.member.token, f.organizationId).githubIdentity, undefined)
})

test('cancel invalidates a pending and an in-flight device poll', async t => {
  const f = await fixture(t)
  const realNow = Date.now
  let now = realNow()
  Date.now = () => now
  t.after(() => { Date.now = realNow })
  await f.post(f.owner, { type: 'githubIdentity.start' })
  await f.post(f.owner, { type: 'githubIdentity.cancel' })
  assert.equal((await f.post(f.owner, { type: 'githubIdentity.poll' })).result.githubAuthorizationStatus.state, 'expired')
  let resolvePoll
  let entered
  const started = new Promise(resolve => { entered = resolve })
  f.users.poll = async () => { entered(); return new Promise(resolve => { resolvePoll = resolve }) }
  await f.post(f.owner, { type: 'githubIdentity.start' })
  now += 1000
  const polling = f.post(f.owner, { type: 'githubIdentity.poll' })
  await started
  await f.post(f.owner, { type: 'githubIdentity.cancel' })
  resolvePoll({ state: 'authorized', authorization: { accessToken: 'ghu_test_private' } })
  assert.equal((await polling).result.githubAuthorizationStatus.state, 'expired')
  assert.deepEqual((await f.request(f.owner, 'snapshot')).result.githubIdentity, { available: true })
  assert.ok(!(await readFile(f.file, 'utf8')).includes('ghu_test_private'))
})



test('personal identity attributes exports and reconciles assignees without removing unrelated GitHub users', async t => {
  const f = await fixture(t, { exportComments: true })
  const realNow = Date.now
  let now = realNow()
  Date.now = () => now
  t.after(() => { Date.now = realNow })
  await f.post(f.owner, { type: 'githubIdentity.start' })
  now += 1000
  assert.equal((await f.post(f.owner, { type: 'githubIdentity.poll' })).result.githubAuthorizationStatus.state, 'connected')
  const calls = []
  let remote
  f.app.createIssue = async (_team, _repo, input, actor) => {
    calls.push({ kind: 'create', input, actor })
    return remote = { number: 91, title: input.title, body: input.body, state: 'open', updatedAt: now, assignees: [] }
  }
  f.app.ensureUserComment = async (_team, _repo, number, input, actor) => { calls.push({ kind: 'comment', number, input, actor }) }
  f.app.getIssue = async () => remote
  f.app.updateIssue = async (_team, _repo, number, patch, actor) => {
    calls.push({ kind: 'update', number, patch, actor })
    if (patch.assignees) remote.assignees = patch.assignees.map(login => ({ id: login === 'octocat' ? 12345 : 999, login }))
    return remote = { ...remote, ...patch, assignees: remote.assignees, updatedAt: now }
  }
  const taskId = f.command(f.owner, { type: 'task.create', spaceId: f.space.id, input: { title: 'Attributed task', description: 'Details' } }).id
  await f.store.processGitHubJobs()
  const creation = calls.find(call => call.kind === 'create')
  assert.equal(creation.input.title, 'Attributed task')
  assert.deepEqual(creation.actor, { accessToken: 'ghu_test_private', id: 12345 })
  f.command(f.owner, { type: 'task.comment', id: taskId, body: 'Connected comment' })
  f.command(f.member, { type: 'task.comment', id: taskId, body: 'Unconnected comment' })
  await f.store.processGitHubJobs()
  await f.store.processGitHubJobs()
  const comments = calls.filter(call => call.kind === 'comment')
  assert.equal(comments.length, 1)
  assert.equal(comments[0].number, 91)
  assert.match(comments[0].input.body, /Connected comment/)
  assert.ok(comments[0].input.marker)
  assert.deepEqual(comments[0].actor, { accessToken: 'ghu_test_private', id: 12345 })
  const hook = f.command(f.owner, { type: 'githubTasks.rotateWebhook' }).githubTaskWebhook
  remote.assignees = [{ id: 12345, login: 'octocat' }, { id: 999, login: 'unrelated' }]
  const payload = { action: 'assigned', repository: { full_name: 'acme/repo', private: true }, issue: { number: 91, title: remote.title, body: remote.body, state: 'open', updated_at: new Date(now + 1000).toISOString(), assignees: remote.assignees } }
  const body = JSON.stringify(payload)
  const response = await fetch(`${f.base}/api/webhooks/github/${hook.id}`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-github-event': 'issues', 'x-hub-signature-256': `sha256=${createHmac('sha256', hook.secret).update(body).digest('hex')}` } })
  assert.equal(response.status, 200)
  const task = f.store.snapshot(f.owner.token, f.organizationId).project.tasks.find(item => item.id === taskId)
  assert.deepEqual(task.assignee, { kind: 'member', id: f.owner.account.id })
  f.command(f.owner, { type: 'task.update', id: taskId, patch: { assignee: null } })
  await f.store.processGitHubJobs()
  const update = calls.find(call => call.kind === 'update' && call.patch.assignees)
  assert.deepEqual(update.patch.assignees, ['unrelated'])
})


test('refreshes expiring personal authorization and persists only rotated ciphertext', async t => {
  const f = await fixture(t)
  const realNow = Date.now
  let now = realNow()
  Date.now = () => now
  t.after(() => { Date.now = realNow })
  f.users.poll = async () => ({ state: 'authorized', authorization: { accessToken: 'ghu_old_secret', expiresAt: now + 30000, refreshToken: 'ghr_old_secret', refreshExpiresAt: now + 1000000 } })
  let refreshes = 0
  f.users.refresh = async token => {
    assert.equal(token, 'ghr_old_secret')
    refreshes++
    return { accessToken: 'ghu_new_secret', expiresAt: now + 3600000, refreshToken: 'ghr_new_secret', refreshExpiresAt: now + 7200000 }
  }
  await f.post(f.owner, { type: 'githubIdentity.start' })
  now += 1000
  await f.post(f.owner, { type: 'githubIdentity.poll' })
  const before = JSON.parse(await readFile(f.file, 'utf8')).teams.find(team => team.id === f.organizationId).githubUsers[0].credential
  let actor
  f.app.createIssue = async (_team, _repo, input, user) => {
    actor = user
    return { number: 91, title: input.title, body: input.body, state: 'open', updatedAt: now, assignees: [] }
  }
  f.command(f.owner, { type: 'task.create', spaceId: f.space.id, input: { title: 'Refresh task', description: '' } })
  await f.store.processGitHubJobs()
  assert.equal(refreshes, 1)
  assert.deepEqual(actor, { id: 12345, accessToken: 'ghu_new_secret' })
  const persisted = await readFile(f.file, 'utf8')
  const after = JSON.parse(persisted).teams.find(team => team.id === f.organizationId).githubUsers[0].credential
  assert.notEqual(after, before)
  for (const secret of ['ghu_old_secret', 'ghr_old_secret', 'ghu_new_secret', 'ghr_new_secret']) assert.ok(!persisted.includes(secret))
})

test('disconnect cancels queued private comments and never falls back for authored creates', async t => {
  const f = await fixture(t, { exportComments: true })
  const realNow = Date.now
  let now = realNow()
  Date.now = () => now
  t.after(() => { Date.now = realNow })
  await f.post(f.owner, { type: 'githubIdentity.start' })
  now += 1000
  await f.post(f.owner, { type: 'githubIdentity.poll' })
  const creates = [], comments = []
  f.app.createIssue = async (_team, _repo, input, actor) => {
    creates.push({ input, actor })
    return { number: 91, title: input.title, body: input.body, state: 'open', updatedAt: now, assignees: [] }
  }
  f.app.ensureUserComment = async (...args) => { comments.push(args) }
  const existing = f.command(f.owner, { type: 'task.create', spaceId: f.space.id, input: { title: 'Existing issue', description: '' } }).id
  await f.store.processGitHubJobs()
  assert.equal(creates.length, 1)
  f.command(f.owner, { type: 'task.comment', id: existing, body: 'Private queued comment' })
  f.command(f.owner, { type: 'task.create', spaceId: f.space.id, input: { title: 'Queued authored issue', description: '' } })
  await f.post(f.owner, { type: 'githubIdentity.disconnect' })
  await f.store.processGitHubJobs()
  await f.store.processGitHubJobs()
  assert.equal(creates.length, 1)
  assert.equal(comments.length, 0)
  const persisted = JSON.parse(await readFile(f.file, 'utf8'))
  assert.ok(!persisted.githubJobs.some(job => job.kind === 'comment'))
})
