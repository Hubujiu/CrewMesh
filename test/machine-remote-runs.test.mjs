import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { TeamStore } from './fixtures/team-store.mjs'
import { createTeamServer } from '../out/team-server/team/server.js'

const config = { name: 'Review', avatar: 'code', description: '', instructions: 'Review the change.', runtime: { runtimeId: 'codex', access: 'read-only', modelId: 'test-model' } }
const metadata = { name: 'Host', platform: 'linux', architecture: 'x64', codexVersion: '1.2.3' }

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-runs-'))
  const file = join(directory, 'state.json')
  let store = new TeamStore(file), server, base
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member')
  const org = store.snapshot(owner.token, null).organizationId
  const command = (user, body) => store.command(user.token, org, body)
  const view = user => store.snapshot(user.token, org)
  const spaceId = view(owner).spaces.find(space => space.role)?.id
  const { code } = command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [spaceId] })
  command(member, { type: 'organization.join', code })
  const agent = store.saveAgent(owner.token, org, { id: null, config, spaceId, visibility: 'public' })
  async function start() {
    server = createTeamServer(store)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    base = `http://127.0.0.1:${server.address().port}`
  }
  await start()
  t.after(async () => { await new Promise(resolve => server.close(resolve)); rmSync(directory, { recursive: true, force: true }) })
  const post = async (path, body, token) => {
    const response = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
    return { status: response.status, body: await response.json() }
  }
  const enroll = async user => {
    const pair = command(user, { type: 'machine.pair' }).machinePair
    const response = await post('/api/machines/enroll', { ...metadata, code: pair.code })
    assert.equal(response.status, 201)
    return response.body
  }
  const restart = async () => { await new Promise(resolve => server.close(resolve)); store = new TeamStore(file); await start() }
  const create = (machineId, prompt = 'Inspect the diff') => command(owner, { type: 'machine.run.create', machineId, agentId: agent, prompt }).id
  return { file, owner, member, org, command, view, agent, post, enroll, restart, create }
}
const claim = (f, token) => f.post('/api/machines/runs/claim', {}, token)
const renew = (f, token, job) => f.post('/api/machines/runs/renew', { id: job.id, lease: job.lease }, token)
const finish = (f, token, job, state = 'completed', output = 'Done') => f.post('/api/machines/runs/finish', { id: job.id, lease: job.lease, state, output }, token)

