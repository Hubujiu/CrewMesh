import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createGitLabApi } from '../out/team-server/team/gitlab-api.js'
import { createTeamServer } from '../out/team-server/team/server.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

const orgToken = 'fixture-v5-organization-token', memberToken = 'fixture-v5-member-token'
const key = Buffer.alloc(32, 191).toString('base64')
const origins = { gitee: 'https://gitee.com', gitcode: 'https://gitcode.com' }
const apiOrigins = { gitee: 'https://gitee.com', gitcode: 'https://api.gitcode.com' }
const user = { id: 'account-123', login: 'member' }, service = { id: 'account-456', login: 'service' }
const options = { exportTasks: true, exportComments: true, linkMergeRequests: true, linkCommits: true, closeOnMerge: false, includePublic: false }
const issue = (number, title, extra = {}) => ({ number: String(number), title, body: 'Issue body', state: 'open', user, assignee: user, updated_at: new Date().toISOString(), security_hole: false, visibility_reason: 'public', ...extra })
const note = (id, body, author = user) => ({ id, body, user: author, created_at: new Date().toISOString(), updated_at: new Date().toISOString() })

function vendor(kind) {
  const records = [], projects = new Map(['private', 'public'].map((name, index) => [name, { id: 71 + index, full_name: `workspace/${name}`, private: name === 'private', issues: [], notes: new Map(), hooks: new Map() }]))
  let nextIssue = 200, nextNote = 500, nextHook = 900
  const send = (status, value) => new Response(value === undefined ? null : JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
  const fetch = async (target, init) => {
    const url = new URL(target)
    assert.equal(url.origin, apiOrigins[kind]); assert.equal(init.redirect, 'error'); assert.ok(url.pathname.startsWith('/api/v5/'))
    assert.equal(url.searchParams.has('access_token'), false)
    const token = init.headers.Authorization?.replace(/^(?:token|Bearer) /, '')
    const actor = token === orgToken ? service : token === memberToken ? user : undefined
    const path = url.pathname.slice('/api/v5'.length), parts = path.split('/').slice(1)
    const body = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : init.body ? JSON.parse(init.body) : {}
    records.push({ path, method: init.method, actor: actor?.id, body, query: Object.fromEntries(url.searchParams) })
    if (!actor) return send(401, {})
    if (path === '/user') return send(200, actor)
    if (parts[0] !== 'repos' || parts[1] !== 'workspace') return send(404)
    const create = parts[2] === 'issues'
    const project = projects.get(create ? body.repo : parts[2])
    if (!project) return send(404)
    const tail = create ? ['issues', parts[3]] : parts.slice(3)
    if (!tail.length) return send(200, { id: project.id, full_name: project.full_name, private: project.private })
    if (tail[0] === 'hooks') {
      if (init.method === 'GET') return send(200, [...project.hooks.values()])
      if (init.method === 'DELETE') { project.hooks.delete(Number(tail[1])); return send(204) }
      const hook = { ...body, id: tail[1] ? Number(tail[1]) : nextHook++ }; project.hooks.set(hook.id, hook); return send(200, hook)
    }
    if (create && init.method === 'POST') { const created = issue(nextIssue++, body.title, { body: body.body, user: actor }); project.issues.push(created); return send(201, created) }
    if (create && init.method === 'PATCH') {
      const found = project.issues.find(i => i.number === tail[1])
      if (!found) return send(404)
      const [close, reopen] = kind === 'gitee' ? ['closed', 'open'] : ['close', 'reopen']
      if (body.state && ![close, reopen].includes(body.state)) return send(400)
      Object.assign(found, { title: body.title ?? found.title, body: body.body ?? found.body, state: body.state === close ? 'closed' : body.state === reopen ? 'open' : found.state })
      return send(200, found)
    }
    if (tail[0] === 'pulls' && tail[2] === 'comments') { const notes = project.notes.get(`pulls/${tail[1]}`) ?? []; project.notes.set(`pulls/${tail[1]}`, notes); if (init.method === 'GET') return send(200, notes); const created = note(nextNote++, body.body, actor); notes.push(created); return send(201, created) }
    if (tail[0] !== 'issues') return send(404)
    if (!tail[1]) { const q = url.searchParams.get('search') ?? url.searchParams.get('q'); const all = project.issues.filter(i => !q || i.body.includes(q) || i.title.includes(q)); const page = Number(url.searchParams.get('page') || 1), size = Number(url.searchParams.get('per_page') || 20); return send(200, all.slice((page - 1) * size, page * size)) }
    if (tail[1] === 'comments') {
      for (const notes of project.notes.values()) { const index = notes.findIndex(n => n.id === Number(tail[2])); if (index >= 0) { if (init.method === 'DELETE') { notes.splice(index, 1); return send(204) } notes[index].body = body.body; return send(200, notes[index]) } }
      return send(404)
    }
    const found = project.issues.find(i => i.number === tail[1]); if (!found) return send(404)
    if (!tail[2]) return send(200, found)
    if (tail[2] === 'comments') { const notes = project.notes.get(found.number) ?? []; project.notes.set(found.number, notes); if (init.method === 'GET') return send(200, notes); const created = note(nextNote++, body.body, actor); notes.push(created); return send(201, created) }
    return send(404)
  }
  return { fetch, records, projects }
}

async function fixture(t, kind) {
  const remote = vendor(kind), dir = await mkdtemp(join(tmpdir(), 'crewmesh-v5-')), file = join(dir, 'state.json')
  const api = createGitLabApi({ env: { CREWMESH_GITLAB_TOKEN_KEY: key }, fetch: remote.fetch })
  const store = new TeamStore(file, ...Array(11).fill(undefined), { api, publicUrl: 'https://crewmesh.fixture.test' })
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: `${kind}@example.test`, password: 'v5-acceptance-password' })
  const { organizationId: org, spaces: [space] } = store.snapshot(owner.token, null)
  const server = await listenForTestHttp(createTeamServer(store)), base = `http://127.0.0.1:${server.address().port}`
  t.after(async () => { await new Promise(done => server.close(done)); await rm(dir, { recursive: true, force: true }) })
  const raw = (input, token = owner.token) => fetch(`${base}/api/workspace`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ method: 'command', organizationId: org, input: { ...input, kind } }) })
  const cmd = async input => { const response = await raw(input), result = await response.json(); assert.equal(response.status, 200, result.error); return result.result }
  const view = () => store.snapshot(owner.token, org)
  const drain = async () => { for (let i = 0; i < 20; i++) await store.processGitLabJobs() }
  const post = (hook, event, payload, token = hook.password) => fetch(base + new URL(hook.url).pathname, { method: 'POST', headers: { [`X-${kind === 'gitee' ? 'Gitee' : 'Gitcode'}-Token`]: token, [`X-${kind === 'gitee' ? 'Gitee' : 'Gitcode'}-Event`]: event, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
  return { remote, store, owner, org, space, raw, cmd, view, drain, post, file }
}

for (const kind of ['gitee', 'gitcode']) test(`${kind}: real store and HTTP synchronize authenticated v5 issues and comments`, async t => {
  const f = await fixture(t, kind), p = f.remote.projects.get('private')
  assert.equal((await f.raw({ type: 'gitlab.connect', instance: origins[kind], token: 'invalid-token-value' })).status, 400)
  await f.cmd({ type: 'gitlab.linkAccount', token: memberToken })
  assert.equal(f.view().gitlab[kind].connection, undefined)
  assert.equal(f.view().gitlab[kind].personal.username, 'member')
  await f.cmd({ type: 'gitlab.connect', instance: origins[kind], token: orgToken })
  assert.equal(f.view().gitlab[kind].personal.username, 'member')
  const { id } = await f.cmd({ type: 'gitlab.saveRule', ...options, project: p.full_name, spaceId: f.space.id, importHistory: false })
  const hook = [...p.hooks.values()][0]; assert.ok(hook); assert.match(hook.url, new RegExp(`/api/webhooks/${kind}/`))
  const good = issue(kind === 'gitee' ? 'IA12BC' : '37', 'Remote issue')
  const secret = issue(kind === 'gitee' ? 'IA12BD' : '38', 'Private issue', { security_hole: true, visibility_reason: 'confidential' })
  const unknown = issue(kind === 'gitee' ? 'IA12BE' : '39', 'Unknown privacy', { security_hole: undefined, visibility_reason: undefined })
  p.issues.push(good, secret, unknown)
  p.notes.set(good.number, [note(101, 'Remote comment')])
  const payload = item => kind === 'gitee' ? { hook_name: 'issue_hooks', repository: { id: p.id }, issue: { number: item.number } } : { object_kind: 'issue', project: { id: p.id }, object_attributes: { iid: Number(item.number), project_id: p.id } }
  assert.equal((await f.post(hook, 'Issue Hook', payload(good), 'wrong-token')).status, 401)
  assert.equal((await f.post(hook, 'Issue Hook', payload(good))).status, 200)
  await f.post(hook, 'Issue Hook', payload(secret)); await f.post(hook, 'Issue Hook', payload(unknown))
  await f.cmd({ type: 'gitlab.importHistory', id }); await f.drain()
  const titles = f.view().project.tasks.map(task => task.title)
  assert.ok(titles.includes('Remote issue')); assert.ok(!titles.includes('Private issue')); assert.ok(!titles.includes('Unknown privacy'))
  const task = f.view().project.tasks.find(item => item.title === 'Remote issue')
  assert.ok(task.comments.some(comment => comment.body === 'Remote comment'))
  assert.match(task.external.url, new RegExp(`/issues/${good.number}$`))
  assert.doesNotMatch(await readFile(f.file, 'utf8'), /fixture-v5-(organization|member)-token/)
  assert.ok(f.remote.records.some(r => r.path === '/user' && r.actor === user.id))
  assert.ok(f.remote.records.some(r => r.path.endsWith(`/issues/${good.number}`)))
  await f.cmd({ type: 'gitlab.disconnect' })
  assert.equal(f.view().gitlab[kind].connection, undefined)
  assert.equal(f.view().gitlab[kind].personal.username, 'member')
  assert.equal(p.hooks.size, 0)
  await f.cmd({ type: 'gitlab.unlinkAccount' })
  assert.equal(f.view().gitlab[kind].personal, undefined)
})

for (const kind of ['gitee', 'gitcode']) test(`${kind}: outbound writes use personal token and public backlinks require opt-in`, async t => {
  const f = await fixture(t, kind), privateRepo = f.remote.projects.get('private'), publicRepo = f.remote.projects.get('public')
  await f.cmd({ type: 'gitlab.connect', instance: origins[kind], token: orgToken })
  await f.cmd({ type: 'gitlab.linkAccount', token: memberToken })
  await f.cmd({ type: 'gitlab.saveRule', ...options, project: privateRepo.full_name, spaceId: f.space.id, importHistory: false })
  const { id } = f.store.command(f.owner.token, f.org, { type: 'task.create', spaceId: f.space.id, input: { title: 'Local issue', description: 'Local body' } })
  await f.drain()
  const created = privateRepo.issues.find(item => item.title === 'Local issue')
  assert.ok(created); assert.equal(created.user.id, user.id)
  f.store.command(f.owner.token, f.org, { type: 'task.update', id, patch: { status: 'done' } })
  await f.drain()
  assert.equal(created.state, 'closed')
  f.store.command(f.owner.token, f.org, { type: 'task.comment', id, body: 'Local comment' })
  await f.drain()
  assert.ok((privateRepo.notes.get(created.number) ?? []).some(item => item.body.includes('Local comment') && item.user.id === user.id))
  const denied = await f.raw({ type: 'gitlab.saveRule', ...options, project: publicRepo.full_name, spaceId: f.space.id, importHistory: false })
  assert.equal(denied.status, 400)
  await f.cmd({ type: 'gitlab.saveRule', ...options, exportTasks: false, exportComments: false, project: publicRepo.full_name, spaceId: f.space.id, importHistory: false })
  const hook = [...publicRepo.hooks.values()][0], remote = issue(kind === 'gitee' ? 'IF33AB' : '57', 'Public issue')
  publicRepo.issues.push(remote)
  const payload = kind === 'gitee' ? { hook_name: 'issue_hooks', repository: { id: publicRepo.id }, issue: { number: remote.number } } : { object_kind: 'issue', project: { id: publicRepo.id }, object_attributes: { iid: Number(remote.number), project_id: publicRepo.id } }
  await f.post(hook, 'Issue Hook', payload); await f.drain()
  assert.equal((publicRepo.notes.get(remote.number) ?? []).length, 0)
  await f.cmd({ type: 'gitlab.backlinks', target: 'issue', private: true, public: true })
  const second = issue(kind === 'gitee' ? 'IF33AC' : '58', 'Public issue opted in')
  publicRepo.issues.push(second)
  const secondPayload = kind === 'gitee' ? { hook_name: 'issue_hooks', repository: { id: publicRepo.id }, issue: { number: second.number } } : { object_kind: 'issue', project: { id: publicRepo.id }, object_attributes: { iid: Number(second.number), project_id: publicRepo.id } }
  await f.post(hook, 'Issue Hook', secondPayload); await f.drain()
  assert.ok((publicRepo.notes.get(second.number) ?? []).some(item => item.body.includes('CrewMesh')))
})

for (const kind of ['gitee', 'gitcode']) test(`${kind}: HTTP code events link, deduplicate, close on merge and backlink`, async t => {
  const f = await fixture(t, kind), p = f.remote.projects.get('private')
  p.private = 1
  await f.cmd({ type: 'gitlab.connect', instance: origins[kind], token: orgToken })
  await f.cmd({ type: 'gitlab.saveRule', ...options, exportTasks: false, exportComments: false, closeOnMerge: true, project: p.full_name, spaceId: f.space.id, importHistory: false })
  const hook = [...p.hooks.values()][0]
  const { id } = f.store.command(f.owner.token, f.org, { type: 'task.create', spaceId: f.space.id, input: { title: 'Code task', description: '' } })
  const task = () => f.view().project.tasks.find(item => item.id === id)
  const sha = 'ab2345' + '0'.repeat(34), timestamp = new Date().toISOString()
  const push = kind === 'gitee' ? { hook_name: 'push_hooks', repository: { id: p.id }, ref: 'refs/heads/test', commits: [{ id: sha, message: `Fix ${task().key}`, timestamp }] } : { object_kind: 'push', project_id: p.id, ref: 'refs/heads/test', commits: [{ id: sha, message: `Fix ${task().key}`, timestamp }] }
  const pr = state => kind === 'gitee' ? { hook_name: 'merge_request_hooks', repository: { id: p.id }, pull_request: { number: 42, title: `Fix ${task().key}`, state: state === 'merged' ? 'closed' : 'open', merged_at: state === 'merged' ? timestamp : null, updated_at: timestamp, base: { repo: { id: p.id } } } } : { object_kind: 'merge_request', project: { id: p.id }, object_attributes: { iid: 42, title: `Fix ${task().key}`, state, target_project_id: p.id, updated_at: timestamp } }
  await f.post(hook, 'Push Hook', push); await f.post(hook, 'Push Hook', push)
  await f.post(hook, 'Merge Request Hook', pr('opened')); await f.post(hook, 'Merge Request Hook', pr('opened'))
  assert.equal(task().gitlabLinks.length, 2)
  const commitPath = kind === 'gitee' ? `/workspace/private/commit/${sha}` : `/workspace/private/commits/detail/${sha}`
  const prPath = kind === 'gitee' ? '/workspace/private/pulls/42' : '/workspace/private/merge_requests/42'
  assert.equal(task().gitlabLinks.find(link => link.kind === 'commit').url, origins[kind] + commitPath)
  assert.equal(task().gitlabLinks.find(link => link.kind === 'pull_request').url, origins[kind] + prPath)
  await f.drain()
  assert.equal((p.notes.get('pulls/42') ?? []).filter(n => n.body.includes('CrewMesh')).length, 1)
  await f.post(hook, 'Merge Request Hook', pr('merged')); await f.post(hook, 'Merge Request Hook', pr('merged'))
  assert.equal(task().status, 'done')
  assert.equal(task().gitlabLinks.find(link => link.kind === 'pull_request').state, 'merged')
})

test('GitCode filters other visibility on public repositories', async t => {
  const f = await fixture(t, 'gitcode'), p = f.remote.projects.get('public')
  p.private = 0
  await f.cmd({ type: 'gitlab.connect', instance: origins.gitcode, token: orgToken })
  const { id } = await f.cmd({ type: 'gitlab.saveRule', ...options, exportTasks: false, exportComments: false, project: p.full_name, spaceId: f.space.id, importHistory: false })
  const other = issue('61', 'Other visibility', { security_hole: undefined, visibility_reason: 'other' })
  const visible = issue('62', 'Public visibility', { security_hole: undefined, visibility_reason: 'public' })
  p.issues.push(other, visible)
  await f.cmd({ type: 'gitlab.importHistory', id }); await f.drain()
  const titles = f.view().project.tasks.map(task => task.title)
  assert.ok(titles.includes('Public visibility')); assert.ok(!titles.includes('Other visibility'))
})
