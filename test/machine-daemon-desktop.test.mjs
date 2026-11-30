import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { DesktopMachineDaemon } from '../src/main/machine-daemon.ts'

function fixture(t) {
  const folder = mkdtempSync(join(tmpdir(), 'crewmesh-daemon-settings-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const file = join(folder, 'machine-daemon.json')
  const calls = []
  let runnerEnabled = false
  const registry = { enabled: false, writable: true }
  const login = {
    active: () => registry.enabled,
    set(enabled) { if (registry.writable) registry.enabled = enabled },
  }
  const invoke = async command => {
    calls.push(command)
    if (command === 'enableRunner' || command === 'disableRunner') runnerEnabled = command === 'enableRunner'
    return command === 'logs' ? 'recent daemon log\n' : JSON.stringify({ status: 'stopped', runnerEnabled, logPath: 'C:\\CrewMesh\\daemon.log', token: 'omit-me' })
  }
  const desktop = () => new DesktopMachineDaemon(file, '0.2.25', invoke, login)
  return { folder, file, calls, registry, desktop }
}

test('opening the desktop starts the paired daemon with default, legacy manual, and Windows login settings', async t => {
  const { desktop, calls, registry, file } = fixture(t)
  let daemon = desktop()
  await daemon.startFor('application')
  await daemon.startFor('login')
  await daemon.close()
  assert.deepEqual(calls.splice(0), ['status', 'start'])

  writeFileSync(file, JSON.stringify({ startup: 'manual', keepRunning: false }))
  daemon = desktop()
  const status = await daemon.status()
  assert.deepEqual(status.settings, { startup: 'application', keepRunning: false })
  assert.equal(status.logPath, 'C:\\CrewMesh\\daemon.log')
  assert.equal('token' in status, false)
  await daemon.startFor('login')
  await daemon.startFor('application')
  await daemon.close()
  assert.deepEqual(calls.splice(0), ['status', 'status', 'start', 'stop'])

  assert.equal((await daemon.set({ startup: 'login', keepRunning: true })).loginItemActive, true)
  assert.ok(registry.enabled)
  daemon = desktop()
  await daemon.startFor('application')
  await daemon.startFor('login')
  registry.enabled = false
  await daemon.startFor('login')
  await daemon.startFor('application')
  await daemon.close()
  assert.deepEqual(calls.splice(0), ['status', 'status', 'start', 'status', 'start', 'status', 'start'])
  assert.equal(await daemon.logs(), 'recent daemon log')
})

test('an opened bundle upgrades a live older daemon and reports the actual worker version', async t => {
  const { file } = fixture(t)
  let state = { status: 'online', runningVersion: '0.2.27', runnerEnabled: true, startedAt: 1 }
  const calls = []
  const daemon = new DesktopMachineDaemon(file, '0.2.30', async command => {
    calls.push(command)
    if (command === 'upgrade') state = { ...state, upgradeVersion: '0.2.30' }
    return JSON.stringify(state)
  })
  const old = await daemon.status()
  assert.equal(old.version, '0.2.30')
  assert.equal(old.runningVersion, '0.2.27')
  assert.equal(old.canUpgrade, true)
  await daemon.startFor('application')
  await daemon.startFor('application')
  assert.deepEqual(calls.splice(0), ['status', 'status', 'upgrade', 'status'])
  assert.equal((await daemon.status()).upgradeVersion, '0.2.30')

  state = { status: 'online', runningVersion: '0.2.31', runnerEnabled: true }
  await daemon.startFor('application')
  state = { status: 'online', runnerEnabled: true }
  await daemon.startFor('application')
  state = { status: 'online', runnerEnabled: false }
  await daemon.startFor('application')
  assert.deepEqual(calls, ['status', 'status', 'status', 'status', 'upgrade'])
})

test('desktop runner toggle uses the paired daemon and keeps startup preferences independent', async t => {
  const { desktop, calls, folder } = fixture(t)
  const daemon = desktop()
  assert.equal((await daemon.status()).runnerEnabled, false)
  await assert.rejects(daemon.setRunner('enabled'), /远程运行设置无效/)
  assert.equal((await daemon.setRunner(true)).runnerEnabled, true)
  assert.equal((await daemon.setRunner(false)).runnerEnabled, false)
  assert.deepEqual(calls, ['status', 'enableRunner', 'status', 'disableRunner', 'status'])
  assert.deepEqual(readdirSync(folder), [])
})

test('Windows declining login registration preserves saved settings and allows repair', async t => {
  const { desktop, registry, file, folder } = fixture(t)
  const daemon = desktop()
  await daemon.set({ startup: 'application', keepRunning: true })
  registry.writable = false
  await assert.rejects(daemon.set({ startup: 'login', keepRunning: false }), /Windows/)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { startup: 'application', keepRunning: true })
  assert.deepEqual(readdirSync(folder), ['machine-daemon.json'])
  registry.writable = true
  await daemon.set({ startup: 'login', keepRunning: false })
  registry.enabled = false
  assert.equal((await daemon.status()).loginItemActive, false)
  assert.equal((await daemon.set({ startup: 'login', keepRunning: true })).loginItemActive, false)
  assert.equal((await daemon.set({ startup: 'login', keepRunning: true })).loginItemActive, true)
  await daemon.set({ startup: 'application', keepRunning: true })
  assert.equal(registry.enabled, false)
  await assert.rejects(daemon.control('arbitrary'), /服务命令/)
  await assert.rejects(daemon.set({ startup: 'invalid', keepRunning: true }), /设置无效/)
})
