import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'
test('epic status updates preserve tasks, enforce revisions and survive restart', async t => {
 const dir=mkdtempSync(join(tmpdir(),'crewmesh-epic-status-')); t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const file=join(dir,'state.json');let store=new TeamStore(file)
 const register=name=>store.authenticate({type:'register',name,email:`${name.toLowerCase()}@example.test`,password:'temporary-test-password'})
 const owner=await register('Owner'),guest=await register('Guest'),org=store.snapshot(owner.token,null).organizationId
 const v=()=>store.snapshot(owner.token,org),c=command=>store.command(owner.token,org,command),space=v().spaces[0].id
 const invite=c({type:'organization.invite',role:'guest',email:guest.account.email,spaces:[space]});store.command(guest.token,org,{type:'organization.join',code:invite.code})
 const id=c({type:'epic.save',spaceId:space,name:'Epic',description:'Notes',status:'planned',priority:'none'}).id
 const task=c({type:'task.create',spaceId:space,input:{title:'Work',description:'',epicId:id}}).id
 let epic=v().project.epics.find(item=>item.id===id);assert.equal(epic.revision,1)
 const taskBefore=structuredClone(v().project.tasks.find(item=>item.id===task))
 assert.throws(()=>c({type:'epic.status',id,status:'active',ifRevision:0}))
 assert.throws(()=>store.command(guest.token,org,{type:'epic.status',id,status:'active',ifRevision:1}))
 c({type:'epic.status',id,status:'backlog',ifRevision:1});epic=v().project.epics.find(item=>item.id===id);assert.equal(epic.status,'backlog');assert.equal(epic.revision,2)
 assert.deepEqual(v().project.tasks.find(item=>item.id===task),taskBefore)
 c({type:'epic.status',id,status:'backlog',ifRevision:2});assert.equal(v().project.epics.find(item=>item.id===id).revision,2)
 c({type:'epic.status',id,status:'canceled',ifRevision:2});store=new TeamStore(file);assert.equal(v().project.epics.find(item=>item.id===id).status,'canceled')
 const current=v().project.epics.find(item=>item.id===id);c({type:'epic.save',spaceId:space,id,name:'Rename',description:'Notes',status:current.status,priority:'none'})
 assert.throws(()=>c({type:'epic.status',id,status:'completed',ifRevision:current.revision}));assert.equal(v().project.epics.find(item=>item.id===id).name,'Rename')
})
import { readFileSync, writeFileSync } from 'node:fs'
test('legacy epic without revision accepts zero once', async t => {
 const dir=mkdtempSync(join(tmpdir(),'crewmesh-epic-legacy-'));t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const file=join(dir,'state.json');let store=new TeamStore(file);const owner=await store.authenticate({type:'register',name:'Owner',email:'owner@example.test',password:'temporary-test-password'})
 const org=store.snapshot(owner.token,null).organizationId, space=store.snapshot(owner.token,org).spaces[0].id
 const id=store.command(owner.token,org,{type:'epic.save',spaceId:space,name:'Legacy',description:'',status:'planned',priority:'none'}).id
 const saved=JSON.parse(readFileSync(file,'utf8'));delete saved.project.epics.find(item=>item.id===id).revision;writeFileSync(file,JSON.stringify(saved))
 store=new TeamStore(file);store.command(owner.token,org,{type:'epic.status',id,status:'completed',ifRevision:0})
 assert.equal(store.snapshot(owner.token,org).project.epics.find(item=>item.id===id).revision,1)
 assert.throws(()=>store.command(owner.token,org,{type:'epic.status',id,status:'active',ifRevision:0}))
})
