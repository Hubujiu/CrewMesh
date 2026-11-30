import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

test('organization field attachments preflight all spaces and preserve field defaults', async t => {
 const dir = mkdtempSync(join(tmpdir(), 'crewmesh-field-attach-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
 const file = join(dir, 'state.json'); let store = new TeamStore(file)
 const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
 const owner = await register('Owner'), member = await register('Member'), org = store.snapshot(owner.token, null).organizationId
 const view = () => store.snapshot(owner.token, org), c = command => store.command(owner.token, org, command), space = view().spaces[0].id
 const invitation = c({ type: 'organization.invite', email: member.account.email, role: 'admin', spaces: [space] })
 store.command(member.token, org, { type: 'organization.join', code: invitation.code })
 const second = c({ type: 'space.create', name: 'Second', key: 'SECOND', visibility: 'private', description: '' }).id
 const fieldId = c({ type: 'organization.taskDefaults', command: { type: 'project.field', spaceId: org, name: 'Verified', kind: 'boolean', defaultValue: false, syncExisting: true } }).id
 const revision = id => view().project.configs.find(config => config.spaceId === id).types.find(type => type.id === 'task').revision ?? 0
 const target = id => ({ spaceId: id, typeId: 'task', ifRevision: revision(id) })
 const targets = [target(space), target(second)], before = structuredClone(view().project)
 assert.throws(() => c({ type: 'organization.fieldAttach', fieldId, targets: [targets[0], { ...targets[1], ifRevision: 999 }] }))
 assert.deepEqual(view().project, before)
 assert.throws(() => c({ type: 'organization.fieldAttach', fieldId, targets: [targets[0], targets[0]] }))
 assert.throws(() => store.command(member.token, org, { type: 'organization.fieldAttach', fieldId, targets: [targets[1]] }))
 assert.deepEqual(view().project, before)
 assert.equal(c({ type: 'organization.fieldAttach', fieldId, targets }).attached, 2)
 for (const id of [space, second]) { const config = view().project.configs.find(item => item.spaceId === id); assert.equal(config.fields.find(field => field.id === fieldId).defaultValue, false); assert.ok(config.types.find(type => type.id === 'task').fieldIds.includes(fieldId)) }
 const retry = [target(space), target(second)]; assert.equal(c({ type: 'organization.fieldAttach', fieldId, targets: retry }).attached, 0)
 assert.deepEqual([target(space), target(second)], retry)
 store = new TeamStore(file); assert.ok(view().project.configs.find(item => item.spaceId === second).types.find(type => type.id === 'task').fieldIds.includes(fieldId))
})
