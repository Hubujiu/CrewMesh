import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'
import { TeamStore } from './fixtures/team-store.mjs'
import { createTeamServer } from '../out/team-server/team/server.js'

test('language is admin-only, persistent, and generates new defaults without rewriting existing or copied types', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-language-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json')
  let store = new TeamStore(file)
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const member = await store.authenticate({ type: 'register', name: 'Member', email: 'member@example.test', password: 'temporary-test-password' })
  const org = store.snapshot(owner.token, null).organizationId
  const command = (input, user = owner) => store.command(user.token, org, input)
  const view = () => store.snapshot(owner.token, org)
  assert.equal(view().organizations.find(item => item.id === org).defaultLanguage, 'zh-CN')
  assert.equal(view().supportsOrganizationDefaultLanguage, true)
  const old = command({ type: 'space.create', name: 'Old', key: 'OLD', description: '', visibility: 'private', template: 'product' }).id
  const invite = command({ type: 'organization.invite', email: member.account.email, role: 'member', spaces: [] })
  command({ type: 'organization.join', code: invite.code }, member)
  assert.throws(() => command({ type: 'organization.defaultLanguage', id: org, language: 'en' }, member))
  assert.throws(() => command({ type: 'organization.defaultLanguage', id: 'other', language: 'en' }))
  assert.throws(() => command({ type: 'organization.defaultLanguage', id: org, language: 'fr' }))
  command({ type: 'organization.defaultLanguage', id: org, language: 'en' })
  const fresh = command({ type: 'space.create', name: 'Fresh', key: 'NEW', description: '', visibility: 'private' }).id
  const copy = command({ type: 'space.create', name: 'Copy', key: 'CPY', description: '', visibility: 'private', copyFrom: old }).id
  const config = id => view().project.configs.find(item => item.spaceId === id)
  const names = id => config(id).types.map(item => item.name)
  assert.deepEqual(names(fresh), ['Task', 'Feature', 'Bug', 'User story'])
  assert.deepEqual(names(old), ['任务', '需求', '缺陷', '用户故事'])
  assert.deepEqual(names(copy), names(old))
  assert.equal(config(fresh).statuses.find(item => item.id === 'todo').name, 'To do')
  assert.equal(config(fresh).statuses.find(item => item.id === 'todo').translations['zh-CN'], '待开始')
  assert.equal(config(copy).statuses.find(item => item.id === 'todo').name, '待开始')
  store = new TeamStore(file)
  assert.equal(view().organizations.find(item => item.id === org).defaultLanguage, 'en')
  assert.deepEqual(names(fresh), ['Task', 'Feature', 'Bug', 'User story'])
})

test('HTTP invitation uses selected language with provider substitute', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-language-email-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = new TeamStore(join(dir, 'state.json'))
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const org = store.snapshot(owner.token, null).organizationId
  const originalFetch = globalThis.fetch, oldKey = process.env.CREWMESH_RESEND_API_KEY, oldFrom = process.env.CREWMESH_INVITE_FROM
  process.env.CREWMESH_RESEND_API_KEY = 'fixture'; process.env.CREWMESH_INVITE_FROM = 'sender@example.test'
  const messages = []
  globalThis.fetch = async (_url, init) => { messages.push(JSON.parse(init.body)); return new Response('{}') }
  t.after(() => { globalThis.fetch = originalFetch; if (oldKey === undefined) delete process.env.CREWMESH_RESEND_API_KEY; else process.env.CREWMESH_RESEND_API_KEY = oldKey; if (oldFrom === undefined) delete process.env.CREWMESH_INVITE_FROM; else process.env.CREWMESH_INVITE_FROM = oldFrom })
  const server = await listenForTestHttp(createTeamServer(store))
  t.after(() => new Promise(resolve => server.close(resolve)))
  async function invite(email) {
    const response = await originalFetch(`http://127.0.0.1:${server.address().port}/api/workspace`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${owner.token}` }, body: JSON.stringify({ method: 'command', organizationId: org, input: { type: 'organization.invite', role: 'member', spaces: [], email, deliverEmail: true } }) })
    assert.equal(response.status, 200)
    assert.equal((await response.json()).result.delivery, 'accepted')
  }
  await invite('one@example.test')
  store.command(owner.token, org, { type: 'organization.defaultLanguage', id: org, language: 'en' })
  await invite('two@example.test')
  assert.match(messages[0].subject, /组织邀请/)
  assert.match(messages[1].subject, /invitation/)
  assert.match(messages[1].text, /expires in 7 days/)
})
