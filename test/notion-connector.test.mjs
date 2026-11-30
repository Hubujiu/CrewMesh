import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { notionReadOnlyBridge } from '../src/main/notion-bridge.ts'

test('Notion MCP bridge exposes only read tools and confines requests to official REST endpoints', async t => {
  const mock = `global.fetch=async (url,opts)=>new Response(JSON.stringify({results:[{url,method:opts.method,version:opts.headers['Notion-Version'],auth:opts.headers.Authorization,body:opts.body||null}]}),{status:200,headers:{'Content-Type':'application/json'}});`
  const child = spawn(process.execPath, ['-e', mock + notionReadOnlyBridge], { env: { ...process.env, CREWMESH_NOTION_BRIDGE_TOKEN: 'ntn_test_secret' }, stdio: ['pipe', 'pipe', 'pipe'] })
  t.after(() => child.kill())
  const responses = new Map(), lines = createInterface({ input: child.stdout })
  lines.on('line', line => { const message = JSON.parse(line); responses.get(message.id)?.(message); responses.delete(message.id) })
  let id = 0
  const call = (method, params = {}) => new Promise(resolve => { const next = ++id; responses.set(next, resolve); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: next, method, params }) + '\n') })
  assert.equal((await call('initialize')).result.serverInfo.name, 'crewmesh-notion-readonly')
  const tools = (await call('tools/list')).result.tools
  assert.deepEqual(tools.map(item => item.name), ['notion_search', 'notion_get_page', 'notion_get_block_children'])
  assert.ok(tools.every(item => item.annotations.readOnlyHint))
  const search = await call('tools/call', { name: 'notion_search', arguments: { query: 'plans' } })
  const sent = JSON.parse(search.result.content[0].text).results[0]
  assert.equal(sent.url, 'https://api.notion.com/v1/search'); assert.equal(sent.method, 'POST'); assert.equal(sent.version, '2025-09-03'); assert.equal(sent.auth, 'Bearer ntn_test_secret')
  assert.equal(JSON.parse(sent.body).query, 'plans')
  const page = await call('tools/call', { name: 'notion_get_page', arguments: { page_id: '01234567-89ab-cdef-0123-456789abcdef' } })
  assert.match(JSON.parse(page.result.content[0].text).results[0].url, /^https:\/\/api\.notion\.com\/v1\/pages\//)
  for (const [name, args] of [['notion_get_page', { page_id: '../../evil' }], ['notion_search', { query: 'x', method: 'PATCH' }], ['notion_create_page', {}]]) {
    const response = await call('tools/call', { name, arguments: args }); assert.equal(response.result.isError, true); assert.equal(JSON.stringify(response).includes('ntn_test_secret'), false)
  }
})
