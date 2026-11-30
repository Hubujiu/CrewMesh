import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { measureOwnedData } from '../src/main/local-machine.ts'

async function withDirectory(run) {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-storage-test-'))
  try { await run(root) } finally { await rm(root, { recursive: true, force: true }) }
}

test('owned data measurement counts fixed roots by category and excludes unrelated data and links', async () => {
  await withDirectory(async root => {
    const data = join(root, 'data')
    const external = join(root, 'external')
    await mkdir(join(data, 'skills', 'nested'), { recursive: true })
    await mkdir(join(data, 'runtime-workspaces', 'nested'), { recursive: true })
    await mkdir(external)
    await writeFile(join(data, 'execution-cache.json'), '12345')
    await writeFile(join(data, 'workspace-v1.json'), '12')
    await writeFile(join(data, 'workspace-accounts.json'), '123')
    await writeFile(join(data, 'skills', 'nested', 'skill.md'), '1234567')
    await writeFile(join(data, 'runtime-workspaces', 'nested', 'file'), '12345678901')
    await writeFile(join(data, 'unrelated'), 'ignored')
    await writeFile(join(external, 'secret'), 'this external file must never be counted')
    // Junctions do not require Windows symlink privileges. Other platforms use a directory symlink.
    await symlink(external, join(data, 'skills', 'external-link'), process.platform === 'win32' ? 'junction' : 'dir')
    const result = await measureOwnedData(data)
    assert.deepEqual(result, { bytes: 26, incomplete: false, categories: { history: 8, skills: 7, workspaces: 11 } })
  })
})

test('missing owned data is an empty complete measurement', async () => {
  await withDirectory(async root => {
    assert.deepEqual(await measureOwnedData(join(root, 'missing')), {
      bytes: 0, incomplete: false, categories: { history: 0, skills: 0, workspaces: 0 },
    })
  })
})


const HOUR = 3_600_000
function clock(initial = 1_000_000) {
  let now = initial
  let timers = new Set()
  return {
    options: {
      now: () => now,
      setTimeout: (callback, delay) => { const timer = { callback, at: now + delay, unref() {} }; timers.add(timer); return timer },
      clearTimeout: timer => timers.delete(timer),
    },
    get pending() { return timers.size },
    async advance(ms) {
      now += ms
      for (const timer of [...timers]) if (timer.at <= now && timers.delete(timer)) timer.callback()
      await new Promise(resolve => setImmediate(resolve))
    },
    get now() { return now },
  }
}

const { BrowserCacheCleanup } = await import('../src/main/storage-cleanup.ts')

test('manual cleanup is available while scheduling is disabled and invalid settings do not change state', async () => {
  await withDirectory(async root => {
    const time = clock()
    let calls = 0
    const cleanup = new BrowserCacheCleanup(join(root, 'settings.json'), async () => { calls++ }, time.options)
    cleanup.start()
    assert.equal(cleanup.get().enabled, false)
    assert.equal(time.pending, 0)
    for (const value of [null, {}, { enabled: true, intervalHours: 0 }, { enabled: true, intervalHours: 721 }, { enabled: 'yes', intervalHours: 1 }, { enabled: true, intervalHours: 1.5 }]) {
      await assert.rejects(cleanup.set(value))
    }
    assert.equal(cleanup.get().enabled, false)
    await cleanup.clear()
    assert.equal(calls, 1)
    assert.equal(cleanup.get().lastClearedAt, time.now)
    assert.equal(time.pending, 0)
    cleanup.stop()
  })
})

test('opt-in schedules the first cleanup after an interval and persists its deadline across restart', async () => {
  await withDirectory(async root => {
    const time = clock()
    const path = join(root, 'settings.json')
    let calls = 0
    const callback = async () => { calls++ }
    const first = new BrowserCacheCleanup(path, callback, time.options)
    first.start()
    const enabled = await first.set({ enabled: true, intervalHours: 2 })
    assert.equal(enabled.nextCleanupAt, time.now + 2 * HOUR)
    await time.advance(HOUR)
    assert.equal(calls, 0)
    first.stop()
    assert.equal(time.pending, 0)
    const restarted = new BrowserCacheCleanup(path, callback, time.options)
    assert.equal(restarted.get().nextCleanupAt, enabled.nextCleanupAt)
    restarted.start()
    await time.advance(HOUR - 1)
    assert.equal(calls, 0)
    await time.advance(1)
    assert.equal(calls, 1)
    assert.equal(restarted.get().lastClearedAt, time.now)
    assert.equal(restarted.get().nextCleanupAt, time.now + 2 * HOUR)
    restarted.stop()
    await time.advance(3 * HOUR)
    assert.equal(calls, 1)
  })
})

test('manual and scheduled cleanup share an in-flight operation', async () => {
  await withDirectory(async root => {
    const time = clock()
    let calls = 0
    let finish
    const cleanup = new BrowserCacheCleanup(join(root, 'settings.json'), () => {
      calls++
      return new Promise(resolve => { finish = resolve })
    }, time.options)
    cleanup.start()
    await cleanup.set({ enabled: true, intervalHours: 1 })
    await time.advance(HOUR)
    const manual = cleanup.clear()
    assert.equal(calls, 1)
    finish()
    await manual
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(cleanup.get().lastClearedAt, time.now)
    assert.equal(time.pending, 1)
    cleanup.stop()
  })
})

test('failure records an error without claiming success and retries later', async () => {
  await withDirectory(async root => {
    const time = clock()
    let calls = 0
    const cleanup = new BrowserCacheCleanup(join(root, 'settings.json'), async () => {
      if (++calls === 1) throw new Error('cache failure')
    }, time.options)
    cleanup.start()
    await cleanup.set({ enabled: true, intervalHours: 2 })
    await time.advance(2 * HOUR)
    assert.equal(calls, 1)
    assert.equal(cleanup.get().lastClearedAt, undefined)
    assert.ok(cleanup.get().lastError)
    await time.advance(HOUR)
    assert.equal(calls, 2)
    assert.equal(cleanup.get().lastClearedAt, time.now)
    assert.equal(cleanup.get().lastError, undefined)
    cleanup.stop()
  })
})
