import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createTeamServer } from '../out/team-server/team/server.js'
import { TeamStore } from './fixtures/team-store.mjs'

async function fixture(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-github-sync-'))
  const file = join(directory, 'workspace.json')
  const calls = []
  let isPrivate = true
  const app = {
    setup: () => ({ configured: true }),
    check: async (...args) => { calls.push(['check', ...args]); return { private: isPrivate } },
    issues: async (...args) => { calls.push(['issues', ...args]); return options.history?.(args[2]) ?? { items: [], hasNext: false } },
    createIssue: async (...args) => { calls.push(['create', ...args]); return { number: 91, title: args[2].title, body: args[2].body, state: 'open', updatedAt: Date.now() } },
    updateIssue: async (...args) => { calls.push(['update', ...args]); return { number: args[2], title: args[3].title ?? 'Updated', body: args[3].body ?? '', state: args[3].state ?? 'open', updatedAt: Date.now() } },
    ensureBacklink: async (...args) => { calls.push(['backlink', ...args]) },
  }
  const store = new TeamStore(file, undefined, { app, publicUrl: 'https://tasks.example.test' })
  const { token } = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'fixture-password-only' })
  const { organizationId, spaces: [space] } = store.snapshot(token, null)
  const command = input => store.command(token, organizationId, input)
  command({ type: 'githubTasks.configure', organization: 'acme', repositories: ['acme/repo'], spaceIds: [space.id], linkPullRequests: true, linkCommits: false, branchFormat: 'identifier' })
  const server = await listenForTestHttp(createTeamServer(store))
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await rm(directory, { recursive: true, force: true }) })
  const base = `http://127.0.0.1:${server.address().port}`
  const postCommand = input => fetch(`${base}/api/workspace`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ method: 'command', organizationId, input }) })
  assert.equal((await postCommand({ type: 'githubTasks.verifyApp', repository: 'acme/repo' })).status, 200)
  command({ type: 'githubTasks.saveIssueRule', repository: 'acme/repo', spaceId: space.id, enabled: true, exportTasks: true, includePublic: false, importHistory: !!options.history })
  const hook = command({ type: 'githubTasks.rotateWebhook' }).githubTaskWebhook
  const deliver = async (kind, payload) => {
    const body = JSON.stringify(payload)
    const response = await fetch(`${base}/api/webhooks/github/${hook.id}`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-github-event': kind, 'x-hub-signature-256': `sha256=${createHmac('sha256', hook.secret).update(body).digest('hex')}` } })
    assert.equal(response.status, 200)
    return response.json()
  }
  const tasks = () => store.snapshot(token, organizationId).project.tasks
  return { app, calls, command, deliver, file, organizationId, postCommand, setPrivate: value => { isPrivate = value }, space, store, tasks, token }
}
const payload = (action, number, title, state = 'open', updated = Date.now(), repo = 'acme/repo') => ({
  action, repository: { full_name: repo, private: true }, issue: { number, title, body: 'Issue details', state, updated_at: new Date(updated).toISOString() },
})

test('signed issue events sync once, update and close, and ignore unrelated repositories across restart', async t => {
  const f = await fixture(t)
  const now = Date.now() + 2000
  await f.deliver('issues', payload('opened', 1, 'Opened', 'open', now, 'acme/other'))
  assert.equal(f.tasks().length, 0)
  const opened = payload('opened', 1, 'Opened', 'open', now)
  await f.deliver('issues', opened)
  await f.deliver('issues', opened)
  assert.equal(f.tasks().length, 1)
  await f.deliver('issues', payload('edited', 1, 'Edited', 'open', now + 1000))
  assert.equal(f.tasks()[0].title, 'Edited')
  await f.deliver('issues', payload('closed', 1, 'Edited', 'closed', now + 2000))
  assert.equal(f.tasks()[0].status, 'done')
  const restored = new TeamStore(f.file, undefined, { app: f.app, publicUrl: 'https://tasks.example.test' }).snapshot(f.token, f.organizationId)
  assert.equal(restored.project.tasks.length, 1)
  assert.equal(restored.project.tasks[0].title, 'Edited')
})

