import assert from 'node:assert/strict'
import test from 'node:test'
import { parseSlackTaskRequest } from '../out/team-server/team/slack-task-commands.js'

const form = text => new URLSearchParams({ token: 'legacy-secret', team_id: 'T12345', team_domain: 'private-name', channel_id: 'C12345',
  user_id: 'U12345', user_name: 'private-user', command: '/crewmesh', text, api_app_id: 'A12345', trigger_id: '123.456.abcdef',
  response_url: 'https://hooks.slack.com/private-secret' }).toString()
const parse = body => parseSlackTaskRequest(Buffer.from(body), 'A12345')

test('parses human slash commands without exposing envelope secrets', () => {
  for (const [text, action] of [
    ['', { kind: 'help' }], ['help', { kind: 'help' }], ['list dev 搜索 设计', { kind: 'list', spaceKey: 'DEV', query: '搜索 设计' }],
    ['list DEV', { kind: 'list', spaceKey: 'DEV' }], ['show dev-42', { kind: 'show', taskKey: 'DEV-42' }],
    ['new DEV 实现 中文 标题', { kind: 'create', spaceKey: 'DEV', title: '实现 中文 标题' }],
    ['title DEV-42 修改 标题', { kind: 'rename', taskKey: 'DEV-42', title: '修改 标题' }],
    ['status DEV-42', { kind: 'status', taskKey: 'DEV-42' }], ['status DEV-42 进行中', { kind: 'status', taskKey: 'DEV-42', status: '进行中' }],
  ]) {
    const result = parse(form(text))
    assert.deepEqual(result, { workspaceId: 'T12345', userId: 'U12345', triggerId: '123.456.abcdef', action })
    assert.doesNotMatch(JSON.stringify(result), /private|secret|hooks/)
  }
  const noText = new URLSearchParams(form(''))
  noText.delete('text')
  assert.deepEqual(parse(noText.toString()).action, { kind: 'help' })
})

test('rejects invalid envelopes, duplicate relevant fields and malformed encodings', () => {
  const base = form('help')
  for (const body of [base + '&text=show', base + '&team_id=T99999', base.replace('api_app_id=A12345', 'api_app_id=A99999'),
    base.replace('command=%2Fcrewmesh', 'command=%2Fother'), base.replace('trigger_id=123.456.abcdef', 'trigger_id=bad'), base + '&unused=%XX']) {
    assert.equal(parse(body), undefined)
  }
  assert.equal(parseSlackTaskRequest(Buffer.from([0xff]), 'A12345'), undefined)
  assert.equal(parse('x'.repeat(16385)), undefined)
  for (const text of ['new D title', 'new DEV', 'show DEV-0', 'show DEV-1 extra', 'unknown X', `new DEV ${'x'.repeat(201)}`]) {
    assert.equal(parse(form(text)).action.kind, 'invalid')
  }
})
