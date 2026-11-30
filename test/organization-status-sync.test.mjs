import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {TeamStore} from './fixtures/team-store.mjs'

test('status sync protects edits, task groups, revisions and legacy bindings',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'status-sync-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const file=join(dir,'state.json');let store=new TeamStore(file)
 const owner=await store.authenticate({type:'register',name:'Owner',email:'owner@example.test',password:'temporary-test-password'}),org=store.snapshot(owner.token,null).organizationId,view=()=>store.snapshot(owner.token,org),c=command=>store.command(owner.token,org,command),space=view().spaces[0].id
 const second=c({type:'space.create',name:'Second',key:'SECOND',visibility:'private',description:''}).id
 const source=()=>view().organizationTaskDefaults.statuses.find(x=>x.id===id),local=spaceId=>view().project.configs.find(x=>x.spaceId===spaceId).statuses.find(x=>x.id===id)
 const id=c({type:'organization.taskDefaults',command:{type:'project.status',spaceId:org,name:'Review',group:'doing',color:'#44aa44'}}).id
 c({type:'organization.statusAttach',statusId:id,targets:[space,second].map(spaceId=>({spaceId,typeId:'task',ifRevision:0,ifBindingRevision:null}))})
 const save=(name,group='doing')=>c({type:'organization.taskDefaults',command:{type:'project.status',spaceId:org,id,name,group,description:'New',color:'#112233',translations:{en:'Ready'}}})
 const target=spaceId=>({spaceId,ifStatusRevision:local(spaceId).revision??0,ifBindingRevision:local(spaceId).bindingRevision??0}),sync=targets=>c({type:'organization.statusSync',statusId:id,ifSourceRevision:source().revision??0,targets})
 save('Updated');assert.throws(()=>c({type:'organization.statusSync',statusId:id,ifSourceRevision:0,targets:[target(space)]}));const before=structuredClone(view().project);assert.throws(()=>sync([target(space),{...target(second),ifStatusRevision:999}]));assert.deepEqual(view().project,before)
 sync([target(space),target(second)]);assert.equal(local(space).name,'Updated');assert.equal(local(space).translations.en,'Ready');assert.deepEqual(local(space).allowedTypeIds,['task'])
 c({type:'project.status',spaceId:second,id,name:'Local edit',group:'doing'});save('New source');const stale=structuredClone(view().project);assert.throws(()=>sync([target(space),target(second)]));assert.deepEqual(view().project,stale)
 const task=c({type:'task.create',spaceId:space,input:{title:'Work',description:'',status:id,typeId:'task'}}).id;assert.ok(task);save('Closed','done');assert.throws(()=>sync([target(space)]));assert.equal(local(space).group,'doing')
 const persisted=JSON.parse(readFileSync(file,'utf8')),legacy=persisted.project.configs.find(x=>x.spaceId===space).statuses.find(x=>x.id===id);delete legacy.organizationBaseline;writeFileSync(file,JSON.stringify(persisted));store=new TeamStore(file);assert.throws(()=>sync([target(space)]))
})

test('detached organization status can sync before reattachment without changing bindings',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'status-sync-detached-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const file=join(dir,'state.json');const store=new TeamStore(file)
 const owner=await store.authenticate({type:'register',name:'Owner',email:'owner@example.test',password:'temporary-test-password'})
 const admin=await store.authenticate({type:'register',name:'Admin',email:'admin@example.test',password:'temporary-test-password'})
 const org=store.snapshot(owner.token,null).organizationId,view=()=>store.snapshot(owner.token,org),c=command=>store.command(owner.token,org,command),space=view().spaces[0].id
 const second=c({type:'space.create',name:'Second',key:'SECOND',visibility:'private',description:''}).id
 const invitation=c({type:'organization.invite',email:admin.account.email,role:'admin',spaces:[]});store.command(admin.token,org,{type:'organization.join',code:invitation.code})
 const id=c({type:'organization.taskDefaults',command:{type:'project.status',spaceId:org,name:'Review',group:'doing',requiresTypeBinding:true}}).id
 const source=()=>view().organizationTaskDefaults.statuses.find(x=>x.id===id),config=s=>view().project.configs.find(x=>x.spaceId===s),local=s=>config(s).statuses.find(x=>x.id===id)
 const typeRevision=s=>config(s).types.find(x=>x.id==='task').revision??0
 c({type:'organization.statusAttach',statusId:id,ifSourceRevision:source().revision,targets:[space,second].map(spaceId=>({spaceId,typeId:'task',ifRevision:0,ifBindingRevision:null}))})
 c({type:'organization.statusDetach',statusId:id,targets:[space,second].map(spaceId=>({spaceId,typeId:'task',ifRevision:typeRevision(spaceId),ifBindingRevision:local(spaceId).bindingRevision}))})
 assert.deepEqual(local(space).allowedTypeIds,[]);assert.equal(local(space).requiresTypeBinding,undefined)
 c({type:'organization.taskDefaults',command:{type:'project.status',spaceId:org,id,ifRevision:source().revision,name:'Updated',group:'doing'}})
 const target=s=>({spaceId:s,ifStatusRevision:local(s).revision??0,ifBindingRevision:local(s).bindingRevision??0}),sync=targets=>c({type:'organization.statusSync',statusId:id,ifSourceRevision:source().revision,targets})
 assert.throws(()=>c({type:'organization.statusAttach',statusId:id,ifSourceRevision:source().revision,targets:[{spaceId:space,typeId:'task',ifRevision:typeRevision(space),ifBindingRevision:local(space).bindingRevision}]}))
 assert.throws(()=>store.command(admin.token,org,{type:'organization.statusSync',statusId:id,ifSourceRevision:source().revision,targets:[target(space)]}))
 assert.throws(()=>c({type:'organization.statusSync',statusId:id,ifSourceRevision:source().revision-1,targets:[target(space)]}))
 const before=structuredClone(view().project)
 assert.throws(()=>sync([target(space),{...target(second),ifBindingRevision:999}]))
 assert.deepEqual(view().project,before)
 c({type:'project.status',spaceId:second,id,name:'Independent',group:'doing'})
 const conflict=structuredClone(view().project)
 assert.throws(()=>sync([target(space),target(second)]));assert.deepEqual(view().project,conflict)
 const binding=local(space).bindingRevision,revision=local(space).revision
 sync([target(space)])
 assert.equal(local(space).name,'Updated');assert.equal(local(space).revision,revision+1)
 assert.equal(local(space).bindingRevision,binding);assert.deepEqual(local(space).allowedTypeIds,[])
 assert.equal(local(space).requiresTypeBinding,undefined)
 c({type:'organization.statusAttach',statusId:id,ifSourceRevision:source().revision,targets:[{spaceId:space,typeId:'task',ifRevision:typeRevision(space),ifBindingRevision:binding}]})
 assert.deepEqual(local(space).allowedTypeIds,['task'])
})
