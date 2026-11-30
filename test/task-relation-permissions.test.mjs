import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

test('relations require writable source and visible target without leaking private links; parent cycles are rejected', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-relation-acl-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const store = new TeamStore(join(directory, 'state.json'))
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member')
  const org = store.snapshot(owner.token, null).organizationId, writable = store.snapshot(owner.token, org).spaces[0].id
  const command = (user, input) => store.command(user.token, org, input)
  const c = input => command(owner, input)
  const readOnly = c({type:'space.create',name:'Read only target',key:'READ',description:'',visibility:'private'}).id
  const secret = c({type:'space.create',name:'Private target',key:'HIDE',description:'',visibility:'private'}).id
  const {code} = c({type:'organization.invite',email:member.account.email,role:'member',spaces:[writable]})
  command(member,{type:'organization.join',code})
  c({type:'space.member',id:readOnly,accountId:member.account.id,role:'guest'})
  const create = (spaceId,title,input={}) => c({type:'task.create',spaceId,input:{title,description:'',...input}}).id
  const source=create(writable,'Writable source'), target=create(readOnly,'Read only target'), hidden=create(secret,'Hidden target')
  const task=(user,id)=>store.snapshot(user.token,org).project.tasks.find(x=>x.id===id)
  assert.ok(task(member,target));assert.equal(task(member,hidden),undefined)
  command(member,{type:'task.relate',id:source,taskId:target,relationType:'blocks'})
  assert.ok(task(member,source).relations.some(x=>x.taskId===target))
  assert.throws(()=>command(member,{type:'task.relate',id:target,taskId:source,relationType:'blocks'}))
  c({type:'task.relate',id:target,taskId:source,relationType:'blocks'})
  assert.throws(()=>command(member,{type:'task.relate',id:target,taskId:source,relationType:'blocks',remove:true}))
  assert.ok(task(owner,target).relations.some(x=>x.taskId===source))
  assert.throws(()=>command(member,{type:'task.relate',id:source,taskId:hidden,relationType:'blocks'}))
  c({type:'task.relate',id:source,taskId:hidden,relationType:'blocks'})
  assert.ok(!task(member,source).relations.some(x=>x.taskId===hidden))
  assert.throws(()=>command(member,{type:'task.relate',id:source,taskId:hidden,relationType:'blocks',remove:true}))
  assert.ok(task(owner,source).relations.some(x=>x.taskId===hidden))
  command(member,{type:'task.relate',id:source,taskId:target,relationType:'blocks',remove:true})
  assert.ok(!task(member,source).relations.some(x=>x.taskId===target))
  const parent=create(writable,'Parent'), child=create(writable,'Child',{parentId:parent})
  assert.throws(()=>command(member,{type:'task.update',id:parent,patch:{parentId:child}}))
  assert.equal(task(owner,parent).parentId,undefined);assert.equal(task(owner,child).parentId,parent)
})
