import assert from 'node:assert/strict'
import test from 'node:test'
import { buildGlobalSearchEntries, searchGlobalEntries } from '../src/renderer/src/global-search.ts'

const space = (id, role, archived = false, members = []) => ({ id, name: `空间 ${id}`, key: id.toUpperCase(), role, archived, members, description: '' })
const snapshot = {
  workspace: {
    spaces: [space('a','member',false,[{id:'person'}]),space('b','member'),space('hidden',undefined),space('old','member',true)],
    members: [{id:'person',name:'张三'},{id:'other',name:'李四'}],
    documents: [{id:'doc',title:'报告',spaceId:'a'},{id:'private',title:'个人记录'},{id:'secret-doc',title:'隐私',spaceId:'hidden'}],
    project: { configs:[{spaceId:'a',statuses:[{id:'todo',group:'todo',name:'待开始'}]}],
      tasks:[{id:'t1',spaceId:'a',title:'检查结果',key:'A-1',description:'秘密关键字',status:'todo'},
        {id:'t2',spaceId:'b',title:'检查接口',key:'B-2',description:'',status:'todo'},
        {id:'deleted',spaceId:'a',title:'已删除',deletedAt:1},{id:'hidden-task',spaceId:'hidden',title:'不可访问'}],
      epics:[{id:'epic',spaceId:'b',additionalSpaceIds:['a','hidden'],name:'验收专项',description:'质量',status:'planned'}],
      savedViews:[{id:'view',spaceId:'a',name:'我的视图'}] },
  },
  conversations:[{id:'chat',title:'讨论',agent:{name:'助手'},sharing:{spaceId:'a'}},{id:'personal',title:'私人会话',sharing:{}},{id:'archived',title:'旧会话',sharing:{spaceId:'a',archived:true}}],
  agents:[{id:'agent',name:'测试助手',description:'测试',authorization:{spaceId:'a',archived:false}},{id:'hidden-agent',name:'隐藏',authorization:{spaceId:'hidden'}}],
}

test('indexes only navigable authorized snapshots and applies exact space scope', () => {
  const entries = buildGlobalSearchEntries(snapshot)
  assert.equal(entries.some(item => ['deleted','hidden-task','hidden-agent','secret-doc'].includes(item.id)),false)
  assert.deepEqual(entries.find(item=>item.id==='epic').scopeIds,['b','a'])
  assert.deepEqual(searchGlobalEntries(entries,'','a','people').flatMap(group=>group.entries.map(item=>item.id)),['person'])
  assert.equal(searchGlobalEntries(entries,'私人','a','conversations').length,0)
  assert.deepEqual(searchGlobalEntries(entries,'验收','a','epics')[0].entries.map(item=>item.id),['epic'])
  assert.deepEqual(searchGlobalEntries(entries,'秘密关键字',null,'tasks')[0].entries.map(item=>item.id),['t1'])
})

test('archived conversations are searchable by title or status within accessible spaces', () => {
  const fixture = structuredClone(snapshot)
  fixture.conversations.push({ id: 'hidden-archived', title: '旧会话（隐藏）', sharing: { spaceId: 'hidden', archived: true } })
  const entries = buildGlobalSearchEntries(fixture)
  assert.equal(entries.find(item => item.id === 'archived').badge, '已归档')
  assert.deepEqual(searchGlobalEntries(entries, '旧会话', 'a', 'conversations')[0].entries.map(item => item.id), ['archived'])
  assert.deepEqual(searchGlobalEntries(entries, '已归档', null, 'conversations')[0].entries.map(item => item.id), ['archived'])
  assert.deepEqual(searchGlobalEntries(entries, '旧会话', 'b', 'conversations'), [])
})

test('ranking and limits retain source data and report true group totals', () => {
  const entries = [{id:'one',kind:'tasks',title:'其他',detail:'检查'}, {id:'two',kind:'tasks',title:'检查事项'}, {id:'three',kind:'tasks',title:'检查'}, {id:'four',kind:'tasks',title:'任务',code:'A-1'}]
  const result = searchGlobalEntries(entries,'检查',null,'all',2)
  assert.equal(result[0].total,3); assert.deepEqual(result[0].entries.map(item=>item.id),['three','two'])
  assert.deepEqual(searchGlobalEntries(entries,'a-1',null,'tasks')[0].entries.map(item=>item.id),['four'])
  assert.deepEqual(entries.map(item=>item.id),['one','two','three','four'])
  assert.deepEqual(searchGlobalEntries(entries,'不存在'),[])
})

test('global task search displays the status language preference and still matches stored names', () => {
  const entries = buildGlobalSearchEntries(snapshot, 'zh-CN', 'en')
  assert.equal(entries.find(item => item.id === 't1').badge, 'To do')
  const matchingIds = query => searchGlobalEntries(entries, query, 'a', 'tasks')[0].entries.map(item => item.id)
  assert.deepEqual(matchingIds('to do'), ['t1'])
  assert.deepEqual(matchingIds('待开始'), ['t1'])
  assert.equal(buildGlobalSearchEntries(snapshot, 'en', 'zh-CN').find(item => item.id === 't1').badge, '待开始')
})

test('an authorized previous task key opens the same task with its current key', () => {
  const fixture = structuredClone(snapshot)
  fixture.workspace.project.tasks[0].previousKeys = ['PRIOR-1']
  fixture.workspace.project.tasks[3].previousKeys = ['PRIVATE-1']
  const entries = buildGlobalSearchEntries(fixture)
  const result = searchGlobalEntries(entries, 'prior-1', 'a', 'tasks')[0].entries
  assert.deepEqual(result.map(entry => [entry.id, entry.code]), [['t1', 'A-1']])
  assert.equal(searchGlobalEntries(entries, 'PRIOR-1', 'b', 'tasks').length, 0)
  assert.equal(searchGlobalEntries(entries, 'PRIVATE-1', null, 'tasks').length, 0)
})

test('empty query prioritizes navigation, selected types remain available and disabled modules stay hidden', () => {
  const fixture = structuredClone(snapshot)
  fixture.workspace.project.configs[0].epicsEnabled = false
  fixture.workspace.project.configs[0].viewsEnabled = false
  fixture.conversations[0].updatedAt = 2; fixture.conversations[1].updatedAt = 5
  const entries = buildGlobalSearchEntries(fixture)
  assert.equal(entries.find(item => item.id === 't2').badge, '待开始')
  assert.equal(entries.find(item => item.id === 'epic').badge, '计划中')
  assert.deepEqual(entries.find(item => item.id === 'epic').scopeIds, ['b'])
  assert.equal(entries.some(item => item.id === 'view'), false)
  entries.push({id:'new',kind:'commands',title:'新建任务'})
  assert.deepEqual(searchGlobalEntries(entries,'').map(group=>group.kind),['people','commands','spaces','agents','conversations'])
  assert.deepEqual(searchGlobalEntries(entries,'',null,'conversations')[0].entries.map(item=>item.id),['personal','chat'])
  assert.equal(searchGlobalEntries(entries,'',null,'tasks')[0].kind,'tasks')
  const all = ['tasks','conversations','epics','views','spaces','agents','people','documents','commands'].map((kind,index)=>({id:String(index),kind,title:'目标'}))
  assert.deepEqual(searchGlobalEntries(all,'目标').map(group=>group.kind),all.map(item=>item.kind))
})
