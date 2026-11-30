import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'
const vite=await createServer({configFile:false,appType:'custom',optimizeDeps:{noDiscovery:true},server:{middlewareMode:true,ws:false,watch:null}});after(()=>vite.close())
const { TeamStore }=await vite.ssrLoadModule('/test/fixtures/source-team-store.mjs')
const { reconcileAutomaticIterations }=await vite.ssrLoadModule('/src/team/project.ts')
const { defaultProjectConfig,emptyProject }=await vite.ssrLoadModule('/src/shared/project.ts')
test('start scope captures atomic manual membership and survives changes and restart',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'crewmesh-iteration-start-'));t.after(()=>rm(dir,{recursive:true,force:true}));const path=join(dir,'state.json');let store=new TeamStore(path,'本机');let owner=await store.registerFixtureOwner(),org=store.snapshot(owner.token,null).organizationId;const view=()=>store.snapshot(owner.token,org);const space=view().spaces[0].id,c=command=>store.command(owner.token,org,command)
 const id=c({type:'iteration.save',spaceId:space,name:'Baseline',description:'',startDate:'2026-01-01',endDate:'2026-12-31'}).id
 c({type:'task.create',spaceId:space,input:{title:'Existing',description:'',iterationId:id}});assert.equal(view().project.iterations.find(x=>x.id===id).startScope,undefined);c({type:'iteration.start',id});assert.equal(view().project.iterations.find(x=>x.id===id).startScope,1)
 c({type:'task.create',spaceId:space,input:{title:'Added',description:'',iterationId:id}});assert.equal(view().project.iterations.find(x=>x.id===id).startScope,1);store=new TeamStore(path,'本机');assert.equal(view().project.iterations.find(x=>x.id===id).startScope,1)
})
test('automatic starts record current membership including empty zero; legacy active stays unknown',()=>{
 const project=emptyProject(),config=defaultProjectConfig('s');config.iterationEnabled=true;config.iterationDurationWeeks=2;config.iterationAutomation={anchorDate:'2026-01-05',cooldownWeeks:0,futureCount:1,activeTasks:false,doingTasks:false,doneTasks:false};project.configs.push(config)
 const cycle={id:'i',spaceId:'s',name:'Automatic',description:'',startDate:'2026-01-05',endDate:'2026-01-18',status:'planned',automatic:true};project.iterations.push(cycle);project.tasks.push({id:'one',spaceId:'s',iterationId:'i',archived:false},{id:'deleted',spaceId:'s',iterationId:'i',archived:false,deletedAt:1},{id:'archived',spaceId:'s',iterationId:'i',archived:true});reconcileAutomaticIterations(project,['s'],new Date(2026,0,6));assert.equal(cycle.status,'active');assert.equal(cycle.startScope,1)
 const legacy=emptyProject(),legacyConfig=defaultProjectConfig('s');legacyConfig.iterationEnabled=true;legacyConfig.iterationDurationWeeks=2;legacyConfig.iterationAutomation=config.iterationAutomation;legacy.configs.push(legacyConfig);const existing={...cycle,id:'legacy',startScope:undefined,status:'active'};legacy.iterations.push(existing);reconcileAutomaticIterations(legacy,['s'],new Date(2026,0,6));assert.equal(existing.startScope,undefined)
 const empty=emptyProject();empty.configs.push({...legacyConfig});const zero={...cycle,id:'zero',status:'planned',startScope:undefined};empty.iterations.push(zero);reconcileAutomaticIterations(empty,['s'],new Date(2026,0,6));assert.equal(zero.startScope,0)
})
