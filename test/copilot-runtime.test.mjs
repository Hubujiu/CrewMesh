import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test, { after } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { detectCopilot, catalogCopilot, openCopilot, validateCopilotExecutable } = await vite.ssrLoadModule('/src/main/copilot.ts')
const { portableRuntime } = await vite.ssrLoadModule('/src/shared/portable-runtime.ts')
const { validateCopilotParameters, parseCopilotParameter } = await vite.ssrLoadModule('/src/shared/copilot-launch.ts')

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-copilot-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const script = fileURLToPath(new URL('./fixtures/copilot-rpc-fixture.mjs', import.meta.url))
  const cli = join(root, process.platform === 'win32' ? 'copilot.cmd' : 'copilot')
  const wrapper = process.platform === 'win32' ? `@echo off\r\n"${process.execPath}" "${script}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`
  await writeFile(cli, wrapper, { mode: 0o700 })
  if (process.platform !== 'win32') await chmod(cli, 0o700)
  const log = join(root, 'runtime.jsonl')
  const environment = { COPILOT_FIXTURE_LOG: log, DEMO_COPILOT_SETTING: 'machine-value', COPILOT_ALLOW_ALL: 'true', CREWMESH_MACHINE_CODE: 'temporary-secret' }
  const launch = { parameters: [{ key: 'log-level', value: 'warning' }, { key: 'no-color', value: 'true' }], environment }
  const records = async () => (await readFile(log, 'utf8')).trim().split(/\r?\n/).map(line => JSON.parse(line))
  return { root, cli, launch, records }
}

test('native Copilot validates version, negotiates SDK protocol and reports sign-in and model availability', async t => {
  const f = await fixture(t)
  const { status, installation } = await detectCopilot(f.root, f.cli, f.launch)
  assert.deepEqual(status, { state: 'ready', executable: f.cli, version: '1.0.114' })
  const catalog = await catalogCopilot(installation, f.root, { ...f.launch, environment: { ...f.launch.environment, COPILOT_MODEL: 'fixture-deep' } }, 'fixture-fast')
  assert.deepEqual(catalog.models, [{ id: 'fixture-fast', label: 'Fixture Fast', default: false }, { id: 'fixture-deep', label: 'Fixture Deep', default: true }])
  assert.equal(catalog.settings.model, 'fixture-deep')
  assert.equal((await detectCopilot(f.root, f.cli, { ...f.launch, environment: { ...f.launch.environment, COPILOT_FIXTURE_SIGNED_OUT: '1' } })).status.state, 'signed-out')
  assert.match((await detectCopilot(f.root, f.cli, { ...f.launch, environment: { ...f.launch.environment, COPILOT_FIXTURE_PROTOCOL: '999' } })).status.detail, /协议版本/)
  await assert.rejects(validateCopilotExecutable('relative/copilot.cmd'), /绝对路径/)
  const starts = (await f.records()).filter(entry => entry.kind === 'process')
  assert.ok(starts.every(entry => entry.args.includes('--headless') && entry.args.includes('--stdio') && entry.args.includes('--no-color')))
  assert.ok(starts.every(entry => !entry.unsafeFlag && !entry.machineSecret && entry.setting === 'machine-value'))
})

