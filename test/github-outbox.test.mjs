import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runGitHubWork } from '../out/team-server/team/github-outbox.js'
const issue = { number: 7, title: 'title', body: '', state: 'open', updatedAt: 1 }
const work = { kind: 'export', teamId: 'team', repository: 'org/repo', title: 'title', body: 'body', state: 'closed', includePublic: false, marker: '<!-- unique -->' }
function mock(overrides = {}) {
  const calls = []
  const provider = {
    check: async (...args) => { calls.push(['check', ...args]); return { private: true } },
    issues: async (...args) => { calls.push(['issues', ...args]); return { items: [], hasNext: false } },
    createIssue: async (...args) => { calls.push(['create', ...args]); return issue },
    updateIssue: async (...args) => { calls.push(['update', ...args]); return { ...issue, state: 'closed' } },
    ensureBacklink: async (...args) => { calls.push(['backlink', ...args]) },
    ...overrides,
  }
  return { provider, calls }
}
test('creates private issue with marker then closes it', async () => {
  const { provider, calls } = mock()
  assert.equal((await runGitHubWork(provider, work)).issue.state, 'closed')
  assert.deepEqual(calls.map(call => call[0]), ['check', 'create', 'update'])
  assert.equal(calls[1][3].body, 'body\n\n<!-- unique -->')
})
test('recovers existing marked issue without creating a duplicate', async () => {
  const { provider, calls } = mock({ issues: async () => ({ items: [{ ...issue, body: 'other <!-- foreign -->\n<!-- unique -->' }], hasNext: false }) })
  await runGitHubWork(provider, { ...work, recoverySince: 1000 })
  assert.deepEqual(calls.map(call => call[0]), ['check', 'update'])
  assert.equal(calls[1][3], 7)
})
test('denies public or unavailable visibility before writes', async () => {
  const publicProvider = mock({ check: async () => ({ private: false }) })
  assert.deepEqual(await runGitHubWork(publicProvider.provider, work), { kind: 'export' })
  assert.equal(publicProvider.calls.length, 0)
  const unavailable = mock({ check: async () => { throw new Error('offline') } })
  await assert.rejects(runGitHubWork(unavailable.provider, { kind: 'backlink', teamId: 'team', repository: 'org/repo', number: 1, body: 'x', marker: 'x', private: true, public: true }), /offline/)
  assert.equal(unavailable.calls.length, 0)
})
test('fails closed when recovery exceeds its bound', async () => {
  const { provider, calls } = mock({ issues: async () => ({ items: [], hasNext: true }) })
  await assert.rejects(runGitHubWork(provider, { ...work, recoverySince: 1000 }), /page limit/)
  assert.deepEqual(calls.map(call => call[0]), ['check'])
})

test('known issue updates only requested fields and never injects marker', async () => {
  const { provider, calls } = mock()
  await runGitHubWork(provider, { ...work, number: 7, fields: { state: true } })
  assert.deepEqual(calls[1][4], { state: 'closed' })
  await runGitHubWork(provider, { ...work, number: 7, fields: { body: true } })
  assert.deepEqual(calls[3][4], { body: 'body' })
})

test('reconciles managed assignee while preserving external assignees and skips unchanged writes', async () => {
  const actor = { id: 10, accessToken: 'user-token' }, previous = { id: 1, login: 'old' }, desired = { id: 2, login: 'new' }, external = { id: 3, login: 'other' }
  const current = { ...issue, assignees: [previous, external] }
  const { provider, calls } = mock({ getIssue: async () => current, updateIssue: async (...args) => { calls.push(['update', ...args]); return { ...issue, assignees: [external, desired] } } })
  await runGitHubWork(provider, { ...work, number: 7, fields: { assignee: true }, assignee: { previous, desired }, actor })
  assert.deepEqual(calls[1][4], { assignees: ['other', 'new'] })
  assert.deepEqual(calls[1][5], actor)
  const unchanged = mock({ getIssue: async () => ({ ...issue, assignees: [external, desired] }) })
  const result = await runGitHubWork(unchanged.provider, { ...work, number: 7, fields: { assignee: true }, assignee: { previous, desired } })
  assert.deepEqual(result.issue.assignees, [external, desired])
  assert.deepEqual(unchanged.calls.map(call => call[0]), ['check'])
  const invalid = mock({ getIssue: async () => issue })
  await assert.rejects(runGitHubWork(invalid.provider, { ...work, number: 7, fields: { assignee: true }, assignee: { desired } }), /assignee list/)
})
test('passes actor and desired assignee on create and detects ignored assignment', async () => {
  const actor = { id: 10, accessToken: 'token' }, desired = { id: 2, login: 'new' }
  const { provider, calls } = mock({ createIssue: async (...args) => { calls.push(['create', ...args]); return { ...issue, assignees: [] } } })
  await assert.rejects(runGitHubWork(provider, { ...work, actor, assignee: { desired } }), /did not assign/)
  assert.deepEqual(calls[1][3].assignees, ['new'])
  assert.deepEqual(calls[1][4], actor)
  const recovered = mock({ issues: async () => ({ items: [{ ...issue, body: work.marker }], hasNext: false }), getIssue: async () => ({ ...issue, assignees: [] }), updateIssue: async (...args) => { calls.push(['recovered', ...args]); return { ...issue, assignees: [desired] } } })
  await runGitHubWork(recovered.provider, { ...work, recoverySince: 1000, actor, assignee: { desired } })
  assert.deepEqual(calls.at(-1)[4], { title: work.title, body: `body\n\n${work.marker}`, state: 'closed', assignees: ['new'] })
  assert.deepEqual(calls.at(-1)[5], actor)
})

