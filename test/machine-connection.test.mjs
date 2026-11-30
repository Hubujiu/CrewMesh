import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { TeamStore } from './fixtures/team-store.mjs'
import { createTeamServer } from '../out/team-server/team/server.js'

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-machine-'))
  const file = join(directory, 'state.json')
  const store = new TeamStore(file)
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const [owner, member] = await Promise.all([register('Owner'), register('Member')])
  const org = store.snapshot(owner.token, null).organizationId
  const command = (user, body) => store.command(user.token, org, body)
  const view = user => store.snapshot(user.token, org)
  function invite() {
    const { code } = command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [] })
    command(member, { type: 'organization.join', code })
  }
  invite()
  const server = createTeamServer(store)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => { await new Promise(resolve => server.close(resolve)); rmSync(directory, { recursive: true, force: true }) })
  const base = `http://127.0.0.1:${server.address().port}`
  const post = async (path, body, token) => {
    const response = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
    return { status: response.status, body: await response.json() }
  }
  return { file, store, owner, member, org, command, view, invite, base, post }
}
const metadata = { name: 'Host', platform: 'linux', architecture: 'x64', codexVersion: '1.2.3' }

test('registered machine access validates space membership across its available organizations', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-local-machine-'))
  const store = new TeamStore(join(directory, 'state.json'), 'Local owner')
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }) })
  const { token } = await store.registerFixtureOwner()
  const { organizationId: first } = store.snapshot(token, null)
  const { id: second } = store.command(token, first, { type: 'organization.create', name: 'Second local organization', description: '' })
  const { machineId } = store.registerMachine(token, first, { ...metadata, deviceKey: randomBytes(32).toString('base64url') })
  const snapshot = store.snapshot(token, first)
  const firstSpace = snapshot.machineSharingSpaces.find(space => space.organizationId === first).id
  const secondSpace = snapshot.machineSharingSpaces.find(space => space.organizationId === second).id
  const update = input => store.command(token, first, { type: 'machine.update', id: machineId, ...input })
  update({ allowedOrganizationId: second })
  assert.throws(() => update({ visibility: 'space', spaceIds: [firstSpace] }), /允许组织内/)
  update({ visibility: 'space', spaceIds: [secondSpace] })
  const access = org => {
    const { visibility, allowedOrganizationId, spaceIds } = store.snapshot(token, org).machines.find(machine => machine.id === machineId)
    return { visibility, allowedOrganizationId, spaceIds }
  }
  assert.deepEqual(access(second), { visibility: 'space', allowedOrganizationId: second, spaceIds: [secondSpace] })
  update({ allowedOrganizationId: first })
  assert.deepEqual(access(first), { visibility: 'private', allowedOrganizationId: first, spaceIds: [] })
})

