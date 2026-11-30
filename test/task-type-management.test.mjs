import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { createServer } from 'vite'
const vite = await createServer({ configFile:false, appType:'custom', server:{middlewareMode:true,ws:false,watch:null} })
after(() => vite.close())
const { TeamStore } = await vite.ssrLoadModule('/test/fixtures/source-team-store.mjs')
const { defaultTaskType, defaultProjectConfig, formatTaskCommitMessage } = await vite.ssrLoadModule('/src/shared/project.ts')
async function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'crewmesh-types-')), file=join(dir,'state.json');t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const store=new TeamStore(file), owner=await store.authenticate({type:'register',name:'Owner',email:'owner@example.test',password:'temporary-test-password'})
  const org=store.snapshot(owner.token,null).organizationId, space=store.snapshot(owner.token,org).spaces[0].id
  const c=input=>store.command(owner.token,org,input), view=()=>store.snapshot(owner.token,org), config=()=>view().project.configs.find(x=>x.spaceId===space) ?? defaultProjectConfig(space)
  return {store,file,owner,org,space,c,view,config}
}
test('type metadata survives legacy updates, defaults and disable protect historical tasks', async t=>{
  const f=await fixture(t), {c,space}=f
  const custom=c({type:'project.type',spaceId:space,name:'Research',fieldIds:[],statusIds:[],description:'Investigate',gitCommitType:'docs'}).id
  c({type:'project.type',spaceId:space,id:custom,name:'Research renamed',fieldIds:[],statusIds:[]})
  assert.deepEqual([f.config().types.find(x=>x.id===custom).description,f.config().types.find(x=>x.id===custom).gitCommitType],['Investigate','docs'])
  assert.throws(()=>c({type:'project.type',spaceId:space,id:'task',name:'任务',fieldIds:[],statusIds:[],enabled:false}),/默认/)
  c({type:'project.typeDefault',spaceId:space,typeId:custom});assert.equal(defaultTaskType(f.config()).id,custom)
  const created=c({type:'task.create',spaceId:space,input:{title:'Default',description:''}}).id
  assert.equal(f.view().project.tasks.find(x=>x.id===created).typeId,custom)
  c({type:'project.typeDefault',spaceId:space,typeId:'task'})
  c({type:'project.type',spaceId:space,id:custom,name:'Research renamed',fieldIds:[],statusIds:[],enabled:false,description:'',gitCommitType:''})
  assert.throws(()=>c({type:'task.create',spaceId:space,input:{title:'Blocked',description:'',typeId:custom}}),/停用/)
  c({type:'task.update',id:created,patch:{title:'Still editable',typeId:custom}})
  assert.equal(f.view().project.tasks.find(x=>x.id===created).typeId,custom)
  assert.throws(()=>c({type:'task.duplicate',id:created}),/停用/)
  const restarted=new TeamStore(f.file), config=restarted.snapshot(f.owner.token,f.org).project.configs.find(x=>x.spaceId===space)
  assert.equal(config.types.find(x=>x.id===custom).enabled,false);assert.equal(config.types.find(x=>x.id===custom).description,undefined)
})
test('type reorder detects stale/invalid lists and type validation rejects invalid prefixes',async t=>{
  const f=await fixture(t), {c,space}=f, ids=f.config().types.map(x=>x.id), reverse=[...ids].reverse()
  c({type:'project.typeReorder',spaceId:space,expectedIds:ids,orderedIds:reverse})
  assert.deepEqual(f.config().types.map(x=>x.id),reverse)
  assert.throws(()=>c({type:'project.typeReorder',spaceId:space,expectedIds:ids,orderedIds:reverse}),/顺序/)
  assert.throws(()=>c({type:'project.typeReorder',spaceId:space,expectedIds:reverse,orderedIds:reverse.map(()=>reverse[0])}))
  assert.throws(()=>c({type:'project.type',spaceId:space,name:'Invalid',fieldIds:[],statusIds:[],gitCommitType:'fix: injected'}))
})
test('import and cross-space move use usable defaults without rewriting old tasks',async t=>{
  const f=await fixture(t), {c,space}=f
  const type=c({type:'project.type',spaceId:space,name:'Custom',fieldIds:[],statusIds:['triage','todo','canceled']}).id
  c({type:'project.typeDefault',spaceId:space,typeId:type})
  c({type:'task.import',spaceId:space,items:[{title:'Imported',description:'',status:'todo'}]})
  assert.equal(f.view().project.tasks.find(x=>x.title==='Imported').typeId,type)
  const second=c({type:'space.create',name:'Target',key:'DST',description:'',visibility:'public'}).id
  const id=c({type:'task.create',spaceId:second,input:{title:'Moved',description:''}}).id
  c({type:'task.moveSpace',id,spaceId:space})
  assert.equal(f.view().project.tasks.find(x=>x.id===id).typeId,'task')
})
test('type emoji is validated and survives legacy edits until cleared', async t=>{
  const f=await fixture(t), {c,space}=f
  const id=c({type:'project.type',spaceId:space,name:'Emoji',fieldIds:[],statusIds:[],emoji:'🐛'}).id
  c({type:'project.type',spaceId:space,id,name:'Updated',fieldIds:[],statusIds:[]})
  assert.equal(f.config().types.find(x=>x.id===id).emoji,'🐛')
  assert.throws(()=>c({type:'project.type',spaceId:space,id,name:'Updated',fieldIds:[],statusIds:[],emoji:'not-allowed'}))
  c({type:'project.type',spaceId:space,id,name:'Updated',fieldIds:[],statusIds:[],emoji:null})
  assert.equal(f.config().types.find(x=>x.id===id).emoji,undefined)
})