test('multi-assignee updates target only managed users and retain independent remote assignees', async () => {
  const first = { id: 1, login: 'first' }, second = { id: 2, login: 'second' }, third = { id: 3, login: 'third' }, other = { id: 4, login: 'other' }
  const { provider, calls } = mock({ getIssue: async () => ({ ...issue, assignees: [first, other] }),
    updateIssue: async (...args) => { calls.push(['update', ...args]); return { ...issue, assignees: [other, second, third] } } })
  const exported = await runGitHubWork(provider, { ...work, number: 7, fields: { assignee: true }, assignee: { previous: [first], desired: [second, third] } })
  assert.deepEqual(calls.at(-1)[4], { assignees: ['other', 'second', 'third'] })
  assert.deepEqual(exported.issue.assignees, [other, second, third])
})
test('comment requires actor and permitted live visibility', async () => {
  const actor = { id: 10, accessToken: 'token' }, comment = { kind: 'comment', teamId: 'team', repository: 'org/repo', number: 7, body: 'body <!-- id -->', marker: '<!-- id -->', includePublic: false }
  const { provider, calls } = mock({ ensureUserComment: async (...args) => { calls.push(['comment', ...args]) } })
  await assert.rejects(runGitHubWork(provider, comment), /Connect your GitHub/)
  assert.deepEqual(await runGitHubWork(provider, { ...comment, actor }), { kind: 'comment', posted: true })
  assert.deepEqual(calls.at(-1).slice(1), ['team', 'org/repo', 7, { body: comment.body, marker: comment.marker }, actor])
  const publicProvider = mock({ check: async () => ({ private: false }) })
  assert.deepEqual(await runGitHubWork(publicProvider.provider, { ...comment, actor }), { kind: 'comment', posted: false })
})

test('scoped assignee operations preserve concurrent users and attributed create', async () => {
  const actor = { id: 10, accessToken: 'token' }, old = { id: 1, login: 'old' }, desired = { id: 2, login: 'new' }, external = { id: 3, login: 'external' }, concurrent = { id: 4, login: 'concurrent' }
  const calls = []
  const { provider } = mock({
    getIssue: async () => ({ ...issue, assignees: [old, external] }),
    addAssignee: async (...args) => { calls.push(['add', ...args]); return { ...issue, assignees: [old, external, concurrent, desired] } },
    removeAssignee: async (...args) => { calls.push(['remove', ...args]); return { ...issue, assignees: [external, concurrent, desired] } },
    createIssue: async (...args) => { calls.push(['create', ...args]); return { ...issue, assignees: [] } },
  })
  const result = await runGitHubWork(provider, { ...work, number: 7, fields: { assignee: true }, assignee: { previous: old, desired } })
  assert.deepEqual(result.issue.assignees, [external, concurrent, desired])
  assert.deepEqual(calls.map(c => [c[0], c[4]]), [['add', 'new'], ['remove', 'old']])
  calls.length = 0
  await runGitHubWork(provider, { ...work, state: 'open', actor, assignee: { desired } })
  assert.deepEqual(calls[0][3], { title: work.title, body: `body\n\n${work.marker}` })
  assert.deepEqual(calls[0][4], actor)
  assert.equal(calls[1][0], 'add')
})