test('native Copilot streams events and resumes the same session while keeping actions permission-scoped', async t => {
  const f = await fixture(t)
  const installation = await validateCopilotExecutable(f.cli)
  const launch = f.launch
  const controller = new AbortController()
  const first = await openCopilot(installation, { cwd: f.root, name: 'Fixture', instructions: 'Local Agent instructions', model: 'fixture-deep', access: 'read-only', launch, signal: controller.signal })
  const events = []
  first.events(event => events.push(event))
  assert.equal(await first.send('渲染消息', [], 8000), 'Copilot 回复已完成 · 渲染消息')
  assert.equal(events.filter(event => event.kind === 'text').map(event => event.text).join(''), 'Copilot 回复已完成 · 渲染消息')
  assert.equal(events.find(event => event.kind === 'toolEnd').success, true)
  await first.dispose()
  const followup = await openCopilot(installation, { cwd: f.root, resume: first.id, name: 'Fixture follow-up', access: 'read-only', launch, signal: controller.signal })
  assert.equal(await followup.send('fixture-approval', [], 8000), 'Copilot 权限决定 · denied-interactively-by-user')
  await followup.dispose()
  let approval
  const manual = await openCopilot(installation, { cwd: f.root, name: 'Fixture approval', access: 'request-approval', launch, signal: controller.signal,
    onApproval(request, respond) { approval = request; respond('accept') } })
  assert.equal(await manual.send('fixture-approval', [], 8000), 'Copilot 权限决定 · approved')
  assert.equal(approval.command, 'Get-Location')
  assert.deepEqual(approval.choices, ['accept', 'decline', 'cancel'])
  await manual.dispose()
  const records = await f.records()
  const created = records.find(entry => entry.method === 'session.create')
  assert.equal(created.params.model, 'fixture-deep')
  assert.equal(created.params.workingDirectory, f.root)
  assert.equal(created.params.systemMessage.content, 'Local Agent instructions')
  assert.deepEqual(created.params.availableTools, ['view', 'glob', 'grep'])
  assert.equal(records.find(entry => entry.method === 'session.resume').params.sessionId, first.id)
  assert.equal(records.filter(entry => entry.method === 'session.detach').length, 3)
})

test('Copilot stop settles the original request and detaches the native session', async t => {
  const f = await fixture(t)
  const controller = new AbortController()
  const session = await openCopilot(await validateCopilotExecutable(f.cli), { cwd: f.root, name: 'Stop fixture', access: 'read-only', launch: f.launch, signal: controller.signal })
  let sentResolve
  const sent = new Promise(resolve => { sentResolve = resolve })
  session.events(event => { if (event.kind === 'started') sentResolve() })
  const request = session.send('fixture-wait', [], 8000)
  await sent
  controller.abort(new Error('user stopped Copilot'))
  await assert.rejects(request, /user stopped Copilot/)
  await session.dispose()
  const records = await f.records()
  assert.ok(records.some(item => item.method === 'session.abort'))
  assert.ok(records.some(item => item.method === 'session.detach'))
})

test('Copilot uses streaming completion on older SDK transports without sendAndWait', async t => {
  const f = await fixture(t)
  const launch = { ...f.launch, environment: { ...f.launch.environment, COPILOT_FIXTURE_PROTOCOL: '3', COPILOT_FIXTURE_LEGACY: '1' } }
  const session = await openCopilot(await validateCopilotExecutable(f.cli), { cwd: f.root, name: 'Protocol 3', access: 'read-only', launch, signal: new AbortController().signal })
  assert.equal(await session.send('兼容的会话传输', [], 8000), 'Copilot 回复已完成 · 兼容的会话传输')
  await session.dispose()
  const requests = (await f.records()).filter(item => /^session\.send/.test(item.method ?? ''))
  assert.deepEqual(requests.map(item => item.method), ['session.sendAndWait', 'session.send'])
})

test('Copilot accepts native launch settings while preserving the provider in portable Agent data', () => {
  assert.deepEqual(parseCopilotParameter('--log-level "debug"'), [{ key: 'log-level', value: 'debug' }])
  assert.deepEqual(parseCopilotParameter('--no-color'), [{ key: 'no-color', value: 'true' }])
  assert.throws(() => validateCopilotParameters([{ key: 'allow-all', value: 'true' }]))
  assert.equal(portableRuntime({ runtimeId: 'copilot', access: 'request-approval', modelId: 'fixture-deep' }).runtimeId, 'copilot')
  assert.throws(() => portableRuntime({ runtimeId: 'copilot', access: 'full-access' }))
})
