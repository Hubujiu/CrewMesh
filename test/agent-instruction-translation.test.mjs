import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { TeamStore } from './fixtures/team-store.mjs'

test('instruction translation is opt-in, revision-bound and limited to authorized execution', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-instruction-translation-test-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'state.json')
  let store = new TeamStore(file)
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member')
  const initial = store.snapshot(owner.token, null)
  const org = initial.organizationId, spaceId = initial.spaces[0].id
  const command = (input, user = owner) => store.command(user.token, org, input)
  const view = (id, user = owner) => store.snapshot(user.token, org).agents.find(agent => agent.id === id)
  const invite = command({ type: 'organization.invite', email: member.account.email, role: 'member', spaces: [spaceId] })
  command({ type: 'organization.join', code: invite.code }, member)
  const config = { name: 'Translator test', avatar: 'code', description: '', instructions: '第一次指令', runtime: { runtimeId: 'codex', access: 'read-only' } }
  const parent = store.saveAgent(owner.token, org, { id: null, spaceId, visibility: 'public', config })
  const state = id => view(id).authorization.instructionTranslation
  const act = (id, action) => command({ type: 'agent.instructionTranslation', id, action, ifRequest: state(id).requestId ?? null })
  const claim = (id, user = owner) => command({ type: 'agent.claimInstructionTranslation', id, requestId: state(id).requestId,
    revision: view(id).authorization.instructionRevision }, user).instructionTranslationLease
  const job = id => ({ type: 'agent.finishInstructionTranslation', id, requestId: state(id).requestId, lease: claim(id) })
  const run = (agentId, conversationId = null) => {
    const ticket = store.beginTurn(owner.token, org, { agentId: conversationId ? undefined : agentId, conversationId, prompt: 'Test turn', attachments: [] })
    store.finishTurn(owner.token, { conversationId: ticket.chat.id, lease: ticket.lease, reply: 'Test reply', state: 'completed' })
    return ticket
  }
  assert.equal(state(parent).state, 'off')
  assert.equal(view(parent, member).authorization.instructionTranslation, undefined)
  assert.throws(() => command({ type: 'agent.instructionTranslation', id: parent, action: 'enable', ifRequest: null }, member))
  assert.equal(run(parent).instructions, config.instructions)
  act(parent, 'enable')
  assert.equal(state(parent).canProcess, true)
  assert.throws(() => claim(parent, member))
  const first = job(parent)
  assert.ok(first.lease)
  assert.equal(claim(parent), undefined)
  const pending = run(parent)
  assert.equal(pending.instructions, config.instructions)
  assert.equal(pending.checkInstructionSnapshot, true)
  command({ ...first, english: 'First instruction.' })
  assert.equal(state(parent).state, 'ready')
  assert.equal(view(parent).instructions, config.instructions)
  assert.equal(run(parent, pending.chat.id).instructions, 'First instruction.')
  const child = command({ type: 'agent.duplicate', id: parent, variant: true, spaceId }).id
  assert.equal(state(child).inherited, true)
  assert.equal(run(child).instructions, 'First instruction.')
  assert.throws(() => act(child, 'disable'))
  const clone = command({ type: 'agent.duplicate', id: parent, variant: false, spaceId }).id
  assert.equal(state(clone).state, 'off')

  command({ type: 'agent.instructions', id: parent, instructions: '第二次指令' })
  const second = job(parent)
  store.saveAgent(owner.token, org, { id: parent, config: { ...config, instructions: '第三次指令' } })
  command({ ...second, english: 'Stale translation.' })
  assert.equal(state(parent).state, 'waiting')
  assert.equal(run(child).instructions, '第三次指令')
  assert.equal(run(parent, pending.chat.id).instructions, config.instructions)
  command(job(parent))
  assert.equal(state(parent).state, 'failed')
  assert.equal(run(parent).instructions, '第三次指令')
  act(parent, 'retry')
  command({ ...job(parent), english: 'Third instruction.' })
  command({ type: 'agent.instructions', id: child, instructions: '分身指令' })
  assert.equal(state(child).inherited, undefined)
  assert.equal(state(child).state, 'waiting')
  command({ ...job(child), english: 'Variant instruction.' })
  assert.equal(run(child).instructions, 'Variant instruction.')
  command({ type: 'agent.inherit', id: child, fields: ['instructions'] })
  store = new TeamStore(file)
  assert.equal(run(child).instructions, 'Third instruction.')
  const translated = run(parent)
  act(parent, 'disable')
  assert.equal(run(parent, translated.chat.id).instructions, '第三次指令')
  assert.equal(state(child).state, 'off')
  assert.equal(command({ type: 'agent.instructionHistory', id: parent }).instructionHistory.versions[0].instructions, '第三次指令')
})
