import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { StorageLocationManager } = await vite.ssrLoadModule('/src/main/storage-location.ts')
const { migrateWindowsHome } = await vite.ssrLoadModule('/src/core/home-migration.ts')
const { homeMigrationMarker } = await vite.ssrLoadModule('/src/core/profile.ts')
const { takeProfileLock } = await vite.ssrLoadModule('/src/core/profile-lock.ts')
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'crewmesh-location-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const profile = join(root, 'profile'), parent = join(root, 'destination'), external = join(root, 'external')
  mkdirSync(profile); mkdirSync(parent); mkdirSync(external)
  return { root, profile, parent, external, target: join(parent, 'CrewMesh-data') }
}
function write(path, value) { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, value) }

function homeFixture(t) {
  const { root, profile: legacyProfile, external } = fixture(t)
  const home = join(root, '.crewmesh')
  const legacyMachine = join(root, 'old-machine')
  mkdirSync(legacyMachine)
  return { home, profile: join(home, 'data'), legacyProfile, legacyMachine, external }
}

test('Windows home migration imports the active service directory, profile settings and daemon data once', async t => {
  const f = homeFixture(t)
  const locator = 'service-storage-location.json'
  const conversation = '22222222-2222-4222-8222-222222222222'
  const runtime = join('runtime-workspaces', 'codex', 'device-owner', conversation)
  write(join(f.legacyProfile, locator), JSON.stringify({ version: 2, path: f.external }))
  write(join(f.legacyProfile, 'workspace-v1.json'), 'obsolete copy')
  write(join(f.legacyProfile, 'Local State'), 'legacy credential settings')
  write(join(f.legacyProfile, 'workspace-connections.json'), 'saved teams')
  write(join(f.legacyProfile, 'local-core.json'), 'stale endpoint')
  write(join(f.legacyProfile, 'Cache', 'index'), 'rebuildable cache')
  write(join(f.external, 'workspace-v1.json'), 'active copy')
  write(join(f.external, runtime, 'work.txt'), 'managed work')
  write(join(f.external, 'execution-cache.json'), JSON.stringify({ version: 3, conversations: [
    { id: conversation, workspaceSource: 'temporary', cwd: join(f.external, runtime), sessionId: 'old session' },
    { id: 'manual', workspaceSource: 'manual', cwd: f.external, sessionId: 'manual session' },
  ] }))
  const teamFile = join('team', 'c'.repeat(24), 'workspace-accounts.json')
  write(join(f.external, teamFile), 'saved team account')
  const retiredServerCache = join('team', 'c'.repeat(24), 'assistant-v1.sqlite')
  write(join(f.external, retiredServerCache), 'retired local cache')
  write(join(f.external, 'unrelated.txt'), 'external file')
  write(join(f.legacyMachine, 'credential.bin'), Buffer.from([0, 255, 7]))
  write(join(f.legacyMachine, 'daemon.log'), 'old log')
  write(join(f.legacyMachine, 'stop.json'), 'stale stop request')
  write(join(f.external, 'workspace-v1.sqlite'), 'retired workspace')
  await Promise.all([migrateWindowsHome(f), migrateWindowsHome(f)])
  const read = path => readFileSync(join(f.profile, path), 'utf8')
  assert.equal(read(homeMigrationMarker), '1\n')
  assert.deepEqual(await new StorageLocationManager(f.profile).open(), { path: f.profile, previousPath: f.external })
  assert.equal(read('Local State'), 'legacy credential settings')
  assert.equal(read('workspace-connections.json'), 'saved teams')
  assert.equal(existsSync(join(f.profile, 'workspace-v1.json')), false)
  assert.equal(read(teamFile), 'saved team account')
  assert.equal(existsSync(join(f.profile, retiredServerCache)), false)
  assert.equal(read(join(runtime, 'work.txt')), 'managed work')
  assert.equal(read(join('machine-daemon', 'daemon.log')), 'old log')
  assert.deepEqual(readFileSync(join(f.profile, 'machine-daemon', 'credential.bin')), Buffer.from([0, 255, 7]))
  assert.equal(readFileSync(join(f.legacyProfile, 'workspace-v1.json'), 'utf8'), 'obsolete copy')
  assert.equal(existsSync(join(f.profile, 'workspace-v1.sqlite')), false)
  const { conversations } = JSON.parse(read('execution-cache.json'))
  assert.equal(conversations[0].cwd, join(f.profile, runtime))
  assert.equal(conversations[0].sessionId, undefined)
  assert.equal(conversations[1].cwd, f.external)
  assert.equal(conversations[1].sessionId, 'manual session')
  for (const transient of ['local-core.json', 'Cache', 'unrelated.txt', join('machine-daemon', 'stop.json')]) {
    assert.equal(existsSync(join(f.profile, transient)), false)
  }
  write(join(f.external, 'workspace-v1.json'), 'late write')
  await migrateWindowsHome(f)
  assert.equal(existsSync(join(f.profile, 'workspace-v1.json')), false)
})

