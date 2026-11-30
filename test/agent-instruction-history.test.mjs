import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { TeamStore } from './fixtures/team-store.mjs'

test('instruction history preserves inheritance, permissions, revisions and restart', async t => {
  const directory=mkdtempSync(join(tmpdir(),'crewmesh-instruction-history-'))
  t.after(()=>rmSync(directory,{recursive:true,force:true}))
  const file=join(directory,'state.json'),store=new TeamStore(file)
  const register=name=>store.authenticate({type:'register',name,email:`${name.toLowerCase()}@example.test`,password:'temporary-test-password'})
  const owner=await register('Owner'),member=await register('Member')
  const snapshot=store.snapshot(owner.token,null),org=snapshot.organizationId,space=snapshot.spaces[0].id
  const command=(user,input)=>store.command(user.token,org,input)
  const invite=command(owner,{type:'organization.invite',email:member.account.email,role:'member',spaces:[space]})
  command(member,{type:'organization.join',code:invite.code})
  const config={name:'Parent',avatar:'code',description:'',instructions:'Original',runtime:{runtimeId:'codex',access:'read-only'}}
  const parent=store.saveAgent(owner.token,org,{id:null,spaceId:space,visibility:'public',config})
  const history=id=>command(owner,{type:'agent.instructionHistory',id}).instructionHistory
  const first=history(parent);assert.equal(first.versions[0].instructions,'Original')
  assert.equal(store.snapshot(owner.token,org).agents.find(a=>a.id===parent).authorization.instructionRevision,first.currentRevision)
  assert.throws(()=>command(member,{type:'agent.instructionHistory',id:parent}))
  command(owner,{type:'agent.instructions',id:parent,instructions:'Second',ifRevision:first.currentRevision})
  assert.throws(()=>command(owner,{type:'agent.instructions',id:parent,instructions:'Stale',ifRevision:first.currentRevision}),/指令已更改/)
  const variant=command(owner,{type:'agent.duplicate',id:parent,variant:true,spaceId:space,name:'Variant'}).id
  const v1=history(variant);assert.equal(v1.versions[0].instructions,'Second');assert.equal(v1.versions[0].inherited,true)
  command(owner,{type:'agent.instructions',id:parent,instructions:'Third',ifRevision:history(parent).currentRevision})
  const v2=history(variant);assert.equal(v2.versions[0].instructions,'Third');assert.equal(v2.versions[1].instructions,'Second')
  assert.throws(()=>command(owner,{type:'agent.instructions',id:variant,instructions:'Custom',ifRevision:v1.currentRevision}),/指令已更改/)
  command(owner,{type:'agent.instructions',id:variant,instructions:'Custom',ifRevision:v2.currentRevision})
  const custom=history(variant);assert.equal(custom.versions[0].instructions,'Custom');assert.equal(custom.versions[0].inherited,undefined)
  assert.throws(()=>command(owner,{type:'agent.inherit',id:variant,fields:['instructions'],ifInstructionRevision:v2.currentRevision}),/指令已更改/)
  command(owner,{type:'agent.inherit',id:variant,fields:['instructions'],ifInstructionRevision:custom.currentRevision})
  const restored=history(variant);assert.equal(restored.versions[0].instructions,'Third');assert.equal(restored.versions[0].inherited,true);assert.notEqual(restored.currentRevision,v2.currentRevision)
  const state=store.snapshot(owner.token,org).agents.find(a=>a.id===parent)
  store.saveAgent(owner.token,org,{id:parent,config:{name:state.name,avatar:state.avatar,description:state.description,instructions:'Via form',runtime:state.runtime}})
  assert.equal(history(parent).versions[0].instructions,'Via form');assert.equal(history(variant).versions[0].instructions,'Via form')
  const preserveBefore=history(parent).currentRevision
  const parentView=store.snapshot(owner.token,org).agents.find(agent=>agent.id===parent)
  store.saveAgent(owner.token,org,{id:parent,preserveInstructions:true,config:{name:parentView.name,avatar:parentView.avatar,description:parentView.description,instructions:'Stale form',runtime:parentView.runtime}})
  assert.equal(history(parent).currentRevision,preserveBefore);assert.equal(history(parent).versions[0].instructions,'Via form')
  const combined = { ...config, name: 'Renamed parent', instructions: 'Saved together' }
  assert.throws(() => store.saveAgent(owner.token, org, { id: parent, ifInstructionRevision: first.currentRevision, config: combined }), /指令已更改/)
  assert.equal(store.snapshot(owner.token, org).agents.find(agent => agent.id === parent).name, parentView.name)
  assert.equal(history(parent).versions[0].instructions, 'Via form')
  store.saveAgent(owner.token, org, { id: parent, ifInstructionRevision: preserveBefore, config: combined })
  assert.equal(store.snapshot(owner.token, org).agents.find(agent => agent.id === parent).name, combined.name)
  assert.equal(history(parent).versions[0].instructions, combined.instructions)
  const variantBefore=history(variant).currentRevision
  const variantView=store.snapshot(owner.token,org).agents.find(agent=>agent.id===variant)
  store.saveAgent(owner.token,org,{id:variant,preserveInstructions:true,config:{name:variantView.name,avatar:variantView.avatar,description:variantView.description,instructions:'Stale variant',runtime:variantView.runtime}})
  assert.equal(history(variant).currentRevision,variantBefore);assert.equal(history(variant).versions[0].inherited,true)
  const reopened=new TeamStore(file);assert.equal(reopened.command(owner.token,org,{type:'agent.instructionHistory',id:variant}).instructionHistory.currentRevision,history(variant).currentRevision)
  for(let i=0;i<55;i++)command(owner,{type:'agent.instructions',id:parent,instructions:`version ${i}`})
  assert.equal(history(parent).versions.length,50);assert.equal(history(variant).versions.length,50)
})

