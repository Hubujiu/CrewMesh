import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createGitLabApi } from '../out/team-server/team/gitlab-api.js'
import { createTeamServer } from '../out/team-server/team/server.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

const host = 'https://git.tencent.com', serviceToken = 'gongfeng-service-token', memberToken = 'gongfeng-member-token'
const service = { id: 501, username: 'service' }, member = { id: 502, username: 'member' }
const settings = { exportTasks: true, exportComments: true, linkMergeRequests: true, linkCommits: true, closeOnMerge: true, includePublic: false }
const issue = (iid, extra = {}) => ({ id: 1000 + iid, iid, project_id: 71, title: `Issue ${iid}`, description: 'Remote description', state: 'opened', confidential: false, updated_at: new Date().toISOString(), author: member, assignees: [member], ...extra })
const note = (id, body, author = member) => ({ id, body, author, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), system: false })

function vendor() {
  const records = [], projects = new Map([['group/private', { id: 71, path_with_namespace: 'group/private', visibility_level: 0, issues: [], notes: new Map(), hooks: new Map() }], ['group/public', { id: 72, path_with_namespace: 'group/public', visibility_level: 20, issues: [], notes: new Map(), hooks: new Map() }]])
  let nextIssue = 200, nextNote = 500, nextHook = 900, deleteMode = 'ok'
  const send = (status, value, headers = {}) => new Response(value === undefined ? null : JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', ...headers } })
  async function fetch(target, init) {
    const url = new URL(target); assert.equal(url.origin, host); assert.ok(url.pathname.startsWith('/api/v3/')); assert.equal(init.redirect, 'error'); assert.equal(url.searchParams.has('private_token'), false)
    const actor = init.headers['PRIVATE-TOKEN'] === serviceToken ? service : init.headers['PRIVATE-TOKEN'] === memberToken ? member : undefined
    const path = url.pathname.slice('/api/v3'.length), parts = path.split('/').slice(1), body = init.body ? JSON.parse(init.body) : {}
    records.push({ path, method: init.method, actor: actor?.id, body, query: Object.fromEntries(url.searchParams) })
    if (!actor) return send(401, {})
    if (path === '/user') return send(200, actor)
    if (parts[0] !== 'projects') return send(404)
    const key = decodeURIComponent(parts[1]), p = projects.get(key) ?? [...projects.values()].find(project => String(project.id) === key)
    if (!p) return send(404)
    const tail = parts.slice(2)
    if (!tail.length) return send(200, { id: p.id, path_with_namespace: p.path_with_namespace, visibility_level: p.visibility_level })
    if (tail[0] === 'hooks') { if (init.method === 'GET') return send(200, [...p.hooks.values()]); if (init.method === 'DELETE') { p.hooks.delete(Number(tail[1])); return send(204) }; const hook = { ...body, id: Number(tail[1]) || nextHook++, project_id: p.id }; p.hooks.set(hook.id, hook); return send(200, hook) }
    if (tail[0] === 'merge_request' && tail[1] === 'iid') return send(200, { id: 8042, iid: Number(tail[2]), target_project_id: p.id })
    if (tail[0] === 'merge_requests' && tail[2] === 'notes') { if (tail[1] !== '8042') return send(404); const notes = p.notes.get('mr/8042') ?? []; p.notes.set('mr/8042', notes); if (init.method === 'GET') return send(200, notes); const created = note(nextNote++, body.body, actor); notes.push(created); return send(201, created) }
    if (tail[0] !== 'issues') return send(404)
    if (!tail[1]) {
      if (init.method === 'POST') { const created = issue(nextIssue++, { project_id: p.id, title: body.title, description: body.description, author: actor }); p.issues.push(created); return send(201, created) }
      const page = Number(url.searchParams.get('page') || 1), size = 2, items = p.issues.slice((page - 1) * size, page * size)
      return send(200, items, { 'X-Next-Page': page * size < p.issues.length ? String(page + 1) : '' })
    }
    if (tail[1] === 'iid') { const found = p.issues.find(item => item.iid === Number(tail[2])); if (!found) return send(404); if (init.method === 'PUT') Object.assign(found, { title: body.title ?? found.title, description: body.description ?? found.description, state: body.state_event === 'close' ? 'closed' : body.state_event === 'reopen' ? 'opened' : found.state }); return send(200, found) }
    const found = p.issues.find(item => item.id === Number(tail[1])); if (!found || tail[2] !== 'notes') return send(404)
    const notes = p.notes.get(found.id) ?? []; p.notes.set(found.id, notes)
    if (!tail[3]) { if (init.method === 'GET') return send(200, notes, { 'X-Next-Page': '' }); const created = note(nextNote++, body.body, actor); notes.push(created); return send(201, created) }
    if (init.method === 'DELETE' && deleteMode === 'unsupported') return send(405)
    const index = notes.findIndex(item => item.id === Number(tail[3])); if (index < 0) return send(404)
    if (init.method === 'GET') return send(200, notes[index])
    if (init.method === 'PUT') { notes[index].body = body.body; return send(200, notes[index]) }
    if (init.method === 'DELETE') { if (deleteMode === 'unsupported') return send(405); if (deleteMode === 'false404') return send(404); notes.splice(index, 1); return send(204) }
    return send(404)
  }
  return { fetch, records, projects, setDeleteMode: mode => { deleteMode = mode } }
}
async function fixture(t) {
  const remote = vendor(), dir = await mkdtemp(join(tmpdir(), 'crewmesh-gongfeng-')), file = join(dir, 'state.json')
  const api = createGitLabApi({ env: { CREWMESH_GITLAB_TOKEN_KEY: Buffer.alloc(32, 191).toString('base64') }, fetch: remote.fetch })
  const store = new TeamStore(file, ...Array(11).fill(undefined), { api, publicUrl: 'https://crewmesh.fixture.test' })
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'gongfeng@example.test', password: 'gongfeng-test-password' })
  const { organizationId: org, spaces: [space] } = store.snapshot(owner.token, null), server = await listenForTestHttp(createTeamServer(store)), base = `http://127.0.0.1:${server.address().port}`
  t.after(async () => { await new Promise(done => server.close(done)); await rm(dir, { recursive: true, force: true }) })
  const raw = input => fetch(`${base}/api/workspace`, { method: 'POST', headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ method: 'command', organizationId: org, input: { ...input, kind: 'gongfeng' } }) })
  const cmd = async input => { const response = await raw(input), result = await response.json(); assert.equal(response.status, 200, result.error); return result.result }
  const view = () => store.snapshot(owner.token, org), drain = async () => { for (let i = 0; i < 30; i++) await store.processGitLabJobs() }
  const post = (hook, event, payload, extra = {}) => fetch(base + new URL(hook.url).pathname, { method: 'POST', headers: { 'X-Event': event, 'X-Token': hook.token, 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(payload) })
  const bind = async (project = 'group/private', extra = {}) => cmd({ type: 'gitlab.saveRule', ...settings, project, spaceId: space.id, importHistory: false, ...extra })
  return { remote, store, owner, org, space, file, raw, cmd, view, drain, post, bind }
}
const connect = f => f.cmd({ type: 'gitlab.connect', instance: host, token: serviceToken })
const issueEvent = item => ({ object_kind: 'issue', project_id: item.project_id, object_attributes: { id: item.id, iid: item.iid, project_id: item.project_id } })

