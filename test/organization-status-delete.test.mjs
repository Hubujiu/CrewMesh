import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {TeamStore} from './fixtures/team-store.mjs'
test('organization status deletion protects definitions, references and atomic cleanup',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'status-delete-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const file=join(dir,'state.json');let store=new TeamStore(file)
 const owner=await store.authenticate({type:'register',name:'Owner',email:'owner@example.test',password:'temporary-test-password'}),org=store.snapshot(owner.token,null).organizationId,view=()=>store.snapshot(owner.token,org),c=command=>store.command(owner.token,org,command),space=view().spaces[0].id
 const id=c({type:'organization.taskDefaults',command:{type:'project.status',spaceId:org,name:'Review',group:'doing'}}).id
 const revision=()=>view().organizationTaskDefaults.statuses.find(s=>s.id===id)?.revision??0,del=()=>c({type:'organization.statusDelete',statusId:id,ifSourceRevision:revision()})
 assert.throws(()=>c({type:'organization.statusDelete',statusId:'todo',ifSourceRevision:0}));assert.throws(()=>c({type:'organization.statusDelete',statusId:id,ifSourceRevision:99}))
 c({type:'organization.statusAttach',statusId:id,targets:[{spaceId:space,typeId:'task',ifRevision:0,ifBindingRevision:null}]});const before=structuredClone(view().project);assert.throws(del);assert.deepEqual(view().project,before)
 c({type:'organization.statusDetach',statusId:id,targets:[{spaceId:space,typeId:'task',ifRevision:1,ifBindingRevision:1}]})
 const mutate=fn=>{const raw=JSON.parse(readFileSync(file,'utf8'));fn(raw);writeFileSync(file,JSON.stringify(raw));store=new TeamStore(file)}
 mutate(raw=>{raw.project.configs.find(x=>x.spaceId===space).defaultStatusId=id});assert.throws(del)
 mutate(raw=>{delete raw.project.configs.find(x=>x.spaceId===space).defaultStatusId;raw.project.savedViews.push({id:'v',spaceId:space,name:'View',filters:{status:id},layout:'list',collapsedStatuses:[]})});assert.throws(del)
 mutate(raw=>{raw.project.savedViews=[];raw.project.tasks.push({id:'historical',spaceId:space,status:id,deletedAt:1})});assert.throws(del)
 mutate(raw=>{raw.project.tasks=[];raw.operations={automations:[{spaceId:space,trigger:{type:'task-status',status:id}}],crews:[],runs:[],events:[]}});assert.throws(del)
 mutate(raw=>{raw.operations=undefined});del();store=new TeamStore(file);assert.equal(view().organizationTaskDefaults.statuses.some(x=>x.id===id),false);assert.equal(view().project.configs.find(x=>x.spaceId===space).statuses.some(x=>x.id===id),false)
})
