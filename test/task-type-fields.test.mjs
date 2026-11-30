import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'
const vite=await createServer({configFile:false,appType:'custom',server:{middlewareMode:true,ws:false,watch:null}});after(()=>vite.close())
const {TeamStore}=await vite.ssrLoadModule('/test/fixtures/source-team-store.mjs')
const {activeTaskFields}=await vite.ssrLoadModule('/src/shared/project.ts')
async function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'crewmesh-fields-'));t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const store=new TeamStore(join(dir,'state.json')),user=await store.authenticate({type:'register',name:'Owner',email:'owner@example.test',password:'temporary-test-password'}),org=store.snapshot(user.token,null).organizationId,space=store.snapshot(user.token,org).spaces[0].id
  const c=input=>store.command(user.token,org,input),v=()=>store.snapshot(user.token,org),cfg=()=>v().project.configs.find(item=>item.spaceId===space)
  return {c,v,cfg,space}
}
test('disabled fields retain values, reject changes, restore, and legacy type edits preserve valid intersection',async t=>{
 const f=await fixture(t),{c,space}=f
 const a=c({type:'project.field',spaceId:space,name:'A',kind:'text',defaultValue:'default-a'}).id
 const b=c({type:'project.field',spaceId:space,name:'B',kind:'text',defaultValue:'default-b'}).id
 c({type:'project.type',spaceId:space,id:'task',name:'任务',fieldIds:[b,a],statusIds:[]})
 assert.deepEqual(activeTaskFields(f.cfg(),'task').map(x=>x.id),[b,a])
 const id=c({type:'task.create',spaceId:space,input:{title:'Prior',description:'',fields:{[a]:'kept',[b]:'shown'}}}).id
 c({type:'project.type',spaceId:space,id:'task',name:'任务',fieldIds:[b,a],disabledFieldIds:[a],statusIds:[]})
 let task=f.v().project.tasks.find(x=>x.id===id);assert.equal(task.fields[a],'kept')
 c({type:'task.update',id,patch:{fields:{[a]:'kept',[b]:'new'}}});assert.throws(()=>c({type:'task.update',id,patch:{fields:{[a]:'changed'}}}),/停用/)
 const newer=c({type:'task.create',spaceId:space,input:{title:'New',description:''}}).id
 task=f.v().project.tasks.find(x=>x.id===newer);assert.equal(task.fields[a],undefined);assert.equal(task.fields[b],'default-b')
 c({type:'project.type',spaceId:space,id:'task',name:'任务',fieldIds:[b,a],statusIds:[]});assert.deepEqual(f.cfg().types.find(x=>x.id==='task').disabledFieldIds,[a])
 c({type:'project.type',spaceId:space,id:'task',name:'任务',fieldIds:[b,a],disabledFieldIds:[],statusIds:[]});assert.equal(f.v().project.tasks.find(x=>x.id===id).fields[a],'kept')
 c({type:'project.type',spaceId:space,id:'task',name:'任务',fieldIds:[b],disabledFieldIds:[],statusIds:[]});assert.equal(f.cfg().types.find(x=>x.id==='task').disabledFieldIds,undefined)
})
test('status create attaches atomically and updates revision for restricted and unrestricted types',async t=>{
 const f=await fixture(t),{c,space}=f
 c({type:'project.type',spaceId:space,id:'task',name:'任务',fieldIds:[],statusIds:['todo']})
 let before=f.cfg().types.find(x=>x.id==='task').revision
 const id=c({type:'project.status',spaceId:space,name:'Review',group:'doing',attachToTypeId:'task'}).id
 let type=f.cfg().types.find(x=>x.id==='task');assert.deepEqual(type.statusIds,['todo',id]);assert.equal(type.revision,before+1)
 const second=c({type:'project.type',spaceId:space,name:'All',fieldIds:[],statusIds:[]}).id
 before=f.cfg().types.find(x=>x.id===second).revision
 const other=c({type:'project.status',spaceId:space,name:'Other',group:'doing',attachToTypeId:second}).id
 type=f.cfg().types.find(x=>x.id===second);assert.equal(type.statusIds,undefined);assert.equal(type.revision,before+1)
 assert.ok(f.cfg().statuses.some(x=>x.id===other));const count=f.cfg().statuses.length
 assert.throws(()=>c({type:'project.status',spaceId:space,name:'Invalid',group:'doing',attachToTypeId:'missing'}));assert.equal(f.cfg().statuses.length,count)
})
test('creation can explicitly clear active defaults without admitting conflicts or disabled fields',async t=>{
 const f=await fixture(t),{c,space}=f
 const a=c({type:'project.field',spaceId:space,name:'Default',kind:'text',defaultValue:'initial'}).id
 const b=c({type:'project.field',spaceId:space,name:'Disabled',kind:'text',defaultValue:'secret'}).id
 c({type:'project.type',spaceId:space,id:'task',name:'任务',fieldIds:[a,b],disabledFieldIds:[b],statusIds:[]})
 assert.equal(f.v().supportsTaskTypeFieldControls,true)
 const id=c({type:'task.create',spaceId:space,input:{title:'Cleared',description:'',clearFieldIds:[a]}}).id
 assert.equal(f.v().project.tasks.find(x=>x.id===id).fields[a],undefined)
 const count=f.v().project.tasks.length
 assert.throws(()=>c({type:'task.create',spaceId:space,input:{title:'Conflict',description:'',fields:{[a]:'set'},clearFieldIds:[a]}}))
 assert.throws(()=>c({type:'task.create',spaceId:space,input:{title:'Disabled',description:'',clearFieldIds:[b]}}))
 assert.throws(()=>c({type:'task.update',id,patch:{clearFieldIds:[a]}}));assert.equal(f.v().project.tasks.length,count)
})
test('triage acceptance preserves disabled historical fields and refuses disabled patches',async t=>{
 const f=await fixture(t),{c,space}=f
 const a=c({type:'project.field',spaceId:space,name:'Hidden',kind:'text'}).id
 const b=c({type:'project.field',spaceId:space,name:'Visible',kind:'text'}).id
 c({type:'project.type',spaceId:space,id:'task',name:'任务',fieldIds:[a,b],statusIds:[]})
 const id=c({type:'task.create',spaceId:space,input:{title:'Triage',description:'',status:'triage',fields:{[a]:'keep',[b]:'old'}}}).id
 c({type:'project.type',spaceId:space,id:'task',name:'任务',fieldIds:[a,b],disabledFieldIds:[a],statusIds:[]})
 assert.throws(()=>c({type:'task.triage',id,action:'accept',accept:{fields:{[a]:null}}}),/停用/)
 c({type:'task.triage',id,action:'accept',accept:{fields:{[b]:'new'}}})
 const task=f.v().project.tasks.find(x=>x.id===id);assert.deepEqual(task.fields,{[a]:'keep',[b]:'new'})
})
