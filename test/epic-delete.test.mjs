import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'
import { applyProject } from '../out/team-server/team/project.js'
import { defaultProjectConfig, emptyProject } from '../out/team-server/shared/project.js'
const scope = { actorId: 'owner', actorName: 'Owner', spaces: [{ id: 'a', key: 'A', role: 'admin', archived: false, memberIds: ['owner'] }, { id: 'b', key: 'B', role: 'admin', archived: false, memberIds: ['owner'] }], usableAgent: () => false, canSeeAgent: () => false }
test('delete validates every affected space and view before detaching all tasks', () => {
 const project=emptyProject();project.configs.push(defaultProjectConfig('a'),defaultProjectConfig('b'))
 const id=applyProject(project,scope,{type:'epic.save',spaceId:'a',name:'Epic',description:'',status:'planned',priority:'none',additionalSpaceIds:['b']}).id
 const create=(spaceId,title)=>applyProject(project,scope,{type:'task.create',spaceId,input:{title,description:'',epicId:id}}).id
 const first=create('a','First'), second=create('b','Second'), trashed=create('b','Trashed')
 project.tasks.find(item=>item.id===second).archived=true;project.tasks.find(item=>item.id===trashed).deletedAt=1
 const before=structuredClone(project),cmd={type:'epic.delete',id,ifRevision:1}
 assert.throws(()=>applyProject(project,{...scope,spaces:[scope.spaces[0],{...scope.spaces[1],role:'guest'}]},cmd));assert.deepEqual(project,before)
 assert.throws(()=>applyProject(project,scope,{...cmd,ifRevision:0}));assert.deepEqual(project,before)
 project.savedViews.push({id:'v',spaceId:'b',name:'Filter',filters:{choices:{epicId:[id]}},layout:'list',collapsedStatuses:[]})
 assert.throws(()=>applyProject(project,scope,cmd));project.savedViews=[]
 const old=project.tasks.map(task=>({id:task.id,updatedAt:task.updatedAt,archived:task.archived,deletedAt:task.deletedAt}))
 applyProject(project,scope,cmd);assert.equal(project.epics.length,0)
 for(const prior of old){const task=project.tasks.find(item=>item.id===prior.id);assert.equal(task.epicId,undefined);assert.ok(task.updatedAt>prior.updatedAt);assert.equal(task.archived,prior.archived);assert.equal(task.deletedAt,prior.deletedAt);assert.equal(task.activity.at(-1).detail,'删除专项后移除任务关联')}
 assert.ok(project.tasks.some(item=>item.id===first))
})
test('legacy revision zero delete persists over TeamStore restart', async t => {
 const dir=mkdtempSync(join(tmpdir(),'crewmesh-epic-delete-'));t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const file=join(dir,'state.json');let store=new TeamStore(file),owner=await store.authenticate({type:'register',name:'Owner',email:'owner@example.test',password:'temporary-test-password'})
 const org=store.snapshot(owner.token,null).organizationId,space=store.snapshot(owner.token,org).spaces[0].id,c=command=>store.command(owner.token,org,command)
 const id=c({type:'epic.save',spaceId:space,name:'Epic',description:'',status:'planned',priority:'none'}).id
 const task=c({type:'task.create',spaceId:space,input:{title:'Work',description:'',epicId:id}}).id
 const saved=JSON.parse((await import('node:fs')).readFileSync(file,'utf8'));delete saved.project.epics.find(item=>item.id===id).revision;(await import('node:fs')).writeFileSync(file,JSON.stringify(saved));store=new TeamStore(file)
 c({type:'epic.delete',id,ifRevision:0});store=new TeamStore(file)
 const view=store.snapshot(owner.token,org);assert.equal(view.project.epics.some(item=>item.id===id),false);assert.equal(view.project.tasks.find(item=>item.id===task).epicId,undefined)
})
