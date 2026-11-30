import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { TeamStore } from './fixtures/team-store.mjs'
import { readUiLanguage } from '../out/team-server/shared/ui-language.js'

test('account UI language is guarded, independent of organization and persistent', async t => {
 const dir=mkdtempSync(join(tmpdir(),'ui-language-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const file=join(dir,'state.json')
 let store=new TeamStore(file,'Device');const device=await store.registerFixtureOwner(), first=store.snapshot(device.token,null)
 assert.equal(readUiLanguage('invalid'),'zh-CN');assert.equal(first.account.uiLanguage,'zh-CN');assert.equal(first.supportsUiLanguage,true)
 assert.throws(()=>store.command(device.token,null,{type:'profile.uiLanguage',ifActorId:'other',language:'en'}))
 assert.throws(()=>store.command(device.token,null,{type:'profile.uiLanguage',ifActorId:first.account.id,language:'fr'}))
 assert.equal(store.command(device.token,null,{type:'profile.uiLanguage',ifActorId:first.account.id,language:'en'}).uiLanguage,'en')
 const other=store.command(device.token,null,{type:'organization.create',name:'Other',description:''}).id
 assert.equal(store.snapshot(device.token,other).account.uiLanguage,'en')
 const person=await store.authenticate({type:'register',name:'Person',email:'person@example.test',password:'testing-password'})
 assert.equal(store.snapshot(person.token,null).account.uiLanguage,'zh-CN')
 store=new TeamStore(file,'Device');assert.equal(store.snapshot(device.token,other).account.uiLanguage,'en')
 const login=await store.authenticate({type:'login',email:'person@example.test',password:'testing-password'})
 assert.equal(store.snapshot(login.token,null).account.uiLanguage,'zh-CN')
 store.command(person.token,null,{type:'profile.uiLanguage',ifActorId:person.account.id,language:'en'})
 assert.equal(store.snapshot(login.token,null).account.uiLanguage,'en')
})
