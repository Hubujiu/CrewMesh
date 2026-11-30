import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHmac } from 'node:crypto'
import { handleGitHubTaskWebhook } from '../out/team-server/team/github-task-webhook.js'

test('GitHub webhook authenticates raw deliveries and normalizes events', async () => {
  const id = 'a'.repeat(32), secret = 'test secret', events = [], pings = []
  const store = { githubTaskWebhookSecret: key => key === id ? secret : undefined, ingestGitHubTaskWebhook: (key, event) => { events.push(event); return { linked: 1 } }, recordGitHubTaskWebhookPing: key => pings.push(key) }
  const server = createServer((req, res) => void handleGitHubTaskWebhook(req, res, store, req.url))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}/api/webhooks/github/${id}`
  const send = (raw, event, signature = createHmac('sha256', secret).update(raw).digest('hex'), url = base) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-hub-signature-256': `sha256=${signature}` }, body: raw })
  try {
    const pr = JSON.stringify({ repository: { full_name: 'owner/repo' }, action: 'closed', pull_request: { number: 12, title: 'Task ABC-2', body: 'description', state: 'closed', draft: false, merged: true, head: { ref: 'ABC-2-branch' }, updated_at: '2026-01-01T00:00:00Z' } })
    const rejected = await send(pr, 'pull_request', '0'.repeat(64))
    assert.equal(rejected.status, 401)
    assert.equal(rejected.headers.get('content-type'), 'application/json; charset=utf-8')
    assert.equal(rejected.headers.get('cache-control'), 'no-store')
    assert.equal(rejected.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(events.length, 0)
    assert.equal((await send(pr, 'pull_request')).status, 200)
    assert.deepEqual(events[0], { repository: 'owner/repo', kind: 'pull_request', action: 'merged', items: [{ id: '12', url: 'https://github.com/owner/repo/pull/12', title: 'Task ABC-2', text: 'Task ABC-2\ndescription\nABC-2-branch', state: 'merged', observedAt: Date.parse('2026-01-01T00:00:00Z') }] })
    const sha = 'a'.repeat(40)
    const push = JSON.stringify({ repository: { full_name: 'owner/repo' }, commits: [{ id: sha, message: 'ABC-3\nbody' }] })
    assert.equal((await send(push, 'push')).status, 200)
    assert.equal(events[1].items[0].url, `https://github.com/owner/repo/commit/${sha}`)
    assert.equal((await send('{}', 'ping')).status, 200)
    assert.deepEqual(pings, [id])
    assert.equal((await send('{}', 'issues')).status, 200)
    const issue = { repository: { full_name: 'Owner/Repo', private: true }, action: 'opened', issue: { number: 42, title: 'A task', body: null, state: 'open', updated_at: '2026-01-02T03:04:05Z' } }
    assert.equal((await send(JSON.stringify(issue), 'issues')).status, 200)
    assert.deepEqual(events[2], { kind: 'issue', repository: 'owner/repo', private: true, action: 'opened', issue: { number: 42, title: 'A task', body: '', state: 'open', updatedAt: Date.parse(issue.issue.updated_at) } })
    for (const action of ['reopened', 'closed', 'edited']) {
      const body = { ...issue, action, issue: { ...issue.issue, body: 'Details', state: action === 'closed' ? 'closed' : 'open' } }
      assert.equal((await send(JSON.stringify(body), 'issues')).status, 200)
      assert.equal(events.at(-1).action, action)
      assert.equal(events.at(-1).issue.body, 'Details')
    }
    for (const action of ['assigned', 'unassigned']) {
      const body = { ...issue, action, issue: { ...issue.issue, assignees: [{ id: 7, login: 'Alice', extra: true }] } }
      assert.equal((await send(JSON.stringify(body), 'issues')).status, 200)
      assert.deepEqual(events.at(-1).issue.assignees, [{ id: 7, login: 'Alice' }])
    }
    assert.equal((await send(JSON.stringify({ ...issue, issue: { ...issue.issue, assignees: [{ id: 0, login: 'Alice' }] } }), 'issues')).status, 400)
    const count = events.length
    assert.equal((await send(JSON.stringify({ ...issue, action: 'labeled' }), 'issues')).status, 200)
    assert.equal((await send(JSON.stringify({ ...issue, issue: { ...issue.issue, pull_request: {} } }), 'issues')).status, 200)
    assert.equal((await send(JSON.stringify({ ...issue, issue: { ...issue.issue, updated_at: null } }), 'issues')).status, 400)
    assert.equal((await send(JSON.stringify({ ...issue, issue: { ...issue.issue, number: 0 } }), 'issues')).status, 400)
    assert.equal(events.length, count)
    const privatePush = { ...JSON.parse(push), repository: { full_name: 'owner/repo', private: false } }
    assert.equal((await send(JSON.stringify(privatePush), 'push')).status, 200)
    assert.equal(events.at(-1).private, false)
    const privatePr = { ...JSON.parse(pr), repository: { full_name: 'owner/repo', private: true } }
    assert.equal((await send(JSON.stringify(privatePr), 'pull_request')).status, 200)
    assert.equal(events.at(-1).private, true)
    assert.equal((await send('{', 'push')).status, 400)
    assert.equal((await send('{}', 'push')).status, 400)
    assert.equal((await send('{}', 'ping', undefined, `${base}x`)).status, 404)
    assert.equal((await send(' '.repeat(5 * 1024 * 1024 + 1), 'ping')).status, 413)
    assert.equal(events.length, count + 2)
  } finally { await new Promise(resolve => server.close(resolve)) }
})
