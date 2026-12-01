import test from 'node:test'
import assert from 'node:assert/strict'
import { issueMachinePair, enrollMachine, heartbeatMachine, machineViews, updateMachine, disconnectMachine, revokeMachineOwner, MachineAuthorizationError } from '../out/team-server/team/machine-registry.js'

const owns = (org, owner) => org === 'org' && ['owner', 'other'].includes(owner)
const info = { name: 'Laptop', platform: 'linux', architecture: 'x64' }
test('pairing is single-use, private, and credentials never appear in views', () => {
  const registry = {}
  const pair = issueMachinePair(registry, 'org', 'owner')
  assert.ok(pair.expiresAt > Date.now())
  const enrolled = enrollMachine(registry, { ...info, code: pair.code }, owns)
  assert.match(enrolled.token, /^mach_[A-Za-z0-9_-]{43}$/)
  assert.throws(() => enrollMachine(registry, { ...info, code: pair.code }, owns))
  assert.equal(machineViews(registry, 'org', 'other', owns).length, 0)
  updateMachine(registry, 'org', 'owner', { id: enrolled.machineId, visibility: 'organization' })
  const views = machineViews(registry, 'org', 'other', owns)
  assert.equal(views[0].canManage, false)
  assert.equal(views[0].status, 'online')
  assert.ok(!JSON.stringify(views).includes('Digest'))
  assert.throws(() => updateMachine(registry, 'org', 'other', { id: enrolled.machineId, name: 'stolen' }))
})
test('heartbeat, revocation, disconnect and re-enrollment invalidate credentials', () => {
  const registry = {}
  const first = enrollMachine(registry, { ...info, code: issueMachinePair(registry, 'org', 'owner').code }, owns)
  heartbeatMachine(registry, first.token, { offline: true }, owns)
  assert.equal(machineViews(registry, 'org', 'owner', owns)[0].status, 'offline')
  assert.throws(() => heartbeatMachine(registry, first.token, {}, () => false), MachineAuthorizationError)
  disconnectMachine(registry, 'org', 'owner', first.machineId)
  assert.throws(() => heartbeatMachine(registry, first.token, {}, owns), MachineAuthorizationError)
  const second = enrollMachine(registry, { ...info, code: issueMachinePair(registry, 'org', 'owner', first.machineId).code }, owns)
  assert.equal(second.machineId, first.machineId)
  assert.throws(() => heartbeatMachine(registry, first.token, {}, owns), MachineAuthorizationError)
  assert.equal(machineViews(registry, 'org', 'owner', owns)[0].status, 'online')
})
test('machine presence distinguishes Runtime discovery from ready and unavailable runtimes', () => {
  const registry = {}
  const { token } = enrollMachine(registry, { ...info, code: issueMachinePair(registry, 'org', 'owner').code }, owns)
  const report = body => {
    heartbeatMachine(registry, token, body, owns)
    const { runtimes, runtimeProbing, acceptsRuns } = machineViews(registry, 'org', 'owner', owns)[0]
    return { runtimes, runtimeProbing, acceptsRuns }
  }
  const enabled = { acceptsRuns: true, conversationRuns: true }
  assert.deepEqual(report(enabled), { runtimes: [], runtimeProbing: true, acceptsRuns: true })
  assert.deepEqual(report({ ...enabled, runtimes: ['pi'] }), { runtimes: ['pi'], runtimeProbing: undefined, acceptsRuns: true })
  assert.deepEqual(report(enabled), { runtimes: ['pi'], runtimeProbing: true, acceptsRuns: true })
  assert.deepEqual(report({ ...enabled, runtimes: [] }), { runtimes: [], runtimeProbing: undefined, acceptsRuns: true })
  assert.deepEqual(report({ ...enabled, offline: true }), { runtimes: undefined, runtimeProbing: undefined, acceptsRuns: false })
  assert.deepEqual(report({ acceptsRuns: true }), { runtimes: undefined, runtimeProbing: undefined, acceptsRuns: true })
})

test('expired codes and invalid metadata are rejected', () => {
  const registry = {}
  const pair = issueMachinePair(registry, 'org', 'owner')
  assert.throws(() => enrollMachine(registry, { ...info, name: '', code: pair.code }, owns))
  registry.tickets[0].expiresAt = Date.now() - 1
  assert.throws(() => enrollMachine(registry, { ...info, code: pair.code }, owns))
})

test('pair replacement and owner revocation remain effective after rejoining', () => {
  const registry = {}
  const stale = issueMachinePair(registry, 'org', 'owner')
  const pair = issueMachinePair(registry, 'org', 'owner')
  assert.throws(() => enrollMachine(registry, { ...info, code: stale.code }, owns))
  const first = enrollMachine(registry, { ...info, code: pair.code }, owns)
  updateMachine(registry, 'org', 'owner', { id: first.machineId, name: 'My renamed machine' })
  const next = issueMachinePair(registry, 'org', 'owner', first.machineId)
  const second = enrollMachine(registry, { ...info, code: next.code }, owns)
  assert.equal(machineViews(registry, 'org', 'owner', owns)[0].name, 'My renamed machine')
  const pending = issueMachinePair(registry, 'org', 'owner')
  revokeMachineOwner(registry, 'org', 'owner')
  assert.throws(() => enrollMachine(registry, { ...info, code: pending.code }, owns))
  assert.throws(() => heartbeatMachine(registry, second.token, {}, owns), MachineAuthorizationError)
  assert.throws(() => heartbeatMachine(registry, 'mach_invalid', {}, owns), MachineAuthorizationError)
})
