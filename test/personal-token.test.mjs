import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import test from 'node:test'
import { TeamStore } from './fixtures/team-store.mjs'
import { createTeamServer } from '../out/team-server/team/server.js'

test('personal tokens expose only currently authorized tasks and can be revoked', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-pat-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'state.json'), store = new TeamStore(file)
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-password' })
  const member = await store.authenticate({ type: 'register', name: 'Member', email: 'member@example.test', password: 'temporary-password' })
  const org = store.snapshot(owner.token, null).organizationId
  const space = store.command(owner.token, org, { type: 'space.create', name: 'Private', key: 'SEC', description: '', visibility: 'private' }).id
  store.command(owner.token, org, { type: 'task.create', spaceId: space, input: { title: 'Private task', description: '' } })
  const invite = store.command(owner.token, org, { type: 'organization.invite', role: 'member', spaces: [space], email: 'member@example.test' })
  store.command(member.token, null, { type: 'organization.join', code: invite.code })
  const pat = store.command(member.token, org, { type: 'personalToken.create', name: 'integration', days: 1 }).personalToken
  assert.equal(readFileSync(file, 'utf8').includes(pat), false)
  const server = createTeamServer(store); server.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => server.close())
  const base = `http://127.0.0.1:${server.address().port}`
  const get = (after = 0) => fetch(`${base}/api/tasks?organizationId=${org}&spaceId=${space}&after=${after}`, { headers: { Authorization: `Bearer ${pat}` } })
  let response = await get(); assert.equal(response.status, 200); assert.equal((await response.json()).tasks[0].title, 'Private task')
  store.command(owner.token, org, { type: 'task.import', spaceId: space,
    items: Array.from({ length: 100 }, (_, index) => ({ title: `Page task ${index}`, description: '' })) })
  const firstPage = await (await get()).json()
  assert.equal(firstPage.tasks.length, 100)
  assert.equal(firstPage.nextCursor, 100)
  const secondPage = await (await get(firstPage.nextCursor)).json()
  assert.equal(secondPage.tasks.length, 1)
  assert.equal(secondPage.nextCursor, null)
  assert.equal((await get('-1')).status, 400)
  response = await fetch(`${base}/api/workspace`, { method: 'POST', headers: { Authorization: `Bearer ${pat}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ method: 'snapshot', organizationId: org }) }); assert.equal(response.status, 401)
  store.command(owner.token, org, { type: 'space.member', id: space, accountId: member.account.id, role: null })
  assert.notEqual((await get()).status, 200)
  store.command(owner.token, org, { type: 'space.member', id: space, accountId: member.account.id, role: 'member' })
  assert.equal((await get()).status, 200)
  const originalNow = Date.now
  try { Date.now = () => originalNow() + 2 * 86400000; assert.equal((await get()).status, 401) } finally { Date.now = originalNow }
  const id = store.snapshot(member.token, org).personalTokens[0].id
  store.command(member.token, org, { type: 'personalToken.revoke', id })
  assert.equal((await get()).status, 401)
})
