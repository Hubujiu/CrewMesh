import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { createServer } from 'vite'
import { writeMachineRuntimeCli } from './fixtures/machine-runtime-cli.mjs'

test('custom Runtime checks the selected executable and requires a working Codex App Server', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-machine-runtime-profiles-'))
  const vite = await createServer({
    configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, watch: null },
  })
  try {
    const { normalizeMachineRuntime, probeMachineRuntime } = await vite.ssrLoadModule('/src/main/machine-runtime-profiles.ts')
    const wire = join(root, 'wire.jsonl')
    const command = await writeMachineRuntimeCli(root, 'test runtime', wire)
    const versionOnly = await writeMachineRuntimeCli(root, 'version only', wire, false)
    const input = { name: '  Project Runtime  ', protocol: 'codex', command: `"${command}"`, description: 'Description', icon: 'chip' }
    const profile = { ...normalizeMachineRuntime(input), id: 'fixture-runtime' }
    assert.equal(profile.name, 'Project Runtime')
    assert.equal(profile.command, command)
    assert.throws(() => normalizeMachineRuntime({ ...input, protocol: 'acp' }), /受支持/)
    assert.throws(() => normalizeMachineRuntime({ ...input, command: 'codex && other' }), /绝对文件路径/)
    const launch = { parameters: [], environment: {} }
    const verified = await probeMachineRuntime(profile, root, launch)
    assert.equal(verified.installation.command, command)
    assert.equal(verified.status.state, 'ready')
    const records = (await readFile(wire, 'utf8')).trim().split('\n').map(JSON.parse)
    assert.ok(records.some(record => record.runtime === 'test runtime' && record.method === 'config/read'))
    await assert.rejects(probeMachineRuntime({ ...profile, command: versionOnly }, root, launch), /Codex/)
  } finally {
    await vite.close()
    assert.equal(dirname(resolve(root)), resolve(tmpdir()))
    assert.match(basename(root), /^crewmesh-machine-runtime-profiles-/)
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})
