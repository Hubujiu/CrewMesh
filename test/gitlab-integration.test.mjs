import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { jiHuGitLabUrl } from '../out/team-server/shared/gitlab.js'
import { createGitLabApi } from '../out/team-server/team/gitlab-api.js'
import { createTeamServer } from '../out/team-server/team/server.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { fixtureInstance, fixtureMemberToken, fixtureOrgToken, fixturePrivate, fixturePublic, fixtureTeamUrl, fixtureTokenKey,
  issueFixture, memberUser, noteFixture, orgUser, startGitLabFixture } from './fixtures/gitlab-server.mjs'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

const registration = (name, email) => ({ type: 'register', name, email, password: 'gitlab-acceptance-password' })
const options = { exportTasks: true, exportComments: true, linkMergeRequests: true, linkCommits: true, closeOnMerge: false, includePublic: false }
const oldDate = '2020-05-01T00:00:00Z'

async function fixture(t) {
  const vendor = await startGitLabFixture()
  const dir = await mkdtemp(join(tmpdir(), 'crewmesh-gitlab-'))
  const stateFile = join(dir, 'state.json')
  const api = createGitLabApi({ env: { CREWMESH_GITLAB_INSTANCES: fixtureInstance, CREWMESH_GITLAB_TOKEN_KEY: fixtureTokenKey }, fetch: vendor.fetch })
  const open = (publicUrl = fixtureTeamUrl) => new TeamStore(stateFile, ...Array(11).fill(undefined), { api, publicUrl })
  const store = open()
  const owner = await store.authenticate(registration('Workspace Owner', 'gitlab-owner@example.test'))
  const { organizationId: org, spaces: [space] } = store.snapshot(owner.token, null)
  const server = await listenForTestHttp(createTeamServer(store))
  const base = `http://127.0.0.1:${server.address().port}`
  const stopTeam = async () => { if (server.listening) await new Promise(done => server.close(done)) }
  t.after(async () => {
    await stopTeam()
    await vendor.close()
    await rm(dir, { recursive: true, force: true })
  })
  const raw = (input, token = owner.token) => fetch(`${base}/api/workspace`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ method: 'command', organizationId: org, input }) })
  const git = async (input, kind = 'selfHosted', token = owner.token) => {
    const response = await raw({ ...input, kind }, token)
    const json = await response.json()
    assert.equal(response.status, 200, json.error)
    return json.result
  }
  const connect = (kind = 'selfHosted') => git({ type: 'gitlab.connect', instance: kind === 'jihu' ? jiHuGitLabUrl : fixtureInstance, token: fixtureOrgToken }, kind)
  const c = (input, service = store) => service.command(owner.token, org, input)
  const view = (service = store) => service.snapshot(owner.token, org)
  const bind = (extra = {}, kind = 'selfHosted') => git({ type: 'gitlab.saveRule', ...options, project: fixturePrivate, spaceId: space.id, importHistory: false, ...extra }, kind)
  const hook = (project = 71) => [...vendor.projects.get(project).hooks.values()][0]
  const post = (handle, event, data, key = handle.token) => {
    const url = new URL(handle.url)
    return fetch(base + url.pathname, { method: 'POST', headers: { 'X-Gitlab-Token': key, 'X-Gitlab-Event': event, 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
  }
  const ticket = async (object_attributes, project = 71, handle = hook(project)) => {
    const result = await post(handle, 'Issue Hook', { object_kind: 'issue', project: { id: project }, object_attributes, user: object_attributes.author, assignees: object_attributes.assignees })
    assert.equal(result.status, 200)
    return (await result.json()).applied
  }
  const drain = async (count = 20, service = store) => {
    for (let i = 0; i < count; i++) await service.processGitLabJobs()
  }
  return { store, owner, org, space, vendor, raw, git, c, view, hook, post, ticket, connect, bind, drain, open, stateFile, stopTeam }
}

test('configured origins and actual project rights gate both GitLab connections and account linking', async t => {
  const f = await fixture(t)
  const response = await f.raw({ type: 'gitlab.connect', kind: 'selfHosted', instance: 'https://unauthorized.fixture.test', token: fixtureOrgToken })
  assert.equal(response.status, 400)
  assert.equal(f.vendor.records.length, 0)
  assert.equal((await f.raw({ type: 'gitlab.connect', kind: 'selfHosted', instance: fixtureInstance, token: 'wrong-fixture-token' })).status, 400)
  await f.connect()
  await f.connect('jihu')
  await f.git({ type: 'gitlab.linkAccount', token: fixtureMemberToken })
  assert.equal(f.view().gitlab.selfHosted.connection.identity.username, orgUser.username)
  assert.equal(f.view().gitlab.selfHosted.personal.username, memberUser.username)
  assert.equal(f.view().gitlab.jihu.connection.instance, jiHuGitLabUrl)
  assert.equal(f.view().gitlab.jihu.personal, undefined)
  assert.ok(f.vendor.records.some(item => item.origin === jiHuGitLabUrl && item.endpoint === '/user'))
  assert.doesNotMatch(JSON.stringify(f.view()), /fixture-member-token|fixture-organization-token/)
  assert.doesNotMatch(await readFile(f.stateFile, 'utf8'), /fixture-member-token|fixture-organization-token/)
  assert.equal(f.open().snapshot(f.owner.token, f.org).gitlab.selfHosted.personal.expiresAt, '2030-01-01')

  const ownerOnly = await f.store.authenticate(registration('Ordinary member', 'gitlab-member@example.test'))
  const { code } = f.c({ type: 'organization.invite', role: 'member', spaces: [] })
  f.store.command(ownerOnly.token, null, { type: 'organization.join', code })
  const denied = await f.raw({ type: 'gitlab.disconnect', kind: 'selfHosted' }, ownerOnly.token)
  assert.equal(denied.status, 400)
  assert.equal(f.store.snapshot(ownerOnly.token, f.org).gitlab.selfHosted.connection.identity, undefined)
  const duplicate = await f.raw({ type: 'gitlab.linkAccount', kind: 'selfHosted', token: fixtureMemberToken }, ownerOnly.token)
  assert.equal(duplicate.status, 400)

  await f.bind()
  const hook = f.hook()
  assert.equal(hook.push_events, true)
  assert.equal(hook.confidential_note_events, false)
  assert.match(hook.url, /^https:\/\/crewmesh\.fixture\.test\/api\/webhooks\/gitlab\//)
  await f.git({ type: 'gitlab.disconnect' })
  assert.equal(f.vendor.projects.get(71).hooks.size, 0)
  assert.equal(f.view().gitlab.selfHosted.connection, undefined)
  assert.equal(f.view().gitlab.selfHosted.personal, undefined)
  assert.equal(f.view().gitlab.jihu.connection.instance, jiHuGitLabUrl)
  assert.equal((await f.post(hook, 'Issue Hook', {})).status, 401)
})

test('GitLab project webhooks deduplicate Issue updates, attribute members, and paginate history with comments', async t => {
  const f = await fixture(t)
  await f.connect()
  await f.git({ type: 'gitlab.linkAccount', token: fixtureMemberToken })
  const { id } = await f.bind()
  const hook = f.hook()
  const project = f.vendor.projects.get(71)
  const old = issueFixture(5, 'Historical row', { updated_at: oldDate })
  const confidential = issueFixture(6, 'Confidential issue', { confidential: true })
  const latest = issueFixture(7, 'New GitLab issue')
  project.issues.push(old, confidential, latest)
  project.notes.set('issues/5', [noteFixture(99, 'Historical issue comment'), noteFixture(100, 'Private note', { internal: true })])
  assert.equal(await f.ticket(old), 0)
  assert.equal(await f.ticket(confidential), 0)
  assert.equal((await f.post(hook, 'Issue Hook', { project: { id: 71 } }, orgUser.username)).status, 401)
  const foreign = await f.post(hook, 'Issue Hook', { object_kind: 'issue', project: { id: 999 }, object_attributes: latest })
  assert.equal((await foreign.json()).applied, 0)
  assert.equal(await f.ticket(latest), 1)
  await f.ticket(latest)
  await f.drain()
  const hydrated = f.view().project.tasks
  assert.equal(hydrated.length, 1)
  assert.equal(hydrated[0].creatorId, f.owner.account.id)
  assert.equal(hydrated[0].assignee.id, f.owner.account.id)
  assert.equal(hydrated[0].external.url, `${fixtureInstance}/${fixturePrivate}/-/issues/7`)
  const remoteNote = noteFixture(102, 'Linked author speaking', { author: memberUser })
  const notes = () => f.view().project.tasks.find(task => task.id === hydrated[0].id).comments
  const notePayload = { object_kind: 'note', project: { id: 71 }, object_attributes: remoteNote, user: memberUser, issue: latest }
  await f.post(hook, 'Note Hook', notePayload)
  await f.post(hook, 'Note Hook', notePayload)
  assert.equal(notes().length, 1)
  assert.equal(notes()[0].authorId, f.owner.account.id)
  assert.match(notes()[0].authorName, /Workspace Owner/)
  const closed = { ...latest, title: 'Closed in GitLab', state: 'closed', updated_at: new Date(Date.now() + 1000).toISOString() }
  Object.assign(latest, closed)
  await f.ticket(closed)
  await f.ticket(issueFixture(7, 'Late older edit', { updated_at: oldDate }))
  assert.equal(f.view().project.tasks[0].title, 'Closed in GitLab')
  assert.equal(f.view().project.tasks[0].status, 'done')
  await f.git({ type: 'gitlab.importHistory', id })
  await f.drain()
  assert.equal(f.view().gitlab.selfHosted.rules[0].history, 'complete')
  assert.deepEqual(f.view().project.tasks.map(task => task.title).sort(), ['Closed in GitLab', 'Historical row'])
  assert.deepEqual(f.view().project.tasks.find(task => task.title === 'Historical row').comments.map(comment => comment.body), ['Historical issue comment'])
  assert.ok(f.vendor.records.some(item => item.endpoint === '/projects/71/issues' && item.search.page === '2'))
  assert.equal(project.notes.get('issues/7').filter(note => note.body.includes('CrewMesh 任务')).length, 1)
  assert.doesNotMatch(JSON.stringify(f.view()), new RegExp(hook.token))
})

test('outbound GitLab Issue and comment writes use linked identities, survive restart and recover a lost create response', async t => {
  const f = await fixture(t)
  await f.connect()
  await f.git({ type: 'gitlab.linkAccount', token: fixtureMemberToken })
  await f.bind()
  const project = f.vendor.projects.get(71)
  f.vendor.interruptNextCreation()
  const { id } = f.c({ type: 'task.create', spaceId: f.space.id, input: { title: 'Desktop issue', description: 'Created from the workspace', assignee: { kind: 'member', id: f.owner.account.id } } })
  await f.drain(1)
  assert.equal(project.issues.length, 1)
  assert.match(f.view().gitlab.selfHosted.rules[0].syncError, /503/)
  await f.stopTeam()
  const restarted = f.open()
  await delay(4200)
  await f.drain(10, restarted)
  const task = () => f.view(restarted).project.tasks.find(task => task.id === id)
  const [remote] = project.issues
  assert.equal(remote.author.id, memberUser.id)
  assert.equal(remote.assignees[0].id, memberUser.id)
  assert.match(task().external.url, new RegExp(`/issues/${remote.iid}$`))
  assert.equal(project.issues.length, 1)
  assert.ok(f.vendor.records.some(item => item.endpoint === '/projects/71/issues' && item.search.in === 'description' && item.search.search))
  f.c({ type: 'task.update', id, patch: { status: 'done', title: 'Fixed from desktop' } }, restarted)
  await f.drain(10, restarted)
  assert.equal(remote.state, 'closed')
  assert.equal(remote.title, 'Fixed from desktop')
  const { id: commentId } = f.c({ type: 'task.comment', id, body: 'Personal outbound remark' }, restarted)
  await f.drain(10, restarted)
  const remoteComment = project.notes.get(`issues/${remote.iid}`).find(note => note.body.includes('Personal outbound'))
  assert.equal(remoteComment.author.id, memberUser.id)
  const local = () => task().comments.find(item => item.id === commentId)
  f.c({ type: 'task.commentEdit', id, commentId, ifRevision: local().revision ?? 0, body: 'Edited outbound remark' }, restarted)
  await f.drain(10, restarted)
  assert.match(remoteComment.body, /Edited outbound/)
  f.c({ type: 'task.commentDelete', id, commentId, ifRevision: local().revision }, restarted)
  await f.drain(10, restarted)
  assert.equal(project.notes.get(`issues/${remote.iid}`).some(note => note.id === remoteComment.id), false)
  project.visibility = 'public'
  f.c({ type: 'task.update', id, patch: { title: 'Workspace-only text' } }, restarted)
  await f.drain(3, restarted)
  assert.equal(remote.title, 'Fixed from desktop')
  assert.match(f.view(restarted).gitlab.selfHosted.rules[0].syncError, /已公开/)
})

test('JiHu code events build same-instance links, respect public backlink opt-in, and update a task on merge', async t => {
  const f = await fixture(t)
  await f.connect('jihu')
  const rejected = await f.raw({ type: 'gitlab.saveRule', kind: 'jihu', ...options, project: fixturePublic, spaceId: f.space.id, importHistory: false })
  assert.equal(rejected.status, 400)
  await f.bind({ project: fixturePublic, closeOnMerge: true, exportTasks: false, exportComments: false }, 'jihu')
  const hook = f.hook(72)
  const id = f.c({ type: 'task.create', spaceId: f.space.id, input: { title: 'UI task', description: '' } }).id
  const task = () => f.view().project.tasks.find(task => task.id === id)
  const sha = '681a5f' + '0'.repeat(34)
  await f.post(hook, 'Push Hook', { object_kind: 'push', project_id: 72, ref: 'refs/heads/ui-work', commits: [{ id: sha, message: `Fix ${task().key}`, url: 'https://ignored.fixture.test/' }] })
  const mergeRequest = (state, action) => f.post(hook, 'Merge Request Hook', { object_kind: 'merge_request', project: { id: 72 }, object_attributes: {
    iid: 118, target_project_id: 72, state, action, updated_at: new Date().toISOString(), title: `Follow up ${task().key}`, source_branch: 'ui-work',
  } })
  await mergeRequest('opened', 'open')
  assert.equal(task().gitlabLinks.length, 2)
  assert.equal(task().gitlabLinks[0].url, `${jiHuGitLabUrl}/${fixturePublic}/-/commit/${sha}`)
  await f.drain(4)
  assert.equal(f.vendor.projects.get(72).notes.size, 0)
  await f.git({ type: 'gitlab.backlinks', target: 'merge', private: true, public: true }, 'jihu')
  await f.git({ type: 'gitlab.backlinks', target: 'issue', private: false, public: true }, 'jihu')
  await mergeRequest('merged', 'merge')
  assert.equal(task().status, 'done')
  assert.equal(task().gitlabLinks.find(link => link.kind === 'pull_request').state, 'merged')
  await mergeRequest('opened', 'update')
  assert.equal(task().gitlabLinks.find(link => link.kind === 'pull_request').state, 'merged')
  const issue = issueFixture(201, 'Public project issue')
  f.vendor.projects.get(72).issues.push(issue)
  await f.ticket(issue, 72, hook)
  await f.drain()
  const vendorNotes = f.vendor.projects.get(72).notes
  assert.match(vendorNotes.get('merge_requests/118')[0].body, /CrewMesh 任务/)
  assert.match(vendorNotes.get('issues/201')[0].body, /CrewMesh 任务/)
  assert.deepEqual(f.view().gitlab.jihu.issueBacklinks, { private: false, public: true })
})