test('remote runs require ownership, opt-in and machine authentication; claim is atomic', async t => {
  const f = await fixture(t), machine = await f.enroll(f.owner), other = await f.enroll(f.member)
  assert.throws(() => f.create(machine.machineId))
  await f.post('/api/machines/presence', { acceptsRuns: true }, machine.token)
  await f.post('/api/machines/presence', { acceptsRuns: true }, other.token)
  f.command(f.owner, { type: 'machine.update', id: machine.machineId, visibility: 'organization' })
  assert.ok(f.view(f.member).machines.some(item => item.id === machine.machineId))
  assert.throws(() => f.command(f.member, { type: 'machine.run.create', machineId: machine.machineId, agentId: f.agent, prompt: 'Run' }))
  assert.throws(() => f.create(other.machineId))
  const id = f.create(machine.machineId)
  assert.equal(f.view(f.owner).supportsMachineRuns, true)
  assert.equal(f.view(f.member).machineRuns.length, 0)
  assert.equal((await claim(f)).status, 401)
  assert.equal((await claim(f, f.owner.token)).status, 401)
  assert.deepEqual((await claim(f, other.token)).body, { job: null })
  const responses = await Promise.all(Array.from({ length: 6 }, () => claim(f, machine.token)))
  assert.ok(responses.every(response => response.status === 200))
  const jobs = responses.map(response => response.body.job).filter(Boolean)
  assert.equal(jobs.length, 1)
  const job = jobs[0]
  assert.equal(job.id, id)
  assert.match(job.lease, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(job.agentName, config.name)
  assert.equal(job.instructions, config.instructions)
  assert.equal(job.prompt, 'Inspect the diff')
  assert.equal(job.modelId, config.runtime.modelId)
  assert.deepEqual((await renew(f, other.token, job)).body, { proceed: false })
  assert.deepEqual((await renew(f, machine.token, { ...job, lease: 'wrong' })).body, { proceed: false })
  assert.deepEqual((await renew(f, machine.token, job)).body, { proceed: true })
  assert.deepEqual((await finish(f, machine.token, job)).body, { accepted: true })
  assert.deepEqual((await finish(f, machine.token, job)).body, { accepted: true })
  assert.deepEqual((await finish(f, machine.token, job, 'failed', 'Different')).body, { accepted: false })
  const summary = f.view(f.owner).machineRuns.find(run => run.id === id)
  assert.equal(summary.promptPreview, 'Inspect the diff')
  assert.ok(!('prompt' in summary) && !('output' in summary))
  assert.equal(f.command(f.owner, { type: 'machine.run.open', id }).machineRun.output, 'Done')
  assert.throws(() => f.command(f.member, { type: 'machine.run.open', id }))
  const disk = readFileSync(f.file, 'utf8')
  assert.ok(!disk.includes(machine.token) && !disk.includes(job.lease))
})

test('queued runs survive restart; rotating credentials invalidates running work', async t => {
  const f = await fixture(t), machine = await f.enroll(f.owner)
  await f.post('/api/machines/presence', { acceptsRuns: true }, machine.token)
  const id = f.create(machine.machineId)
  await f.restart()
  assert.equal(f.view(f.owner).machineRuns.find(run => run.id === id).status, 'queued')
  const job = (await claim(f, machine.token)).body.job
  assert.equal(job.id, id)
  const pair = f.command(f.owner, { type: 'machine.pair', id: machine.machineId }).machinePair
  const rotated = (await f.post('/api/machines/enroll', { ...metadata, code: pair.code })).body
  assert.equal((await renew(f, machine.token, job)).status, 401)
  assert.deepEqual((await renew(f, rotated.token, job)).body, { proceed: false })
  assert.deepEqual((await finish(f, rotated.token, job)).body, { accepted: false })
  assert.equal(f.view(f.owner).machineRuns.find(run => run.id === id).status, 'interrupted')
  assert.deepEqual((await claim(f, rotated.token)).body, { job: null })
})

test('cancellation, agent unbinding and lease expiry stop runs without replay', async t => {
  const f = await fixture(t), machine = await f.enroll(f.owner)
  await f.post('/api/machines/presence', { acceptsRuns: true }, machine.token)
  const cancelled = f.create(machine.machineId)
  const job = (await claim(f, machine.token)).body.job
  f.command(f.owner, { type: 'machine.run.cancel', id: cancelled })
  assert.deepEqual((await renew(f, machine.token, job)).body, { proceed: false })
  assert.deepEqual((await finish(f, machine.token, job)).body, { accepted: false })
  const unbound = f.create(machine.machineId)
  f.command(f.owner, { type: 'agent.machineBinding', ids: [f.agent], binding: 'unbound' })
  assert.deepEqual((await claim(f, machine.token)).body, { job: null })
  assert.equal(f.view(f.owner).machineRuns.find(run => run.id === unbound).status, 'interrupted')
  f.command(f.owner, { type: 'agent.machineBinding', ids: [f.agent], binding: 'local' })
  const expired = f.create(machine.machineId)
  const expiringJob = (await claim(f, machine.token)).body.job
  const originalNow = Date.now
  try {
    const now = originalNow()
    Date.now = () => now + 21000
    assert.deepEqual((await renew(f, machine.token, expiringJob)).body, { proceed: false })
    assert.deepEqual((await claim(f, machine.token)).body, { job: null })
    assert.equal(f.view(f.owner).machineRuns.find(run => run.id === expired).status, 'interrupted')
  } finally { Date.now = originalNow }
})


test('run request IDs return the original run and snapshots only contain bounded previews', async t => {
  const f = await fixture(t), machine = await f.enroll(f.owner)
  await f.post('/api/machines/presence', { acceptsRuns: true }, machine.token)
  const prompt = 'A'.repeat(240) + 'private prompt beyond preview'
  const request = { type: 'machine.run.create', machineId: machine.machineId, agentId: f.agent, prompt, requestId: 'b42f0ea8-8737-4d7e-994e-6462939994cb' }
  const id = f.command(f.owner, request).id
  assert.equal(f.command(f.owner, request).id, id)
  assert.throws(() => f.command(f.owner, { ...request, prompt: 'Changed' }))
  const snapshot = f.view(f.owner)
  const summary = snapshot.machineRuns.find(run => run.id === id)
  assert.equal(summary.promptPreview, prompt.slice(0, 240))
  assert.ok(!('prompt' in summary) && !('output' in summary))
  assert.ok(!JSON.stringify(snapshot).includes('private prompt beyond preview'))
  const job = (await claim(f, machine.token)).body.job
  assert.equal(job.prompt, prompt)
  assert.deepEqual((await finish(f, machine.token, job, 'completed', 'private full output')).body, { accepted: true })
  assert.ok(!JSON.stringify(f.view(f.owner)).includes('private full output'))
  const detail = f.command(f.owner, { type: 'machine.run.open', id }).machineRun
  assert.equal(detail.prompt, prompt)
  assert.equal(detail.output, 'private full output')
  assert.throws(() => f.command(f.member, { type: 'machine.run.open', id }))
  assert.equal(f.command(f.owner, request).id, id)
  assert.throws(() => f.command(f.owner, { ...request, prompt: 'Changed' }))
  assert.equal(f.view(f.owner).machineRuns.filter(run => run.id === id).length, 1)
})
