import { rankOnboardingOrganizations } from '../out/team-server/shared/onboarding-guide.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'
import { createTeamServer } from '../out/team-server/team/server.js'
import { onboarding } from '../out/team-server/shared/onboarding.js'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-guide-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'team.json')
  const store = new TeamStore(file)
  const register = name => store.authenticate({ type: 'register', name, email: name + '@example.test', password: 'preparation-test-password' })
  const owner = await register('Owner')
  const other = await register('Visitor')
  const first = store.snapshot(owner.token, null).organizationId
  const second = store.command(owner.token, first, { type: 'organization.create', name: 'Second', description: '' }).id
  const outsider = store.snapshot(other.token, null).organizationId
  const organizationSpace = id => store.snapshot(owner.token, id).spaces[0].id
  const command = (organization, input, token = owner.token) => store.command(token, organization, input)
  return { store, file, owner, other, first, second, outsider, organizationSpace, command }
}

function addAgent(store, token, org, spaceId, name) {
  return store.saveAgent(token, org, { id: null, spaceId, visibility: 'private', config: {
    name, description: '', avatar: 'bot', instructions: 'List actionable work.',
    runtime: { runtimeId: 'codex', access: 'read-only' },
  } })
}

test('guide ranks permitted organizations with shared ties and excludes private resources', async t => {
  const f = await fixture(t)
  const { store, file, owner, other, first, second, outsider, organizationSpace, command } = f
  const evidence = () => store.onboardingEvidence(owner.token)
  const rank = id => rankOnboardingOrganizations(evidence(), id, false, new Set())
  assert.deepEqual(rank(first), { organizationId: first, rank: 1, points: 15, total: 2, tied: true })
  assert.equal(rank(outsider), undefined)
  assert.throws(() => store.onboardingEvidence(''))

  const invite = command(second, { type: 'organization.invite', email: other.account.email, role: 'member', spaces: [organizationSpace(second)] })
  command(second, { type: 'organization.join', code: invite.code }, other.token)
  const hidden = command(second, { type: 'space.create', name: 'Private', key: 'HID', visibility: 'private', description: '' }, other.token).id
  const hiddenAgent = addAgent(store, other.token, second, hidden, 'Private agent')
  command(second, { type: 'document.collectionCreate', spaceId: hidden, name: 'Unseen collection' }, other.token)
  command(second, { type: 'task.create', spaceId: hidden, input: { title: 'Unseen task', description: '', dueDate: '2030-01-08' } }, other.token)

  const before = readFileSync(file, 'utf8')
  const scoped = evidence().find(record => record.organizationId === second)
  assert.deepEqual(scoped.completed, ['add-member', 'join-space'])
  assert.equal(scoped.managedAgentIds.includes(hiddenAgent), false)
  assert.equal(readFileSync(file, 'utf8'), before)

  const currentTask = command(first, { type: 'task.create', spaceId: organizationSpace(first), input: { title: 'Visible task', description: '' } }).id
  assert.deepEqual(rank(first), { organizationId: first, rank: 1, points: 40, total: 2, tied: false })
  assert.equal(rank(second).rank, 2)
  command(second, { type: 'document.collectionCreate', spaceId: organizationSpace(second), name: 'Visible collection' })
  assert.equal(rank(first).rank, 2)
  command(first, { type: 'task.update', id: currentTask, patch: { dueDate: '2030-01-08' } })
  assert.equal(rank(first).rank, 1)
  assert.equal(rank(first).points, 55)

  const service = await listenForTestHttp(createTeamServer(store))
  t.after(() => new Promise(resolve => service.close(resolve)))
  const fetchEvidence = token => fetch(`http://127.0.0.1:${service.address().port}/api/workspace`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify({ method: 'onboardingEvidence', organizationId: outsider }),
  })
  assert.equal((await fetchEvidence()).status, 401)
  const response = await (await fetchEvidence(owner.token)).json()
  assert.deepEqual(new Set(response.result.map(item => item.organizationId)), new Set([first, second]))
  assert.ok(response.result.every(item => Object.keys(item).sort().join(',') === 'completed,managedAgentIds,organizationId'))
  assert.ok(!JSON.stringify(response).includes('Unseen'))

  command(second, { type: 'space.member', id: hidden, accountId: owner.account.id, role: 'admin' }, other.token)
  command(second, { type: 'organization.member', accountId: other.account.id, role: null })
  assert.deepEqual(store.onboardingEvidence(other.token).map(item => item.organizationId), [outsider])
  command(second, { type: 'organization.delete', id: second, name: 'Second' })
  assert.equal(rank(first).total, 1)
})

test('the ten additional guide items follow real workspace state and use the same score for the ranking', async t => {
  const { store, owner, first, organizationSpace, command } = await fixture(t)
  const spaceId = organizationSpace(first)
  const c = input => command(first, input)
  const agentId = addAgent(store, owner.token, first, spaceId, 'Guide agent')
  const variantId = c({ type: 'agent.duplicate', id: agentId, spaceId, variant: true }).id
  c({ type: 'crew.save', spaceId, settings: { name: 'Guide crew', description: '', instructions: '', leadId: agentId, agentIds: [agentId, variantId], visibility: 'private' } })
  c({ type: 'document.collectionCreate', spaceId, name: 'Guide collection' })
  const iterationId = c({ type: 'iteration.save', spaceId, name: 'Testing sprint', description: '', startDate: '2030-01-01', endDate: '2030-01-08' }).id
  const epicId = c({ type: 'epic.save', spaceId, name: 'Testing epic', description: '', status: 'planned', priority: 'none' }).id
  const parentId = c({ type: 'task.create', spaceId, input: { title: 'Parent', description: '' } }).id
  c({ type: 'task.create', spaceId, input: { title: 'Child', description: '', parentId, iterationId, epicId } })
  c({ type: 'project.triageSettings', spaceId, enabled: true })
  c({ type: 'automation.save', spaceId, settings: {
    name: 'Guide triggers', prompt: 'Summarize test tasks.', agentId,
    trigger: { type: 'daily', time: '09:30', zone: 'UTC' },
    triggers: [{ type: 'daily', time: '09:30', zone: 'UTC' }, { type: 'task-comment' }, { type: 'webhook' }],
  } })
  const expected = ['document-collection', 'agent-variant', 'agent-crew', 'subtask', 'task-iteration', 'task-epic', 'triage', 'automation-time', 'automation-task', 'automation-webhook']
  const summaries = store.onboardingEvidence(owner.token)
  const summary = summaries.find(item => item.organizationId === first)
  assert.ok(expected.every(id => summary.completed.includes(id)))
  assert.deepEqual(new Set(summary.managedAgentIds), new Set([agentId, variantId]))
  const workspace = store.snapshot(owner.token, first)
  const snapshot = { account: { current: owner.account }, codex: { state: 'ready' }, workspace, conversations: workspace.conversations,
    agents: workspace.agents.map(agent => ({ ...agent, skills: agent.id === agentId ? [{}] : [] })),
  }
  const guide = onboarding(snapshot)
  const rank = rankOnboardingOrganizations(summaries, first, true, new Set([agentId]))
  assert.equal(rank.points, guide.points)
  assert.equal(rank.total, 2)
  assert.equal(rank.rank, 1)
  assert.equal(guide.totalSteps, 36)
  c({ type: 'space.archive', id: spaceId, archived: true })
  const archived = store.onboardingEvidence(owner.token).find(item => item.organizationId === first)
  assert.ok(expected.every(id => !archived.completed.includes(id)))
  assert.deepEqual(archived.managedAgentIds, [])
})
