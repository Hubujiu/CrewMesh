import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'
import { createServer } from 'vite'
import { validateCodexExecutable } from '../src/main/codex-executable.ts'

const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { History } = await vite.ssrLoadModule('/src/main/history.ts')

test('validates a selected executable and rejects non-Codex files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'crewmesh codex '))
  try {
    const good = join(dir, process.platform === 'win32' ? 'codex.cmd' : 'codex')
    const bad = join(dir, process.platform === 'win32' ? 'other.cmd' : 'other')
    await writeFile(good, process.platform === 'win32' ? '@echo codex-cli 1.2.3\r\n' : '#!/bin/sh\necho codex-cli 1.2.3\n', { mode: 0o755 })
    await writeFile(bad, process.platform === 'win32' ? '@echo other 1.2.3\r\n' : '#!/bin/sh\necho other 1.2.3\n', { mode: 0o755 })
    await validateCodexExecutable(good)
    await assert.rejects(validateCodexExecutable(bad), /Codex CLI/)
    await assert.rejects(validateCodexExecutable('codex'), /绝对文件路径/)
    await assert.rejects(validateCodexExecutable(dir), /绝对文件路径/)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('runtime settings persist in local history', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'crewmesh-history-'))
  try {
    const file = join(dir, 'history.json')
    const history = new History(file)
    assert.match(history.data.localMachineId, /^[0-9a-f]{8}-[0-9a-f-]{27}$/)
    assert.equal(new History(file).data.localMachineId, history.data.localMachineId)
    history.data.codexRuntimeSettings = { executable: '/local/codex', modelId: 'example' }
    history.save()
    assert.deepEqual(new History(file).data.codexRuntimeSettings, history.data.codexRuntimeSettings)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('Codex launch settings protect values and preserve legacy path and model', async t => {
  const { updateCodexRuntimeSettings, openCodexRuntimeSettings, codexRuntimeSettingsView } = await vite.ssrLoadModule('/src/main/codex-launch-settings.ts')
  const dir = await mkdtemp(join(tmpdir(), 'crewmesh-launch-settings-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'history.json')
  const encryption = {
    isEncryptionAvailable: () => true,
    encryptString: text => Buffer.concat([Buffer.from('fixture\0'), Buffer.from(text).reverse()]),
    decryptString: bytes => Buffer.from(bytes.subarray(8)).reverse().toString(),
  }
  const legacy = { executable: '/local/codex', modelId: 'example' }
  const marker = 'simulated-api-secret-7658'
  const parameters = [{ key: 'model_reasoning_effort', value: 'high' }]
  const stored = updateCodexRuntimeSettings(legacy, { parameters, environment: [{ name: 'openai_api_key', value: marker }] }, encryption)
  const history = new History(file)
  history.data.codexRuntimeSettings = stored
  history.save()
  const disk = await readFile(file, 'utf8')
  assert.ok(!disk.includes(marker) && !disk.includes(Buffer.from(marker).toString('base64')))
  const reopened = new History(file).data.codexRuntimeSettings
  const view = codexRuntimeSettingsView(reopened)
  assert.deepEqual(view, { ...legacy, parameters, environment: ['OPENAI_API_KEY'] })
  assert.ok(!JSON.stringify(view).includes(reopened.encryptedEnvironment[0].credential))
  assert.deepEqual(openCodexRuntimeSettings(reopened, encryption), { parameters, environment: { OPENAI_API_KEY: marker } })
  const retained = updateCodexRuntimeSettings(reopened, { environment: [{ name: 'OPENAI_API_KEY' }] }, encryption)
  assert.deepEqual(retained.encryptedEnvironment, reopened.encryptedEnvironment)
  const cleared = updateCodexRuntimeSettings(retained, { parameters: [], environment: [] })
  assert.deepEqual(openCodexRuntimeSettings(cleared), { parameters: [], environment: {} })
  assert.throws(() => updateCodexRuntimeSettings(legacy, { environment: [{ name: 'OPENAI_API_KEY', value: marker }] }), /凭据加密/)
  assert.throws(() => updateCodexRuntimeSettings(legacy, { environment: [{ name: 'crewmesh_token', value: marker }] }, encryption), /管理/)
  assert.throws(() => updateCodexRuntimeSettings(legacy, { environment: [{ name: 'NEW_KEY' }] }, encryption), /新环境变量/)
  assert.throws(() => updateCodexRuntimeSettings(legacy, { parameters: [{ key: 'sandbox_mode', value: 'danger-full-access' }] }, encryption), /参数/)
  assert.throws(() => openCodexRuntimeSettings(reopened, { ...encryption, decryptString: () => { throw new Error(marker) } }), error => !error.message.includes(marker) && /受保护/.test(error.message))
})
