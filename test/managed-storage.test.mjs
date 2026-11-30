import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { ManagedStorageCleanup } = await vite.ssrLoadModule('/src/main/managed-storage.ts')
const DAY = 86400000
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'crewmesh-managed-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const workspaceRoot = join(root, 'workspaces'), daemonRoot = join(root, 'daemon'), statePath = join(root, 'policy.json')
  mkdirSync(workspaceRoot); mkdirSync(daemonRoot)
  let now = Date.parse('2026-11-21T00:00:00Z'), candidates = [], allowed = true
  const options = { workspaceRoot, daemonRoot, statePath, workspaceCandidates: () => candidates, now: () => now, freeBytes: async () => 0,
    withWorkspaceRemoval: async (_candidate, remove) => { if (!allowed) return false; return remove() } }
  const workspace = (status = 'completed', age = 10) => {
    const path = join(workspaceRoot, randomUUID(), randomUUID())
    mkdirSync(path, { recursive: true }); writeFileSync(join(path, 'data'), 'workspace')
    candidates.push({ path, status, updatedAt: now - age * DAY }); return path
  }
  const cache = (name, age = 10, receipt = true) => {
    const path = join(daemonRoot, `run-${name}`); mkdirSync(path); writeFileSync(join(path, 'data'), 'cache')
    if (receipt) writeFileSync(join(path, '.crewmesh-disposable.json'), JSON.stringify({ schema: 1, terminal: true, finishedAt: now - age * DAY }))
    return path
  }
  return { root, workspaceRoot, daemonRoot, statePath, options, workspace, cache,
    setCandidates: value => { candidates = value }, setAllowed: value => { allowed = value }, advance: value => { now += value } }
}

test('preview excludes unregistered, unsafe and nonterminal paths and is one-use', async t => {
  const f = fixture(t), engine = new ManagedStorageCleanup(f.options)
  const good = f.workspace(), validCache = f.cache('valid01'), live = f.cache('live001', 1, false), damaged = f.cache('damage1')
  writeFileSync(join(damaged, '.crewmesh-disposable.json'), '{invalid')
  const outside = join(f.root, 'outside'); mkdirSync(outside)
  f.setCandidates([{ path: good, updatedAt: Date.now(), status: 'completed' }, { path: outside, updatedAt: Date.now(), status: 'completed' }])
  const linked = f.cache('linked1'); rmSync(linked, { recursive: true }); symlinkSync(outside, linked, 'junction')
  const preview = await engine.preview({ mode: 'all' })
  assert.equal(preview.workspaceCount, 1); assert.equal(preview.cacheCount, 1)
  const result = await engine.apply(preview.token)
  assert.equal(result.removedWorkspaces, 1); assert.equal(result.removedCaches, 1)
  assert.equal(existsSync(good), false); assert.equal(existsSync(validCache), false)
  assert.equal(existsSync(live), true); assert.equal(existsSync(damaged), true); assert.equal(existsSync(outside), true)
  await assert.rejects(engine.apply(preview.token))
})

test('filters, preview replacement and expiry cannot expand deletion', async t => {
  const f = fixture(t), engine = new ManagedStorageCleanup(f.options)
  const old = f.workspace('completed', 40), recent = f.workspace('archived', 2), cache = f.cache('valid01', 40)
  const age = await engine.preview({ mode: 'age', days: 30 })
  assert.equal(age.workspaceCount, 1); assert.equal(age.cacheCount, 1)
  const status = await engine.preview({ mode: 'status', statuses: ['archived'] })
  assert.equal(status.workspaceCount, 1); assert.equal(status.cacheCount, 0)
  await assert.rejects(engine.apply(age.token))
  await engine.apply(status.token)
  assert.equal(existsSync(recent), false); assert.equal(existsSync(old), true); assert.equal(existsSync(cache), true)
  const expired = await engine.preview({ mode: 'all' }); f.advance(5 * 60_000 + 1)
  await assert.rejects(engine.apply(expired.token))
  assert.equal(existsSync(old), true); assert.equal(existsSync(cache), true)
  await assert.rejects(engine.preview({ mode: 'age', days: 0 }))
  await assert.rejects(engine.preview({ mode: 'status', statuses: ['running'] }))
})