test('machine enrollment, sharing, rotation and owner revocation persist through real HTTP', async t => {
  const { file, owner, member, command, view, invite, post } = await fixture(t)
  const pair = command(member, { type: 'machine.pair' }).machinePair
  let response = await post('/api/machines/enroll', { ...metadata, code: pair.code })
  assert.equal(response.status, 201)
  const first = response.body
  assert.match(first.token, /^mach_[A-Za-z0-9_-]{43}$/)
  assert.equal((await post('/api/machines/enroll', { ...metadata, code: pair.code })).status, 400)
  assert.equal(view(owner).machines.length, 0)
  command(member, { type: 'machine.update', id: first.machineId, visibility: 'organization', name: 'Renamed' })
  assert.equal(view(owner).machines[0].name, 'Renamed')
  assert.equal(view(owner).machines[0].canManage, false)
  assert.equal((await post('/api/machines/presence', { offline: true }, first.token)).status, 200)
  assert.equal(view(member).machines[0].status, 'offline')
  const next = command(member, { type: 'machine.pair', id: first.machineId }).machinePair
  response = await post('/api/machines/enroll', { ...metadata, code: next.code })
  assert.equal(response.status, 201)
  const second = response.body
  assert.equal(second.machineId, first.machineId)
  assert.equal(view(member).machines[0].name, 'Renamed')
  assert.equal((await post('/api/machines/presence', {}, first.token)).status, 401)
  const snapshot = JSON.stringify(view(member))
  assert.ok(!snapshot.includes(first.token) && !snapshot.includes(second.token) && !snapshot.includes('tokenDigest') && !snapshot.includes('codeDigest'))
  let disk = readFileSync(file, 'utf8')
  assert.ok(!disk.includes(first.token) && !disk.includes(second.token) && !disk.includes(pair.code) && !disk.includes(next.code))
  command(member, { type: 'machine.disconnect', id: first.machineId })
  assert.equal((await post('/api/machines/presence', {}, second.token)).status, 401)
  const again = command(member, { type: 'machine.pair', id: first.machineId }).machinePair
  const third = (await post('/api/machines/enroll', { ...metadata, code: again.code })).body
  const pending = command(member, { type: 'machine.pair' }).machinePair
  command(member, { type: 'organization.leave' })
  invite()
  assert.equal((await post('/api/machines/presence', {}, third.token)).status, 401)
  assert.equal((await post('/api/machines/enroll', { ...metadata, code: pending.code })).status, 400)
  disk = readFileSync(file, 'utf8')
  assert.ok(!disk.includes(third.token) && !disk.includes(pending.code))
})

test('machine connect CLI registers on the local server and stops cleanly', async t => {
  const { owner, command, view, base } = await fixture(t)
  const pair = command(owner, { type: 'machine.pair' }).machinePair
  const child = spawn(process.execPath, ['out/team-server/cli/main.js', 'machine', 'connect', '--server', base, '--name', 'CLI test'], { env: { ...process.env, CREWMESH_MACHINE_CODE: pair.code }, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const exited = once(child, 'exit')
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) { child.kill(); await exited } })
  const deadline = Date.now() + 10000
  while (Date.now() < deadline && !view(owner).machines.some(machine => machine.name === 'CLI test') && child.exitCode === null) await new Promise(resolve => setTimeout(resolve, 50))
  assert.ok(view(owner).machines.some(machine => machine.name === 'CLI test'), `CLI did not register: ${output}`)
  assert.ok(!output.includes(pair.code))
  child.kill()
  await exited
})