test('Windows home migration can retry after the old core and daemon release their data', async t => {
  const f = homeFixture(t)
  const previousLock = takeProfileLock(join(f.legacyProfile, 'core-lock.sqlite'))
  assert.ok(previousLock)
  try { await assert.rejects(migrateWindowsHome(f), /旧 CrewMesh 或 CLI 仍在运行/) }
  finally { previousLock.close() }
  const status = join(f.legacyMachine, 'status.json')
  write(status, JSON.stringify({ status: 'online', updatedAt: Date.now() }))
  await assert.rejects(migrateWindowsHome(f), /旧 CrewMesh 连接服务正在运行/)
  assert.equal(existsSync(f.profile), false)
  write(status, JSON.stringify({ status: 'stopped' }))
  await migrateWindowsHome(f)
  assert.ok(existsSync(join(f.profile, homeMigrationMarker)))
  assert.ok(existsSync(status))
})

test('Windows home migration leaves an existing unrecognized data directory intact', async t => {
  const f = homeFixture(t)
  const existing = join(f.profile, 'keep.txt')
  write(existing, 'existing data')
  await assert.rejects(migrateWindowsHome(f), /新 CrewMesh 数据目录已有内容/)
  assert.equal(readFileSync(existing, 'utf8'), 'existing data')
  assert.equal(existsSync(join(f.profile, homeMigrationMarker)), false)
})

test('opening an existing profile upgrades its locator while retaining the selected data directory', async t => {
  const f = fixture(t)
  const locator = join(f.profile, 'service-storage-location.json')
  const location = { path: f.external, previousPath: f.profile }
  write(locator, JSON.stringify({ version: 1, ...location }))
  write(join(f.external, 'workspace-v1.json'), 'legacy workspace')

  assert.deepEqual(await new StorageLocationManager(f.profile).open(), location)
  assert.deepEqual(JSON.parse(readFileSync(locator, 'utf8')), { version: 2, ...location })
  assert.deepEqual(await new StorageLocationManager(f.profile).open(), location)
  assert.equal(readFileSync(join(f.external, 'workspace-v1.json'), 'utf8'), 'legacy workspace')
})

