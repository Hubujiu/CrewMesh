import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {TeamStore} from './fixtures/team-store.mjs'
import {taskStatusesForType} from '../out/team-server/shared/project.js'
test('status attach is atomic and does not widen unrelated unrestricted types',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'status-attach-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const file=join(dir,'state.json');let store=new TeamStore(file)
 const owner=await store.authenticate({type:'register',name:'Owner',email:'owner@example.test',password:'temporary-test-password'}),org=store.snapshot(owner.token,null).organizationId
 const view=()=>store.snapshot(owner.token,org),c=command=>store.command(owner.token,org,command),space=view().spaces[0].id
 c({type:'project.status',spaceId:space,name:'Local',group:'doing'})
 const id=c({type:'organization.taskDefaults',command:{type:'project.status',spaceId:org,name:'Review',group:'doing'}}).id
 const config=()=>view().project.configs.find(x=>x.spaceId===space),type=id=>config().types.find(x=>x.id===id),target=(typeId,ifBindingRevision=null)=>({spaceId:space,typeId,ifRevision:type(typeId).revision??0,ifBindingRevision})
 const before=structuredClone(view().project);assert.throws(()=>c({type:'organization.statusAttach',statusId:id,targets:[target('task'),{...target('bug'),ifRevision:999}]}));assert.deepEqual(view().project,before)
 assert.equal(c({type:'organization.statusAttach',statusId:id,targets:[target('task')]}).attached,1)
 assert.ok(taskStatusesForType(config(),'task').some(x=>x.id===id));assert.ok(!taskStatusesForType(config(),'bug').some(x=>x.id===id));assert.equal(type('bug').statusIds,undefined)
 let binding=config().statuses.find(x=>x.id===id).bindingRevision;assert.equal(c({type:'organization.statusAttach',statusId:id,targets:[target('task',binding)]}).attached,0)
 assert.throws(()=>c({type:'organization.statusAttach',statusId:id,targets:[target('bug',0)]}))
 assert.equal(c({type:'organization.statusAttach',statusId:id,targets:[target('bug',binding)]}).attached,1);store=new TeamStore(file);assert.ok(taskStatusesForType(config(),'bug').some(x=>x.id===id));assert.ok(!taskStatusesForType(config(),'feature').some(x=>x.id===id))
})

