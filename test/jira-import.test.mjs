import { test } from 'node:test'
import assert from 'node:assert/strict'
import { previewJira } from '../src/main/jira-import.ts'
const config = { site: 'https://acme.atlassian.net', email: 'user@example.com', token: 'token' }
const issue = { key: 'PROJ-12', fields: { summary: 'Issue', description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Details' }] }] }, status: { statusCategory: { key: 'indeterminate' } }, priority: { name: 'High' } } }
const json = value => new Response(JSON.stringify(value))

test('reads Jira search with basic authentication and maps issue keys', async () => {
  const result = await previewJira(config, 'proj', 'cursor', async (url, init) => {
    const parsed = new URL(url)
    assert.equal(parsed.origin, config.site); assert.equal(parsed.pathname, '/rest/api/3/search/jql')
    assert.equal(parsed.searchParams.get('jql'), 'project = PROJ ORDER BY updated DESC'); assert.equal(parsed.searchParams.get('nextPageToken'), 'cursor')
    assert.equal(init.method, 'GET'); assert.equal(init.redirect, 'error'); assert.equal(init.headers.Authorization, `Basic ${Buffer.from('user@example.com:token').toString('base64')}`)
    return json({ issues: [issue], nextPageToken: 'next' })
  })
  assert.deepEqual(result, { items: [{ title: 'Issue', description: 'Details', status: 'doing', priority: 'high', external: { provider: 'jira', id: 'PROJ-12', url: 'https://acme.atlassian.net/browse/PROJ-12' } }], errors: [], nextCursor: 'next' })
})

test('rejects unsafe sites, input, API errors and malformed responses', async () => {
  await assert.rejects(previewJira({ ...config, site: 'https://evil.atlassian.net.example.com' }, 'P', null), /站点/)
  await assert.rejects(previewJira(config, 'P OR x=1', null), /项目/)
  await assert.rejects(previewJira(config, 'P', null, async () => new Response('', { status: 403 })), /403/)
  await assert.rejects(previewJira(config, 'P', 'same', async () => json({ issues: [], nextPageToken: 'same' })), /格式/)
  const result = await previewJira(config, 'P', null, async () => json({ issues: [{ ...issue, fields: { ...issue.fields, description: { type: 'doc', content: 'bad' } } }] }))
  assert.equal(result.errors.length, 1)
})

test('aborts timed-out requests', async () => {
  const original = globalThis.setTimeout; globalThis.setTimeout = callback => original(callback, 1)
  try { await assert.rejects(previewJira(config, 'P', null, async (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))), /超时/) }
  finally { globalThis.setTimeout = original }
})