test('Gongfeng: personal first, projects, history, privacy and authenticated issue/note hooks', async t => {
  const f = await fixture(t), p = f.remote.projects.get('group/private')
  await f.cmd({ type: 'gitlab.linkAccount', token: memberToken }); await connect(f)
  assert.equal(f.view().gitlab.gongfeng.personal.username, 'member')
  const { id } = await f.bind('71'), hook = [...p.hooks.values()][0]
  assert.ok(f.remote.records.some(item => item.path === '/projects/71'))
  const good = issue(1), secret = issue(2, { confidential: true }), unknown = issue(3, { confidential: undefined })
  p.issues.push(good, secret, unknown); p.notes.set(good.id, [note(101, 'Historical comment')])
  const invalid = await f.post(hook, 'Issue Hook', issueEvent(good), { 'X-Gitlab-Token': 'wrong-secret' }); assert.equal(invalid.status, 401)
  const eventConflict = await f.post(hook, 'Issue Hook', issueEvent(good), { 'X-Gitlab-Event': 'Push Hook' }); assert.equal(eventConflict.status, 400)
  const result = await f.post(hook, 'Issue Hook', issueEvent(good)); assert.equal(result.status, 200)
  await f.post(hook, 'Issue Hook', issueEvent(secret)); await f.post(hook, 'Issue Hook', issueEvent(unknown))
  await f.cmd({ type: 'gitlab.importHistory', id }); await f.drain()
  const titles = f.view().project.tasks.map(item => item.title); assert.ok(titles.includes(good.title)); assert.ok(!titles.includes(secret.title)); assert.ok(!titles.includes(unknown.title))
  const task = () => f.view().project.tasks.find(item => item.title === good.title)
  assert.match(task().external.url, /\/group\/private\/issues\/1$/); assert.ok(task().comments.some(item => item.body === 'Historical comment'))
  assert.ok(f.remote.records.some(item => item.path === '/projects/71/issues' && item.query.page === '2'))
  assert.ok(f.remote.records.some(item => item.path === '/projects/71/issues/1001/notes'))
  const n = note(102, 'Webhook comment'); p.notes.get(good.id).push(n)
  const payload = { object_kind: 'note', project_id: 71, issue: { id: 1001, iid: 1, project_id: 71 }, object_attributes: { id: 102, noteable_id: 1001, noteable_type: 'Issue', project_id: 71 } }
  await f.post(hook, 'Note Hook', payload); await f.post(hook, 'Note Hook', payload); await f.drain()
  assert.equal(task().comments.filter(item => item.body === 'Webhook comment').length, 1)
  assert.doesNotMatch(await readFile(f.file, 'utf8'), /gongfeng-(service|member)-token/)
})