test('account registration requires a live session and applies organization and space visibility', async t => {
  const { file, store, owner, member, org, command, view, post } = await fixture(t)
  const secondOrg = view(member).organizations.find(organization => organization.role === 'owner').id
  const secondSpace = store.snapshot(member.token, secondOrg).spaces.find(space => space.role).id
  const invite = store.command(member.token, secondOrg, { type: 'organization.invite', role: 'member', spaces: [secondSpace] }).code
  store.command(owner.token, org, { type: 'organization.join', code: invite })
  const selectedSpace = command(owner, { type: 'space.create', name: 'Private lab', key: 'LAB', description: '', visibility: 'private' }).id
  const deviceKey = randomBytes(32).toString('base64url')
  const register = (account, input = {}) => post('/api/workspace', { method: 'registerMachine', organizationId: org,
    input: { ...metadata, deviceKey, timeZone: 'Asia/Shanghai', ...input } }, account?.token)
  assert.equal((await register()).status, 401)
  const enrolled = await register(owner)
  assert.equal(enrolled.status, 200)
  const { machineId, token } = enrolled.body.result
  assert.match(token, /^mach_[A-Za-z0-9_-]{43}$/)
  assert.equal(view(owner).machines[0].visibility, 'private')
  assert.equal(view(owner).machines[0].timeZone, 'Asia/Shanghai')
  assert.equal(view(owner).machines[0].status, 'offline')
  assert.equal(view(member).machines.length, 0)
  assert.deepEqual((await register(owner, { previousToken: token })).body.result, enrolled.body.result)
  assert.equal((await register({ token })).status, 401)
  assert.equal((await post('/api/machines/presence', { acceptsRuns: true }, token)).status, 200)

  const update = settings => command(owner, { type: 'machine.update', id: machineId, ...settings })
  update({ visibility: 'organization' })
  assert.equal(view(member).machines[0].id, machineId)
  assert.equal(store.snapshot(member.token, secondOrg).machines[0].id, machineId)
  const agentId = store.saveAgent(owner.token, secondOrg, { id: null, spaceId: secondSpace, visibility: 'private',
    config: { name: 'Test Agent', avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' } } })
  const run = { type: 'machine.run.create', machineId, agentId, prompt: 'Verify the queue' }
  const runId = store.command(owner.token, secondOrg, run).id
  const job = (await post('/api/machines/runs/claim', {}, token)).body.job
  assert.equal(job.id, runId)
  assert.throws(() => update({ allowedOrganizationId: 'missing-organization' }))
  update({ allowedOrganizationId: org })
  assert.equal(store.snapshot(member.token, secondOrg).machines.length, 0)
  assert.equal(store.snapshot(owner.token, secondOrg).machines[0].outsideAllowedOrganization, true)
  assert.equal((await post('/api/machines/runs/renew', { id: job.id, lease: job.lease }, token)).body.proceed, false)
  assert.throws(() => store.command(owner.token, secondOrg, run))

  assert.throws(() => update({ visibility: 'space', spaceIds: [secondSpace] }))
  assert.throws(() => update({ visibility: 'space', spaceIds: [] }))
  update({ visibility: 'space', spaceIds: [selectedSpace] })
  assert.equal(view(member).machines.length, 0)
  command(owner, { type: 'space.member', id: selectedSpace, accountId: member.account.id, role: 'member' })
  assert.equal(view(member).machines[0].id, machineId)
  assert.equal(view(member).machines[0].spaceIds, undefined)
  assert.throws(() => command(member, { type: 'machine.update', id: machineId, visibility: 'private' }))
  command(owner, { type: 'space.member', id: selectedSpace, accountId: member.account.id, role: null })
  assert.equal(view(member).machines.length, 0)
  update({ allowedOrganizationId: secondOrg })
  assert.equal(view(owner).machines[0].visibility, 'private')
  assert.ok(!readFileSync(file, 'utf8').includes(deviceKey))
  assert.ok(!JSON.stringify(view(owner)).includes(token))
})

test('a signed-in owner can adopt an existing device and reconnect after revocation', async t => {
  const { owner, org, command, view, post } = await fixture(t)
  const code = command(owner, { type: 'machine.pair' }).machinePair.code
  const paired = (await post('/api/machines/enroll', { ...metadata, code })).body
  command(owner, { type: 'machine.update', id: paired.machineId, name: 'Existing device', visibility: 'organization' })
  const input = { ...metadata, deviceKey: randomBytes(32).toString('base64url'), previousToken: paired.token }
  const register = (reconnect = false) => post('/api/workspace', { method: 'registerMachine', organizationId: org, input: { ...input, reconnect } }, owner.token)
  assert.deepEqual((await register()).body.result, paired)
  assert.deepEqual(view(owner).machines.map(({ id, name, visibility, allowedOrganizationId }) => ({ id, name, visibility, allowedOrganizationId })),
    [{ id: paired.machineId, name: 'Existing device', visibility: 'organization', allowedOrganizationId: org }])
  command(owner, { type: 'machine.disconnect', id: paired.machineId })
  assert.notEqual((await register()).status, 200)
  const reconnected = (await register(true)).body.result
  assert.equal(reconnected.machineId, paired.machineId)
  assert.notEqual(reconnected.token, paired.token)
  assert.equal((await post('/api/machines/presence', {}, paired.token)).status, 401)
  assert.equal((await post('/api/machines/presence', {}, reconnected.token)).status, 200)
})