test('apply rechecks changed content and current workspace authorization', async t => {
  const f = fixture(t), engine = new ManagedStorageCleanup(f.options)
  const workspace = f.workspace(), cache = f.cache('valid01')
  const preview = await engine.preview({ mode: 'all' })
  writeFileSync(join(cache, 'data'), 'changed')
  f.setAllowed(false)
  const result = await engine.apply(preview.token)
  assert.equal(result.skipped, 2)
  assert.equal(existsSync(workspace), true); assert.equal(existsSync(cache), true)
  const next = await engine.preview({ mode: 'all' })
  f.setCandidates([]); f.setAllowed(true)
  const applied = await engine.apply(next.token)
  assert.equal(applied.removedWorkspaces, 0); assert.equal(existsSync(workspace), true)
})

test('automatic retention and disk pressure remove only registered disposable caches; settings persist', async t => {
  const f = fixture(t), engine = new ManagedStorageCleanup(f.options)
  const workspace = f.workspace(), old = f.cache('old0001', 40), fresh = f.cache('fresh01', 1), live = f.cache('live001', 40, false)
  const policy = { enabled: true, intervalHours: 1, retentionDays: 30, minFreeGiB: 0, cacheLimitGiB: 100 }
  await engine.set(policy)
  assert.deepEqual((({ enabled, intervalHours, retentionDays, minFreeGiB, cacheLimitGiB }) => ({ enabled, intervalHours, retentionDays, minFreeGiB, cacheLimitGiB }))(await new ManagedStorageCleanup(f.options).get()), policy)
  f.advance(3600001); engine.start()
  for (let i = 0; i < 100 && !(await engine.get()).lastCleanupAt; i++) await new Promise(resolve => setTimeout(resolve, 10))
  engine.stop()
  assert.ok((await engine.get()).lastCleanupAt)
  assert.equal(existsSync(old), false); assert.equal(existsSync(fresh), true); assert.equal(existsSync(live), true); assert.equal(existsSync(workspace), true)
  const pressure = new ManagedStorageCleanup(f.options)
  await pressure.set({ ...policy, retentionDays: 365, minFreeGiB: 1 })
  const previousCleanup = (await pressure.get()).lastCleanupAt
  f.advance(3600001); pressure.start()
  for (let i = 0; i < 100 && (await pressure.get()).lastCleanupAt === previousCleanup; i++) await new Promise(resolve => setTimeout(resolve, 10))
  pressure.stop()
  assert.equal(existsSync(fresh), false); assert.equal(existsSync(workspace), true); assert.equal(existsSync(live), true)
})