test('variant managers cannot read old inherited instructions without active source management', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-instruction-privacy-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const store = new TeamStore(join(directory, 'state.json'))
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner')
  const member = await register('Member')
  const initial = store.snapshot(owner.token, null)
  const org = initial.organizationId
  const space = initial.spaces[0].id
  const command = (user, input) => store.command(user.token, org, input)
  const invitation = command(owner, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [space] })
  command(member, { type: 'organization.join', code: invitation.code })
  const config = { name: 'Private source', avatar: 'code', description: '', instructions: 'Source old secret', runtime: { runtimeId: 'codex', access: 'read-only' } }
  const parent = store.saveAgent(owner.token, org, { id: null, spaceId: space, visibility: 'private', config })
  const policy = (id, grants) => ({ type: 'agent.policy', id, spaceId: space, visibility: 'private', grants, clone: 'manage', variant: 'manage' })
  const variant = command(owner, { type: 'agent.duplicate', id: parent, variant: true, spaceId: space, name: 'Shared child' }).id
  command(owner, policy(variant, [{ accountId: member.account.id, permission: 'manage' }]))
  command(owner, { type: 'agent.instructions', id: parent, instructions: 'Source current' })
  command(owner, { type: 'agent.instructions', id: variant, instructions: 'Child own override' })
  const overrideRevision = command(owner, { type: 'agent.instructionHistory', id: variant }).instructionHistory.currentRevision
  command(owner, { type: 'agent.inherit', id: variant, fields: ['instructions'], ifInstructionRevision: overrideRevision })
  const read = () => command(member, { type: 'agent.instructionHistory', id: variant }).instructionHistory
  const restricted = read()
  assert.equal(restricted.versions[0].instructions, 'Source current')
  assert.ok(restricted.versions.some(version => version.instructions === 'Child own override'))
  assert.ok(!restricted.versions.some(version => version.instructions === 'Source old secret'))
  command(owner, policy(parent, [{ accountId: member.account.id, permission: 'manage' }]))
  assert.ok(read().versions.some(version => version.instructions === 'Source old secret'))
  command(owner, policy(parent, []))
  assert.ok(!read().versions.some(version => version.instructions === 'Source old secret'))
  const before = read().currentRevision
  command(owner, { type: 'agent.instructions', id: parent, instructions: 'Source newest' })
  assert.notEqual(read().currentRevision, before)
  assert.equal(read().versions[0].instructions, 'Source newest')
  assert.ok(!read().versions.some(version => version.instructions === 'Source current'))
  command(owner, { type: 'agent.instructions', id: variant, instructions: 'Independent' })
  const independent = read().currentRevision
  command(owner, { type: 'agent.instructions', id: parent, instructions: 'Source later' })
  assert.equal(read().currentRevision, independent)
  assert.equal(read().versions[0].instructions, 'Independent')
})
