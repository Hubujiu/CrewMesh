import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {TeamStore} from './fixtures/team-store.mjs'
test('status collapse default survives old edit, clears and syncs, including legacy baseline',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'status-collapse-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const file=join(dir,'state.json');let store=new TeamStore(file)
 const owner=await store.authenticate({type:'register',name:'Owner',email:'owner@example.test',password:'temporary-test-password'}),org=store.snapshot(owner.token,null).organizationId,view=()=>store.snapshot(owner.token,org),c=command=>store.command(owner.token,org,command),space=view().spaces[0].id
 const save=extra=>c({type:'organization.taskDefaults',command:{type:'project.status',spaceId:org,name:'Review',group:'doing',...extra}})
 const id=save({collapsedByDefault:true}).id,source=()=>view().organizationTaskDefaults.statuses.find(x=>x.id===id),local=()=>view().project.configs.find(x=>x.spaceId===space).statuses.find(x=>x.id===id)
 save({id});assert.equal(source().collapsedByDefault,true)
 c({type:'organization.statusAttach',statusId:id,targets:[{spaceId:space,typeId:'task',ifRevision:0,ifBindingRevision:null}]});assert.equal(local().collapsedByDefault,true)
 save({id,collapsedByDefault:false});assert.equal(source().collapsedByDefault,undefined)
 const sync=()=>c({type:'organization.statusSync',statusId:id,ifSourceRevision:source().revision,targets:[{spaceId:space,ifStatusRevision:local().revision,ifBindingRevision:local().bindingRevision}]})
 sync();assert.equal(local().collapsedByDefault,undefined)
 let raw=JSON.parse(readFileSync(file,'utf8'));const status=raw.project.configs.find(x=>x.spaceId===space).statuses.find(x=>x.id===id);status.organizationBaseline=JSON.stringify(['Review','doing',null,null,null,null]);writeFileSync(file,JSON.stringify(raw));store=new TeamStore(file)
 save({id,collapsedByDefault:true});sync();assert.equal(local().collapsedByDefault,true)
})
