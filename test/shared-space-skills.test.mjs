import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'
import { createTeamServer } from '../out/team-server/team/server.js'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'
import { stageSharedSkill } from '../out/team-server/shared/skill-runtime-files.js'

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'shared-skills-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json')
  let store = new TeamStore(file)
  const register = name => store.authenticate({ type: 'register', name, email: `${name}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member'), outsider = await register('Outsider')
  const org = store.snapshot(owner.token, null).organizationId
  const view = user => store.snapshot(user.token, org)
  const command = (user, value) => store.command(user.token, org, value)
  const space = view(owner).spaces[0].id
  const invite = command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [space] })
  command(member, { type: 'organization.join', code: invite.code })
  const agent = name => store.saveAgent(owner.token, org, { id: null, spaceId: space, visibility: 'public', config: { name, avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' } } })
  const begin = (id, extra = {}) => store.beginTurn(owner.token, org, { conversationId: null, agentId: id, prompt: 'Review', attachments: [], ...extra })
  return { dir, file, owner, member, outsider, org, space, view, command, agent, begin, restart() { store = new TeamStore(file) }, store: () => store }
}

test('shared skills are scoped, versioned, durable and only included in authorized run tickets', async t => {
  const f = await fixture(t)
  const draft = { name: ' Review ', description: 'Brief', body: 'First body' }
  const created = f.command(f.owner, { type: 'spaceSkill.create', spaceId: f.space, input: draft })
  const id = created.id
  assert.equal(created.sharedSpaceSkill.body, 'First body')
  assert.equal(created.sharedSpaceSkill.id, id)
  assert.throws(() => f.command(f.owner, { type: 'spaceSkill.create', spaceId: f.space, input: { ...draft, name: 'Bad\nname' } }))
  assert.equal(f.view(f.member).sharedSpaceSkills[0].name, 'Review')
  assert.equal('body' in f.view(f.member).sharedSpaceSkills[0], false)
  assert.equal(f.command(f.member, { type: 'spaceSkill.read', spaceId: f.space, id }).sharedSpaceSkill.body, 'First body')
  assert.throws(() => f.command(f.outsider, { type: 'spaceSkill.read', spaceId: f.space, id }))
  assert.throws(() => f.command(f.member, { type: 'spaceSkill.update', spaceId: f.space, id, ifRevision: 1, input: draft }))
  assert.throws(() => f.command(f.owner, { type: 'spaceSkill.create', spaceId: f.space, input: { ...draft, name: 'ｒｅｖｉｅｗ' } }))
  assert.throws(() => f.command(f.owner, { type: 'spaceSkill.create', spaceId: f.space, input: { ...draft, body: '汉'.repeat(6000) } }))
  const agent = f.agent('Agent')
  f.command(f.owner, { type: 'agent.sharedSkills', id: agent, skillIds: [id], ifRevision: 0 })
  assert.deepEqual(f.view(f.member).agents.find(x => x.id === agent).authorization.sharedSkills, { skillIds: [id], revision: 1 })
  assert.throws(() => f.command(f.owner, { type: 'agent.sharedSkills', id: agent, skillIds: [], ifRevision: 0 }))
  assert.throws(() => f.begin(agent), /更新客户端/)
  const updated = f.command(f.owner, { type: 'spaceSkill.update', spaceId: f.space, id, ifRevision: 1, input: { ...draft, body: 'Updated body' } })
  assert.equal(updated.sharedSpaceSkill.body, 'Updated body')
  assert.equal(updated.sharedSpaceSkill.revision, 2)
  assert.throws(() => f.command(f.owner, { type: 'spaceSkill.delete', spaceId: f.space, id, ifRevision: 1 }))
  f.restart()
  const ticket = f.begin(agent, { supportsSharedSkills: true })
  assert.equal(ticket.sharedSkills[0].body, 'Updated body')
  assert.equal(ticket.sharedSkills[0].revision, 2)
  assert.doesNotMatch(ticket.instructions ?? '', /Updated body/)
  f.store().finishTurn(f.owner.token, { conversationId: ticket.chat.id, lease: ticket.lease, reply: 'Done', state: 'completed' })
  f.command(f.owner, { type: 'spaceSkill.delete', spaceId: f.space, id, ifRevision: 2 })
  assert.deepEqual(f.view(f.owner).agents.find(x => x.id === agent).authorization.sharedSkills, { skillIds: [], revision: 2 })
  assert.throws(() => f.command(f.owner, { type: 'spaceSkill.read', spaceId: f.space, id }))
})

test('crew delegate gets current shared body and old clients fail closed', async t => {
  const f = await fixture(t)
  const lead = f.agent('Lead'), delegate = f.agent('Delegate')
  const id = f.command(f.owner, { type: 'spaceSkill.create', spaceId: f.space, input: { name: 'Delegate skill', description: '', body: 'Delegate body' } }).id
  f.command(f.owner, { type: 'agent.sharedSkills', id: delegate, skillIds: [id], ifRevision: 0 })
  const crew = f.command(f.owner, { type: 'crew.save', spaceId: f.space, settings: { name: 'Review crew', description: '', instructions: '', leadId: lead, agentIds: [lead, delegate], visibility: 'private', autoCollaborate: true } }).id
  const ticket = f.begin(lead, { operation: { type: 'crew', id: crew }, supportsSharedSkills: true })
  const input = { conversationId: ticket.chat.id, lease: ticket.lease, agentId: delegate, request: 'Review' }
  assert.throws(() => f.store().beginCrewDelegate(f.owner.token, input), /更新客户端/)
  assert.equal(f.store().beginCrewDelegate(f.owner.token, { ...input, supportsSharedSkills: true }).sharedSkills[0].body, 'Delegate body')
})

test('guest is read-only, cross-space bindings are rejected and duplicate copies only within space', async t => {
  const f = await fixture(t)
  const first = f.command(f.owner, { type: 'spaceSkill.create', spaceId: f.space, input: { name: 'One', description: '', body: 'One body' } }).id
  const other = f.command(f.owner, { type: 'space.create', name: 'Other', key: 'OTHR', description: '', visibility: 'private' }).id
  const foreign = f.command(f.owner, { type: 'spaceSkill.create', spaceId: other, input: { name: 'Other skill', description: '', body: 'Foreign body' } }).id
  const agent = f.agent('Source')
  assert.throws(() => f.command(f.owner, { type: 'agent.sharedSkills', id: agent, skillIds: [foreign], ifRevision: 0 }))
  assert.throws(() => f.command(f.member, { type: 'spaceSkill.read', spaceId: other, id: foreign }))
  f.command(f.owner, { type: 'agent.sharedSkills', id: agent, skillIds: [first], ifRevision: 0 })
  const same = f.command(f.owner, { type: 'agent.duplicate', id: agent, spaceId: f.space, variant: false }).id
  const across = f.command(f.owner, { type: 'agent.duplicate', id: agent, spaceId: other, variant: false }).id
  assert.deepEqual(f.view(f.owner).agents.find(x => x.id === same).authorization.sharedSkills.skillIds, [first])
  assert.deepEqual(f.view(f.owner).agents.find(x => x.id === across).authorization.sharedSkills.skillIds, [])
  f.command(f.owner, { type: 'space.member', id: f.space, accountId: f.member.account.id, role: 'guest' })
  assert.equal(f.command(f.member, { type: 'spaceSkill.read', spaceId: f.space, id: first }).sharedSpaceSkill.body, 'One body')
  assert.throws(() => f.command(f.member, { type: 'spaceSkill.create', spaceId: f.space, input: { name: 'Denied', description: '', body: 'Denied' } }))
})


test('remote machine receives the latest shared body only at claim', async t => {
  const f = await fixture(t)
  const agent = f.agent('Remote')
  const id = f.command(f.owner, { type: 'spaceSkill.create', spaceId: f.space, input: { name: 'Remote skill', description: 'Hint', body: 'Original body' } }).id
  f.command(f.owner, { type: 'agent.sharedSkills', id: agent, skillIds: [id], ifRevision: 0 })
  const pair = f.command(f.owner, { type: 'machine.pair' }).machinePair
  const machine = f.store().enrollMachine({ code: pair.code, name: 'Fixture', platform: 'linux', architecture: 'x64' })
  f.store().machineHeartbeat(machine.token, { acceptsRuns: true })
  f.command(f.owner, { type: 'machine.run.create', machineId: machine.machineId, agentId: agent, prompt: 'Inspect' })
  f.command(f.owner, { type: 'spaceSkill.update', spaceId: f.space, id, ifRevision: 1, input: { name: 'Remote skill', description: 'Hint', body: 'Latest body' } })
  const job = f.store().claimMachineRun(machine.token).job
  assert.ok(job)
  assert.match(job.instructions, /Latest body/)
  assert.doesNotMatch(job.instructions, /Original body/)
  assert.equal(JSON.stringify(f.view(f.owner)).includes('Latest body'), false)
})

test('moving a linked task preserves base chat continuation without injecting old-space skills', async t => {
  const f = await fixture(t)
  const agent = f.agent('Task agent')
  const id = f.command(f.owner, { type: 'spaceSkill.create', spaceId: f.space, input: { name: 'Private context', description: '', body: 'Old space data' } }).id
  f.command(f.owner, { type: 'agent.sharedSkills', id: agent, skillIds: [id], ifRevision: 0 })
  const taskId = f.command(f.owner, { type: 'task.create', spaceId: f.space, input: { title: 'Move me', description: '' } }).id
  const started = f.begin(agent, { taskId, supportsSharedSkills: true })
  f.store().finishTurn(f.owner.token, { conversationId: started.chat.id, lease: started.lease, reply: 'Done', state: 'completed' })
  const other = f.command(f.owner, { type: 'space.create', name: 'Other', key: 'MOVE', description: '', visibility: 'private' }).id
  f.command(f.owner, { type: 'task.moveSpace', id: taskId, spaceId: other })
  const continued = f.store().beginTurn(f.owner.token, f.org, { conversationId: started.chat.id, prompt: 'Continue', attachments: [], supportsSharedSkills: true })
  assert.deepEqual(continued.sharedSkills, [])
  assert.doesNotMatch(continued.instructions ?? '', /Old space data/)
})

test('organization guests do not receive manage capability even if space membership remains', async t => {
  const f = await fixture(t)
  const id = f.command(f.member, { type: 'spaceSkill.create', spaceId: f.space, input: { name: 'Member skill', description: '', body: 'Body' } }).id
  f.command(f.owner, { type: 'organization.member', accountId: f.member.account.id, role: 'guest' })
  const summary = f.view(f.member).sharedSpaceSkills.find(item => item.id === id)
  assert.ok(summary)
  assert.equal(summary.canManage, false)
  assert.throws(() => f.command(f.member, { type: 'spaceSkill.delete', spaceId: f.space, id, ifRevision: 1 }))
})

function packageCommand(f, options = {}) {
  return {
    type: 'spaceSkill.upload', spaceId: f.space, requestId: randomUUID(), ifActorId: f.owner.account.id, ifOrganizationId: f.org,
    input: { name: 'Shared package', description: 'Reference data', body: 'Read the reference when needed.', supportFiles: [
      { path: 'references/guide.txt', encoding: 'utf8', content: 'verify-me', size: 9 },
      { path: 'assets/sample.bin', encoding: 'base64', content: 'AP8D', size: 3 },
      { path: 'assets/empty.txt', encoding: 'utf8', content: '', size: 0 },
    ] },
    ...options,
  }
}

test('shared package upload is scoped and replayable, and older desktops cannot drop its files', async t => {
  const f = await fixture(t)
  const command = packageCommand(f)
  const result = f.command(f.owner, command)
  assert.equal(result.id, command.requestId)
  const equivalent = structuredClone(command)
  equivalent.input.supportFiles.reverse()
  f.restart()
  assert.deepEqual(f.command(f.owner, equivalent), result)
  assert.throws(() => f.command(f.owner, { ...command, input: { ...command.input, body: 'Different' } }), /不同的技能包/)
  assert.throws(() => f.command(f.owner, packageCommand(f)), /名称已存在/)
  const persisted = readFileSync(f.file, 'utf8')
  assert.ok(!persisted.includes('verify-me') && !persisted.includes('AP8D'))
  const view = f.view(f.member)
  assert.equal(view.sharedSpaceSkills[0].fileCount, 4)
  assert.ok(!('upload' in view.sharedSpaceSkills[0]) && !('supportFiles' in view.sharedSpaceSkills[0]))
  const read = user => f.command(user, { type: 'spaceSkill.read', spaceId: f.space, id: result.id }).sharedSpaceSkill
  assert.throws(() => read(f.outsider))
  assert.equal(read(f.member).supportFiles.find(file => file.path === 'references/guide.txt').content, 'verify-me')
  assert.throws(() => f.command(f.outsider, packageCommand(f, { ifActorId: f.outsider.account.id })), /无权/)
  const agent = f.agent('Package reader')
  f.command(f.owner, { type: 'agent.sharedSkills', id: agent, skillIds: [result.id], ifRevision: 0 })
  assert.throws(() => f.begin(agent, { supportsSharedSkills: true }), /读取共享技能文件/)
  const ticket = f.begin(agent, { supportsSharedSkills: true, supportsSharedSkillPackages: true })
  assert.equal(ticket.sharedSkills[0].fileCount, 4)
  assert.ok(!('supportFiles' in ticket.sharedSkills[0]))
  const prompt = await stageSharedSkill(f.dir, ticket.sharedSkills[0], read(f.member).supportFiles)
  const path = JSON.parse(/绝对路径）：(.+)。按需/.exec(prompt)[1])
  assert.deepEqual(readFileSync(join(path, 'assets', 'sample.bin')), Buffer.from([0, 255, 3]))
  assert.equal(readFileSync(join(path, 'assets', 'empty.txt')).length, 0)
  assert.match(readFileSync(join(path, 'SKILL.md'), 'utf8'), /Read the reference/)
  f.command(f.owner, { type: 'spaceSkill.update', spaceId: f.space, id: result.id, ifRevision: 1,
    input: { ...command.input, body: 'Updated' } })
  assert.equal(read(f.member).supportFiles.length, 3)
})

test('transport accepts a large bounded package and does not extend the ordinary request limit', async t => {
  const f = await fixture(t)
  const server = await listenForTestHttp(createTeamServer(f.store()))
  t.after(() => new Promise(done => server.close(done)))
  const command = packageCommand(f)
  command.input.supportFiles = [1024 ** 2, 1024 ** 2, 1024 ** 2, 1024 ** 2 - 2048].map((size, index) => ({
    path: `assets/${index}.bin`, size, encoding: 'base64', content: Buffer.alloc(size, 0xf8).toString('base64'),
  }))
  const body = JSON.stringify({ method: 'command', organizationId: f.org, input: command })
  assert.ok(Buffer.byteLength(body) > 5 * 1024 * 1024)
  const post = (path, payload, token = f.owner.token) => fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Connection: 'close' }, body: payload,
  })
  const ordinary = await post('/api/workspace', body).catch(error => {
    // The HTTP server may close the connection while the client is still sending an oversized body.
    if (!['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET'].includes(error.cause?.code)) throw error
    return undefined
  })
  assert.ok(!ordinary?.ok)
  assert.deepEqual(f.view(f.member).sharedSpaceSkills, [])
  const response = await post('/api/space-skills/upload', body)
  assert.equal(response.status, 200)
  assert.equal((await response.json()).result.id, command.requestId)
  assert.equal((await post('/api/space-skills/upload', JSON.stringify({ method: 'snapshot' }))).status, 400)
  assert.equal(f.view(f.member).sharedSpaceSkills[0].fileCount, 5)
  assert.throws(() => f.command(f.owner, { type: 'spaceSkill.update', spaceId: f.space, id: command.requestId,
    ifRevision: 1, input: { ...command.input, body: 'x'.repeat(4096) } }), /超过 4 MB/)
  assert.equal(f.view(f.member).sharedSpaceSkills[0].revision, 1)
})

test('a compatible machine can read only bound packages under its current run lease', async t => {
  const f = await fixture(t)
  const command = packageCommand(f)
  const id = f.command(f.owner, command).id
  const other = f.command(f.owner, packageCommand(f, { input: { ...command.input, name: 'Unbound package' } })).id
  const agent = f.agent('Paired reader')
  f.command(f.owner, { type: 'agent.sharedSkills', id: agent, skillIds: [id], ifRevision: 0 })
  function pair(name) {
    const { code } = f.command(f.owner, { type: 'machine.pair' }).machinePair
    const machine = f.store().enrollMachine({ code, name, platform: 'win32', architecture: 'x64' })
    f.store().machineHeartbeat(machine.token, { acceptsRuns: true })
    return machine
  }
  const machine = pair('Package device'), otherDevice = pair('Other device')
  f.command(f.owner, { type: 'machine.run.create', machineId: machine.machineId, agentId: agent, prompt: 'Read assets' })
  const server = await listenForTestHttp(createTeamServer(f.store()))
  t.after(() => new Promise(done => server.close(done)))
  const post = (path, input, token = machine.token) => fetch(`http://127.0.0.1:${server.address().port}/api/machines/runs/${path}`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  })
  assert.deepEqual(await (await post('claim-with-policy', { allowWorkflows: true })).json(), { job: null })
  const { job } = await (await post('claim-with-skill-packages', { allowWorkflows: false })).json()
  assert.equal(job.workflow, false)
  assert.deepEqual(job.sharedSkillPackages, [{ id, revision: 1 }])
  const request = { id: job.id, lease: job.lease, skillId: id, revision: 1 }
  assert.ok(!(await post('skill-package', request, otherDevice.token)).ok)
  assert.ok(!(await post('skill-package', { ...request, skillId: other })).ok)
  assert.ok(!(await post('skill-package', { ...request, revision: 2 })).ok)
  const payload = await (await post('skill-package', request)).json()
  assert.deepEqual(Buffer.from(payload.supportFiles.find(file => file.path === 'assets/sample.bin').content, 'base64'), Buffer.from([0, 255, 3]))
  f.command(f.owner, { type: 'spaceSkill.update', spaceId: f.space, id, ifRevision: 1, input: { ...command.input, body: 'New revision' } })
  assert.ok(!(await post('skill-package', request)).ok)
  assert.deepEqual(await (await post('renew', { id: job.id, lease: job.lease })).json(), { proceed: false })
})
