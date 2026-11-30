import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-label-relations-')), file = join(directory, 'state.json'), store = new TeamStore(file)
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member')
  const org = store.snapshot(owner.token, null).organizationId, space = store.snapshot(owner.token, org).spaces[0].id
  const command = (input, user = owner) => store.command(user.token, org, input), view = user => store.snapshot((user ?? owner).token, org)
  const { code } = command({ type: 'organization.invite', email: member.account.email, role: 'member', spaces: [space] }); command({ type: 'organization.join', code }, member)
  const create = (title, input = {}, spaceId = space) => command({ type: 'task.create', spaceId, input: { title, description: '', ...input } }).id
  const task = id => view().project.tasks.find(item => item.id === id)
  const config = id => view().project.configs.find(item => item.spaceId === (id ?? space))
  return { file, store, owner, member, org, space, command, view, create, task, config }
}


test('trash is distinct from archive and restores relationships, favorites and attachment bytes', async t => {
  const f=await fixture(t), c=f.command, bytes=Uint8Array.of(0,255,4,128)
  assert.equal(f.view().supportsTaskTrash,true)
  const source=f.create('Trash source'), target=f.create('Related target')
  c({type:'task.relate',id:source,taskId:target,relationType:'related'})
  c({type:'task.favorite',id:source,favorite:true})
  const attachment=await f.store.uploadTaskAttachment(f.owner.token,f.org,{kind:'task',taskId:source},'fixture.bin',bytes)
  const before=f.task(source)
  c({type:'task.archive',id:target,archived:true})
  assert.ok(f.task(target).archived)
  assert.ok(!f.view().trashedTasks.some(item=>item.id===target))
  assert.throws(()=>c({type:'task.delete',id:source,ifUpdatedAt:before.updatedAt-1}))
  assert.ok(f.task(source));assert.ok(f.view().favoriteTaskIds.includes(source))
  c({type:'task.delete',id:source,ifUpdatedAt:before.updatedAt})
  assert.equal(f.task(source),undefined)
  const trashed=f.view().trashedTasks.find(item=>item.id===source)
  assert.ok(trashed);assert.ok(!f.view().favoriteTaskIds.includes(source))
  await assert.rejects(async()=>f.store.downloadTaskAttachment(f.owner.token,f.org,source,attachment.id))
  assert.throws(()=>c({type:'task.restoreDeleted',id:source,ifUpdatedAt:trashed.updatedAt-1}))
  c({type:'task.restoreDeleted',id:source,ifUpdatedAt:trashed.updatedAt})
  assert.ok(!f.view().trashedTasks.some(item=>item.id===source))
  assert.ok(f.task(source).relations.some(item=>item.taskId===target&&item.typeId==='related'))
  assert.ok(f.view().favoriteTaskIds.includes(source))
  assert.deepEqual(Uint8Array.from(f.store.downloadTaskAttachment(f.owner.token,f.org,source,attachment.id)),bytes)
  const restarted=new TeamStore(f.file), view=restarted.snapshot(f.owner.token,f.org)
  assert.ok(view.project.tasks.some(item=>item.id===source));assert.ok(view.favoriteTaskIds.includes(source))
})

test('trash enforces writable access, active child and live run guards', async t => {
  const f=await fixture(t), c=f.command, parent=f.create('Parent'), child=f.create('Child',{parentId:parent})
  const version=id=>f.task(id).updatedAt
  assert.throws(()=>c({type:'task.delete',id:parent,ifUpdatedAt:version(parent)}))
  assert.throws(()=>c({type:'task.delete',id:parent,ifUpdatedAt:version(parent)-1}))
  c({type:'task.delete',id:child,ifUpdatedAt:version(child)})
  c({type:'task.delete',id:parent,ifUpdatedAt:version(parent)})
  const trash=f.view().trashedTasks
  assert.throws(()=>c({type:'task.restoreDeleted',id:child,ifUpdatedAt:trash.find(x=>x.id===child).updatedAt}))
  c({type:'task.restoreDeleted',id:parent,ifUpdatedAt:trash.find(x=>x.id===parent).updatedAt})
  const childTrash=f.view().trashedTasks.find(x=>x.id===child)
  c({type:'task.restoreDeleted',id:child,ifUpdatedAt:childTrash.updatedAt})
  assert.equal(f.task(child).parentId,parent)
  const guest=await f.store.authenticate({type:'register',name:'Guest',email:'guest@example.test',password:'temporary-test-password'})
  const {code}=c({type:'organization.invite',email:guest.account.email,role:'guest',spaces:[f.space]});c({type:'organization.join',code},guest)
  assert.throws(()=>c({type:'task.delete',id:parent,ifUpdatedAt:version(parent)},guest))
  const running=f.create('Running')
  const ticket=f.store.beginTurn(f.owner.token,f.org,{conversationId:null,taskId:running,prompt:'Work',attachments:[]})
  assert.throws(()=>c({type:'task.delete',id:running,ifUpdatedAt:version(running)}))
  f.store.finishTurn(f.owner.token,{conversationId:ticket.chat.id,lease:ticket.lease,state:'completed',reply:'Done'})
  c({type:'task.delete',id:running,ifUpdatedAt:version(running)})
  assert.ok(f.view().trashedTasks.some(item=>item.id===running))
})