test('repository retention upgrades older policies and runs independently of daemon disk pressure', async t => {
  const f = fixture(t), recent = f.cache('recent1', 1), pruned = []
  const legacy = { enabled: true, intervalHours: 1, retentionDays: 365, minFreeGiB: 1, cacheLimitGiB: 0 }
  writeFileSync(f.statePath, JSON.stringify(legacy))
  f.options.repositoryCache = {
    metrics: async () => ({ repositoryBytes: 1024, repositoryCount: 2 }),
    prune: async days => { pruned.push(days); return { removed: 1, bytes: 512, skipped: 0 } },
  }
  const engine = new ManagedStorageCleanup(f.options)
  assert.equal((await engine.get()).repositoryRetentionDays, 30)
  await assert.rejects(engine.set({ ...legacy, repositoryRetentionDays: 29 }))
  await engine.set({ ...legacy, repositoryRetentionDays: 55 })
  const restarted = new ManagedStorageCleanup(f.options)
  assert.equal((await restarted.get()).repositoryRetentionDays, 55)
  assert.equal((await restarted.set(legacy)).repositoryRetentionDays, 55)
  const metrics = await restarted.metrics()
  assert.equal(metrics.disposableCount, 1)
  assert.equal(metrics.repositoryBytes, 1024)
  assert.equal(metrics.repositoryCount, 2)
  assert.equal((await restarted.preview({ mode: 'cache' })).cacheCount, 1)
  f.advance(3600001)
  restarted.start()
  t.after(() => restarted.stop())
  for (let i = 0; i < 100 && !(await restarted.get()).lastCleanupAt; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(existsSync(recent), false)
  assert.deepEqual(pruned, [55])
  f.options.repositoryCache.metrics = async () => { throw new Error('unavailable') }
  assert.deepEqual(await restarted.metrics(), { disposableBytes: 0, disposableCount: 0, repositoryIncomplete: true })
})

test('disposable metrics distinguish unregistered runs and unreadable cleanup candidates', async t => {
  const f = fixture(t), engine = new ManagedStorageCleanup(f.options)
  f.cache('live001', 1, false)
  assert.deepEqual(await engine.metrics(false), { disposableBytes: 0, disposableCount: 0 })
  const eligible = f.cache('done001'), invalid = f.cache('invalid')
  writeFileSync(join(invalid, '.crewmesh-disposable.json'), '{invalid')
  const metrics = await engine.metrics(false)
  assert.equal(metrics.disposableCount, 1)
  assert.equal(metrics.disposableIncomplete, true)
  const preview = await engine.preview({ mode: 'cache' })
  assert.equal(preview.cacheCount, 1)
  assert.equal((await engine.apply(preview.token)).removedCaches, 1)
  assert.equal(existsSync(eligible), false)
  assert.equal(existsSync(invalid), true)
})

test('preview tokens are instance-bound and cache limit removes oldest disposable entries', async t => {
  const f = fixture(t), engine = new ManagedStorageCleanup(f.options)
  const oldest = f.cache('oldest1', 3), newest = f.cache('newest1', 1), workspace = f.workspace()
  const ticket = await engine.preview({ mode: 'cache' })
  await assert.rejects(new ManagedStorageCleanup(f.options).apply(ticket.token))
  const bytes = (await engine.metrics()).disposableBytes
  await engine.set({ enabled: true, intervalHours: 1, retentionDays: 365, minFreeGiB: 0, cacheLimitGiB: (bytes - 1) / 1024 ** 3 })
  f.advance(3600001); engine.start()
  for (let i = 0; i < 100 && !(await engine.get()).lastCleanupAt; i++) await new Promise(resolve => setTimeout(resolve, 10))
  engine.stop()
  assert.equal(existsSync(oldest), false); assert.equal(existsSync(newest), true); assert.equal(existsSync(workspace), true)
  const result = await engine.apply(ticket.token).catch(() => undefined)
  assert.equal(result, undefined, 'expired preview cannot authorize later deletion')
})

test('local device-owner workspaces are valid explicit candidates', async t => {
  const f = fixture(t), engine = new ManagedStorageCleanup(f.options)
  const path = join(f.workspaceRoot, 'device-owner', randomUUID())
  mkdirSync(path, { recursive: true }); writeFileSync(join(path, 'data'), 'local')
  f.setCandidates([{ path, updatedAt: Date.now(), status: 'completed' }])
  const preview = await engine.preview({ mode: 'status', statuses: ['completed'] })
  assert.equal(preview.workspaceCount, 1)
  assert.equal((await engine.apply(preview.token)).removedWorkspaces, 1)
  assert.equal(existsSync(path), false)
})

test('zero thresholds disable pressure checks independently and empty caches need no disk query', async t => {
  const f = fixture(t), old = f.cache('fresh01', 1)
  let freeQueries = 0
  f.options.freeBytes = async () => { freeQueries++; throw new Error('unexpected disk query') }
  const engine = new ManagedStorageCleanup(f.options)
  const policy = { enabled: true, intervalHours: 1, retentionDays: 365, minFreeGiB: 0, cacheLimitGiB: 0 }
  await engine.set(policy); f.advance(3600001); engine.start()
  for (let i = 0; i < 100 && !(await engine.get()).lastCleanupAt; i++) await new Promise(resolve => setTimeout(resolve, 10))
  engine.stop()
  assert.equal(freeQueries, 0); assert.equal(existsSync(old), true)
  assert.equal((await engine.get()).lastError, undefined)
  const preview = await engine.preview({ mode: 'cache' }); await engine.apply(preview.token)
  const before = (await engine.get()).lastCleanupAt
  await engine.set({ ...policy, minFreeGiB: 1 }); f.advance(3600001); engine.start()
  for (let i = 0; i < 100 && (await engine.get()).lastCleanupAt === before; i++) await new Promise(resolve => setTimeout(resolve, 10))
  engine.stop()
  assert.equal(freeQueries, 0)
  assert.notEqual((await engine.get()).lastCleanupAt, before)
})

test('failed policy persistence leaves prior settings active', async t => {
  const f = fixture(t), engine = new ManagedStorageCleanup(f.options)
  const policy = { enabled: false, intervalHours: 24, retentionDays: 30, minFreeGiB: 0, cacheLimitGiB: 0 }
  await engine.set(policy)
  rmSync(f.statePath); mkdirSync(f.statePath)
  await assert.rejects(engine.set({ ...policy, enabled: true, intervalHours: 1 }))
  const state = await engine.get()
  assert.equal(state.enabled, false); assert.equal(state.intervalHours, 24)
})

test('an early timer wake preserves a distant cleanup deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture(t), engine = new ManagedStorageCleanup(f.options), path = f.cache('fresh01', 1)
  const policy = { enabled: true, intervalHours: 8760, retentionDays: 1, minFreeGiB: 0, cacheLimitGiB: 0 }
  await engine.set(policy)
  const due = (await engine.get()).nextCleanupAt
  engine.start(); await engine.get()
  t.mock.timers.tick(2147483647)
  await engine.get()
  assert.equal(existsSync(path), true)
  assert.equal((await engine.get()).nextCleanupAt, due)
  assert.equal((await engine.get()).lastCleanupAt, undefined)
  engine.stop()
})

