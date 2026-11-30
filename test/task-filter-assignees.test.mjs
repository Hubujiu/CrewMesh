import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'
import { assigneeFacetContains, replaceAssigneeFacet } from '../src/renderer/src/task-filter-assignees.ts'

const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { matchesTask, matchesTaskChoice } = await vite.ssrLoadModule('/src/renderer/src/project-ui.ts')

test('member, agent and crew facets isolate options while preserving other legacy choices', () => {
  const ids = ['mine','none','member:m','agent:a','crew:c','legacy-unavailable']
  assert.deepEqual(ids.filter(id => assigneeFacetContains('assignee',id)), ['mine','none','member:m','legacy-unavailable'])
  assert.deepEqual(ids.filter(id => assigneeFacetContains('agent',id)), ['agent:a'])
  assert.deepEqual(ids.filter(id => assigneeFacetContains('crew',id)), ['crew:c'])
  let filters = { assignee:'agent:a', choices:{ status:['doing'] } }
  filters = replaceAssigneeFacet(filters,'crew',['crew:c'])
  assert.deepEqual(filters.choices.assignee,['agent:a','crew:c'])
  assert.equal(filters.assignee,undefined)
  filters = replaceAssigneeFacet(filters,'assignee',['member:m'])
  assert.deepEqual(filters.choices.assignee,['agent:a','crew:c','member:m'])
  filters = replaceAssigneeFacet(filters,'agent',[])
  assert.deepEqual(filters.choices.assignee,['crew:c','member:m'])
  assert.deepEqual(filters.choices.status,['doing'])
})

test('typed selections keep OR within assignees and AND with status without exposing hidden assignments', () => {
  const filters = { choices:{assignee:['member:m','agent:a','crew:c'],status:['doing']} }
  const task = (status, assignees, hasHiddenAssignees) => ({status,assignees,hasHiddenAssignees,key:'T-1',title:'Task',description:''})
  for (const assignee of [{kind:'member',id:'m'},{kind:'agent',id:'a'},{kind:'crew',id:'c'}]) assert.equal(matchesTask(task('doing',[assignee]),filters),true)
  assert.equal(matchesTask(task('todo',[{kind:'agent',id:'a'}]),filters),false)
  assert.equal(matchesTask(task('doing',[{kind:'agent',id:'other'}]),filters),false)
  assert.equal(matchesTaskChoice(task('doing',[],true),'assignee','none'),false)
  assert.equal(matchesTaskChoice(task('doing',[]),'assignee','none'),true)
  assert.equal(matchesTaskChoice({status:'doing',assignee:{kind:'crew',id:'c'}},'assignee','crew:c'),true)
})
