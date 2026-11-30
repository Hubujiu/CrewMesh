import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { Assistant } = await vite.ssrLoadModule('/src/main/assistant.ts')
const { History } = await vite.ssrLoadModule('/src/main/history.ts')
const { SkillLibrary } = await vite.ssrLoadModule('/src/main/ecosystem.ts')
const { TeamStore } = await vite.ssrLoadModule('/test/fixtures/source-team-store.mjs')

async function fixture(t, transport) {
  const dir = await mkdtemp(join(tmpdir(), 'crewmesh-linear-connection-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'history.json'), store = new TeamStore(join(dir, 'team.json'), '本机'), owner = await store.registerFixtureOwner()
  const org = store.snapshot(owner.token, null).organizationId, state = { account: owner.account, org }
  const encrypt = bytes => Buffer.from(bytes).reverse()
  const encryption = { isEncryptionAvailable: () => true, encryptString: value => encrypt(Buffer.from(value)), decryptString: value => encrypt(value).toString() }
  function start(overrideEncryption = encryption) {
    const history = new History(file)
    const workspace = { get view() { return { ...store.snapshot(owner.token, org), account: state.account, organizationId: state.org } },
      get context() { return `${state.account.id}:${state.org}` }, get account() { return { current: state.account, remembered: [] } },
      async command(input) { return store.command(owner.token, org, input) }, async refresh() { return false } }
    return { assistant: new Assistant(history, workspace, join(dir, 'runtime'), new SkillLibrary(join(dir, 'skills')), () => {}, transport, overrideEncryption), history }
  }
  return { file, store, owner, org, state, start }
}

test('Linear verifies, encrypts and scopes credentials with environment fallback', async t => {
  const requests = []
  const transport = async (url, init) => {
    requests.push({ url, init })
    return Response.json({ data: { projects: { nodes: [], pageInfo: { hasNextPage: false } } } })
  }
  const f = await fixture(t, transport), { assistant } = f.start()
  const { accountCredentialVariable, loadConnectorCredentials } = await vite.ssrLoadModule('/src/main/ecosystem.ts')
  process.env[accountCredentialVariable('CREWMESH_LINEAR_API_KEY', f.owner.account.id)] = 'environment-fixture-token'
  loadConnectorCredentials()
  assert.equal(assistant.snapshot().linearConnection.source, 'environment')
  assert.equal((await assistant.setLinearConnection('saved-fixture-secret')).source, 'saved')
  assert.equal(requests[0].init.headers.Authorization, 'saved-fixture-secret')
  assert.equal(requests[0].init.redirect, 'error')
  assert.ok(!JSON.stringify(assistant.snapshot()).includes('saved-fixture-secret'))
  assert.ok(!(await readFile(f.file, 'utf8')).includes('saved-fixture-secret'))
  assert.equal(f.start().assistant.snapshot().linearConnection.source, 'saved')
  await assistant.linearProjects(null)
  assert.equal(requests.at(-1).init.headers.Authorization, 'saved-fixture-secret')
  f.state.account = { ...f.owner.account, id: 'other-account' }
  assert.equal(f.start().assistant.snapshot().linearConnection.source, 'none')
  f.state.account = f.owner.account
  assert.equal((await assistant.setLinearConnection(null)).source, 'environment')
  await assistant.linearProjects(null)
  assert.equal(requests.at(-1).init.headers.Authorization, 'environment-fixture-token')
})

test('failed and competing bindings retain valid token and stale requests cannot cross context', async t => {
  let slow, pendingProjects
  const transport = async (_url, init) => {
    const token = init.headers.Authorization
    if (token === 'bad-fixture') return new Response('secret', { status: 401 })
    if (token === 'slow-fixture') return new Promise(resolve => { slow = resolve })
    if (token === 'pending-fixture' && pendingProjects === false) return new Promise(resolve => { pendingProjects = resolve })
    return Response.json({ data: { projects: { nodes: [], pageInfo: { hasNextPage: false } } } })
  }
  const f = await fixture(t, transport), { assistant, history } = f.start()
  await assistant.setLinearConnection('valid-fixture')
  await assert.rejects(assistant.setLinearConnection('bad-fixture'), error => !String(error).includes('bad-fixture'))
  assert.equal(assistant.snapshot().linearConnection.source, 'saved')
  const noEncryption = f.start({ isEncryptionAvailable: () => false })
  await assert.rejects(noEncryption.assistant.setLinearConnection('not-saved'))
  const save = history.save.bind(history); history.save = () => { throw new Error('disk failure') }
  await assert.rejects(assistant.setLinearConnection(null))
  assert.equal(assistant.snapshot().linearConnection.source, 'saved'); history.save = save
  const binding = assistant.setLinearConnection('slow-fixture')
  while (!slow) await new Promise(resolve => setImmediate(resolve))
  f.state.account = { ...f.owner.account, id: 'other-account' }
  slow(Response.json({ data: { projects: { nodes: [], pageInfo: { hasNextPage: false } } } }))
  await assert.rejects(binding)
  f.state.account = f.owner.account
  slow = undefined
  const older = assistant.setLinearConnection('slow-fixture')
  while (!slow) await new Promise(resolve => setImmediate(resolve))
  await assistant.setLinearConnection('new-fixture')
  slow(Response.json({ data: { projects: { nodes: [], pageInfo: { hasNextPage: false } } } }))
  await assert.rejects(older, /较新的操作/)
  await assistant.setLinearConnection('pending-fixture'); pendingProjects = false
  const list = assistant.linearProjects(null)
  while (!pendingProjects) await new Promise(resolve => setImmediate(resolve))
  await assistant.setLinearConnection('new-fixture')
  pendingProjects(Response.json({ data: { projects: { nodes: [], pageInfo: { hasNextPage: false } } } }))
  await assert.rejects(list, /已变更/)
})