async function runCapacityCycle(engine, fixture) {
  const before = (await engine.get()).lastCleanupAt
  fixture.advance(3600001); engine.start()
  for (let i = 0; i < 100 && (await engine.get()).lastCleanupAt === before; i++) await new Promise(resolve => setTimeout(resolve, 10))
  engine.stop()
  assert.notEqual((await engine.get()).lastCleanupAt, before)
  return engine.get()
}

test('managed capacity policy upgrades legacy settings and preserves omitted fields', async t => {
  const f = fixture(t), legacy = { enabled: false, intervalHours: 1, retentionDays: 365, minFreeGiB: 0, cacheLimitGiB: 0 }
  writeFileSync(f.statePath, JSON.stringify(legacy))
  const engine = new ManagedStorageCleanup(f.options)
  assert.equal((await engine.get()).managedLimitGiB, 0)
  for (const value of [-1, Infinity, NaN, 1048577]) await assert.rejects(engine.set({ ...legacy, managedLimitGiB: value }))
  await engine.set({ ...legacy, managedLimitGiB: 2 })
  assert.equal((await engine.set(legacy)).managedLimitGiB, 2)
  assert.equal((await new ManagedStorageCleanup(f.options).get()).managedLimitGiB, 2)
})

test('managed capacity pressure reclaims oldest safe daemon cache until under limit', async t => {
  const f = fixture(t), old = f.cache('old0001', 3), newer = f.cache('newer01', 2), live = f.cache('live001', 9, false), workspace = f.workspace()
  const limitBytes = 1000
  f.options.measureManagedStorage = async () => ({ bytes: limitBytes + 1 - (existsSync(old) ? 0 : 100), incomplete: false })
  const engine = new ManagedStorageCleanup(f.options)
  await engine.set({ enabled: true, intervalHours: 1, retentionDays: 365, minFreeGiB: 0, cacheLimitGiB: 0, managedLimitGiB: limitBytes / 1024 ** 3 })
  const state = await runCapacityCycle(engine, f)
  assert.equal(existsSync(old), false); assert.equal(existsSync(newer), true)
  assert.equal(existsSync(live), true); assert.equal(existsSync(workspace), true)
  assert.equal(state.capacity.limitBytes, limitBytes)
  assert.ok(state.capacity.reclaimedBytes > 0)
  assert.ok(state.capacity.usedBytes <= limitBytes)
  assert.equal(state.capacity.incomplete, false)
  assert.deepEqual((await new ManagedStorageCleanup(f.options).get()).capacity, state.capacity)
})