test('multi-space preflight respects access, preserves historical same-ID status and restricted types',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'status-attach-acl-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const file=join(dir,'state.json');let store=new TeamStore(file)
 const register=name=>store.authenticate({type:'register',name,email:`${name.toLowerCase()}@example.test`,password:'temporary-test-password'})
 const owner=await register('Owner'),member=await register('Member'),org=store.snapshot(owner.token,null).organizationId,view=()=>store.snapshot(owner.token,org),c=command=>store.command(owner.token,org,command),first=view().spaces[0].id
 const invitation=c({type:'organization.invite',email:member.account.email,role:'admin',spaces:[first]});store.command(member.token,org,{type:'organization.join',code:invitation.code})
 const second=c({type:'space.create',name:'Second',key:'SECOND',visibility:'private',description:''}).id
 c({type:'project.type',spaceId:first,id:'bug',name:'Bug',fieldIds:[],statusIds:['todo']})
 const id=c({type:'organization.taskDefaults',command:{type:'project.status',spaceId:org,name:'Review',group:'doing'}}).id
 const cfg=space=>view().project.configs.find(x=>x.spaceId===space),target=(space,typeId,rev=0)=>({spaceId:space,typeId,ifRevision:rev,ifBindingRevision:null})
 let snapshot=structuredClone(view().project)
 assert.throws(()=>store.command(member.token,org,{type:'organization.statusAttach',statusId:id,targets:[target(second,'task')]}));assert.deepEqual(view().project,snapshot)
 assert.throws(()=>c({type:'organization.statusAttach',statusId:id,targets:[target(first,'bug',1),target(second,'missing')]}));assert.deepEqual(view().project,snapshot)
 assert.equal(c({type:'organization.statusAttach',statusId:id,targets:[target(first,'bug',1),target(second,'task')]}).attached,2)
 assert.ok(cfg(first).types.find(x=>x.id==='bug').statusIds.includes(id));assert.equal(cfg(first).types.find(x=>x.id==='bug').revision,2)
 assert.ok(!taskStatusesForType(cfg(first),'task').some(x=>x.id===id));assert.ok(!taskStatusesForType(cfg(second),'bug').some(x=>x.id===id))
 assert.throws(()=>c({type:'task.create',spaceId:first,input:{title:'Denied',description:'',typeId:'task',status:id}}))
 c({type:'task.import',spaceId:first,items:[{title:'Imported',description:'',status:id}]});const imported=view().project.tasks.find(x=>x.title==='Imported');assert.equal(imported.typeId,'bug');assert.ok(taskStatusesForType(cfg(first),imported.typeId).some(x=>x.id===imported.status))
 const moved=c({type:'task.create',spaceId:first,input:{title:'Moved',description:'',typeId:'bug',status:id}}).id
 c({type:'task.moveSpace',id:moved,spaceId:second});const movedTask=view().project.tasks.find(x=>x.id===moved);assert.notEqual(movedTask.status,id)
 assert.ok(taskStatusesForType(cfg(second),movedTask.typeId).some(x=>x.id===movedTask.status))
 const defaultStatus=(await import('../out/team-server/shared/project.js')).defaultTaskStatus;assert.notEqual(defaultStatus(cfg(first),'task').id,id)
 const {readFileSync,writeFileSync}=await import('node:fs');const persisted=JSON.parse(readFileSync(file,'utf8')),stored=persisted.project.configs.find(x=>x.spaceId===second).statuses.find(x=>x.id===id);delete stored.organizationStatusId;stored.name='Independent local status';writeFileSync(file,JSON.stringify(persisted));store=new TeamStore(file)
 snapshot=structuredClone(view().project);assert.throws(()=>c({type:'organization.statusAttach',statusId:id,targets:[{...target(second,'bug'),ifBindingRevision:stored.bindingRevision}]}));assert.deepEqual(view().project,snapshot)
})

test('detach uses binding revision and refuses tasks, defaults and saved views atomically',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'status-detach-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const file=join(dir,'state.json');let store=new TeamStore(file)
 const owner=await store.authenticate({type:'register',name:'Owner',email:'owner@example.test',password:'temporary-test-password'}),org=store.snapshot(owner.token,null).organizationId,view=()=>store.snapshot(owner.token,org),c=command=>store.command(owner.token,org,command),space=view().spaces[0].id
 const id=c({type:'organization.taskDefaults',command:{type:'project.status',spaceId:org,name:'Review',group:'doing'}}).id
 const target={spaceId:space,typeId:'task',ifRevision:0,ifBindingRevision:null};c({type:'organization.statusAttach',statusId:id,targets:[target]})
 const det={spaceId:space,typeId:'task',ifRevision:1,ifBindingRevision:1},detach=()=>c({type:'organization.statusDetach',statusId:id,targets:[det]})
 assert.throws(()=>c({type:'organization.statusDetach',statusId:id,targets:[{...det,ifBindingRevision:0}]}))
 c({type:'project.statusDefault',spaceId:space,statusId:id});assert.throws(detach);c({type:'project.statusDefault',spaceId:space,statusId:null})
 const task=c({type:'task.create',spaceId:space,input:{title:'In use',description:'',status:id,typeId:'task'}}).id
 assert.throws(detach);const current=view().project.tasks.find(x=>x.id===task);c({type:'task.update',id:task,ifUpdatedAt:current.updatedAt,patch:{status:'todo'}})
 c({type:'taskView.save',spaceId:space,name:'View',filters:{status:id},layout:'list',collapsedStatuses:[]});assert.throws(detach)
 const {readFileSync,writeFileSync}=await import('node:fs');const data=JSON.parse(readFileSync(file,'utf8'));data.project.savedViews=[];writeFileSync(file,JSON.stringify(data));store=new TeamStore(file)
 detach();store=new TeamStore(file);const config=view().project.configs.find(x=>x.spaceId===space);assert.ok(!taskStatusesForType(config,'task').some(x=>x.id===id));assert.equal(config.types.find(x=>x.id==='task').statusIds,undefined)
})
