import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createTapdApi } from '../out/team-server/team/tapd-api.js'
import { createTeamServer } from '../out/team-server/team/server.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { tapdReference } from '../out/team-server/shared/tapd.js'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'
import { createTapdVendor, tapdCompanyId, tapdCredentials, tapdItem, tapdPersonalToken, tapdProjectId, tapdTime } from './fixtures/tapd-vendor.mjs'

const id = n => String(1010104801100000000n + BigInt(n))
const tokenKey = Buffer.alloc(32, 27).toString('base64')

async function fixture(t) {
  const vendor = createTapdVendor()
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-tapd-'))
  const file = join(directory, 'state.json')
  const api = createTapdApi({ fetch: vendor.fetch })
  const open = () => new TeamStore(file, ...Array(13).fill(undefined), { api, tokenKey, publicUrl: 'https://crewmesh.fixture.test' })
  const store = open()
  const actor = await store.authenticate({ type: 'register', name: 'Owner', email: 'tapd-owner@example.test', password: 'test-fixture-password' })
  const initial = store.snapshot(actor.token, null)
  const org = initial.organizationId, spaceId = initial.spaces[0].id
  const server = await listenForTestHttp(createTeamServer(store))
  const base = 'http://127.0.0.1:' + server.address().port
  const close = () => server.listening ? new Promise(resolve => server.close(resolve)) : Promise.resolve()
  t.after(async () => { await close(); await rm(directory, { recursive: true, force: true }) })
  const raw = (input, login = actor) => fetch(base + '/api/workspace', {
    method: 'POST', headers: { Authorization: 'Bearer ' + login.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ method: 'command', organizationId: org, input }),
  })
  const command = async input => {
    const response = await raw(input), value = await response.json()
    assert.equal(response.status, 200, value.error)
    return value.result
  }
  const direct = input => store.command(actor.token, org, input)
  const view = (service = store) => service.snapshot(actor.token, org)
  const drain = async (service = store, maximum = 20) => {
    for (let i = 0; i < maximum && await service.processTapdJobs(); i++) { /* Each cycle commits one page or event. */ }
  }
  const bind = () => command({ type: 'tapd.bind', label: '验收实例', companyId: tapdCompanyId, ...tapdCredentials })
  const destination = instanceId => ({ instanceId, projectId: tapdProjectId, spaceId })
  const webhook = (credentials, event, form = false) => fetch(base + new URL(credentials.url).pathname, {
    method: 'POST', headers: { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' },
    body: form ? new URLSearchParams(event) : typeof event === 'string' ? event : JSON.stringify(event),
  })
  return { vendor, file, actor, store, org, spaceId, raw, direct, command, view, drain, open, close, bind, destination, webhook }
}

test('TAPD scopes company credentials to organization administrators and stores encrypted bindings', async t => {
  const f = await fixture(t)
  const guest = await f.store.authenticate({ type: 'register', name: 'Member', email: 'tapd-guest@example.test', password: 'test-fixture-password' })
  const unscoped = await f.raw({ type: 'tapd.bind', label: '未授权', companyId: tapdCompanyId, ...tapdCredentials }, guest)
  assert.equal(unscoped.status, 400)
  assert.equal(f.vendor.records.length, 0)
  const wrong = await f.raw({ type: 'tapd.bind', label: '验收实例', companyId: tapdCompanyId, username: tapdCredentials.username, password: 'incorrect-fixture' })
  assert.equal(wrong.status, 400)
  assert.doesNotMatch(await wrong.text(), /incorrect-fixture/)
  const { id: instanceId } = await f.bind()
  assert.deepEqual(f.view().tapd.instances, [{ id: instanceId, label: '验收实例', mode: 'account', companyId: tapdCompanyId,
    projects: [{ id: tapdProjectId, name: 'Fixture Project' }] }])
  for (const value of [JSON.stringify(f.view().tapd), await readFile(f.file, 'utf8')]) {
    assert.doesNotMatch(value, /fixture-(?:user|password)/)
  }
  await f.command({ type: 'tapd.refresh', instanceId })
  const wrongProject = await f.raw({ type: 'tapd.saveRule', ...f.destination(instanceId), projectId: '88888888', direction: 'inbound' })
  assert.equal(wrongProject.status, 400)
  await f.command({ type: 'tapd.disconnect', instanceId })
  assert.deepEqual(f.view().tapd.instances, [])
})