test('Gongfeng: outbound personal issue and comment lifecycle', async t => {
  const f = await fixture(t), p = f.remote.projects.get('group/private'); await f.cmd({ type: 'gitlab.linkAccount', token: memberToken }); await connect(f); await f.bind()
  const { id } = f.store.command(f.owner.token, f.org, { type: 'task.create', spaceId: f.space.id, input: { title: 'Local issue', description: 'Local body' } }); await f.drain()
  const remote = p.issues.find(item => item.title === 'Local issue'); assert.ok(remote); assert.equal(remote.author.id, member.id)
  const task = () => f.view().project.tasks.find(item => item.id === id)
  f.store.command(f.owner.token, f.org, { type: 'task.update', id, patch: { title: 'Updated issue', status: 'done' } }); await f.drain(); assert.equal(remote.title, 'Updated issue'); assert.equal(remote.state, 'closed')
  const { id: commentId } = f.store.command(f.owner.token, f.org, { type: 'task.comment', id, body: 'Outbound personal comment' }); await f.drain()
  const comment = p.notes.get(remote.id).find(item => item.body.includes('Outbound personal comment')); assert.equal(comment.author.id, member.id)
  const local = () => task().comments.find(item => item.id === commentId)
  f.store.command(f.owner.token, f.org, { type: 'task.commentEdit', id, commentId, ifRevision: local().revision ?? 0, body: 'Edited comment' }); await f.drain(); assert.match(comment.body, /Edited comment/)
  f.store.command(f.owner.token, f.org, { type: 'task.commentDelete', id, commentId, ifRevision: local().revision }); await f.drain(); assert.ok(!p.notes.get(remote.id).includes(comment))
  assert.ok(f.remote.records.some(item => item.method === 'DELETE' && item.path === `/projects/71/issues/${remote.id}/notes/${comment.id}`))
})

