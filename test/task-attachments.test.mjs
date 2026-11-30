import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamStore } from './fixtures/team-store.mjs'
import { createTeamServer } from '../out/team-server/team/server.js'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-task-files-')), file = join(directory, 'state.json')
  let store = new TeamStore(file), server, base
  const register = name => store.authenticate({ type: 'register', name, email: `${name.toLowerCase()}@example.test`, password: 'temporary-test-password' })
  const owner = await register('Owner'), member = await register('Member'), guest = await register('Guest'), outsider = await register('Outsider')
  const org = store.snapshot(owner.token, null).organizationId, space = store.snapshot(owner.token, org).spaces[0].id
  const command = (user, input) => store.command(user.token, org, input), view = user => store.snapshot(user.token, org)
  for (const [user, role] of [[member, 'member'], [guest, 'guest']]) { const { code } = command(owner, { type: 'organization.invite', email: user.account.email, role, spaces: [space] }); command(user, { type: 'organization.join', code }) }
  async function start() {
    server = await listenForTestHttp(createTeamServer(store))
    base = `http://127.0.0.1:${server.address().port}`
  }
  await start()
  t.after(async () => { await new Promise(resolve => server.close(resolve)); rmSync(directory, { recursive: true, force: true }) })
  const restart = async () => { await new Promise(resolve => server.close(resolve)); store = new TeamStore(file); await start() }
  const upload = (user, target, name, bytes) => store.uploadTaskAttachment(user.token, org, target, name, bytes)
  const download = (user, id, attachmentId) => store.downloadTaskAttachment(user.token, org, id, attachmentId)
  const downloadComment = (user,id,commentId,attachmentId) => store.downloadTaskCommentAttachment(user.token,org,id,commentId,attachmentId)
  const post = (user, path, name, bytes) => fetch(`${base}${path}${path.includes('?') ? '&' : '?'}organizationId=${encodeURIComponent(org)}`, { method:'POST', headers: { authorization: `Bearer ${user.token}`, 'content-type':'application/octet-stream', 'x-crewmesh-file-name':encodeURIComponent(name) }, body:bytes })
  const get = (user, id, attachmentId) => fetch(`${base}/api/tasks/${id}/attachments/${attachmentId}?organizationId=${encodeURIComponent(org)}`, { headers: user ? { authorization:`Bearer ${user.token}` } : {} })
  return { directory, file, owner, member, guest, outsider, org, space, command, view, restart, upload, download, downloadComment, post, get }
}

test('draft attachments are scoped and task creation consumes them atomically', async t => {
  const f=await fixture(t), draftId=randomUUID(), otherDraft=randomUUID(), bytes=Uint8Array.from([0,255,1,128])
  const target={kind:'draft',spaceId:f.space,draftId}
  const first=await f.upload(f.owner,target,'first.bin',bytes), second=await f.upload(f.owner,target,'second.bin',bytes)
  assert.throws(()=>f.command(f.owner,{type:'task.create',spaceId:f.space,input:{title:'',description:''},attachmentDraft:{draftId,ids:[first.id,second.id]}}))
  assert.throws(()=>f.command(f.owner,{type:'task.create',spaceId:f.space,input:{title:'Wrong draft',description:''},attachmentDraft:{draftId:otherDraft,ids:[first.id]}}))
  assert.throws(()=>f.command(f.member,{type:'task.create',spaceId:f.space,input:{title:'Other owner',description:''},attachmentDraft:{draftId,ids:[first.id]}}))
  assert.throws(()=>f.command(f.owner,{type:'task.create',spaceId:f.space,input:{title:'Duplicate',description:''},attachmentDraft:{draftId,ids:[first.id,first.id]}}))
  const request={type:'task.create',spaceId:f.space,input:{title:'With files',description:''},attachmentDraft:{draftId,ids:[first.id,second.id]}}
  const id=f.command(f.owner,request).id
  assert.equal(f.command(f.owner,request).id,id)
  const task=f.view(f.owner).project.tasks.find(item=>item.id===id)
  assert.deepEqual(task.attachments,[first,second])
  assert.throws(()=>f.command(f.owner,{...request,input:{...request.input,title:'Changed'}}))
  assert.throws(()=>f.command(f.owner,{...request,attachmentDraft:{draftId,ids:[first.id]}}))
  for(const user of [f.owner,f.member,f.guest]) assert.deepEqual(Uint8Array.from(await f.download(user,id,first.id)),bytes)
  await assert.rejects(async()=>f.download(f.outsider,id,first.id))
  assert.ok(!readFileSync(f.file,'utf8').includes(Buffer.from(bytes).toString('base64')))
  await f.restart();assert.deepEqual(Uint8Array.from(await f.download(f.guest,id,second.id)),bytes)
  assert.equal(f.command(f.owner,request).id,id)
  assert.throws(()=>f.command(f.member,request))
})

