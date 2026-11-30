import test from 'node:test'
import { randomUUID } from 'node:crypto'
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

test('favorites are account-scoped, idempotent and hidden on access loss', async t => {
  const f=await fixture(t), id=f.create('Favorite task')
  const set=(user,favorite)=>f.command({type:'task.favorite',id,favorite},user)
  set(f.member,true);set(f.member,true)
  assert.ok(f.view(f.member).favoriteTaskIds.includes(id))
  assert.ok(!f.view().favoriteTaskIds.includes(id))
  f.command({type:'task.archive',id,archived:true})
  assert.ok(!f.view(f.member).favoriteTaskIds.includes(id))
  f.command({type:'task.archive',id,archived:false})
  assert.ok(f.view(f.member).favoriteTaskIds.includes(id))
  set(f.member,false);set(f.member,false)
  assert.ok(!f.view(f.member).favoriteTaskIds.includes(id))
  set(f.member,true)
  const restart=new TeamStore(f.file);assert.ok(restart.snapshot(f.member.token,f.org).favoriteTaskIds.includes(id))
  f.command({type:'organization.memberSpaces',accountId:f.member.account.id,changes:[{spaceId:f.space,joined:false}]})
  assert.equal(f.view(f.member).project.tasks.find(x=>x.id===id),undefined)
  assert.throws(()=>set(f.member,true))
})

test('create related is transactional, idempotent and supports direction and hierarchy', async t => {
  const f=await fixture(t), parent=f.create('Source'), task=()=>f.task(parent), relation=f.command({type:'project.relation',spaceId:f.space,name:'Tests',outgoingName:'tests',inverseName:'tested by',symmetric:false}).id
  const base={type:'task.createRelated',id:parent,ifUpdatedAt:task().updatedAt,input:{title:'Related',description:''},relation:{kind:'outgoing',typeId:relation},requestId:randomUUID()}
  assert.throws(()=>f.command({...base,ifUpdatedAt:base.ifUpdatedAt-1}))
  assert.throws(()=>f.command({...base,input:{title:'',description:''}}))
  assert.throws(()=>f.command({...base,relation:{kind:'outgoing',typeId:'missing'}}))
  assert.equal(f.view().project.tasks.length,1)
  const result=f.command(base), id=result.id
  assert.equal(f.command(base).id,id)
  assert.throws(()=>f.command({...base,input:{...base.input,title:'Changed'}}))
  assert.ok(f.task(parent).relations.some(x=>x.typeId===relation&&x.taskId===id))
  const restart=new TeamStore(f.file);assert.equal(restart.command(f.owner.token,f.org,base).id,id)
  const incoming=f.command({type:'task.createRelated',id:parent,ifUpdatedAt:task().updatedAt,input:{title:'Incoming',description:''},relation:{kind:'incoming',typeId:relation},requestId:randomUUID()}).id
  assert.ok(f.task(incoming).relations.some(x=>x.typeId===relation&&x.taskId===parent))
  const child=f.command({type:'task.createRelated',id:parent,ifUpdatedAt:task().updatedAt,input:{title:'Child',description:''},relation:{kind:'child'},requestId:randomUUID()}).id
  assert.equal(f.task(child).parentId,parent)
  const newParent=f.command({type:'task.createRelated',id:parent,ifUpdatedAt:task().updatedAt,input:{title:'New parent',description:''},relation:{kind:'parent'},requestId:randomUUID()}).id
  assert.equal(f.task(parent).parentId,newParent)
})

test('related task attachment drafts cannot be reused under another request and failed writes roll back', async t => {
  const f=await fixture(t), parent=f.create('Source'), draftId=randomUUID(), bytes=Uint8Array.of(0,255,2)
  const file=await f.store.uploadTaskAttachment(f.owner.token,f.org,{kind:'draft',spaceId:f.space,draftId},'fixture.bin',bytes)
  const request={type:'task.createRelated',id:parent,ifUpdatedAt:f.task(parent).updatedAt,input:{title:'With file',description:''},relation:{kind:'child'},requestId:randomUUID(),attachmentDraft:{draftId,ids:[file.id]}}
  assert.throws(()=>f.command({...request,relation:{kind:'outgoing',typeId:'missing'}}))
  assert.equal(f.view().project.tasks.length,1)
  const id=f.command(request).id
  assert.equal(f.command(request).id,id)
  assert.throws(()=>f.command({...request,requestId:randomUUID()}))
  assert.deepEqual(Uint8Array.from(await f.store.downloadTaskAttachment(f.owner.token,f.org,id,file.id)),bytes)
  f.command({type:'organization.memberSpaces',accountId:f.member.account.id,changes:[{spaceId:f.space,joined:false}]})
  assert.throws(()=>f.command({...request,requestId:randomUUID(),attachmentDraft:undefined},f.member))
})

test('guest may favorite but cannot create related tasks or expose favorites after leaving', async t => {
  const f=await fixture(t), guest=await f.store.authenticate({type:'register',name:'Guest',email:'guest@example.test',password:'temporary-test-password'})
  const {code}=f.command({type:'organization.invite',email:guest.account.email,role:'guest',spaces:[f.space]});f.command({type:'organization.join',code},guest)
  const id=f.create('Visible'), before=f.task(id)
  f.command({type:'task.favorite',id,favorite:true},guest)
  assert.ok(f.view(guest).favoriteTaskIds.includes(id))
  assert.throws(()=>f.command({type:'task.createRelated',id,ifUpdatedAt:before.updatedAt,input:{title:'Forbidden',description:''},relation:{kind:'child'},requestId:randomUUID()},guest))
  assert.equal(f.view().project.tasks.length,1)
  f.command({type:'organization.memberSpaces',accountId:guest.account.id,changes:[{spaceId:f.space,joined:false}]})
  assert.ok(!f.view(guest).favoriteTaskIds.includes(id))
})