test('scheduled migration copies local and team data, safely rebases owned history and retains originals', async t => {
  const f = fixture(t), manager = new StorageLocationManager(f.profile)
  assert.equal((await manager.open()).path, f.profile)
  const partitions = ['', join('team', 'a'.repeat(24)), join('team', 'b'.repeat(24))]
  for (const [index, part] of partitions.entries()) {
    const source = join(f.profile, part), account = index === 0 ? 'device-owner' : '11111111-1111-4111-8111-111111111111', chat = '22222222-2222-4222-8222-222222222222'
    const cwd = join(source, 'runtime-workspaces', 'codex', account, chat)
    const skill = join(source, 'skills', 'c'.repeat(64), 'market-review', 'SKILL.md')
    write(join(cwd, '.git', 'config'), '[core]\nrepositoryformatversion = 0\n')
    write(join(cwd, 'work.txt'), `partition ${index}`)
    write(skill, 'owned skill')
    write(join(source, 'workspace-v1.json'), `workspace ${index}`)
    write(join(source, 'comment-attachments-v1', 'fixture-blob'), Buffer.from([index, 0, 255]))
    const conversation = { id: chat, workspaceSource: 'temporary', cwd, sessionId: 'native', nativeUpTo: 'turn', context: 'old', model: 'old', variantSkillStamp: 'old', variantMcpStamp: 'old', turns: [] }
    const external = { id: 'external', workspaceSource: 'manual', cwd: f.external, sessionId: 'keep', turns: [] }
    write(join(source, 'execution-cache.json'), JSON.stringify({ version: 3, conversations: [conversation, external], agents: [{ skills: [{ source: 'market', libraryId: 'market-review', path: skill }, { source: 'library', libraryId: 'outside', path: join(f.external, 'skill.md') }] }] }))
  }
  write(join(f.external, 'skill.md'), 'external content')
  const preview = await manager.preview(f.parent)
  assert.equal(preview.source, f.profile); assert.equal(preview.destination, f.target); assert.ok(preview.fileCount >= 12)
  await manager.schedule(preview.token)
  assert.equal(existsSync(f.target), false)
  await assert.rejects(manager.schedule(preview.token))
  const result = await new StorageLocationManager(f.profile).open()
  assert.equal(result.path, f.target); assert.equal(result.previousPath, f.profile)
  assert.deepEqual(JSON.parse(readFileSync(join(f.profile, 'service-storage-location.json'), 'utf8')),
    { version: 2, path: f.target, previousPath: f.profile })
  for (const part of partitions) {
    const oldService = join(f.profile, part), newService = join(f.target, part)
    const oldHistory = JSON.parse(readFileSync(join(oldService, 'execution-cache.json'), 'utf8'))
    const history = JSON.parse(readFileSync(join(newService, 'execution-cache.json'), 'utf8'))
    assert.equal(history.conversations[0].cwd, oldHistory.conversations[0].cwd.replace(oldService, newService))
    for (const key of ['sessionId', 'nativeUpTo', 'context', 'model', 'variantSkillStamp', 'variantMcpStamp']) assert.equal(history.conversations[0][key], undefined)
    assert.deepEqual(history.conversations[1], oldHistory.conversations[1])
    assert.equal(history.agents[0].skills[0].path, oldHistory.agents[0].skills[0].path.replace(oldService, newService))
    assert.equal(history.agents[0].skills[1].path, oldHistory.agents[0].skills[1].path)
    assert.equal(readFileSync(join(history.conversations[0].cwd, '.git', 'config'), 'utf8'), '[core]\nrepositoryformatversion = 0\n')
    assert.equal(existsSync(oldHistory.conversations[0].cwd), true)
    assert.equal(existsSync(join(newService, 'workspace-v1.json')), false)
    assert.equal(existsSync(join(newService, 'comment-attachments-v1')), false)
  }
  assert.equal(readFileSync(join(f.external, 'skill.md'), 'utf8'), 'external content')
})

test('destination changes, nesting and unsafe links fail without overwriting data', async t => {
  const f = fixture(t), manager = new StorageLocationManager(f.profile)
  await manager.open()
  const nested = join(f.profile, 'nested'); mkdirSync(nested)
  await assert.rejects(manager.preview(nested))
  const link = join(f.root, 'linked'); symlinkSync(f.parent, link, 'junction')
  await assert.rejects(manager.preview(link))
  let preview = await manager.preview(f.parent)
  mkdirSync(f.target); write(join(f.target, 'keep.txt'), 'keep')
  await assert.rejects(manager.schedule(preview.token))
  assert.equal(readFileSync(join(f.target, 'keep.txt'), 'utf8'), 'keep')
  rmSync(f.target, { recursive: true })
  preview = await manager.preview(f.parent); await manager.schedule(preview.token)
  mkdirSync(f.target); write(join(f.target, 'keep.txt'), 'keep')
  const result = await new StorageLocationManager(f.profile).open()
  assert.equal(result.path, f.profile); assert.ok(result.lastMigrationError)
  assert.equal(readFileSync(join(f.target, 'keep.txt'), 'utf8'), 'keep')
})

test('unsafe source links fail closed and committed unavailable storage never falls back', async t => {
  const f = fixture(t), manager = new StorageLocationManager(f.profile)
  await manager.open()
  mkdirSync(join(f.profile, 'skills'))
  symlinkSync(f.external, join(f.profile, 'skills', 'link'), 'junction')
  await assert.rejects(manager.preview(f.parent))
  rmSync(join(f.profile, 'skills', 'link'))
  const preview = await manager.preview(f.parent); await manager.schedule(preview.token)
  assert.equal((await new StorageLocationManager(f.profile).open()).path, f.target)
  rmSync(f.target, { recursive: true })
  await assert.rejects(new StorageLocationManager(f.profile).open())
})

test('moving the device cache ignores retired workspace histories', async t => {
  const f = fixture(t), manager = new StorageLocationManager(f.profile)
  write(join(f.profile, 'assistant-v1.json'), 'retired history')
  await manager.open()
  const preview = await manager.preview(f.parent)
  await manager.schedule(preview.token)
  assert.equal((await new StorageLocationManager(f.profile).open()).path, f.target)
  assert.equal(existsSync(join(f.target, 'assistant-v1.json')), false)
})