test('existing task HTTP upload/download respects ACL and removes with version checks', async t => {
  const f=await fixture(t), id=f.command(f.owner,{type:'task.create',spaceId:f.space,input:{title:'Existing',description:''}}).id, bytes=Uint8Array.from([2,0,255,3])
  assert.ok((await f.post(f.guest,`/api/tasks/${id}/attachments`,'guest.bin',bytes)).status>=400)
  assert.ok((await f.post(f.outsider,`/api/tasks/${id}/attachments`,'other.bin',bytes)).status>=400)
  const response=await f.post(f.member,`/api/tasks/${id}/attachments`,'data.bin',bytes);assert.equal(response.status,201)
  const {result:attachment}=await response.json()
  const downloaded=await f.get(f.guest,id,attachment.id);assert.equal(downloaded.status,200);assert.deepEqual(new Uint8Array(await downloaded.arrayBuffer()),bytes)
  assert.ok((await f.get(f.outsider,id,attachment.id)).status>=400)
  const version=f.view(f.owner).project.tasks.find(item=>item.id===id).updatedAt
  assert.throws(()=>f.command(f.owner,{type:'task.removeAttachment',id,attachmentId:attachment.id,ifUpdatedAt:version-1}))
  assert.deepEqual(Uint8Array.from(await f.download(f.owner,id,attachment.id)),bytes)
  f.command(f.owner,{type:'task.removeAttachment',id,attachmentId:attachment.id,ifUpdatedAt:version})
  await assert.rejects(async()=>f.download(f.owner,id,attachment.id))
  assert.ok((await f.get(f.guest,id,attachment.id)).status>=400)
  assert.ok((await f.post(f.owner,`/api/tasks/${id}/attachments`,'big.bin',new Uint8Array(5*1024*1024+1))).status>=400)
})

test('draft discard is owned, and task files and comment files do not collect one another', async t => {
  const f=await fixture(t), draftId=randomUUID(), bytes=Uint8Array.from([7,6,0,255])
  const item=await f.upload(f.owner,{kind:'draft',spaceId:f.space,draftId},'draft.bin',bytes)
  f.command(f.member,{type:'task.discardDraftAttachments',spaceId:f.space,draftId,ids:[item.id]})
  const kept=f.command(f.owner,{type:'task.create',spaceId:f.space,input:{title:'Still owned',description:''},attachmentDraft:{draftId,ids:[item.id]}}).id
  assert.deepEqual(Uint8Array.from(await f.download(f.owner,kept,item.id)),bytes)
  const discardId=randomUUID(), discardItem=await f.upload(f.owner,{kind:'draft',spaceId:f.space,draftId:discardId},'discard.bin',bytes)
  f.command(f.owner,{type:'task.discardDraftAttachments',spaceId:f.space,draftId:discardId,ids:[discardItem.id]})
  assert.throws(()=>f.command(f.owner,{type:'task.create',spaceId:f.space,input:{title:'Discarded',description:''},attachmentDraft:{draftId:discardId,ids:[discardItem.id]}}))
  const id=f.command(f.owner,{type:'task.create',spaceId:f.space,input:{title:'Files',description:''}}).id
  const taskFile=await f.upload(f.owner,{kind:'task',taskId:id},'task.bin',bytes)
  // Trigger comment-attachment lifecycle and cleanup in the same persisted workspace.
  const commentStage=await f.post(f.owner,`/api/task-comment-attachments/stage?taskId=${id}`,'comment.bin',bytes)
  assert.equal(commentStage.status,201)
  const commentFile=(await commentStage.json()).result
  const comment=f.command(f.owner,{type:'task.comment',id,body:'',attachmentIds:[commentFile.id]}).id
  await f.restart()
  assert.deepEqual(Uint8Array.from(await f.download(f.owner,id,taskFile.id)),bytes)
  assert.deepEqual(Uint8Array.from(await f.downloadComment(f.owner,id,comment,commentFile.id)),bytes)
})
