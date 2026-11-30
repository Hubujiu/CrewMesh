import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'

test('epic owner and real creation time preserve legacy data and authorization', async t => {
 const dir=mkdtempSync(join(tmpdir(),'epic-meta-'));t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const file=join(dir,'state.json');let store=new TeamStore(file)
 const register=name=>store.authenticate({type:'register',name,email:`${name.toLowerCase()}@example.test`,password:'temporary-test-password'})
 const owner=await register('Owner'), member=await register('Member'), outsider=await register('Outsider')
 const org=store.snapshot(owner.token,null).organizationId, view=()=>store.snapshot(owner.token,org),space=view().spaces[0].id,c=command=>store.command(owner.token,org,command)
 const inv=c({type:'organization.invite',email:member.account.email,role:'member',spaces:[space]});store.command(member.token,org,{type:'organization.join',code:inv.code})
 const before=Date.now(), id=c({type:'epic.save',spaceId:space,name:'Epic',description:'',status:'planned',priority:'none'}).id
 let epic=()=>view().project.epics.find(e=>e.id===id);assert.equal(epic().ownerId,owner.account.id);assert.ok(epic().createdAt>=before)
 assert.throws(()=>c({type:'epic.owner',id,ownerId:outsider.account.id,ifRevision:1}));assert.throws(()=>c({type:'epic.owner',id,ownerId:member.account.id,ifRevision:0}))
 c({type:'epic.owner',id,ownerId:member.account.id,ifRevision:1});assert.equal(epic().ownerId,member.account.id)
 c({type:'epic.save',id,spaceId:space,name:'Edited',description:'',status:'planned',priority:'none'});assert.equal(epic().ownerId,member.account.id)
 c({type:'epic.owner',id,ownerId:null,ifRevision:3});store=new TeamStore(file);assert.equal(epic().ownerId,undefined);assert.ok(epic().createdAt>=before)
 const saved=JSON.parse(readFileSync(file,'utf8'));let legacy=saved.project.epics.find(e=>e.id===id);delete legacy.createdAt;delete legacy.ownerId;writeFileSync(file,JSON.stringify(saved));store=new TeamStore(file)
 c({type:'epic.save',id,spaceId:space,name:'Legacy',description:'',status:'planned',priority:'none'});assert.equal(epic().createdAt,undefined);assert.equal(epic().ownerId,undefined)
})

test('owner updates require main-space write access; projection hides private owners', async () => {
 const {applyProject,projectView}=await import('../out/team-server/team/project.js');const {emptyProject,defaultProjectConfig}=await import('../out/team-server/shared/project.js')
 const project=emptyProject();project.configs.push(defaultProjectConfig('a'))
 const scope={actorId:'a1',actorName:'A',spaces:[{id:'a',key:'A',role:'admin',archived:false,memberIds:['a1','a2']},{id:'b',key:'B',role:'admin',archived:false,memberIds:['b1']}],usableAgent:()=>false,canSeeAgent:()=>false}
 const id=applyProject(project,scope,{type:'epic.save',spaceId:'a',name:'One',description:'',status:'planned',priority:'none',additionalSpaceIds:['b']}).id
 for(const role of ['guest',undefined]) assert.throws(()=>applyProject(project,{...scope,spaces:[{...scope.spaces[0],role},scope.spaces[1]]},{type:'epic.owner',id,ownerId:'a2',ifRevision:1}))
 assert.throws(()=>applyProject(project,{...scope,spaces:[{...scope.spaces[0],archived:true},scope.spaces[1]]},{type:'epic.owner',id,ownerId:'a2',ifRevision:1}))
 assert.throws(()=>applyProject(project,scope,{type:'epic.owner',id,ownerId:'b1',ifRevision:1}))
 const restricted={...scope,spaces:[{...scope.spaces[0],role:undefined},scope.spaces[1]]};assert.equal(projectView(project,restricted).epics[0].ownerId,undefined)
 assert.equal(project.epics[0].ownerId,'a1')
})
