import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildTaskDraftPrompt, parseTaskDraftReply } from '../out/team-server/shared/task-draft.js'

test('task drafts accept JSON and fenced JSON and never expose model-provided attributes', () => {
  assert.deepEqual(parseTaskDraftReply('{"title":" Task ","description":" Details ","status":"done","assignee":{"kind":"agent","id":"x"}}'), { title: 'Task', description: 'Details' })
  assert.deepEqual(parseTaskDraftReply('  ```JSON\r\n{"title":"标题","description":"一\\n二"}\r\n```  '), { title: '标题', description: '一\n二' })
  assert.deepEqual(parseTaskDraftReply('{"title":"Task","description":""}'), { title: 'Task', description: '' })
})

test('invalid or overlong model responses are rejected for manual review', () => {
  for (const value of ['hello', '```json\n{}\n``` extra', '[]', 'null', '{"title":"","description":"x"}', '{"title":1,"description":"x"}', '{"title":"x"}', '{"title":"x","description":null}', JSON.stringify({ title: 'x\0', description: 'd' }), JSON.stringify({ title: 'x'.repeat(201), description: '' }), JSON.stringify({ title: 'x', description: 'd'.repeat(24001) }), 'x'.repeat(300001)]) assert.equal(parseTaskDraftReply(value), undefined)
  assert.ok(parseTaskDraftReply(JSON.stringify({ title: 'x'.repeat(200), description: 'd'.repeat(24000) })))
})

test('prompt contains user data and constrains output to suggestions', () => {
  const prompt = buildTaskDraftPrompt('需要修复 X', { title: '初稿', description: '背景' })
  assert.match(prompt, /不要输出状态、处理人、标签/)
  assert.match(prompt, /不要|不执行/)
  assert.ok(prompt.includes(JSON.stringify({ requirement: '需要修复 X', initial: { title: '初稿', description: '背景' } })))
})