function pngChunk(kind, data = Buffer.alloc(0)) {
  const bytes = Buffer.alloc(data.length + 12)
  bytes.writeUInt32BE(data.length)
  bytes.write(kind, 4, 'ascii')
  data.copy(bytes, 8)
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4)
  return bytes
}

test('uploaded type images must be small, complete raster PNGs', async t => {
  const { c, config, space } = await fixture(t)
  const header = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0])
  const saved = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(Buffer.from([0, 255, 0, 0, 255]))), pngChunk('IEND')])
  const url = image => `data:image/png;base64,${image.toString('base64')}`
  const record = { type: 'project.type', spaceId: space, name: 'Raster', fieldIds: [], statusIds: [] }
  const { id } = c({ ...record, image: url(saved) })
  assert.equal(config().types.find(type => type.id === id).image, url(saved))
  const damaged = Buffer.from(saved)
  damaged[50] ^= 1
  assert.throws(() => c({ ...record, id, image: url(damaged) }), /PNG/)
  assert.throws(() => c({ ...record, id, image: 'data:image/svg+xml;base64,PHN2Zy8+' }), /PNG/)
  assert.throws(() => c({ ...record, id, emoji: '🎯' }), /一种/)
  c({ ...record, id, image: null, emoji: '🎯' })
  assert.equal(config().types.find(type => type.id === id).emoji, '🎯')
})

test('creating a field and attaching it to the task type is atomic with ordered color choices', async t => {
  const { c, config, view, space } = await fixture(t)
  const field = { type: 'project.field', spaceId: space, kind: 'select', name: 'Severity', options: ['Minor', 'Major'], defaultValue: 'Major',
    description: 'Impact on the workflow', optionColors: { Minor: 'green', Major: 'red' } }
  assert.throws(() => c({ ...field, attachToTypeId: 'missing-type' }), /任务类型/)
  assert.throws(() => c({ ...field, attachToTypeId: 'task', optionColors: { Unknown: 'red' } }), /颜色/)
  assert.equal(config().fields.length, 0)
  const { id } = c({ ...field, attachToTypeId: 'task' })
  const configuration = config()
  assert.ok(configuration.types.find(type => type.id === 'task').fieldIds.includes(id))
  assert.throws(() => c({ type: 'project.type', spaceId: space, id: 'task', name: 'Stale rename', fieldIds: [], statusIds: [], ifRevision: 0 }), /已有修改/)
  const saved = configuration.fields.find(item => item.id === id)
  assert.equal(saved.description, field.description)
  assert.deepEqual(saved.optionColors, field.optionColors)
  const task = c({ type: 'task.create', spaceId: space, input: { title: 'With default', description: '' } }).id
  assert.equal(view().project.tasks.find(item => item.id === task).fields[id], 'Major')
  assert.throws(() => c({ type: 'project.field', spaceId: space, id, name: 'Severity', kind: 'select', options: ['Minor'] }), /不兼容/)
  c({ type: 'project.field', spaceId: space, id, name: 'Severity', kind: 'select', options: ['Major', 'Minor'], defaultValue: 'Major' })
  const legacy = config().fields.find(item => item.id === id)
  assert.deepEqual(legacy.options, ['Major', 'Minor'])
  assert.equal(legacy.description, field.description)
  assert.deepEqual(legacy.optionColors, field.optionColors)
})

