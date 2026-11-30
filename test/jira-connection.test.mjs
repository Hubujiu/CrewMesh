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
  const dir = await mkdtemp(join(tmpdir(), 'crewmesh-jira-connection-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'history.json'), store = new TeamStore(join(dir, 'team.json'), '本机'), owner = await store.registerFixtureOwner()
  const org = store.snapshot(owner.token, null).organizationId, state = { account: owner.account, org }
  const encrypt = bytes => Buffer.from(bytes).reverse()
  const encryption = { isEncryptionAvailable: () => true, encryptString: value => encrypt(Buffer.from(value)), decryptString: value => encrypt(value).toString() }
  function start(overrideEncryption = encryption) {
    const history = new History(file)
    const workspace = { get view() {
      const view = store.snapshot(owner.token, org)
      return { ...view, account: state.account, organizationId: state.org, supportsJiraImportAssignee: state.legacyTeam ? undefined : view.supportsJiraImportAssignee }
    },
      get context() { return `${state.account.id}:${state.org}` }, get account() { return { current: state.account, remembered: [] } },
      async command(input) { return store.command(owner.token, org, input) }, async refresh() { return false } }
    return { assistant: new Assistant(history, workspace, join(dir, 'runtime'), new SkillLibrary(join(dir, 'skills')), () => {}, transport, overrideEncryption), history }
  }
  return { file, store, owner, org, state, start }
}

test('Jira identity is verified, token encrypted and scoped; remove returns to configured environment', async t => {
  const requests = [], token = 'fixture-secret-token'
  const transport = async (url, init) => {
    requests.push({ url, init })
    return Response.json(url.includes('/myself') ? { accountId: 'fixture-account', displayName: 'Jira Member', active: true } : { issues: [] })
  }
  const f = await fixture(t, transport), { assistant } = f.start()
  const connection = await assistant.setJiraConnection({ site: 'acme.atlassian.net', email: 'member@example.test', token })
  assert.equal(connection.source, 'saved'); assert.equal(connection.site, 'https://acme.atlassian.net')
  assert.equal(connection.identity.displayName, 'Jira Member')
  assert.ok(Number.isFinite(connection.identity.verifiedAt))
  assert.ok(!JSON.stringify(connection).includes('fixture-account'))
  assert.equal(new URL(requests[0].url).pathname, '/rest/api/3/myself')
  assert.equal(requests[0].init.redirect, 'error')
  assert.equal(requests[0].init.headers.Authorization, `Basic ${Buffer.from(`member@example.test:${token}`).toString('base64')}`)
  assert.ok(!JSON.stringify(assistant.snapshot()).includes(token))
  assert.ok(!(await readFile(f.file, 'utf8')).includes(token))
  assert.equal(f.start().assistant.snapshot().jiraConnection.source, 'saved')
  await f.start().assistant.previewJira('PROJ', null)
  assert.equal(new URL(requests.at(-1).url).pathname, '/rest/api/3/search/jql')
  f.state.org = 'other-org'; assert.equal(f.start().assistant.snapshot().jiraConnection.source, 'none')
  f.state.org = f.org; f.state.account = { ...f.owner.account, id: 'other-account' }
  assert.equal(f.start().assistant.snapshot().jiraConnection.source, 'none')
  f.state.account = f.owner.account
  const { accountCredentialVariable, loadConnectorCredentials } = await vite.ssrLoadModule('/src/main/ecosystem.ts')
  process.env[accountCredentialVariable('CREWMESH_JIRA_SITE', f.owner.account.id)] = 'https://environment.atlassian.net'
  process.env[accountCredentialVariable('CREWMESH_JIRA_EMAIL', f.owner.account.id)] = 'env@example.test'
  process.env[accountCredentialVariable('CREWMESH_JIRA_API_TOKEN', f.owner.account.id)] = 'environment-fixture-token'
  loadConnectorCredentials()
  assert.equal(assistant.snapshot().jiraConnection.source, 'saved')
  const removed = await assistant.setJiraConnection(null)
  assert.equal(removed.source, 'environment'); assert.equal(removed.site, 'https://environment.atlassian.net')
  assert.equal(f.start().assistant.snapshot().jiraConnection.source, 'environment')
})

test('a previous saved Jira credential can verify identity and preserve only its own assignee after restart', async t => {
  const requests = []
  let invalid = false
  const transport = async url => {
    const parsed = new URL(url)
    requests.push(parsed)
    if (parsed.pathname.endsWith('/myself')) {
      if (invalid) return new Response('', { status: 401 })
      return Response.json({ accountId: 'jira:fixture-owner', displayName: 'Jira Owner', active: true })
    }
    return Response.json({ issues: [
      { key: 'PROJ-1', fields: { summary: 'My task', assignee: { accountId: 'jira:fixture-owner' } } },
      { key: 'PROJ-2', fields: { summary: 'Another task', assignee: { accountId: 'jira:other-owner', displayName: 'Jira Owner' } } },
      { key: 'PROJ-3', fields: { summary: 'Unassigned', assignee: null } },
    ] })
  }
  const f = await fixture(t, transport)
  const { assistant, history } = f.start()
  await assistant.setJiraConnection({ site: 'acme.atlassian.net', email: 'member@example.test', token: 'fixture-token' })
  delete Object.values(history.data.jiraConnections)[0].identity
  history.save()
  const legacy = f.start().assistant
  assert.equal(legacy.snapshot().jiraConnection.identity, undefined)
  const plainPreview = await legacy.previewJira('PROJ', null)
  assert.ok(!requests.at(-1).searchParams.get('fields').includes('assignee'))
  assert.deepEqual(plainPreview.items.map(item => item.assignedToImporter), [undefined, undefined, undefined])
  invalid = true
  await assert.rejects(legacy.verifyJiraConnection(), /401/)
  assert.equal(legacy.snapshot().jiraConnection.source, 'saved')
  assert.equal(legacy.snapshot().jiraConnection.identity, undefined)
  invalid = false
  assert.equal((await legacy.verifyJiraConnection()).identity.displayName, 'Jira Owner')
  const restored = f.start().assistant
  const matched = await restored.previewJira('PROJ', null)
  assert.ok(requests.at(-1).searchParams.get('fields').includes('assignee'))
  assert.deepEqual(matched.items.map(item => item.assignedToImporter), [true, undefined, undefined])
  assert.ok(!JSON.stringify(matched).includes('jira:'))
  f.state.legacyTeam = true
  assert.deepEqual((await restored.previewJira('PROJ', null)).items.map(item => item.assignedToImporter), [undefined, undefined, undefined])
  assert.ok(!requests.at(-1).searchParams.get('fields').includes('assignee'))
})

test('Jira failed authentication, encryption failure, save failure and competing binds do not leak or replace a valid connection', async t => {
  let resolveSlow
  const transport = async (url, init) => {
    const auth = Buffer.from(init.headers.Authorization.slice(6), 'base64').toString()
    if (auth.endsWith(':slow-fixture')) return new Promise(resolve => { resolveSlow = resolve })
    if (auth.endsWith(':bad-fixture')) return new Response('bad-fixture', { status: 401 })
    if (auth.endsWith(':anonymous-fixture')) return Response.json({ accountId: 'anonymous', active: true })
    return Response.json({ accountId: 'fixture', active: true })
  }
  const f = await fixture(t, transport), { assistant, history } = f.start()
  const input = token => ({ site: 'test.atlassian.net', email: 'user@example.test', token })
  await assistant.setJiraConnection(input('valid-fixture'))
  await assert.rejects(assistant.setJiraConnection(input('bad-fixture')), error => !String(error).includes('bad-fixture'))
  assert.equal(assistant.snapshot().jiraConnection.source, 'saved')
  await assert.rejects(assistant.setJiraConnection(input('anonymous-fixture')))
  await assert.rejects(assistant.setJiraConnection({ ...input('invalid'), site: 'https://test.atlassian.net.evil.test' }))
  const noEncryption = f.start({ isEncryptionAvailable: () => false })
  await assert.rejects(noEncryption.assistant.setJiraConnection(input('unavailable')))
  const save = history.save.bind(history); history.save = () => { throw new Error('disk failure') }
  await assert.rejects(assistant.setJiraConnection(null))
  assert.equal(assistant.snapshot().jiraConnection.source, 'saved')
  history.save = save
  const slow = assistant.setJiraConnection(input('slow-fixture'))
  while (!resolveSlow) await new Promise(resolve => setImmediate(resolve))
  await assistant.setJiraConnection({ ...input('new-fixture'), site: 'new.atlassian.net' })
  resolveSlow(Response.json({ accountId: 'fixture', active: true }))
  await assert.rejects(slow)
  assert.equal(assistant.snapshot().jiraConnection.site, 'https://new.atlassian.net')
})

test('an in-flight Jira bind cannot cross context, and stale preview cannot outlive a replacement', async t => {
  let completeIdentity, completePreview
  const transport = async url => {
    if (url.includes('/myself')) {
      if (url.includes('slow.atlassian.net')) return new Promise(resolve => { completeIdentity = resolve })
      return Response.json({accountId:'fixture',active:true})
    }
    return new Promise(resolve => { completePreview = resolve })
  }
  const f = await fixture(t,transport), { assistant } = f.start()
  const config = site => ({site,email:'user@example.test',token:'fixture-token'})
  const binding = assistant.setJiraConnection(config('slow.atlassian.net'))
  while (!completeIdentity) await new Promise(resolve => setImmediate(resolve))
  f.state.org = 'different-organization'
  completeIdentity(Response.json({accountId:'fixture',active:true}))
  await assert.rejects(binding)
  f.state.org = f.org
  await assistant.setJiraConnection(config('first.atlassian.net'))
  const preview = assistant.previewJira('PROJ',null)
  while (!completePreview) await new Promise(resolve => setImmediate(resolve))
  await assistant.setJiraConnection(config('second.atlassian.net'))
  completePreview(Response.json({issues:[]}))
  await assert.rejects(preview)
  assert.equal(assistant.snapshot().jiraConnection.site,'https://second.atlassian.net')
})
