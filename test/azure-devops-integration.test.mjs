import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createAzureDevOpsApi } from '../out/team-server/team/azure-devops-api.js'
import { createTeamServer } from '../out/team-server/team/server.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'
import { createAzureVendor, azureEnv, azureTokenKey, azureOrganization, azureIdentity, projectId, publicProjectId, repositoryId, publicRepositoryId, workItem } from './fixtures/azure-devops-vendor.mjs'

async function fixture(t) {
  const remote = createAzureVendor(), dir = await mkdtemp(join(tmpdir(), 'crewmesh-azure-')), file = join(dir, 'state.json')
  const api = createAzureDevOpsApi({ env: azureEnv, fetch: remote.fetch })
  const open = () => new TeamStore(file, ...Array(12).fill(undefined), { api, publicUrl: 'https://crewmesh.fixture.test', tokenKey: azureTokenKey })
  const store = open(), owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'azure@example.test', password: 'azure-test-password' })
  const { organizationId: org, spaces: [space] } = store.snapshot(owner.token, null), server = await listenForTestHttp(createTeamServer(store)), base = `http://127.0.0.1:${server.address().port}`
  t.after(async () => { await new Promise(done => server.close(done)); await rm(dir, { recursive: true, force: true }) })
  const raw = input => fetch(`${base}/api/workspace`, { method: 'POST', headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ method: 'command', organizationId: org, input }) })
  const cmd = async input => { const response = await raw(input), json = await response.json(); assert.equal(response.status, 200, json.error); return json.result }
  const view = (service = store) => service.snapshot(owner.token, org), drain = async (service = store, count = 40) => { for (let i = 0; i < count; i++) await service.processAzureDevOpsJobs() }
  const post = (hook, payload, password = `${hook.consumerInputs.basicAuthUsername}:${hook.consumerInputs.basicAuthPassword}`) => fetch(base + new URL(hook.consumerInputs.url).pathname, { method: 'POST', headers: { Authorization: `Basic ${Buffer.from(password).toString('base64')}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
  const event = (eventType, pid, resource) => ({ id: randomUUID(), eventType, publisherId: 'tfs', resourceContainers: { project: { id: pid } }, resource })
  return { remote, api, open, store, owner, org, space, file, base, cmd, raw, view, drain, post, event }
}
async function personal(f) { const { azureAuthorizationUrl } = await f.cmd({ type: 'azure.startPersonal', organization: azureOrganization }); const state = new URL(azureAuthorizationUrl).searchParams.get('state'); const callback = `${f.base}/api/azure-devops/oauth/callback?state=${state}&code=fixture-code`; assert.equal((await fetch(callback)).status, 200); return callback }
async function connect(f) { await f.cmd({ type: 'azure.connect', organization: azureOrganization }) }
const hookFor = (f, event, pid = projectId) => [...f.remote.hooks.values()].find(h => h.eventType === event && h.publisherInputs.projectId === pid)

test('Azure Entra personal consent survives restart and callback replay is rejected', async t => {
  const f = await fixture(t), callback = await personal(f)
  assert.equal(f.view().azureDevOps.personal.name, 'Azure Member')
  assert.notEqual((await fetch(callback)).status, 200)
  assert.equal(f.open().snapshot(f.owner.token, f.org).azureDevOps.personal.id, azureIdentity.id)
  assert.doesNotMatch(await readFile(f.file, 'utf8'), /personal-refresh-token|fixture-client-secret/)
  await connect(f); assert.equal(f.view().azureDevOps.projects.length, 2); assert.equal(f.view().azureDevOps.repositories.length, 2); assert.equal(f.view().azureDevOps.linkCommits, false)
})

test('Azure Repos validates webhook credentials and scope, fetches PR/push and controls backlinks', async t => {
  const f = await fixture(t); await personal(f); await connect(f)
  await f.cmd({ type: 'azure.enableRepository', repositoryId, spaceId: f.space.id })
  const hook = hookFor(f, 'git.pullrequest.created'); assert.equal(hook.consumerInputs.basicAuthUsername, 'crewmesh'); assert.match(hook.consumerInputs.basicAuthPassword, /^[A-Za-z0-9_-]{43}$/); assert.equal(hook.consumerInputs.resourceDetailsToSend, ''); const { id } = f.store.command(f.owner.token, f.org, { type: 'task.create', spaceId: f.space.id, input: { title: 'Task for code', description: '' } })
  const task = () => f.view().project.tasks.find(t => t.id === id)
  f.remote.pulls.set(`${repositoryId}/42`, { pullRequestId: 42, repository: { id: repositoryId, project: { id: projectId } }, title: `Fix ${task().key}`, description: '', status: 'active', createdBy: azureIdentity })
  const payload = f.event('git.pullrequest.created', projectId, { pullRequestId: 42, repository: { id: repositoryId, project: { id: projectId } } })
  assert.equal((await f.post(hook, payload, 'crewmesh:wrong')).status, 401)
  const foreign = f.event('git.pullrequest.created', publicProjectId, payload.resource); assert.equal((await (await f.post(hook, foreign)).json()).applied, 0)
  assert.equal((await (await f.post(hook, payload)).json()).applied, 1); await f.drain(); assert.equal(task().azureLinks.length, 1)
  assert.equal(f.remote.threads.get(`${repositoryId}/42`).length, 1)
  await f.post(hook, payload); await f.drain(); assert.equal(task().azureLinks.length, 1); assert.equal(f.remote.threads.get(`${repositoryId}/42`).length, 1)
  const pushHook = hookFor(f, 'git.push'), sha = 'a'.repeat(40), push = f.event('git.push', projectId, { pushId: 7, repository: { id: repositoryId, project: { id: projectId } } })
  f.remote.pushes.set(`${repositoryId}/7`, { pushId: 7, repository: { id: repositoryId, project: { id: projectId } }, commits: [{ commitId: sha, comment: `Fix ${task().key}` }], refUpdates: [{ name: 'refs/heads/main' }], pushedBy: azureIdentity, date: new Date().toISOString() })
  await f.post(pushHook, push); await f.drain(); assert.equal(task().azureLinks.length, 1)
  await f.cmd({ type: 'azure.linkOptions', pullRequests: true, commits: true }); await f.post(pushHook, { ...push, id: randomUUID() }); await f.drain(); assert.equal(task().azureLinks.length, 2)
  await f.cmd({ type: 'azure.disconnect' }); assert.equal(f.remote.hooks.size, 0); assert.equal((await f.post(hook, payload)).status, 401)
})

test('Azure Boards imports history, applies webhook and exports revision guarded work items', async t => {
  const f = await fixture(t); await personal(f); await connect(f)
  const old = workItem(1); f.remote.items.set(1, old)
  const { id: rule } = await f.cmd({ type: 'azure.saveRule', projectId, spaceId: f.space.id, exportTasks: true, importHistory: true }); await f.drain()
  assert.ok(f.view().project.tasks.some(task => task.title === 'Azure issue 1')); assert.equal(f.view().azureDevOps.rules[0].history, 'complete')
  const incoming = workItem(2); f.remote.items.set(2, incoming); const hook = hookFor(f, 'workitem.created')
  const event = f.event('workitem.created', projectId, { id: 2, projectId }); assert.equal((await (await f.post(hook, event)).json()).applied, 1); await f.drain(); assert.ok(f.view().project.tasks.some(task => task.title === 'Azure issue 2'))
  const { id } = f.store.command(f.owner.token, f.org, { type: 'task.create', spaceId: f.space.id, input: { title: 'Local export', description: 'Local' } }); await f.drain()
  const created = [...f.remote.items.values()].find(item => item.fields['System.Title'] === 'Local export'); assert.ok(created); assert.match(created.fields['System.Tags'], /^crewmesh-/)
  f.store.command(f.owner.token, f.org, { type: 'task.update', id, patch: { title: 'Updated locally' } }); await f.drain(); assert.equal(created.fields['System.Title'], 'Updated locally'); assert.ok(f.remote.records.some(r => r.method === 'PATCH' && r.body[0].path === '/rev'))
  await f.cmd({ type: 'azure.removeRule', id: rule }); assert.equal([...f.remote.hooks.values()].filter(h => h.eventType.startsWith('workitem.')).length, 0)
})

test('Azure public PR backlink is opt-in and queued deliveries survive restart', async t => {
  const f = await fixture(t); await connect(f); await f.cmd({ type: 'azure.enableRepository', repositoryId: publicRepositoryId, spaceId: f.space.id })
  const hook = hookFor(f, 'git.pullrequest.created', publicProjectId), { id } = f.store.command(f.owner.token, f.org, { type: 'task.create', spaceId: f.space.id, input: { title: 'Public code task', description: '' } })
  const task = service => f.view(service).project.tasks.find(item => item.id === id)
  const add = number => { f.remote.pulls.set(`${publicRepositoryId}/${number}`, { pullRequestId: number, repository: { id: publicRepositoryId, project: { id: publicProjectId } }, title: `Fix ${task(f.store).key}`, status: 'active', createdBy: azureIdentity }); return f.event('git.pullrequest.created', publicProjectId, { pullRequestId: number, repository: { id: publicRepositoryId, project: { id: publicProjectId } } }) }
  assert.equal((await (await f.post(hook, add(1))).json()).applied, 1)
  const restarted = f.open(); await f.drain(restarted); assert.equal(task(restarted).azureLinks.length, 1); assert.equal(f.remote.threads.size, 0)
  await f.cmd({ type: 'azure.backlinks', private: true, public: true }); await f.post(hook, add(2)); await f.drain(); assert.equal(f.remote.threads.get(`${publicRepositoryId}/2`).length, 1)
})

test('Azure Boards walks WIQL history pages and recovers interrupted creation without duplicates', async t => {
  const f = await fixture(t); await personal(f); await connect(f)
  for (let i = 1; i <= 101; i++) f.remote.items.set(i, workItem(i))
  await f.cmd({ type: 'azure.saveRule', projectId, spaceId: f.space.id, exportTasks: true, importHistory: true }); await f.drain(f.store, 10)
  assert.equal(f.view().project.tasks.length, 101); assert.ok(f.remote.records.some(r => r.path.endsWith('/_apis/wit/wiql') && r.body.query.includes('[System.Id] > 100')))
  f.remote.interruptNextCreate(); f.store.command(f.owner.token, f.org, { type: 'task.create', spaceId: f.space.id, input: { title: 'Interrupted export', description: '' } }); await f.drain(f.store, 2)
  assert.equal([...f.remote.items.values()].filter(item => item.fields['System.Title'] === 'Interrupted export').length, 1)
  await new Promise(resolve => setTimeout(resolve, 4200)); const restarted = f.open(); await f.drain(restarted, 10)
  assert.equal([...f.remote.items.values()].filter(item => item.fields['System.Title'] === 'Interrupted export').length, 1)
  assert.ok(f.remote.records.some(r => r.path.endsWith('/_apis/wit/wiql') && r.body.query.includes('[System.Tags] CONTAINS')))
})