test('archived tasks retain archived state through trash and cannot be archived while deleted', async t => {
  const f=await fixture(t), c=f.command, id=f.create('Archived trash')
  c({type:'task.archive',id,archived:true})
  const version=f.task(id).updatedAt
  c({type:'task.delete',id,ifUpdatedAt:version})
  const before=f.view().trashedTasks.find(item=>item.id===id)
  assert.equal(before.archived,true)
  assert.throws(()=>c({type:'task.archive',id,archived:false}))
  assert.throws(()=>c({type:'task.archive',id,archived:true}))
  assert.deepEqual(f.view().trashedTasks.find(item=>item.id===id),before)
  c({type:'task.restoreDeleted',id,ifUpdatedAt:before.updatedAt})
  assert.equal(f.task(id).archived,true)
})

test('trash summaries and retained relations follow current space permissions', async t => {
  const f=await fixture(t), c=f.command, source=f.create('Visible source'), target=f.create('Deleted target')
  c({type:'task.relate',id:source,taskId:target,relationType:'blocks'})
  const guest=await f.store.authenticate({type:'register',name:'Guest',email:'guest@example.test',password:'temporary-test-password'})
  const {code}=c({type:'organization.invite',email:guest.account.email,role:'guest',spaces:[f.space]});c({type:'organization.join',code},guest)
  c({type:'task.delete',id:target,ifUpdatedAt:f.task(target).updatedAt})
  assert.ok(!f.task(source).relations.some(item=>item.taskId===target))
  assert.ok(f.view(f.member).trashedTasks.some(item=>item.id===target))
  assert.ok(!f.view(guest).trashedTasks.some(item=>item.id===target))
  const summary=f.view().trashedTasks.find(item=>item.id===target)
  assert.deepEqual(Object.keys(summary).sort(),['archived','deletedAt','id','key','spaceId','title','updatedAt'].sort())
  c({type:'organization.memberSpaces',accountId:f.member.account.id,changes:[{spaceId:f.space,joined:false}]})
  assert.ok(!f.view(f.member).trashedTasks.some(item=>item.id===target))
  assert.throws(()=>c({type:'task.restoreDeleted',id:target,ifUpdatedAt:summary.updatedAt},f.member))
  c({type:'task.restoreDeleted',id:target,ifUpdatedAt:summary.updatedAt})
  assert.ok(f.task(source).relations.some(item=>item.taskId===target))
})

test('moving a parent with trashed descendants fails until they are restored', async t => {
  const f=await fixture(t), c=f.command, parent=f.create('Moving parent'), child=f.create('Deleted child',{parentId:parent})
  const destination=c({type:'space.create',name:'Destination',key:'DEST',description:'',visibility:'private'}).id
  c({type:'task.delete',id:child,ifUpdatedAt:f.task(child).updatedAt})
  const before=f.task(parent), trash=f.view().trashedTasks.find(item=>item.id===child)
  assert.throws(()=>c({type:'task.moveSpace',id:parent,spaceId:destination,ifUpdatedAt:before.updatedAt}))
  assert.deepEqual(f.task(parent),before);assert.deepEqual(f.view().trashedTasks.find(item=>item.id===child),trash)
  c({type:'task.restoreDeleted',id:child,ifUpdatedAt:trash.updatedAt})
  c({type:'task.moveSpace',id:parent,spaceId:destination,ifUpdatedAt:f.task(parent).updatedAt})
  assert.equal(f.task(parent).spaceId,destination);assert.equal(f.task(child).spaceId,destination);assert.equal(f.task(child).parentId,parent)
})

test('deleted tasks are hidden from document links and return on restoration', async t => {
  const f=await fixture(t), c=f.command, id=f.create('Linked task')
  const doc=c({type:'document.create',spaceId:f.space,format:'markdown',title:'Document',content:'Body'}).id
  c({type:'document.link',id:doc,taskId:id,linked:true})
  assert.ok(f.view().documents.find(item=>item.id===doc).taskIds.includes(id))
  c({type:'task.delete',id,ifUpdatedAt:f.task(id).updatedAt})
  assert.ok(!f.view().documents.find(item=>item.id===doc).taskIds.includes(id))
  const deleted=f.view().trashedTasks.find(item=>item.id===id)
  c({type:'task.restoreDeleted',id,ifUpdatedAt:deleted.updatedAt})
  assert.ok(f.view().documents.find(item=>item.id===doc).taskIds.includes(id))
})