test('creation picks a usable type for an explicitly requested status, and commit text uses the configured prefix', async t => {
  const { c, view, space } = await fixture(t)
  const { id } = c({ type: 'project.type', spaceId: space, name: 'Backlog only', fieldIds: [], statusIds: ['backlog'], gitCommitType: 'fix' })
  c({ type: 'project.typeDefault', spaceId: space, typeId: id })
  const other = c({ type: 'task.create', spaceId: space, input: { title: 'Requested todo', description: '', status: 'todo' } }).id
  assert.equal(view().project.tasks.find(task => task.id === other).typeId, 'task')
  const task = { key: 'DEV-8', title: 'Correct\n a label' }
  assert.equal(formatTaskCommitMessage(task, { gitCommitType: 'fix' }), 'fix: Correct a label (DEV-8)')
  assert.equal(formatTaskCommitMessage(task), 'feat: Correct a label (DEV-8)')
})

test('recommended type creation is idempotent per space without overwriting edits', async t => {
  const f = await fixture(t)
  const { c, space, store, org } = f
  const recommended = { type: 'project.type', spaceId: space, name: 'Issue', fieldIds: [], statusIds: [],
    icon: 'issue', color: 'orange', description: 'Original recommendation', gitCommitType: 'fix', createIfAbsent: true }
  const first = c(recommended)
  assert.ok(first.id)
  const original = f.config().types.find(type => type.id === first.id)
  c({ type: 'project.type', spaceId: space, id: first.id, ifRevision: original.revision,
    name: 'Issue', fieldIds: [], statusIds: [], icon: 'star', color: 'purple', description: 'Custom description', gitCommitType: 'docs' })
  const edited = f.config().types.find(type => type.id === first.id)
  const retry = c({ ...recommended, name: ' Ｉｓｓｕｅ ', description: 'Should not overwrite', icon: 'bug' })
  assert.equal(retry.id, first.id)
  assert.equal(retry.updated, 0)
  assert.deepEqual(f.config().types.find(type => type.id === first.id), edited)
  assert.equal(f.config().types.filter(type => type.name.toLowerCase() === 'issue').length, 1)
  assert.throws(() => c({ ...recommended, id: first.id }), /创建|新增|编辑/)
  assert.deepEqual(f.config().types.find(type => type.id === first.id), edited)

  const otherSpace = c({ type: 'space.create', name: 'Separate', key: 'SEP', description: '', visibility: 'private' }).id
  const other = c({ ...recommended, spaceId: otherSpace })
  assert.notEqual(other.id, first.id)
  const otherConfig = f.view().project.configs.find(config => config.spaceId === otherSpace)
  assert.equal(otherConfig.types.find(type => type.id === other.id).description, 'Original recommendation')

  const member = await store.authenticate({ type: 'register', name: 'Member', email: 'member@example.test', password: 'temporary-test-password' })
  const invitation = c({ type: 'organization.invite', email: member.account.email, role: 'member', spaces: [space] })
  store.command(member.token, org, { type: 'organization.join', code: invitation.code })
  assert.throws(() => store.command(member.token, org, recommended))
  assert.deepEqual(f.config().types.find(type => type.id === first.id), edited)
})