test('Gongfeng: push and MR hooks link canonical URLs, close task, and use global MR id for backlink', async t => {
  const f = await fixture(t), p = f.remote.projects.get('group/private'); await connect(f); await f.bind('group/private', { exportTasks: false, exportComments: false })
  const hook = [...p.hooks.values()][0], { id } = f.store.command(f.owner.token, f.org, { type: 'task.create', spaceId: f.space.id, input: { title: 'Code task', description: '' } })
  const task = () => f.view().project.tasks.find(item => item.id === id), now = new Date().toISOString(), sha = 'ab1234' + '0'.repeat(34)
  const push = { object_kind: 'push', project_id: 71, commits: [{ id: sha, message: `Fix ${task().key}`, timestamp: now }] }
  const mr = state => ({ object_kind: 'merge_request', project_id: 71, object_attributes: { id: 8042, iid: 42, target_project_id: 71, state, title: `Fix ${task().key}`, updated_at: now } })
  await f.post(hook, 'Push Hook', push); await f.post(hook, 'Push Hook', push); await f.post(hook, 'Merge Request Hook', mr('opened')); await f.post(hook, 'Merge Request Hook', mr('opened')); await f.drain()
  assert.equal(task().gitlabLinks.length, 2); assert.equal(task().gitlabLinks.find(item => item.kind === 'commit').url, `${host}/group/private/commit/${sha}`); assert.equal(task().gitlabLinks.find(item => item.kind === 'pull_request').url, `${host}/group/private/merge_requests/42`)
  assert.ok(f.remote.records.some(item => item.path === '/projects/71/merge_request/iid/42')); assert.equal(p.notes.get('mr/8042').filter(n => n.body.includes('CrewMesh')).length, 1)
  await f.post(hook, 'Merge Request Hook', mr('merged')); assert.equal(task().status, 'done')
})

test('Gongfeng: public backlink requires explicit opt-in', async t => {
  const f = await fixture(t), p = f.remote.projects.get('group/public'); await connect(f)
  assert.equal((await f.raw({ type: 'gitlab.saveRule', ...settings, project: 'group/public', spaceId: f.space.id, importHistory: false })).status, 400)
  await f.bind('group/public', { exportTasks: false, exportComments: false }); const hook = [...p.hooks.values()][0]
  const one = issue(1, { project_id: 72 }), two = issue(2, { project_id: 72 }); p.issues.push(one, two)
  await f.post(hook, 'Issue Hook', issueEvent(one)); await f.drain(); assert.equal((p.notes.get(one.id) ?? []).length, 0)
  await f.cmd({ type: 'gitlab.backlinks', target: 'issue', private: true, public: true }); await f.post(hook, 'Issue Hook', issueEvent(two)); await f.drain(); assert.ok((p.notes.get(two.id) ?? []).some(n => n.body.includes('CrewMesh')))
})

test('Gongfeng: comment deletion confirms 404 and rejects 405 or remaining resource', async () => {
  const remote = vendor(), p = remote.projects.get('group/private'), item = issue(8), entry = note(180, 'Keep me')
  p.issues.push(item); p.notes.set(item.id, [entry])
  const api = createGitLabApi({ env: { CREWMESH_GITLAB_TOKEN_KEY: Buffer.alloc(32, 191).toString('base64') }, fetch: remote.fetch })
  const client = { instance: host, token: memberToken }, project = { id: 71, path: 'group/private' }
  remote.setDeleteMode('unsupported')
  await assert.rejects(api.changeNote(client, project, 8, entry.id), error => [405, 422].includes(error.status))
  remote.setDeleteMode('false404')
  await assert.rejects(api.changeNote(client, project, 8, entry.id), error => error.status === 422)
  p.notes.set(item.id, [])
  remote.setDeleteMode('unsupported')
  await assert.rejects(api.changeNote(client, project, 8, entry.id), error => [405, 422].includes(error.status))
  remote.setDeleteMode('false404')
  await api.changeNote(client, project, 8, entry.id)
})

