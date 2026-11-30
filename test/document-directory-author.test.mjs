import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'
const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { TeamStore } = await vite.ssrLoadModule('/test/fixtures/source-team-store.mjs')
const { documentCommand, documentIndex } = await vite.ssrLoadModule('/src/team/documents.ts')

test('directory writer follows real saves and moves, persists, respects access and ignores no-ops', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'document-updater-')), file = join(dir, 'state.json')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let store = new TeamStore(file)
  const register = name => store.authenticate({ type: 'register', name, email: `${name}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Editor'), outsider = await register('Outsider')
  const org = store.snapshot(owner.token, null).organizationId, space = store.snapshot(owner.token, org).spaces[0].id
  const cmd = (user, input) => store.command(user.token, org, input)
  const invite = cmd(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [space] })
  cmd(member, { type: 'organization.join', code: invite.code })
  const folder = cmd(owner, { type: 'document.create', spaceId: space, title: 'Folder', content: '', format: 'folder' }).id
  let doc = cmd(owner, { type: 'document.create', spaceId: space, title: 'Document', content: 'One', format: 'text' }).document
  assert.equal(doc.updatedByName, 'Owner')
  const initialTime = doc.updatedAt
  doc = cmd(member, { type: 'document.save', id: doc.id, revision: doc.revision, title: doc.title, content: 'Two' }).document
  assert.equal(doc.updatedByName, 'Editor'); assert.ok(doc.updatedAt > initialTime)
  const savedAt = doc.updatedAt
  doc = cmd(owner, { type: 'document.save', id: doc.id, revision: doc.revision, title: doc.title, content: doc.content }).document
  assert.equal(doc.updatedAt, savedAt); assert.equal(doc.updatedByName, 'Editor')
  doc = cmd(owner, { type: 'document.move', id: doc.id, parentId: folder }).document
  assert.equal(doc.updatedByName, 'Owner'); assert.ok(doc.updatedAt > savedAt)
  const movedAt = doc.updatedAt
  doc = cmd(member, { type: 'document.move', id: doc.id, parentId: folder }).document
  assert.equal(doc.updatedAt, movedAt); assert.equal(doc.updatedByName, 'Owner')
  const stamps = [{ id: doc.id, revision: doc.revision, updatedAt: doc.updatedAt, parentId: folder, spaceId: space, collectionId: undefined }]
  doc = cmd(member, { type: 'document.relocate', id: doc.id, expectedTree: stamps, destination: { spaceId: space, collectionId: null, parentId: folder } }).document
  assert.equal(doc.updatedAt, movedAt); assert.equal(doc.updatedByName, 'Owner')
  doc = cmd(member, { type: 'document.relocate', id: doc.id, expectedTree: stamps, destination: { spaceId: space, collectionId: null, parentId: null } }).document
  assert.ok(doc.updatedAt > movedAt); assert.equal(doc.updatedByName, 'Editor')
  assert.throws(() => store.command(outsider.token, org, { type: 'document.open', id: doc.id }))
  store = new TeamStore(file)
  assert.equal(store.snapshot(owner.token, org).documents.find(x => x.id === doc.id).updatedByName, 'Editor')
  assert.equal(store.snapshot(member.token, org).documents.find(x => x.id === doc.id).updatedByName, 'Editor')
})

test('legacy directory author requires current revision and exact timestamp', () => {
  const access = { actor: 'a', actorName: 'First', organizationId: 'org', space: () => undefined, taskInSpace: () => false }, records = []
  const doc = documentCommand(records, access, { type: 'document.create', title: 'Legacy', content: 'one', format: 'text' }).document
  const record = records[0]
  delete record.updatedByName
  assert.equal(documentIndex(records, access)[0].updatedByName, 'First')
  record.updatedAt++
  assert.equal(documentIndex(records, access)[0].updatedByName, undefined)
  record.updatedAt--; record.versions[0].revision--
  assert.equal(documentIndex(records, access)[0].updatedByName, undefined)
  record.versions[0].revision++
  const saved = documentCommand(records, { ...access, actorName: 'Second' }, { type: 'document.save', id: doc.id, revision: doc.revision, title: doc.title, content: 'two' }).document
  assert.ok(saved.updatedAt > doc.updatedAt)
  assert.equal(saved.updatedByName, 'Second')
})

