import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
test.after(() => vite.close())
const { LocalRunGovernor } = await vite.ssrLoadModule('/src/main/local-run-policy.ts')
const { defaultLocalRunPolicy, validateLocalRunPolicy } = await vite.ssrLoadModule('/src/shared/local-run-policy.ts')

test('policy validates all settings and rejects malformed values', () => {
  assert.deepEqual(validateLocalRunPolicy(defaultLocalRunPolicy), defaultLocalRunPolicy)
  const { sessionIdleMinutes, sessionLifetimeMinutes, ...legacy } = defaultLocalRunPolicy
  assert.deepEqual(validateLocalRunPolicy({ ...legacy, allowWorkflows: false }), { ...defaultLocalRunPolicy, allowWorkflows: false })
  for (const change of [{ maxConcurrent: 0 }, { maxConcurrent: 21 }, { maxConcurrent: 1.5 }, { minFreeMemoryMiB: -1 }, { loadPolicy: 'unknown' }, { memoryGuard: 1 },
    { sessionIdleMinutes: -1 }, { sessionIdleMinutes: 1.5 }, { sessionLifetimeMinutes: 0 }, { sessionLifetimeMinutes: 10_081 },
    { sessionLifetimeMinutes: null }, { extra: true }]) {
    assert.throws(() => validateLocalRunPolicy({ ...defaultLocalRunPolicy, ...change }))
  }
})

test('capacity and memory guards permit the first run and respect toggles', () => {
  const governor = new LocalRunGovernor({ freeMemory: () => 100 * 1024 * 1024 })
  const policy = { ...defaultLocalRunPolicy, maxConcurrent: 2, memoryGuard: true }
  assert.equal(governor.reason(policy, 0), undefined)
  assert.equal(governor.reason(policy, 1), 'memory')
  assert.equal(governor.reason(policy, 2), 'capacity')
  assert.equal(governor.reason({ ...policy, memoryGuard: false }, 1), undefined)
})

test('CPU guard uses bounded elapsed samples and distinct thresholds', () => {
  let now = 0, total = 1000, idle = 500, calls = 0
  const governor = new LocalRunGovernor({ now: () => now, cpuTimes: () => { calls++; return { total, idle } } })
  const policy = { ...defaultLocalRunPolicy, maxConcurrent: 3, loadGuard: true }
  assert.equal(governor.reason(policy, 0), undefined)
  now = 500; total += 100; idle += 20
  assert.equal(governor.reason(policy, 1), 'load')
  assert.equal(calls, 1)
  now = 1000; total += 100; idle += 20
  assert.equal(governor.reason(policy, 1), 'load')
  assert.equal(governor.reason({ ...policy, loadPolicy: 'performance' }, 1), undefined)
  assert.equal(governor.reason({ ...policy, loadGuard: false }, 1), undefined)
  assert.equal(governor.reason(policy, 0), undefined)
})
