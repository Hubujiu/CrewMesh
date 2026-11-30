import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'
const vite = await createServer({ configFile:false, appType:'custom', server:{ middlewareMode:true, ws:false, watch:null } })
after(() => vite.close())
const { TeamStore } = await vite.ssrLoadModule('/test/fixtures/source-team-store.mjs')

test('document version author follows the verified writer and restore creates an attributed revision', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crewmesh-document-author-')), file = join(dir,'state.json')
  t.after(() => rmSync(dir,{recursive:true,force:true}))
  let store = new TeamStore(file)
  const owner = await store.authenticate({type:'register',name:'Owner',email:'owner@example.test',password:'temporary-test-password'})
  const member = await store.authenticate({type:'register',name:'Editor',email:'editor@example.test',password:'temporary-test-password'})
  const org = store.snapshot(owner.token,null).organizationId, space = store.snapshot(owner.token,org).spaces[0].id
  const command = (actor,input) => store.command(actor.token,org,input)
  const {code} = command(owner,{type:'organization.invite',email:member.account.email,role:'member',spaces:[space]})
  command(member,{type:'organization.join',code})
  const created = command(owner,{type:'document.create',spaceId:space,format:'markdown',title:'Version fixture',content:'First'}).document
  assert.equal(created.history[0].authorName,'Owner')
  const saved = command(member,{type:'document.save',id:created.id,revision:created.revision,title:'Version fixture',content:'Second'}).document
  assert.equal(saved.history[0].authorName,'Editor')
  const preview = command(owner,{type:'document.version',id:created.id,revision:1}).documentVersion
  assert.equal(preview.content,'First'); assert.equal(preview.authorName,'Owner')
  assert.throws(()=>command(owner,{type:'document.restore',id:created.id,revision:1,from:1}))
  const restored = command(owner,{type:'document.restore',id:created.id,revision:saved.revision,from:1}).document
  assert.equal(restored.content,'First'); assert.equal(restored.history[0].authorName,'Owner')
  const noChange = command(member,{type:'document.save',id:created.id,revision:restored.revision,title:restored.title,content:restored.content}).document
  assert.equal(noChange.revision,restored.revision)
  store = new TeamStore(file)
  assert.deepEqual(command(owner,{type:'document.open',id:created.id}).document.history.map(x=>x.authorName),['Owner','Editor','Owner'])
})

test('legacy versions remain unattributed until a new verified write', async () => {
  const { documentCommand } = await vite.ssrLoadModule('/src/team/documents.ts')
  const records = [], legacy = { actor: 'owner', organizationId: 'org', space: () => undefined, taskInSpace: () => false }
  const old = documentCommand(records, legacy, { type:'document.create',format:'text',title:'Legacy',content:'Old' }).document
  assert.equal(old.history[0].authorName, undefined)
  const current = documentCommand(records, { ...legacy, actorName:'Current User' }, { type:'document.save',id:old.id,revision:old.revision,title:old.title,content:'New' }).document
  assert.equal(current.history[0].authorName,'Current User')
  assert.equal(current.history[1].authorName,undefined)
  assert.equal(documentCommand(records,legacy,{type:'document.version',id:old.id,revision:1}).documentVersion.authorName,undefined)
})
