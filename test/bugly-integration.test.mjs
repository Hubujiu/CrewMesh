import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { buglyOpenApiUrl, createBuglyProvider } from '../out/team-server/team/bugly.js'
import { createTeamServer } from '../out/team-server/team/server.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

const publicUrl = 'https://bugly-fixture.example.test'
const credentials = { apiId: 'company-fixture', apiKey: 'test-company-key-only' }
const productKey = 'test-product-key-only'
const registration = (name, email) => ({ type: 'register', name, email, password: 'temporary-fixture-password' })

function ticket(key, options = {}) {
  return {
    ProductID: 'product-1', ProjectName: 'Desktop defects', IssueKey: key, IssueType: 'crash',
    FieldValues: {
      title: 'Crash on resume', description: 'Trace<br><a href="https://host.example.test/?token=test-private-value">read more</a>\n![x](https://host.example.test/img)',
      priority: '  P0  ', reporter: 'External Reporter', current_owner: 'Owner',
    },
    ...options,
  }
}

async function fixture(t, provider = { setStatus: async () => {} }, withHttp = true) {
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-bugly-'))
  const file = join(directory, 'workspace.json')
  const open = url => new TeamStore(file, ...Array(10).fill(undefined), { provider, publicUrl: url })
  const store = open(publicUrl)
  const { token } = await store.authenticate(registration('Owner', 'owner@example.test'))
  const { organizationId: org, spaces: [space] } = store.snapshot(token, null)
  const view = (current = store) => current.snapshot(token, org)
  const command = (input, current = store) => current.command(token, org, input)
  const server = withHttp ? await listenForTestHttp(createTeamServer(store)) : undefined
  const base = server && `http://127.0.0.1:${server.address().port}`
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve))
    await rm(directory, { recursive: true, force: true })
  })
  const deliver = (hook, payload, contentType = 'application/json') => {
    const url = new URL(hook)
    return fetch(base + url.pathname + url.search, { method: 'POST', headers: { 'Content-Type': contentType }, body: typeof payload === 'string' ? payload : JSON.stringify(payload) })
  }
  const run = async (method, input, bearer = token, organizationId = org) => fetch(`${base}/api/workspace`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearer}` }, body: JSON.stringify({ method, organizationId, input }),
  })
  const enable = (action = 'enable') => command({ type: 'bugly.webhook', action }).buglyWebhookUrl
  const bind = (overrides = {}) => command({ type: 'bugly.saveBinding', productId: 'product-1', projectName: 'Desktop defects', spaceId: space.id, ...overrides }).id
  const task = (key, current = store) => view(current).project.tasks.find(item => item.external?.id === key)
  return { base, store, org, space, token, view, command, deliver, run, enable, bind, task, open }
}

async function waitFor(read, predicate, timeout = 6000) {
  const deadline = Date.now() + timeout
  do {
    const value = read()
    if (predicate(value)) return value
    await delay(35)
  } while (Date.now() < deadline)
  assert.fail('Bugly state did not reach expected value')
}

test('Bugly webhook matches exact product and project, applies triage and priorities, and preserves atomic deduplication', async t => {
  const f = await fixture(t)
  const webhook = f.enable()
  const binding = f.bind({ typeId: 'bug' })
  const other = f.command({ type: 'space.create', name: 'Other project', key: 'OTHER', description: '', visibility: 'private' }).id
  f.bind({ projectName: 'Second defects', spaceId: other })
  f.command({ type: 'project.triageSettings', spaceId: f.space.id, enabled: true })
  f.command({ type: 'bugly.saveMappings', mappings: { statuses: [], priorities: [{ source: ' p0 ', priority: 'high' }] } })
  f.command({ type: 'bugly.saveMappings', id: binding, mappings: { statuses: [], priorities: [{ source: 'P0', priority: 'urgent' }] } })

  const unbound = await f.deliver(webhook, ticket('BUG-1', { ProjectName: 'Unknown' }))
  assert.equal(unbound.headers.get('referrer-policy'), 'no-referrer')
  assert.equal(unbound.status, 409)
  assert.equal((await unbound.json()).code, 409)
  const invalidUrl = new URL(webhook)
  invalidUrl.searchParams.append('key', 'different')
  assert.equal((await f.deliver(invalidUrl, ticket('BUG-1'))).status, 401)
  assert.equal((await f.deliver(webhook, '{')).status, 400)
  assert.equal((await f.deliver(webhook, ticket('BUG-1'), 'text/plain')).status, 415)
  assert.equal((await f.deliver(webhook, JSON.stringify(ticket('BUG-1', { FieldValues: { description: 'a'.repeat(400 * 1024) } })))).status, 413)
  assert.equal(f.view().project.tasks.length, 0)

  const deliveries = await Promise.all(Array.from({ length: 4 }, () => f.deliver(webhook, ticket('BUG-1'))))
  assert.deepEqual(deliveries.map(result => result.status), [200, 200, 200, 200])
  const answers = await Promise.all(deliveries.map(result => result.json()))
  const task = f.task('BUG-1')
  assert.deepEqual(answers, Array(4).fill({ code: 0, message: 'success', url: `${publicUrl}/task/${task.id}?organization=${f.org}` }))
  assert.equal(task.spaceId, f.space.id)
  assert.equal(task.typeId, 'bug')
  assert.equal(task.status, 'triage')
  assert.equal(task.priority, 'urgent')
  assert.match(task.description, /提单人（Bugly） External Reporter/)
  assert.match(task.description, /处理人（Bugly） Owner/)
  assert.match(task.description, /Trace\nread more/)
  assert.doesNotMatch(task.description, /test-private-value|<a href/)
  assert.match(task.description, /\\!\\\[x\\\]/)
  assert.equal(task.assignee, undefined)
  assert.equal(f.view().bugly.receipts.length, 1)
  assert.equal(f.view().bugly.receipts[0].taskKey, task.key)
  const landing = new URL(answers[0].url)
  assert.match(await (await fetch(f.base + landing.pathname + landing.search)).text(), /打开桌面应用/)

  f.command({ type: 'task.update', id: task.id, patch: { title: 'Updated by team', status: 'todo' } })
  const renewed = f.enable('rotate')
  assert.notEqual(renewed, webhook)
  assert.equal((await f.deliver(webhook, ticket('BUG-1'))).status, 401)
  assert.equal((await f.deliver(renewed, ticket('BUG-1'))).status, 200)
  assert.equal(f.task('BUG-1').title, 'Updated by team')
  assert.equal(f.view().bugly.writebacks.length, 0)

  assert.equal((await f.deliver(renewed, ticket('BUG-1', { ProjectName: 'Second defects' }))).status, 200)
  assert.equal(f.view().project.tasks.find(item => item.spaceId === other).priority, 'high')
  f.command({ type: 'task.delete', id: task.id, ifUpdatedAt: f.task('BUG-1').updatedAt })
  assert.equal((await f.deliver(renewed, ticket('BUG-1'))).status, 409)
  assert.equal(f.view(f.open(publicUrl)).bugly.receipts.length, 2)
})

test('Bugly configuration requires organization and destination rights, keeps keys out of snapshots, and supports disconnect', async t => {
  const f = await fixture(t)
  const hook = f.enable()
  const binding = f.bind({ productKey })
  f.command({ type: 'bugly.saveCredentials', ...credentials })
  const ownerView = await (await f.run('snapshot')).json()
  assert.equal(ownerView.result.bugly.bindings[0].hasProductKey, true)
  assert.doesNotMatch(JSON.stringify(ownerView), /test-company-key-only|test-product-key-only|key=/)
  assert.throws(() => f.command({ type: 'bugly.saveBinding', productId: 'product-1', projectName: 'Desktop defects', spaceId: f.space.id }), /已绑定/)
  assert.throws(() => f.command({ type: 'bugly.saveMappings', id: binding, mappings: { statuses: [{ statusId: 'todo', issueStatus: 'toString' }], priorities: [] } }), /有效/)

  const { token: member } = await f.store.authenticate(registration('Member', 'member@example.test'))
  const invite = f.command({ type: 'organization.invite', role: 'member', email: 'member@example.test', spaces: [] })
  f.store.command(member, null, { type: 'organization.join', code: invite.code })
  assert.equal((await f.run('snapshot', undefined, member)).status, 200)
  assert.equal(f.store.snapshot(member, f.org).bugly, undefined)
  assert.equal((await f.run('command', { type: 'bugly.webhook', action: 'copy' }, member)).status, 400)
  assert.equal((await f.run('command', { type: 'bugly.saveCredentials', ...credentials }, member)).status, 400)

  const { token: admin } = await f.store.authenticate(registration('Administrator', 'admin@example.test'))
  const adminInvite = f.command({ type: 'organization.invite', role: 'admin', email: 'admin@example.test', spaces: [] })
  f.store.command(admin, null, { type: 'organization.join', code: adminInvite.code })
  assert.equal(f.store.snapshot(admin, f.org).bugly.bindings.length, 0)
  assert.throws(() => f.store.command(admin, f.org, { type: 'bugly.removeBinding', id: binding }), /不可管理/)
  assert.throws(() => f.store.command(admin, f.org, { type: 'bugly.saveBinding', productId: 'other', projectName: 'Desktop defects', spaceId: f.space.id }), /管理的可用空间/)

  const otherOrg = f.store.snapshot(admin, null).organizations.find(item => item.id !== f.org).id
  const otherSpace = f.store.snapshot(admin, otherOrg).spaces[0].id
  assert.throws(() => f.command({ type: 'bugly.saveBinding', productId: 'elsewhere', projectName: 'Another org', spaceId: otherSpace }), /管理的可用空间/)
  assert.equal((await f.deliver(hook, ticket('LAST-1'))).status, 200)
  f.command({ type: 'bugly.webhook', action: 'disconnect' })
  assert.equal((await f.deliver(hook, ticket('LAST-2'))).status, 401)
  assert.equal(f.view().bugly.apiId, undefined)
  assert.equal(f.view().bugly.bindings[0].hasProductKey, false)
  assert.equal(f.view().project.tasks.length, 1)
  const obscured = f.open('http://bugly-fixture.example.test')
  assert.equal(f.view(obscured).bugly.publicUrlConfigured, false)
  assert.throws(() => f.command({ type: 'bugly.webhook', action: 'enable' }, obscured), /HTTPS/)
})

test('mapped task changes sign the official Bugly request, record failures and use current credentials on retry', async t => {
  const received = []
  let outcome = 'success'
  const upstream = await listenForTestHttp(createServer(async (request, response) => {
    const body = Buffer.concat(await Array.fromAsync(request)).toString()
    received.push({ path: request.url, headers: request.headers, body, outcome })
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ baseRsp: { code: outcome === 'success' ? 0 : 40001, msg: 'fixture secret must stay private' } }))
  }))
  t.after(() => new Promise(resolve => upstream.close(resolve)))
  const provider = createBuglyProvider((url, init) => {
    assert.equal(url, buglyOpenApiUrl)
    assert.equal(init.redirect, 'error')
    return fetch(`http://127.0.0.1:${upstream.address().port}${new URL(url).pathname}`, init)
  })
  const f = await fixture(t, provider)
  const hook = f.enable()
  const binding = f.bind({ productKey })
  const defaults = { statuses: [{ statusId: 'doing', issueStatus: 'repairing' }, { statusId: 'done', issueStatus: 'recovered' }], priorities: [] }
  f.command({ type: 'bugly.saveMappings', mappings: defaults })
  f.command({ type: 'bugly.saveMappings', id: binding, mappings: { ...defaults, statuses: [{ statusId: 'done', issueStatus: 'ignore' }] } })
  assert.equal((await f.deliver(hook, ticket('WRITE-1'))).status, 200)
  const { id } = f.task('WRITE-1')
  const change = status => f.command({ type: 'task.update', id, patch: { status } })
  change('doing')
  assert.equal(f.view().bugly.writebacks.length, 0)
  f.command({ type: 'bugly.saveCredentials', ...credentials })
  change('done')
  await waitFor(() => f.view().bugly.writebacks, items => items.some(item => item.issueStatus === 'ignore' && item.state === 'sent'))
  const [first] = received
  assert.equal(first.path, '/v1/issue/modify_issue_status')
  assert.equal(first.headers['x-productid'], 'product-1')
  assert.equal(first.headers['x-productkey'], productKey)
  const payload = JSON.parse(first.body)
  assert.deepEqual(payload, { product_id: 'product-1', issue_key: 'WRITE-1', issue_type: 'crash', operator: 'Owner', issue_status: 'ignore' })
  const authorization = first.headers.authorization
  const canonical = authorization.slice(0, authorization.lastIndexOf('&signature='))
  const signed = message => Buffer.from(createHmac('sha256', credentials.apiKey).update(message).digest('hex'), 'utf8').toString('base64')
  const query = new URLSearchParams(authorization)
  assert.equal(query.get('apiID'), credentials.apiId)
  assert.equal(query.get('hashedPayload'), signed(first.body))
  assert.equal(query.get('signature'), signed(canonical))
  assert.ok(Number(query.get('nonce')) >= 100000)
  assert.ok(Math.abs(Number(query.get('timestamp')) - Math.floor(Date.now() / 1000)) < 10)

  outcome = 'denied'
  change('doing')
  const failed = await waitFor(() => f.view().bugly.writebacks.find(item => item.issueStatus === 'repairing'), item => item?.state === 'failed')
  assert.equal(failed.canRetry, true)
  assert.doesNotMatch(failed.error, /fixture secret/)
  assert.equal(f.view(f.open(publicUrl)).bugly.writebacks.find(item => item.id === failed.id).state, 'failed')
  f.command({ type: 'bugly.saveCredentials', apiId: credentials.apiId, apiKey: 'fixture-rotated-key' })
  outcome = 'success'
  f.command({ type: 'bugly.retryWriteback', id: failed.id })
  await waitFor(() => f.view().bugly.writebacks.find(item => item.id === failed.id), item => item?.state === 'sent')
  assert.equal(received.length, 3)
  assert.notEqual(new URLSearchParams(received[1].headers.authorization).get('hashedPayload'), new URLSearchParams(received[2].headers.authorization).get('hashedPayload'))

  change('done')
  change('todo')
  assert.equal(f.view().bugly.writebacks.some(item => item.issueStatus === 'ignore' && item.state === 'cancelled'), true)
  await f.store.processBuglyWritebacks()
  assert.equal(received.length, 3)
})

