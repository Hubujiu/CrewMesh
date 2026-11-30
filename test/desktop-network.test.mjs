import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
test.after(() => vite.close())
const { DesktopNetwork, validateNetworkProxy, isLoopback } = await vite.ssrLoadModule('/src/main/desktop-network.ts')
const { migrateDesktopProxy, readMachineProxy, resolveMachineProxy, setMachineProxy } = await vite.ssrLoadModule('/src/core/machine-proxy-storage.ts')

test('proxy settings reject credentials and malformed endpoints; loopback is explicit', () => {
  for (const input of ['http://user:pass@host:80', 'http://host:80/path', 'http://host:80?', 'socks4://host:1080', 'http://host', 'http://host:0', 'http://host:65536', 'http://host:8\n', 'http://host:1;evil']) {
    assert.throws(() => validateNetworkProxy({ mode: 'manual', proxyUrl: input }))
  }
  assert.deepEqual(validateNetworkProxy({ mode: 'manual', proxyUrl: 'socks5://127.0.0.1:1080' }), { mode: 'manual', proxyUrl: 'socks5://127.0.0.1:1080' })
  assert.deepEqual(validateNetworkProxy({ mode: 'manual', proxyUrl: 'http://proxy.example:80' }), { mode: 'manual', proxyUrl: 'http://proxy.example:80' })
  for (const input of ['http://localhost:1', 'http://child.localhost:1', 'http://127.0.0.2:1', 'http://[::1]:1']) assert.equal(isLoopback(input), true)
  assert.equal(isLoopback('https://example.test'), false)
})

test('candidate testing isolates active route, direct loopback, persistence and failure', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-network-test-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'proxy.json'), instances = []
  let failApply = false
  function create(partition) {
    const entry = { partition, config: undefined, calls: [], closed: false,
      async setProxy(config) { if (failApply) throw new Error('apply failed'); this.config = config },
      async resolveProxy() { return 'PROXY proxy.example:8080' },
      async fetch(input) { this.calls.push(String(input)); return new Response('{}', { status: 200 }) },
      async closeAllConnections() { this.closed = true },
    }
    instances.push(entry); return entry
  }
  const network = new DesktopNetwork(path, create); await network.initialize()
  assert.equal(network.get().mode, 'system')
  await network.fetch('https://example.test/')
  await network.fetch('http://127.0.0.1:4718/')
  assert.equal(instances[1].calls.length, 1); assert.equal(instances[0].calls.length, 1)
  const candidate = { mode: 'manual', proxyUrl: 'http://proxy.example:8080' }
  const outcome = await network.test(candidate)
  assert.equal(outcome.ok, true); assert.equal(network.get().mode, 'system')
  assert.equal(instances[2].config.proxyBypassRules, '<local>,127.0.0.0/8,[::1]')
  await network.fetch('https://example.test/'); assert.equal(instances[1].calls.length, 2)
  await network.set(candidate); assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), candidate)
  await network.fetch('https://example.test/'); assert.equal(instances[3].calls.length, 1)
  failApply = true
  await assert.rejects(network.set({ mode: 'direct' }))
  assert.deepEqual(network.get(), candidate); assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), candidate)
  failApply = false
  const restarted = new DesktopNetwork(path, create); await restarted.initialize(); assert.deepEqual(restarted.get(), candidate)
})

test('machine proxy follows migrated desktop settings and can override an unavailable desktop config', t => {
  const folder = mkdtempSync(join(tmpdir(), 'crewmesh-machine-proxy-storage-'))
  const previousDirectory = process.env.CREWMESH_MACHINE_STATE_DIR
  process.env.CREWMESH_MACHINE_STATE_DIR = folder
  t.after(() => {
    if (previousDirectory === undefined) delete process.env.CREWMESH_MACHINE_STATE_DIR
    else process.env.CREWMESH_MACHINE_STATE_DIR = previousDirectory
    rmSync(folder, { recursive: true, force: true })
  })
  const legacy = join(folder, 'network-proxy.json')
  const manual = { mode: 'manual', proxyUrl: 'https://proxy.example:8443' }
  writeFileSync(legacy, JSON.stringify(manual))
  const desktop = migrateDesktopProxy(legacy)
  assert.deepEqual(readMachineProxy(), { settings: { mode: 'desktop' }, desktop: manual })
  writeFileSync(desktop, JSON.stringify({ mode: 'direct' }))
  migrateDesktopProxy(legacy)
  assert.deepEqual(resolveMachineProxy(readMachineProxy()), { mode: 'direct' })
  writeFileSync(desktop, 'broken')
  assert.throws(readMachineProxy)
  setMachineProxy({ mode: 'direct' })
  assert.deepEqual(resolveMachineProxy(readMachineProxy()), { mode: 'direct' })
  assert.throws(() => setMachineProxy({ mode: 'manual', proxyUrl: 'http://user:pass@proxy.example:8080' }), /凭据/)
})