test('incomplete lower bounds above limit are reclaimed; exhausted candidates and unavailable scans remain visible', async t => {
  const f = fixture(t), cache = f.cache('only001', 1), live = f.cache('live001', 1, false), workspace = f.workspace()
  let measurement = { bytes: 100000, incomplete: true }
  f.options.measureManagedStorage = async () => { if (measurement instanceof Error) throw measurement; return { ...measurement, bytes: measurement.bytes - (measurement.bytes === 100000 && !existsSync(cache) ? 100 : 0) } }
  const engine = new ManagedStorageCleanup(f.options)
  const policy = { enabled: true, intervalHours: 1, retentionDays: 365, minFreeGiB: 0, cacheLimitGiB: 0, managedLimitGiB: 1000 / 1024 ** 3 }
  await engine.set(policy)
  let state = await runCapacityCycle(engine, f)
  assert.equal(existsSync(cache), false); assert.equal(existsSync(live), true); assert.equal(existsSync(workspace), true)
  assert.equal(state.capacity.incomplete, true); assert.ok(state.capacity.usedBytes > state.capacity.limitBytes)
  measurement = { bytes: 100, incomplete: true }
  state = await runCapacityCycle(engine, f)
  assert.equal(state.capacity.incomplete, true); assert.equal(state.capacity.usedBytes, 100)
  measurement = new Error('scan failed')
  state = await runCapacityCycle(engine, f)
  assert.equal(state.capacity.incomplete, true); assert.equal(state.capacity.usedBytes, undefined)
  assert.deepEqual((await new ManagedStorageCleanup(f.options).get()).capacity, state.capacity)
})

test('disk query failure does not block repository retention or managed capacity and disabling clears capacity', async t => {
  const f = fixture(t), old = f.cache('old0001', 1), events = []
  f.options.freeBytes = async () => { events.push('free'); throw new Error('unavailable') }
  f.options.repositoryCache = { metrics: async () => ({ repositoryBytes: 0, repositoryCount: 0 }), prune: async () => { events.push('repositories'); return { removed: 0, bytes: 0, skipped: 0 } } }
  f.options.measureManagedStorage = async () => { events.push('measure'); return { bytes: existsSync(old) ? 2000 : 1900, incomplete: false } }
  const engine = new ManagedStorageCleanup(f.options)
  const policy = { enabled: true, intervalHours: 1, retentionDays: 365, minFreeGiB: 1, cacheLimitGiB: 0, managedLimitGiB: 1000 / 1024 ** 3 }
  await engine.set(policy)
  const state = await runCapacityCycle(engine, f)
  assert.deepEqual(events, ['free', 'repositories', 'measure', 'measure'])
  assert.equal(existsSync(old), false)
  assert.ok(state.capacity.reclaimedBytes > 0)
  assert.ok(state.lastError)
  const disabled = await engine.set({ ...policy, managedLimitGiB: 0 })
  assert.equal(disabled.managedLimitGiB, 0)
  const previousCount = events.length
  await runCapacityCycle(engine, f)
  assert.ok(!events.slice(previousCount).includes('measure'))
})

test('capacity remeasurement exposes concurrent growth and failed recheck', async t => {
  const f = fixture(t), old = f.cache('old0001', 1)
  let calls = 0, failRecheck = false
  f.options.measureManagedStorage = async () => {
    calls++
    if (calls % 2 === 0 && failRecheck) throw new Error('recheck unavailable')
    return { bytes: existsSync(old) ? 1001 : 2000, incomplete: false }
  }
  const engine = new ManagedStorageCleanup(f.options)
  const policy = { enabled: true, intervalHours: 1, retentionDays: 365, minFreeGiB: 0, cacheLimitGiB: 0, managedLimitGiB: 1000 / 1024 ** 3 }
  await engine.set(policy)
  let state = await runCapacityCycle(engine, f)
  assert.equal(existsSync(old), false)
  assert.equal(calls, 2)
  assert.equal(state.capacity.usedBytes, 2000)
  assert.ok(state.capacity.usedBytes > state.capacity.limitBytes)
  assert.ok(state.capacity.reclaimedBytes > 0)
  f.cache('next001', 1); failRecheck = true
  state = await runCapacityCycle(engine, f)
  assert.equal(state.capacity.usedBytes, undefined)
  assert.equal(state.capacity.incomplete, true)
  assert.ok(state.capacity.reclaimedBytes > 0)
})