test('history pages import and local task changes export; public repositories require opt in', async t => {
  const f = await fixture(t, { history: page => ({ items: [{ number: page, title: `History ${page}`, body: '', state: 'open', updatedAt: Date.now() }], hasNext: page === 1 }) })
  await f.store.processGitHubJobs()
  await f.store.processGitHubJobs()
  assert.deepEqual(f.tasks().map(task => task.title).sort(), ['History 1', 'History 2'])
  const id = f.command({ type: 'task.create', spaceId: f.space.id, input: { title: 'Local', description: 'Details' } }).id
  await f.store.processGitHubJobs()
  assert.ok(f.calls.some(call => call[0] === 'create' && call[3].title === 'Local'))
  f.command({ type: 'task.update', id, patch: { title: 'Local changed' } })
  await f.store.processGitHubJobs()
  assert.ok(f.calls.some(call => call[0] === 'update' && call[3] === 91 && call[4].title === 'Local changed'))
  f.setPrivate(false)
  f.command({ type: 'task.create', spaceId: f.space.id, input: { title: 'Private local', description: 'Sensitive' } })
  await f.store.processGitHubJobs()
  assert.ok(!f.calls.some(call => call[0] === 'create' && call[3].title === 'Private local'))
})

test('issue and pull request backlinks use the configured HTTPS origin', async t => {
  const f = await fixture(t)
  f.command({ type: 'githubTasks.backlinks', target: 'issue', private: true, public: false })
  f.command({ type: 'githubTasks.backlinks', target: 'pull_request', private: true, public: false })
  await f.deliver('issues', payload('opened', 5, 'Issue with backlink', 'open', Date.now() + 2000))
  await f.store.processGitHubJobs()
  const task = f.tasks()[0]
  await f.deliver('pull_request', { action: 'opened', repository: { full_name: 'acme/repo', private: true }, pull_request: { number: 6, title: `Fix ${task.key}`, body: null, state: 'open', merged: false, draft: false, head: { ref: 'feature/fix' }, updated_at: new Date().toISOString() } })
  await f.store.processGitHubJobs()
  const links = f.calls.filter(call => call[0] === 'backlink')
  assert.deepEqual(links.map(call => call[3]).sort(), [5, 6])
  for (const call of links) assert.match(call[4].body, /https:\/\/tasks\.example\.test\//)
})

test('status-only update preserves a long upstream issue body', async t => {
  const f = await fixture(t)
  const longBody = 'Remote content '.repeat(2500)
  const event = payload('opened', 42, 'Long remote issue', 'open', Date.now() + 2000)
  event.issue.body = longBody
  await f.deliver('issues', event)
  const task = f.tasks()[0]
  let upstream = { number: 42, title: event.issue.title, body: longBody, state: 'open', updatedAt: Date.now() }
  const patches = []
  f.app.updateIssue = async (_team, _repo, number, patch) => {
    assert.equal(number, 42)
    patches.push(patch)
    upstream = { ...upstream, ...patch }
    return upstream
  }
  f.command({ type: 'task.update', id: task.id, patch: { status: 'done' } })
  await f.store.processGitHubJobs()
  assert.deepEqual(patches, [{ state: 'closed' }])
  assert.equal(upstream.body, longBody)
  assert.equal(upstream.title, event.issue.title)
})

test('restart recovers an ambiguous create by marker without a duplicate', async t => {
  const f = await fixture(t)
  let remote
  let creates = 0
  f.app.createIssue = async (_team, _repo, input) => {
    creates++
    remote = { number: 77, title: input.title, body: input.body, state: 'open', updatedAt: Date.now() }
    throw new Error('connection lost after create')
  }
  f.app.issues = async () => ({ items: remote ? [remote] : [], hasNext: false })
  f.app.updateIssue = async (_team, _repo, number, patch) => {
    assert.equal(number, 77)
    remote = { ...remote, ...patch, updatedAt: Date.now() }
    return remote
  }
  const id = f.command({ type: 'task.create', spaceId: f.space.id, input: { title: 'Recover me', description: 'details' } }).id
  await f.store.processGitHubJobs()
  assert.equal(creates, 1)
  const { readFile, writeFile } = await import('node:fs/promises')
  const persisted = JSON.parse(await readFile(f.file, 'utf8'))
  assert.equal(persisted.githubJobs.length, 1)
  persisted.githubJobs[0].after = 0
  await writeFile(f.file, JSON.stringify(persisted))
  const restored = new TeamStore(f.file, undefined, { app: f.app, publicUrl: 'https://tasks.example.test' })
  await restored.processGitHubJobs()
  assert.equal(creates, 1)
  assert.equal(restored.snapshot(f.token, f.organizationId).project.tasks.find(task => task.id === id).githubIssue.number, 77)
})