test('Bugly writebacks survive a restart, revalidate routing changes and retry transient remote failures', async t => {
  let calls = 0
  const provider = createBuglyProvider(async () => {
    calls++
    return calls === 1 ? new Response(null, { status: 503 }) : Response.json({ code: 0 })
  })
  const f = await fixture(t, provider, false)
  const hook = new URL(f.enable())
  const key = hook.searchParams.get('key')
  const binding = f.bind({ productKey })
  const mappings = { statuses: [{ statusId: 'done', issueStatus: 'recovered' }], priorities: [] }
  f.command({ type: 'bugly.saveCredentials', ...credentials })
  f.command({ type: 'bugly.saveMappings', id: binding, mappings })
  const create = issueKey => f.store.ingestBuglyWebhook(hook.pathname.split('/').at(-1), key, { productId: 'product-1', projectName: 'Desktop defects', issueKey, issueType: 'anr', fields: {} })
  create('QUEUE-1')
  f.command({ type: 'task.update', id: f.task('QUEUE-1').id, patch: { status: 'done' } })
  const restarted = f.open(publicUrl)
  assert.equal(f.view(restarted).bugly.writebacks[0].state, 'queued')
  await restarted.processBuglyWritebacks()
  assert.equal(calls, 1)
  assert.equal(f.view(restarted).bugly.writebacks[0].state, 'queued')
  assert.match(f.view(restarted).bugly.writebacks[0].error, /503/)
  await restarted.processBuglyWritebacks()
  assert.equal(calls, 1)

  const secondRestart = f.open(publicUrl)
  await delay(5100)
  await secondRestart.processBuglyWritebacks()
  assert.equal(f.view(secondRestart).bugly.writebacks[0].state, 'sent')
  assert.equal(calls, 2)
  f.command({ type: 'task.update', id: f.task('QUEUE-1', secondRestart).id, patch: { status: 'todo' } }, secondRestart)
  f.command({ type: 'task.update', id: f.task('QUEUE-1', secondRestart).id, patch: { status: 'done' } }, secondRestart)
  f.command({ type: 'bugly.removeBinding', id: binding }, secondRestart)
  await secondRestart.processBuglyWritebacks()
  assert.equal(f.view(secondRestart).bugly.writebacks.some(item => item.state === 'cancelled'), true)
  assert.equal(calls, 2)
})
