import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'
const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { TeamStore } = await vite.ssrLoadModule('/test/fixtures/source-team-store.mjs')
test('boolean field values distinguish true, false and unset across restart and permissions', async t => {
 const dir = mkdtempSync(join(tmpdir(), 'crewmesh-boolean-field-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
 const file = join(dir, 'state.json'); let store = new TeamStore(file)
 const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
 const owner = await register('Owner'), guest = await register('Guest'), org = store.snapshot(owner.token, null).organizationId
 const view = () => store.snapshot(owner.token, org), c = command => store.command(owner.token, org, command), space = view().spaces[0].id
 const invite = c({ type: 'organization.invite', email: guest.account.email, role: 'guest', spaces: [space] }); store.command(guest.token, org, { type: 'organization.join', code: invite.code })
 const field = c({ type: 'project.field', spaceId: space, name: 'Verified', kind: 'boolean', attachToTypeId: 'task' }).id
 const id = c({ type: 'task.create', spaceId: space, input: { title: 'Work', description: '' } }).id
 const task = () => view().project.tasks.find(item => item.id === id)
 assert.equal(task().fields[field], undefined)
 let revision = task().updatedAt
 assert.throws(() => c({ type: 'task.update', id, ifUpdatedAt: revision, patch: { fields: { [field]: 'true' } } }))
 assert.throws(() => store.command(guest.token, org, { type: 'task.update', id, ifUpdatedAt: revision, patch: { fields: { [field]: true } } }))
 c({ type: 'task.update', id, ifUpdatedAt: revision, patch: { fields: { [field]: true } } }); assert.equal(task().fields[field], true)
 revision = task().updatedAt
 assert.throws(() => c({ type: 'task.update', id, ifUpdatedAt: revision - 1, patch: { fields: { [field]: false } } }))
 c({ type: 'task.update', id, ifUpdatedAt: revision, patch: { fields: { [field]: false } } }); assert.equal(task().fields[field], false)
 store = new TeamStore(file); assert.equal(task().fields[field], false)
 c({ type: 'task.update', id, ifUpdatedAt: task().updatedAt, patch: { fields: {} } }); assert.equal(task().fields[field], undefined)
 store = new TeamStore(file); assert.equal(task().fields[field], undefined)
})
