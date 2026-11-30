import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { builtinModules } from 'node:module'
import { pathToFileURL } from 'node:url'
const dir = mkdtempSync(join(tmpdir(), 'crewmesh-triage-store-'))
await build({ configFile: false, logLevel: 'silent', build: { target: 'node22', outDir: dir, lib: { entry: 'test/fixtures/source-team-store.mjs', formats: ['cjs'], fileName: () => 'store.cjs' }, rollupOptions: { external: builtinModules.flatMap(name => [name, 'node:' + name]) } } })
const { TeamStore } = await import(pathToFileURL(join(dir, 'store.cjs')).href)
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
test('guest submission is scoped and receives triage routing via store commands', async () => {
  const store = new TeamStore(join(dir, 'state.json'))
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'triage-owner@example.test', password: 'test-password' })
  const guest = await store.authenticate({ type: 'register', name: 'Guest', email: 'triage-guest@example.test', password: 'test-password' })
  const org = store.snapshot(owner.token, null).organizationId, space = store.snapshot(owner.token, org).spaces[0].id
  const c = (actor, input) => store.command(actor.token, org, input)
  const invite = c(owner, { type: 'organization.invite', email: guest.account.email, role: 'guest', spaces: [space] })
  c(guest, { type: 'organization.join', code: invite.code })
  const input = { type: 'task.submitForTriage', spaceId: space, title: 'Guest request', description: 'Details' }
  assert.throws(() => c(guest, input))
  c(owner, { type: 'project.triageSettings', spaceId: space, enabled: true, requirePriority: true, assigneeId: owner.account.id })
  const { id } = c(guest, input)
  const task = store.snapshot(owner.token, org).project.tasks.find(item => item.id === id)
  assert.equal(task.creatorId, guest.account.id); assert.equal(task.status, 'triage'); assert.equal(task.assignee.id, owner.account.id)
  assert.throws(() => c(guest, { type: 'task.create', spaceId: space, input: { title: 'Escalation', description: '' } }))
  assert.throws(() => c(owner, { type: 'task.triage', id, action: 'accept' }), /优先级/)
  c(owner, { type: 'task.triage', id, action: 'accept', accept: { priority: 'high' } })
})