test('full cleanup preview is read-only, scoped, expiring and single-use', async t => {
  const f = fixture(t), engine = new ManagedStorageCleanup(f.options)
  const path = f.workspace(), cache = f.cache('cache01'), candidates = [{ path, title: 'Chat', stamp: 'v1', activeCount: 1, queuedCount: 2 }]
  let calls = 0
  const preview = await engine.previewFullCleanup('account:org', candidates)
  assert.equal(preview.workspaceCount, 1); assert.equal(preview.cacheCount, 1)
  assert.equal(preview.activeCount, 1); assert.equal(preview.queuedCount, 2)
  assert.equal(existsSync(path), true); assert.equal(existsSync(cache), true); assert.equal(calls, 0)
  await assert.rejects(engine.applyFullCleanup('other:org', preview.token, async () => { calls++; return { stoppedRuns: 0, cancelledQueued: 0 } }))
  assert.equal(calls, 0)
  const expired = await engine.previewFullCleanup('account:org', candidates)
  f.advance(300001)
  await assert.rejects(engine.applyFullCleanup('account:org', expired.token, async () => { calls++; return { stoppedRuns: 0, cancelledQueued: 0 } }))
  assert.equal(calls, 0)
  const current = await engine.previewFullCleanup('account:org', candidates)
  const result = await engine.applyFullCleanup('account:org', current.token, async (targets, remove) => {
    calls++; assert.equal(targets.length, 1); assert.equal(await remove(path), true)
    return { stoppedRuns: 1, cancelledQueued: 2 }
  })
  assert.equal(result.removedWorkspaces, 1); assert.equal(result.removedCaches, 1)
  assert.equal(result.stoppedRuns, 1); assert.equal(result.cancelledQueued, 2)
  assert.ok(result.reclaimedBytes > 0)
  await assert.rejects(engine.applyFullCleanup('account:org', current.token, async () => ({ stoppedRuns: 0, cancelledQueued: 0 })))
})

test('full cleanup remeasures active directories and confines removal to previewed targets', async t => {
  const f = fixture(t), engine = new ManagedStorageCleanup(f.options)
  const path = f.workspace(), outside = f.workspace(), candidate = { path, title: 'Running', stamp: 'v1', activeCount: 1, queuedCount: 0 }
  const preview = await engine.previewFullCleanup('scope', [candidate])
  writeFileSync(join(path, 'data'), 'updated while running and larger')
  const result = await engine.applyFullCleanup('scope', preview.token, async (targets, remove) => {
    assert.equal(targets[0].path, path)
    assert.equal(await remove(outside), false)
    assert.equal(await remove(path), true)
    assert.equal(await remove(path), false)
    return { stoppedRuns: 1, cancelledQueued: 0 }
  })
  assert.equal(existsSync(path), false); assert.equal(existsSync(outside), true)
  assert.equal(result.removedWorkspaces, 1)
  assert.ok(result.reclaimedBytes >= Buffer.byteLength('updated while running and larger'))
})

test('full cleanup skips changed static content and replaced or linked directories', async t => {
  const f = fixture(t), engine = new ManagedStorageCleanup(f.options)
  const changed = f.workspace(), replaced = f.workspace(), linked = f.workspace(), external = join(f.root, 'external')
  mkdirSync(external); writeFileSync(join(external, 'data'), 'outside')
  const candidates = [changed, replaced, linked].map(path => ({ path, title: 'Static', stamp: 'v1', activeCount: 0, queuedCount: 0 }))
  const preview = await engine.previewFullCleanup('scope', candidates)
  writeFileSync(join(changed, 'data'), 'changed after preview')
  rmSync(replaced, { recursive: true }); mkdirSync(replaced); writeFileSync(join(replaced, 'data'), 'replacement')
  rmSync(linked, { recursive: true }); symlinkSync(external, linked, 'junction')
  const result = await engine.applyFullCleanup('scope', preview.token, async (targets, remove) => {
    for (const target of targets) assert.equal(await remove(target.path), false)
    return { stoppedRuns: 0, cancelledQueued: 0 }
  })
  assert.equal(result.removedWorkspaces, 0)
  assert.equal(existsSync(changed), true); assert.equal(existsSync(replaced), true); assert.equal(existsSync(external), true)
})
