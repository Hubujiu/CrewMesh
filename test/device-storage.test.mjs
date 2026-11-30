import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, linkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { measureDeviceStorage, listStorageServiceRoots } = await vite.ssrLoadModule('/src/main/device-storage.ts')
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'crewmesh-device-storage-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const storage = join(root, 'storage'), daemon = join(root, 'daemon')
  mkdirSync(storage); mkdirSync(daemon)
  return { root, storage, daemon }
}
function put(path, contents) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, contents) }

test('measures all service partitions and shared daemon runs exactly once', async t => {
  const f = fixture(t)
  for (const [i, service] of [f.storage, join(f.storage, 'team', 'a'.repeat(24)), join(f.storage, 'team', 'b'.repeat(24))].entries()) {
    put(join(service, 'execution-cache.json'), 'h'.repeat(i + 1))
    put(join(service, 'workspace-accounts.json'), 'w'.repeat(i + 2))
    put(join(service, 'notification-preferences.json'), 'n'.repeat(i + 1))
    put(join(service, 'comment-attachments-v1', 'fixture-blob'), Buffer.alloc(i + 3))
    put(join(service, 'skills', 'scope', 'skill', 'SKILL.md'), 's'.repeat(i + 3))
    put(join(service, 'runtime-workspaces', 'codex', 'owner', 'chat', 'work'), 'r'.repeat(i + 4))
    put(join(service, 'repository-cache', 'unregistered', 'objects', 'pack'), 'g'.repeat(i + 5))
  }
  put(join(f.daemon, 'run-active', 'file'), 'd'.repeat(9))
  put(join(f.storage, 'team', 'not-a-service', 'execution-cache.json'), 'ignored')
  put(join(f.storage, 'old-migration', 'workspace-accounts.json'), 'ignored')
  put(join(f.root, 'user', 'file'), 'ignored')
  const result = await measureDeviceStorage(f.storage, f.daemon)
  assert.deepEqual(result, { bytes: 75, incomplete: false, serviceCount: 3, categories: { history: 21, skills: 12, workspaces: 15, repositories: 18, daemonRuns: 9 } })
})

test('missing roots are normal and a global scan budget reports an incomplete total', async t => {
  const f = fixture(t)
  assert.deepEqual(await measureDeviceStorage(f.storage, f.daemon), { bytes: 0, incomplete: false, serviceCount: 0, categories: { history: 0, skills: 0, workspaces: 0, repositories: 0, daemonRuns: 0 } })
  for (let i = 0; i < 15; i++) put(join(f.storage, 'skills', `file${i}`), 'x')
  const result = await measureDeviceStorage(f.storage, f.daemon, 3)
  assert.equal(result.incomplete, true)
  assert.ok(result.bytes < 15)
})

test('managed capacity counts managed directories across services and ignores unrelated data', async t => {
  const f = fixture(t), team = join(f.storage, 'team', 'b'.repeat(24))
  const external = join(f.root, 'outside-skills')
  mkdirSync(external)
  symlinkSync(external, join(f.storage, 'skills'), 'junction')
  put(join(f.storage, 'execution-cache.json'), 'history not part of the capacity target')
  put(join(f.storage, 'comment-attachments-v1', 'fixture-blob'), Buffer.alloc(31))
  put(join(team, 'runtime-workspaces', 'task', 'changes'), 'abcd')
  put(join(team, 'repository-cache', 'cache', 'objects'), 'efghi')
  put(join(f.daemon, 'run-active', 'file'), 'jklmno')
  assert.equal((await measureDeviceStorage(f.storage, f.daemon)).incomplete, true)
  const result = await measureDeviceStorage(f.storage, f.daemon, undefined, 'managed')
  assert.equal(result.incomplete, false)
  assert.deepEqual(result.categories, { history: 0, skills: 0, workspaces: 4, repositories: 5, daemonRuns: 6 })
  assert.equal(result.bytes, 15)
})

test('links, junctions and hardlinks are skipped and flagged incomplete', async t => {
  const f = fixture(t), external = join(f.root, 'external')
  mkdirSync(external); put(join(external, 'secret'), 'not counted')
  put(join(f.storage, 'skills', 'ordinary'), 'safe')
  symlinkSync(external, join(f.storage, 'skills', 'junction'), 'junction')
  put(join(f.root, 'original'), 'hardlinked')
  linkSync(join(f.root, 'original'), join(f.storage, 'skills', 'hardlink'))
  const result = await measureDeviceStorage(f.storage, f.daemon)
  assert.equal(result.incomplete, true)
  assert.equal(result.categories.skills, 4)
  assert.equal(result.bytes, 4)
})

test('batching file metadata respects the scan budget and excludes nested junctions', async t => {
  const f = fixture(t), external = join(f.root, 'external'), skills = join(f.storage, 'skills', 'scope', 'skill')
  put(join(external, 'ignored'), Buffer.alloc(4096))
  for (let index = 0; index < 40; index++) put(join(skills, `file-${index}`), Buffer.alloc(16))
  symlinkSync(external, join(skills, 'external'), 'junction')
  const full = await measureDeviceStorage(f.storage, f.daemon)
  assert.equal(full.incomplete, true)
  assert.equal(full.categories.skills, 640)
  assert.equal(full.bytes, 640)
  const limited = await measureDeviceStorage(f.storage, f.daemon, 30)
  assert.equal(limited.incomplete, true)
  assert.ok(limited.bytes > 0 && limited.bytes < full.bytes)
  assert.equal(limited.bytes, limited.categories.skills)
})


test('service root enumeration ignores unrelated folders and rejects matching junctions', async t => {
  const f = fixture(t)
  const first = join(f.storage, 'team', 'a'.repeat(24)), second = join(f.storage, 'team', 'b'.repeat(24))
  mkdirSync(first, { recursive: true }); mkdirSync(second, { recursive: true })
  mkdirSync(join(f.storage, 'team', 'old-migration'))
  mkdirSync(join(f.storage, 'previous-copy'))
  const normal = await listStorageServiceRoots(f.storage)
  assert.deepEqual(new Set(normal.roots), new Set([f.storage, first, second]))
  assert.equal(normal.incomplete, false)
  const external = join(f.root, 'external'); mkdirSync(external)
  const link = join(f.storage, 'team', 'c'.repeat(24)); symlinkSync(external, link, 'junction')
  const unsafe = await listStorageServiceRoots(f.storage)
  assert.deepEqual(new Set(unsafe.roots), new Set([f.storage, first, second]))
  assert.equal(unsafe.incomplete, true)
})
