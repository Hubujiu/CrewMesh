import { test } from 'node:test'
import assert from 'node:assert/strict'
import { linearProjects, previewLinear } from '../src/main/linear.ts'

const issue = { id: 'e2d469e2-aee9-4bd9-9ff0-231fbf286ffe', identifier: 'ENG-1', title: 'Example', description: 'Details', priority: 2, url: 'https://linear.app/acme/issue/ENG-1/example', state: { type: 'started' } }
const reply = (nodes, pageInfo = { hasNextPage: false, endCursor: null }) => new Response(JSON.stringify({ data: { issues: { nodes, pageInfo } } }))

test('Linear preview sends authenticated paginated read and maps stable identifiers', async () => {
  let options
  const result = await previewLinear('cursor', 'key', async (url, init) => { assert.equal(url, 'https://api.linear.app/graphql'); options = init; return reply([issue], { hasNextPage: true, endCursor: 'next' }) })
  assert.equal(options.headers.Authorization, 'key')
  assert.equal(JSON.parse(options.body).variables.after, 'cursor')
  assert.equal(result.nextCursor, 'next')
  assert.deepEqual(result.items[0], { title: 'Example', description: 'Details', status: 'doing', priority: 'high', external: { provider: 'linear', id: issue.id, url: issue.url } })
})

test('Linear preview rejects API errors, invalid pages and absent credentials', async () => {
  await assert.rejects(previewLinear(null, '', async () => reply([])), /CREWMESH_LINEAR_API_KEY/)
  await assert.rejects(previewLinear(null, 'key', async () => new Response('', { status: 429 })), /429/)
  await assert.rejects(previewLinear(null, 'key', async () => new Response(JSON.stringify({ errors: [{ message: 'bad' }] }))), /GraphQL/)
  await assert.rejects(previewLinear('same', 'key', async () => reply([], { hasNextPage: true, endCursor: 'same' })), /游标/)
  const invalid = await previewLinear(null, 'key', async () => reply([{ ...issue, url: 'https://evil.example/' }]))
  assert.equal(invalid.errors.length, 1)
  assert.equal(invalid.items.length, 0)
})

test('Linear preview aborts a timed-out request', async () => {
  const original = globalThis.setTimeout
  globalThis.setTimeout = (callback) => original(callback, 1)
  try {
    await assert.rejects(previewLinear(null, 'key', async (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))), /超时/)
  } finally { globalThis.setTimeout = original }
})


test('project discovery paginates and rejects malformed projects', async () => {
  const id = 'e2d469e2-aee9-4bd9-9ff0-231fbf286ffe'
  let body
  const result = await linearProjects(null, 'test-key', async (_url, init) => {
    body = JSON.parse(init.body)
    return new Response(JSON.stringify({ data: { projects: { nodes: [{ id, name: 'Example' }], pageInfo: { hasNextPage: true, endCursor: 'next' } } } }))
  })
  assert.match(body.query, /projects\(first: 100/)
  assert.deepEqual(result, { items: [{ id, name: 'Example' }], nextCursor: 'next' })
  await assert.rejects(linearProjects(null, 'test-key', async () => new Response(JSON.stringify({ data: { projects: { nodes: [{ id: '../bad', name: 'X' }], pageInfo: { hasNextPage: false } } } }))), /项目格式/)
})

test('project issue filter is validated before request and submitted as variables', async () => {
  const id = 'e2d469e2-aee9-4bd9-9ff0-231fbf286ffe'
  let body
  await previewLinear(null, 'test-key', async (_url, init) => { body = JSON.parse(init.body); return reply([]) }, id)
  assert.match(body.query, /\$filter: IssueFilter/)
  assert.deepEqual(body.variables.filter, { project: { id: { eq: id } } })
  let called = false
  await assert.rejects(previewLinear(null, 'test-key', async () => { called = true; return reply([]) }, '../bad'), /项目标识/)
  assert.equal(called, false)
})
