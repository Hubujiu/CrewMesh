import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { TeamStore } from './fixtures/team-store.mjs'

test('login email binds only after session-bound verification and preserves account identity', async t => {
 const dir=mkdtempSync(join(tmpdir(),'bind-email-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const file=join(dir,'state.json'), messages=[]
 const sender=async message=>{messages.push(message);return 'accepted'}
 const open=(enabled=true)=>new TeamStore(file,...Array(8).fill(undefined),false,enabled?sender:undefined)
 let store=open(), account=await store.authenticate({type:'register',name:'Fixture',email:'old@example.test',password:'original-password'})
 const second=await store.authenticate({type:'login',email:'old@example.test',password:'original-password'})
 const data=JSON.parse(readFileSync(file,'utf8')), user=data.users.find(x=>x.id===account.account.id);delete user.email;delete user.password;writeFileSync(file,JSON.stringify(data));store=open()
 const actor=account.account.id, request={type:'profile.loginEmail.requestCode',ifActorId:actor,email:'New@Example.Test'}
 assert.equal(open(false).snapshot(account.token,null).loginEmailBinding.available,false)
 const result=await store.loginEmailCommand(account.token,request);assert.equal(result.delivery,'accepted');assert.equal(result.loginEmailBinding.challenge.email,'new@example.test')
 assert.equal(store.snapshot(second.token,null).loginEmailBinding.challenge,undefined)
 const code=messages[0].text.match(/\b\d{6}\b/)[0], confirm={type:'profile.loginEmail.confirm',ifActorId:actor,ifChallengeId:result.loginEmailBinding.challenge.id,code,password:'new-login-password'}
 await assert.rejects(store.loginEmailCommand(second.token,confirm));await assert.rejects(store.loginEmailCommand(account.token,{...confirm,code:'999999'===code?'000000':'999999'}))
 await assert.rejects(store.loginEmailCommand(account.token,request))
 const bound=await store.loginEmailCommand(account.token,confirm);assert.equal(bound.loginEmail,'new@example.test')
 await assert.rejects(store.loginEmailCommand(account.token,confirm))
 const logged=await store.authenticate({type:'login',email:'new@example.test',password:'new-login-password'});assert.equal(logged.account.id,actor)
 assert.equal(store.snapshot(logged.token,null).loginEmailBinding.available,false)
})

test('email claimed before confirmation cannot be taken over', async t=>{
 const dir=mkdtempSync(join(tmpdir(),'bind-email-race-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const file=join(dir,'state.json'),messages=[]
 const open=()=>new TeamStore(file,...Array(8).fill(undefined),false,async m=>{messages.push(m);return 'uncertain'})
 let store=open();const a=await store.authenticate({type:'register',name:'A',email:'a@example.test',password:'original-password'})
 const state=JSON.parse(readFileSync(file,'utf8')),u=state.users.find(x=>x.id===a.account.id);delete u.email;delete u.password;writeFileSync(file,JSON.stringify(state));store=open()
 const req=await store.loginEmailCommand(a.token,{type:'profile.loginEmail.requestCode',ifActorId:a.account.id,email:'race@example.test'});assert.equal(req.delivery,'uncertain')
 await store.authenticate({type:'register',name:'B',email:'race@example.test',password:'other-password'})
 await assert.rejects(store.loginEmailCommand(a.token,{type:'profile.loginEmail.confirm',ifActorId:a.account.id,ifChallengeId:req.loginEmailBinding.challenge.id,code:messages[0].text.match(/\b\d{6}\b/)[0],password:'new-login-password'}))
 assert.equal(store.snapshot(a.token,null).account.id,a.account.id);assert.equal(store.snapshot(a.token,null).account.email,undefined)
})


test('unavailable delivery cannot bypass account cooldown by changing addresses', async t => {
 const dir=mkdtempSync(join(tmpdir(),'bind-email-cooldown-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const file=join(dir,'state.json')
 const open=()=>new TeamStore(file,...Array(8).fill(undefined),false,async()=> 'unavailable')
 let store=open();const a=await store.authenticate({type:'register',name:'A',email:'old@example.test',password:'original-password'})
 const state=JSON.parse(readFileSync(file,'utf8')), user=state.users.find(x=>x.id===a.account.id);delete user.email;delete user.password;writeFileSync(file,JSON.stringify(state));store=open()
 const request={type:'profile.loginEmail.requestCode',ifActorId:a.account.id,email:'first@example.test'}
 const result=await store.loginEmailCommand(a.token,request);assert.equal(result.delivery,'unavailable');assert.equal(result.loginEmailBinding.challenge,undefined);assert.ok(result.loginEmailBinding.nextRequestAt>Date.now())
 store=open();await assert.rejects(store.loginEmailCommand(a.token,{...request,email:'second@example.test'}),/稍后/)
})
