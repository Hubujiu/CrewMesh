import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { TeamStore } from './fixtures/team-store.mjs'

async function makeFixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-assignee-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'state.json')
  const store = new TeamStore(file)
  const register = name => store.authenticate({
    type: 'register', name, email: name.toLowerCase() + '@example.test', password: 'temporary-test-password'
  })
  const owner = await register('Owner')
  const member = await register('Member')
  const initial = store.snapshot(owner.token, null)
  const organizationId = initial.organizationId
  const spaceId = initial.spaces[0].id
  const command = (user, input) => store.command(user.token, organizationId, input)
  const { code } = command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [spaceId] })
  command(member, { type: 'organization.join', code })
  return {
    file, owner, member, organizationId, spaceId, command,
    createTask: title => command(owner, { type: 'task.create', spaceId, input: { title, description: '' } }).id,
    task: (user, id, source = store) => source.snapshot(user.token, organizationId).project.tasks.find(task => task.id === id),
    assign: (ids, assignee) => command(owner, { type: 'task.bulkUpdate', ids, patch: { assignee } }),
    createAgent: (name, visibility) => store.saveAgent(owner.token, organizationId, {
      id: null, spaceId, visibility,
      config: { name, avatar: 'code', description: '', instructions: '', runtime: { runtimeId: 'codex', access: 'read-only' } }
    })
  }
}

test('bulk assignment records add and remove once and survives restart', async t => {
  const fixture = await makeFixture(t)
  const first = fixture.createTask('One')
  const second = fixture.createTask('Two')
  const assignee = { kind: 'member', id: fixture.member.account.id }
  assert.equal(fixture.assign([first, second], assignee).updated, 2)

  for (const id of [first, second]) {
    const activity = fixture.task(fixture.member, id).activity.at(-1)
    assert.equal(activity.detail, '添加了处理人「Member」')
    assert.deepEqual(activity.assignmentChange, { spaceId: fixture.spaceId, before: null, after: assignee })
  }
  const unchanged = fixture.task(fixture.owner, first)
  assert.equal(fixture.assign([first], assignee).updated, 0)
  assert.deepEqual(fixture.task(fixture.owner, first), unchanged)

  assert.equal(fixture.assign([first, second], null).updated, 2)
  const reopened = fixture.task(fixture.member, first, new TeamStore(fixture.file))
  assert.equal(reopened.activity.at(-1).detail, '移除了处理人「Member」')
  assert.equal(reopened.assignee, undefined)
  assert.equal(fixture.assign([first], null).updated, 0)
})

test('private assignment names and IDs are projected for each reader, including historical removal', async t => {
  const fixture = await makeFixture(t)
  const id = fixture.createTask('Private assignment')
  const privateAgent = fixture.createAgent('Hidden agent', 'private')
  const lead = fixture.createAgent('Lead', 'public')
  const crew = fixture.command(fixture.owner, {
    type: 'crew.save', spaceId: fixture.spaceId,
    settings: { name: 'Hidden crew', description: '', instructions: '', leadId: lead, agentIds: [lead], visibility: 'private' }
  }).id

  for (const [assignee, expectedName] of [
    [{ kind: 'agent', id: privateAgent }, 'Hidden agent'],
    [{ kind: 'crew', id: crew }, 'Hidden crew']
  ]) {
    assert.equal(fixture.assign([id], assignee).updated, 1)
    assert.equal(fixture.task(fixture.owner, id).activity.at(-1).detail, '添加了处理人「' + expectedName + '」')
    const added = fixture.task(fixture.member, id).activity.at(-1)
    assert.equal(added.detail, '添加了处理人「不可见对象」')
    assert.equal(added.assignmentChange, undefined)

    fixture.assign([id], null)
    const removed = fixture.task(fixture.member, id).activity.at(-1)
    assert.equal(removed.detail, '移除了处理人「不可见对象」')
    assert.equal(removed.assignmentChange, undefined)
  }

  const state = JSON.parse(readFileSync(fixture.file, 'utf8'))
  const persisted = state.project.tasks.find(task => task.id === id).activity.filter(entry => entry.assignmentChange)
  assert.equal(persisted.length, 4)
  assert.ok(persisted.every(entry => entry.detail === '更改了处理人'))
  const reopened = fixture.task(fixture.member, id, new TeamStore(fixture.file))
  assert.doesNotMatch(JSON.stringify(reopened.activity), /Hidden agent|Hidden crew|"assignmentChange"/)
})

test('moving a task keeps assignment history subject to access to the original space', async t => {
  const fixture = await makeFixture(t)
  const id = fixture.createTask('Moved assignment')
  const agent = fixture.createAgent('Original space agent', 'public')
  fixture.assign([id], { kind: 'agent', id: agent })
  const target = fixture.command(fixture.owner, {
    type: 'space.create', name: 'Destination', key: 'DEST', description: '', visibility: 'private'
  }).id
  fixture.command(fixture.owner, { type: 'space.member', id: target, accountId: fixture.member.account.id, role: 'member' })
  fixture.command(fixture.owner, { type: 'task.moveSpace', id, spaceId: target })

  const assignment = (user) => fixture.task(user, id).activity.find(entry => entry.detail.startsWith('添加了处理人'))
  assert.equal(assignment(fixture.member).detail, '添加了处理人「Original space agent」')
  fixture.command(fixture.owner, { type: 'space.member', id: fixture.spaceId, accountId: fixture.member.account.id, role: null })
  assert.equal(assignment(fixture.owner).detail, '添加了处理人「Original space agent」')
  assert.equal(assignment(fixture.member).detail, '添加了处理人「不可见对象」')
  assert.equal(assignment(fixture.member).assignmentChange, undefined)
})
