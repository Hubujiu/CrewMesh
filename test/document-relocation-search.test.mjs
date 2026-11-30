import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'
const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { TeamStore } = await vite.ssrLoadModule('/test/fixtures/source-team-store.mjs')
const { createTeamServer } = await vite.ssrLoadModule('/src/team/server.ts')
async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-relocate-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = new TeamStore(join(dir, 'state.json'))
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'owner@example.test', password: 'temporary-test-password' })
  const other = await store.authenticate({ type: 'register', name: 'Other', email: 'other@example.test', password: 'temporary-test-password' })
  const org = store.snapshot(owner.token, null).organizationId, space = store.snapshot(owner.token, org).spaces[0].id
  const c = input => store.command(owner.token, org, input), view = () => store.snapshot(owner.token, org)
  const stamp = ids => view().documents.filter(x => ids.includes(x.id)).map(({ id, revision, updatedAt, parentId, spaceId, collectionId }) => ({ id, revision, updatedAt, parentId, spaceId, collectionId }))
  return { store, owner, other, org, space, c, view, stamp }
}
test('relocation validates entire tree, preserves content, and refuses stale or linked transfers', async t => {
  const f = await fixture(t), { c, space } = f
  const one = c({ type: 'document.collectionCreate', spaceId: space, name: 'One' }).id
  const two = c({ type: 'document.collectionCreate', spaceId: space, name: 'Two' }).id
  const parent = c({ type: 'document.create', spaceId: space, collectionId: one, title: 'Folder', format: 'folder', content: '' }).id
  const child = c({ type: 'document.create', spaceId: space, parentId: parent, title: 'Note', format: 'text', content: 'needle secret' }).id
  const old = f.stamp([parent, child])
  c({ type: 'document.create', spaceId: space, parentId: parent, title: 'New', format: 'text', content: 'new' })
  const dest = { spaceId: space, collectionId: two, parentId: null }
  assert.throws(() => c({ type: 'document.relocate', id: parent, expectedTree: old, destination: dest }), /变更/)
  const children = f.view().documents.filter(x => x.id === parent || x.parentId === parent).map(x => x.id)
  c({ type: 'document.relocate', id: parent, expectedTree: f.stamp(children), destination: dest })
  assert.ok(f.view().documents.filter(x => children.includes(x.id)).every(x => x.collectionId === two))
  assert.equal(c({ type: 'document.open', id: child }).document.content, 'needle secret')
  const task = c({ type: 'task.create', spaceId: space, input: { title: 'Task', description: '' } }).id
  c({ type: 'document.link', id: child, taskId: task, linked: true })
  assert.throws(() => c({ type: 'document.relocate', id: parent, expectedTree: f.stamp(children), destination: { spaceId: null, collectionId: null, parentId: null } }), /任务关联/)
  assert.throws(() => c({ type: 'document.relocate', id: parent, expectedTree: f.stamp(children), destination: { spaceId: space, collectionId: two, parentId: child } }))
})
test('content search reads only current visible version with bounded result', async t => {
  const f = await fixture(t), { c, space } = f
  const id = c({ type: 'document.create', spaceId: space, title: 'Search', format: 'text', content: 'old-haystack' }).id
  c({ type: 'document.save', id, revision: 1, title: 'Search', content: 'new-needle' })
  assert.equal(f.view().supportsDocumentContentSearch, true)
  assert.equal(c({ type: 'document.search', query: 'old-haystack' }).documentSearch.items.length, 0)
  assert.deepEqual(c({ type: 'document.search', query: 'needle' }).documentSearch.items.map(x => x.id), [id])
  const otherOrg = f.store.snapshot(f.other.token, null).organizationId
  assert.equal(f.store.command(f.other.token, otherOrg, { type: 'document.search', query: 'needle' }).documentSearch.items.length, 0)
  assert.throws(() => c({ type: 'document.search', query: ' ' }))
})

test('authenticated TeamServer exposes search and relocate with the same contract', async t => {
  const f = await fixture(t), { c, space, store, owner, org } = f
  const id = c({ type: 'document.create', spaceId: space, title: 'HTTP', format: 'text', content: 'bridge needle' }).id
  const server = await listenForTestHttp(createTeamServer(store))
  t.after(() => new Promise(resolve => server.close(resolve)))
  const call = async input => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/workspace`, { method: 'POST', headers: { authorization: `Bearer ${owner.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ method: 'command', organizationId: org, input }) })
    assert.equal(response.status, 200)
    return (await response.json()).result
  }
  assert.deepEqual((await call({ type: 'document.search', query: 'needle' })).documentSearch.items.map(item => item.id), [id])
  assert.equal((await call({ type: 'document.relocate', id, expectedTree: f.stamp([id]), destination: { spaceId: null, collectionId: null, parentId: null } })).id, id)
  assert.equal(f.view().documents.find(item => item.id === id).spaceId, undefined)
})

test('document body search applies space scope before the result limit and checks access', async t => {
  const { c, space, store, other, org } = await fixture(t)
  for (let index = 0; index < 50; index++) {
    c({ type: 'document.create', spaceId: space, title: `Default ${index}`, format: 'text', content: 'needle' })
  }
  const selected = c({ type: 'space.create', name: 'Scoped', key: 'SCOPE', description: '', visibility: 'private' }).id
  const wanted = c({ type: 'document.create', spaceId: selected, title: 'Scoped', format: 'text', content: 'needle' }).id
  const outside = c({ type: 'document.create', title: 'Personal', format: 'text', content: 'needle' }).id
  const request = { type: 'document.search', query: 'needle', spaceId: selected }
  const scoped = c(request).documentSearch
  assert.deepEqual(scoped.items.map(item => item.id), [wanted])
  assert.equal(scoped.truncated, false)
  assert.ok(!scoped.items.some(item => item.id === outside))

  const { code } = c({ type: 'organization.invite', email: other.account.email, role: 'member', spaces: [space] })
  store.command(other.token, org, { type: 'organization.join', code })
  assert.throws(() => store.command(other.token, org, request), /搜索范围不可用/)
})