test('TAPD personal token discovers projects, imports once and only sends ongoing changes', async t => {
  const f = await fixture(t)
  f.vendor.stories.push(tapdItem('story', id(31), { name: '个人令牌历史需求', creator: 'TAPD 原创建人' }))
  const { id: instanceId } = await f.command({ type: 'tapd.bind', mode: 'personal-token', token: tapdPersonalToken, label: '个人实例' })
  assert.equal(f.view().tapd.instances[0].mode, 'personal-token')
  assert.doesNotMatch(await readFile(f.file, 'utf8'), /fixture-personal-token/)
  assert.deepEqual(f.vendor.records[0].query, {})
  assert.equal(f.vendor.records[0].path, '/workspaces/user_participant_projects')
  const target = f.destination(instanceId)
  assert.equal((await f.raw({ type: 'tapd.saveRule', ...target, direction: 'two-way' })).status, 400)
  await f.command({ type: 'tapd.import', ...target, sync: 'outbound' })
  await f.drain()
  const rule = f.view().tapd.rules[0]
  assert.equal(rule.direction, 'outbound')
  assert.equal((await f.raw({ type: 'tapd.webhook', ruleId: rule.id })).status, 400)
  const imported = f.view().project.tasks.find(task => task.title === '个人令牌历史需求')
  assert.equal(imported.activity[0].authorName, 'TAPD 原创建人')
  f.vendor.stories[0].Story.name = '改动不自动进入出站链路'
  f.vendor.stories[0].Story.modified = tapdTime()
  await f.command({ type: 'tapd.runRule', ruleId: rule.id })
  await f.drain()
  assert.equal(f.view().project.tasks.find(task => task.id === imported.id).title, '个人令牌历史需求')
  f.direct({ type: 'task.create', spaceId: f.spaceId, input: { title: '令牌出站验收', description: '', typeId: 'bug' } })
  await f.drain()
  assert.equal(f.vendor.bugs[0].Bug.title, '令牌出站验收')
})

test('TAPD standalone history follows the id cursor, resumes failed pages, skips secret rows and deduplicates alongside a file', async t => {
  const f = await fixture(t)
  const { id: instanceId } = await f.bind()
  for (let n = 1; n <= 101; n++) f.vendor.stories.push(tapdItem('story', id(n), n === 3 ? { secret_root_id: id(3) } : {}))
  f.vendor.bugs.push(tapdItem('bug', id(150), { title: '导入缺陷', description: '<p>第一行 &amp; 符号</p><br>第二行' }))
  const first = tapdReference(tapdProjectId, 'story', id(1))
  f.direct({ type: 'task.import', spaceId: f.spaceId, items: [{ title: 'Excel 导入', description: '', typeId: 'feature', external: first }] })
  const { id: importId } = await f.command({ type: 'tapd.import', ...f.destination(instanceId) })
  await f.drain(f.store, 1)
  let current = f.view().tapd.imports.find(item => item.id === importId)
  assert.equal(current.status, 'running')
  assert.equal(current.imported, 98)
  f.vendor.failNext(403)
  await f.drain(f.store, 1)
  assert.equal(f.view().tapd.imports[0].status, 'failed')
  await f.command({ type: 'tapd.retryImport', importId })
  await f.drain()
  current = f.view().tapd.imports[0]
  assert.equal(current.status, 'complete')
  assert.equal(current.imported, 100)
  assert.equal(current.skipped, 2)
  assert.equal(f.view().tapd.rules.length, 0)
  assert.ok(f.vendor.records.some(call => call.query.cursor === id(100) && call.query.order === 'id asc'))
  assert.equal(f.view().project.tasks.filter(task => task.external?.id === first.id).length, 1)
  const bug = f.view().project.tasks.find(task => task.title === '导入缺陷')
  assert.equal(bug.typeId, 'bug')
  assert.match(bug.description, /第一行 & 符号[\s\n]+第二行/)
  assert.equal(bug.external.url, 'https://www.tapd.cn/' + tapdProjectId + '/bugtrace/bugs/view/' + id(150))
})

