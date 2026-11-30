import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'

test('settings and work pickers share scoped registry rows and retain their legacy read contracts', async t => {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, watch: null, ws: false } })
  t.after(() => vite.close())
  const { gitRegistryKey, readGitRegistry, repositoriesForSpace, saveGitRegistry } =
    await vite.ssrLoadModule('/src/renderer/src/git-registry.ts')
  const values = new Map()
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
    else delete globalThis.localStorage
  })

  const key = gitRegistryKey('account/1', 'org 1')
  assert.equal(key, 'crewmesh.gitRegistry.v1.account%2F1.org%201')
  const row = { id: '1', label: 'CrewMesh', path: '/work/CrewMesh', spaceId: 'first' }
  const other = { ...row, spaceId: 'second' }
  const rows = [null, row, { ...row, path: 17 }, other]
  const empty = readGitRegistry(key)
  const picked = () => repositoriesForSpace('account/1', 'org 1', 'first')
  for (const version of [undefined, 2]) {
    values.set(key, JSON.stringify({ version, repositories: rows }))
    assert.deepEqual(readGitRegistry(key), empty)
    assert.deepEqual(picked(), [row])
  }
  values.set(key, JSON.stringify({ version: 1, repositories: rows, spaceAuthors: { first: { name: 'A', email: 9 } } }))
  const current = readGitRegistry(key)
  assert.deepEqual(current.repositories, [row, other])
  assert.deepEqual(current.spaceAuthors.first, { name: 'A', email: '', coauthor: '' })
  assert.deepEqual(repositoriesForSpace('account/1', 'another org', 'first'), [])
  saveGitRegistry(key, current)
  assert.deepEqual(JSON.parse(values.get(key)), current)
  values.set(key, '{')
  assert.deepEqual(readGitRegistry(key), empty)
  assert.deepEqual(picked(), [])
  storage.getItem = () => { throw Error('storage unavailable') }
  storage.setItem = () => { throw Error('quota') }
  assert.deepEqual(picked(), [])
  assert.deepEqual(readGitRegistry(key), empty)
  assert.throws(() => saveGitRegistry(key, current), /quota/)
})
