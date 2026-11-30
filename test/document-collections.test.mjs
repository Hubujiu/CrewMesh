import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'
const vite=await createServer({configFile:false,appType:'custom',server:{middlewareMode:true,ws:false,watch:null}})
after(()=>vite.close())
const { TeamStore }=await vite.ssrLoadModule('/test/fixtures/source-team-store.mjs')
async function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'crewmesh-doc-collection-')),file=join(dir,'state.json')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  let store=new TeamStore(file)
  const register=name=>store.authenticate({type:'register',name,email:`${name.toLowerCase()}@example.test`,password:'temporary-test-password'})
  const owner=await register('Owner'),member=await register('Member'),guest=await register('Guest'),outsider=await register('Outsider')
  const org=store.snapshot(owner.token,null).organizationId,space=store.snapshot(owner.token,org).spaces[0].id
  const command=(user,input)=>store.command(user.token,org,input),view=user=>store.snapshot(user.token,org)
  for(const [user,role] of [[member,'member'],[guest,'guest']]) {const {code}=command(owner,{type:'organization.invite',email:user.account.email,role,spaces:[space]});command(user,{type:'organization.join',code})}
  return {owner,member,guest,outsider,org,space,command,view,restart:()=>{store=new TeamStore(file)}}
}

test('collections preserve hierarchy, legacy roots, ACL, and survive restart without cascading delete', async t=>{
  const f=await fixture(t), c=(input,user=f.owner)=>f.command(user,input)
  assert.equal(f.view(f.owner).supportsDocumentCollections,true)
  const legacy=c({type:'document.create',spaceId:f.space,format:'text',title:'Legacy',content:'legacy'}).id
  const first=c({type:'document.collectionCreate',spaceId:f.space,name:'First'}).id
  const second=c({type:'document.collectionCreate',spaceId:f.space,name:'Second'}).id
  assert.throws(()=>c({type:'document.collectionCreate',spaceId:f.space,name:'文'.repeat(65)}), /名称无效/)
  assert.throws(()=>c({type:'document.collectionCreate',spaceId:f.space,name:' FIRST '}), /同名文档集/)
  assert.throws(()=>c({type:'document.collectionRename',id:second,name:'first'}), /同名文档集/)
  const root=c({type:'document.create',spaceId:f.space,collectionId:first,format:'folder',title:'Folder',content:''}).id
  const child=c({type:'document.create',spaceId:f.space,parentId:root,format:'markdown',title:'Child',content:'Hello'}).id
  assert.equal(c({type:'document.open',id:child},f.guest).document.collectionId,first)
  assert.equal(c({type:'document.open',id:legacy}).document.collectionId,undefined)
  const imported=c({type:'document.importTree',spaceId:f.space,parentId:root,files:[{path:'Imported/note.txt',content:'Imported'}]}).id
  assert.equal(c({type:'document.open',id:imported}).document.collectionId,first)
  assert.throws(()=>c({type:'document.create',spaceId:f.space,collectionId:second,parentId:root,format:'text',title:'Cross',content:''}))
  const otherRoot=c({type:'document.create',spaceId:f.space,collectionId:second,format:'folder',title:'Other',content:''}).id
  assert.throws(()=>c({type:'document.move',id:child,parentId:otherRoot}))
  assert.throws(()=>c({type:'document.collectionDelete',id:first}))
  assert.throws(()=>c({type:'document.collectionRename',id:first,name:'Forbidden'},f.guest))
  assert.throws(()=>c({type:'document.create',spaceId:f.space,collectionId:first,format:'text',title:'Guest',content:''},f.guest))
  assert.throws(()=>c({type:'document.open',id:child},f.outsider))
  c({type:'document.collectionRename',id:first,name:'Renamed'})
  f.restart()
  assert.equal(f.view(f.owner).documentCollections.find(x=>x.id===first).name,'Renamed')
  assert.equal(c({type:'document.open',id:child}).document.content,'Hello')
  assert.equal(c({type:'document.open',id:legacy}).document.content,'legacy')
  const importedChild=f.view(f.owner).documents.find(x=>x.parentId===imported)?.id
  c({type:'document.delete',id:importedChild});c({type:'document.delete',id:imported});c({type:'document.delete',id:child});c({type:'document.delete',id:root});c({type:'document.collectionDelete',id:first})
  assert.ok(!f.view(f.owner).documentCollections.some(x=>x.id===first))
  assert.equal(c({type:'document.open',id:otherRoot}).document.collectionId,second)
})

test('collections reject cross-space ancestry and archived-space writes',async t=>{
  const f=await fixture(t), c=(input,user=f.owner)=>f.command(user,input)
  const other=c({type:'space.create',name:'Other',key:'OTHR',description:'',visibility:'private'}).id
  const a=c({type:'document.collectionCreate',spaceId:f.space,name:'A'}).id
  const b=c({type:'document.collectionCreate',spaceId:other,name:'B'}).id
  const root=c({type:'document.create',spaceId:f.space,collectionId:a,format:'folder',title:'Root',content:''}).id
  assert.throws(()=>c({type:'document.create',spaceId:other,collectionId:a,format:'text',title:'Mismatch',content:''}))
  assert.throws(()=>c({type:'document.create',spaceId:other,collectionId:b,parentId:root,format:'text',title:'Mismatch',content:''}))
  c({type:'space.archive',id:other,archived:true})
  assert.ok(f.view(f.owner).documentCollections.find(x=>x.id===b && !x.canEdit))
  assert.throws(()=>c({type:'document.collectionRename',id:b,name:'Archived'}))
  assert.throws(()=>c({type:'document.collectionDelete',id:b}))
  assert.throws(()=>c({type:'document.create',spaceId:other,collectionId:b,format:'text',title:'Archived',content:''}))
})