test('TAPD inbound follows new changes through polling and verified JSON/form webhooks', async t => {
  const f = await fixture(t)
  const { id: instanceId } = await f.bind()
  f.vendor.stories.push(tapdItem('story', id(1), { name: '旧需求' }))
  const { id: ruleId } = await f.command({ type: 'tapd.saveRule', ...f.destination(instanceId), direction: 'inbound' })
  await f.drain()
  assert.equal(f.view().project.tasks.length, 0)
  f.vendor.bugs.push(tapdItem('bug', id(2), { title: '轮询发现', modified: tapdTime() }))
  await f.command({ type: 'tapd.runRule', ruleId })
  await f.drain()
  assert.ok(f.view().project.tasks.some(task => task.title === '轮询发现'))
  const { tapdWebhook } = await f.command({ type: 'tapd.webhook', ruleId })
  assert.equal(new URL(tapdWebhook.url).origin, 'https://crewmesh.fixture.test')
  const item = tapdItem('story', id(6), { name: 'API 权威标题', modified: tapdTime() })
  f.vendor.stories.push(item)
  const event = { event: 'story::create', event_id: '42', workspace_id: tapdProjectId, id: id(6), created: tapdTime(), secret: tapdWebhook.secret, title: '送达标题被忽略' }
  assert.equal((await f.webhook(tapdWebhook, { ...event, secret: 'invalid' })).status, 401)
  assert.equal((await f.webhook(tapdWebhook, { ...event, workspace_id: '88888888' })).status, 403)
  // TAPD's enterprise form uses strings. The JSON form can include the long integer literal.
  const numeric = JSON.stringify(event).replace('"id":"' + id(6) + '"', '"id":' + id(6))
  assert.equal((await f.webhook(tapdWebhook, numeric)).status, 200)
  assert.equal((await f.webhook(tapdWebhook, event, true)).status, 200)
  await f.drain()
  const inbound = f.view().project.tasks.find(task => task.title === 'API 权威标题')
  assert.ok(inbound)
  assert.equal(f.vendor.records.filter(call => call.query.id === id(6)).length, 1)
  assert.equal(inbound.external.id, tapdProjectId + ':story:' + id(6))
  item.Story.name = '远端新标题'
  item.Story.status = 'resolved'
  assert.equal((await f.webhook(tapdWebhook, { ...event, event: 'story::status_change', event_id: '43' }, true)).status, 200)
  await f.drain()
  assert.equal(f.view().project.tasks.find(task => task.id === inbound.id).title, '远端新标题')
  assert.equal(f.view().project.tasks.find(task => task.id === inbound.id).status, 'done')
  f.vendor.stories.splice(f.vendor.stories.indexOf(item), 1)
  assert.equal((await f.webhook(tapdWebhook, { ...event, event: 'story::delete', event_id: '44' }, true)).status, 200)
  await f.drain()
  assert.ok(f.view().project.tasks.find(task => task.id === inbound.id).archived)
  assert.equal(f.vendor.records.filter(call => call.method === 'POST').length, 0)
  await f.command({ type: 'tapd.removeRule', ruleId })
  assert.equal((await f.webhook(tapdWebhook, event)).status, 401)
})

test('TAPD two-way sync uses partial writes and recovers a lost create response after restart', async t => {
  const f = await fixture(t)
  const { id: instanceId } = await f.bind()
  f.vendor.bugs.push(tapdItem('bug', id(8), { title: '远端缺陷' }))
  const { id: importId } = await f.command({ type: 'tapd.import', ...f.destination(instanceId), sync: 'two-way' })
  await f.drain()
  const linked = f.view().project.tasks.find(task => task.title === '远端缺陷')
  assert.ok(linked)
  assert.equal(f.view().tapd.imports.find(item => item.id === importId).status, 'complete')
  assert.equal(f.view().tapd.rules[0].direction, 'two-way')
  f.direct({ type: 'task.update', id: linked.id, patch: { title: '修改缺陷标题' } })
  await f.drain()
  const update = f.vendor.records.find(call => call.method === 'POST' && call.body.id === id(8))
  assert.deepEqual(update.body, { id: id(8), workspace_id: tapdProjectId, title: '修改缺陷标题' })
  f.direct({ type: 'task.update', id: linked.id, patch: { status: 'done' } })
  await f.drain()
  assert.equal(f.vendor.bugs[0].Bug.status, 'closed')
  f.direct({ type: 'task.create', spaceId: f.spaceId, input: { title: '通用本地任务', description: '', typeId: 'task' } })
  await f.drain()
  assert.equal(f.vendor.stories.length, 0)
  f.vendor.interruptNextCreate()
  const { id: localId } = f.direct({ type: 'task.create', spaceId: f.spaceId, input: { title: '待确认的写回', description: '本地说明', typeId: 'feature' } })
  await f.drain()
  assert.equal(f.vendor.stories.length, 1)
  const remoteId = f.vendor.stories[0].Story.id
  assert.equal(f.view().project.tasks.find(task => task.id === localId).external, undefined)
  await f.close()
  await new Promise(resolve => setTimeout(resolve, 5100))
  const restarted = f.open()
  await f.drain(restarted)
  const final = f.view(restarted).project.tasks.find(task => task.id === localId)
  assert.equal(f.vendor.stories.length, 1)
  assert.equal(final.external.id, tapdProjectId + ':story:' + remoteId)
  assert.equal(final.description, '本地说明')
  assert.ok(f.vendor.records.some(call => call.query.modified && call.path === '/stories'))
})
