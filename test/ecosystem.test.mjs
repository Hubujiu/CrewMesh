import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())

const { Assistant } = await vite.ssrLoadModule('/src/main/assistant.ts')
const { prepareAgent, resolveAgentMcp } = await vite.ssrLoadModule('/src/main/agents.ts')
const { History } = await vite.ssrLoadModule('/src/main/history.ts')
const { SkillLibrary, checkConnector, connectorIsConfigured, connectorTokenVariable, loadConnectorCredentials } = await vite.ssrLoadModule('/src/main/ecosystem.ts')
const { TeamStore } = await vite.ssrLoadModule('/test/fixtures/source-team-store.mjs')
const { connectorCatalog, maxSkillBytes } = await vite.ssrLoadModule('/src/shared/ecosystem.ts')
const { defaultLocalRunPolicy } = await vite.ssrLoadModule('/src/shared/local-run-policy.ts')
const { ManagedStorageCleanup } = await vite.ssrLoadModule('/src/main/managed-storage.ts')

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-ecosystem-'))
  const assistants = []
  const stores = new Set()
  t.after(async () => {
    await Promise.all(assistants.filter(assistant => !assistant.closing).map(assistant => assistant.close()))
    for (const store of stores) store.close()
    await rm(directory, { recursive: true, force: true })
  })
  const storeFile = join(directory, 'workspace.json')
  const historyFile = join(directory, 'history.json')
  const store = new TeamStore(storeFile, '本机')
  stores.add(store)
  const owner = await store.registerFixtureOwner()
  const view = store.snapshot(owner.token, null)
  const organizationId = view.organizationId
  const spaceId = view.spaces[0].id

  function start(session = owner, workspaceId = organizationId, options = {}) {
    const persistedStore = options.sharedStore ?? new TeamStore(storeFile, '本机')
    stores.add(persistedStore)
    const login = session
    const history = new History(historyFile)
    const workspace = {
      // This transport exercises the direct beginTurn protocol. Paired dispatch is covered by conversation-continuity.
      get view() { return { ...persistedStore.snapshot(login.token, workspaceId), requiresPairedConversationRuns: undefined } },
      get context() { return `${login.account.id}:${workspaceId}` },
      get account() { return { current: login.account, remembered: [] } },
      async saveAgent(input) { return persistedStore.saveAgent(login.token, workspaceId, input) },
      async beginTurn(input) { return persistedStore.beginTurn(login.token, workspaceId, input) },
      async finishTurn(input) { return persistedStore.finishTurn(login.token, input) },
      async beginCrewDelegate(input) { return persistedStore.beginCrewDelegate(login.token, input) },
      async finishCrewDelegate(input) { return persistedStore.finishCrewDelegate(login.token, input) },
      async checkRun(id, lease) { return persistedStore.checkRun(login.token, id, lease) },
      async command(input) { return persistedStore.command(login.token, workspaceId, input) },
      async refresh() { return false },
    }
    const assistant = new Assistant(history, workspace, join(directory, 'runtime'), new SkillLibrary(join(directory, 'skills')), () => {}, options.transport, options.encryption)
    assistants.push(assistant)
    return { assistant, history }
  }
  return { store, owner, organizationId, spaceId, start, historyFile, directory }
}

function zip(entries) {
  const local = [], central = []; let offset = 0
  for (const [name, content, attrs = 0] of entries) {
    const filename = Buffer.from(name), raw = Buffer.from(content)
    // Stored entries avoid CRC validation being necessary in this fixture.
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50); h.writeUInt16LE(20, 4); h.writeUInt32LE(raw.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(filename.length, 26)
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50); c.writeUInt16LE(0x0314, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(raw.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(filename.length, 28); c.writeUInt32LE(attrs >>> 0, 38); c.writeUInt32LE(offset, 42)
    local.push(h, filename, raw); central.push(c, filename); offset += h.length + filename.length + raw.length
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, directory, end])
}

function skillHubFixture() {
  const archive = zip([
    ['SKILL.md', '---\nname: Example\ndescription: Example skill\n---\n\nExample instructions.'],
    ['references/guide.md', 'Example guide.'],
  ])
  const requests = []
  let version = '1.2.3'
  const transport = async input => {
    const url = new URL(input)
    requests.push(url.href)
    if (url.pathname === '/api/v1/skills/example') return Response.json({
      skill: { slug: 'example', displayName: 'Example', summary: 'Example skill', category: 'ai-agent', stats: { downloads: 17 } },
      owner: { displayName: 'Fixture publisher' }, latestVersion: { version },
    })
    if (url.pathname === '/api/v1/download') return new Response(null, { status: 302, headers: {
      Location: `https://skillhub-1388575217.cos.accelerate.myqcloud.com/skills/example/${url.searchParams.get('version')}.zip`,
    } })
    if (url.hostname === 'skillhub-1388575217.cos.accelerate.myqcloud.com') return new Response(archive)
    throw new Error(`Unexpected request to ${url.hostname}`)
  }
  return { transport, requests, setVersion: next => { version = next } }
}

test('SkillHub installs exactly the saved preview and retains source and Agent bindings after restart', async t => {
  const { start, spaceId, store, owner, organizationId } = await fixture(t)
  const second = store.command(owner.token, organizationId, { type: 'space.create', name: 'Second', key: 'SHB', description: '', visibility: 'private' }).id
  const { transport, requests, setVersion } = skillHubFixture()
  const initialVersion = '1.2.3'
  const { assistant } = start(owner, organizationId, { sharedStore: store, transport })
  const preview = await assistant.previewSkillHub('example', initialVersion)
  const reference = { provider: 'skillhub', previewId: preview.previewId }
  const originalBody = preview.input.body
  preview.input.body = 'modified renderer value'
  assert.equal(preview.entry.downloads, 17)
  assert.equal((await assistant.getMarketSkillState(spaceId, reference)).installed, undefined)
  assert.equal((await assistant.getMarketSkillState(second, reference)).installed, undefined)
  await assert.rejects(assistant.installSpaceSkill(second, { ...reference, previewId: 'forged' }), /预览已失效/)
  const [installed, duplicate] = await Promise.all([assistant.installSpaceSkill(second, reference), assistant.installSpaceSkill(second, reference)])
  assert.equal(installed.path, duplicate.path)
  const detail = await assistant.readSpaceSkill(second, installed.libraryId)
  assert.equal(detail.body, originalBody)
  assert.equal(detail.sourceUrl, 'https://skillhub.cn/skills/example')
  assert.equal(detail.sourceVersion, initialVersion)
  assert.equal(requests.length, 3)
  const state = await assistant.getMarketSkillState(second, reference)
  assert.equal(state.catalog.revision, state.installed.revision)
  assert.equal((await assistant.getMarketSkillState(spaceId, reference)).installed, undefined)
  const agent = await assistant.saveAgent(null, { name: 'SkillHub target', description: '', avatar: 'bot', instructions: '', spaceId: second,
    machineId: 'local', runtime: { runtimeId: 'codex', access: 'read-only' }, skillPaths: [], mcpConnectionNames: [] })
  await assistant.attachMarketSkill(agent.id, reference)
  assert.equal(requests.length, 3)
  await assistant.close()
  const reopened = start(owner, organizationId, { sharedStore: store, transport }).assistant
  assert.equal(reopened.snapshot().agents.find(item => item.id === agent.id).skills[0].path, installed.path)
  assert.equal((await reopened.readSpaceSkill(second, installed.libraryId)).sourceVersion, '1.2.3')
  await assert.rejects(reopened.getMarketSkillState(second, reference), /预览已失效/)
  const latestVersion = '1.2.4'
  setVersion(latestVersion)
  const latest = await reopened.previewSkillHub('example', latestVersion)
  const latestRef = { provider: 'skillhub', previewId: latest.previewId }
  assert.equal((await reopened.installSpaceSkill(second, latestRef)).sourceVersion, '1.2.3')
  assert.equal((await reopened.getMarketSkillState(second, latestRef)).installed.libraryId, installed.libraryId)
  await reopened.close()
})

test('Grok market lists both pages and imports, updates, and preserves local Agent changes', async t => {
  const { start, spaceId, store, owner, organizationId } = await fixture(t)
  let release = 1
  let previewRequests = 0
  const listing = (slug = 'fixture') => ({ slug, name: 'Grok fixture', description: 'Description', creator: { name: 'Publisher' }, categories: ['Product'], updatedAtMs: String(release),
    defaultAvatar: slug === 'fixture' ? { shape: 'teardrop', color: 'red' } : undefined })
  const assetUrl = 'https://grok-bot-marketplace-public-assets.s3.us-east-1.amazonaws.com/fixture.json'
  const transport = async (url, init) => {
    if (url.endsWith('/ListPublicGrokBotMarketplaceListings')) {
      assert.equal(init.credentials, 'omit')
      return JSON.parse(init.body).pageToken
        ? Response.json({ listings: [listing('second')] })
        : Response.json({ listings: [listing()], featuredListings: [listing()], allCategoriesOrder: ['Product'], nextPageToken: 'next' })
    }
    if (url.endsWith('/GetPublicGrokBotMarketplaceListing')) {
      previewRequests++
      return Response.json({ listing: listing(), templateGetUrl: assetUrl })
    }
    assert.equal(url, assetUrl)
    return Response.json({ profile: { name: 'Grok fixture', title: 'Editor', description: 'Description' },
      memory: [{ kind: 'profile', content: `Rules ${release}` }],
      skills: [{ name: 'Outline', description: 'Write an outline', content: `Skill body ${release}` }],
      routines: [{ name: 'Daily', content: 'Collect material' }], plugins: [{ name: 'Grok-only tool' }] })
  }
  const { assistant } = start(owner, organizationId, { sharedStore: store, transport })
  const catalog = await assistant.listGrokMarket()
  assert.deepEqual(catalog.listings.map(item => item.slug), ['fixture', 'second'])
  assert.deepEqual(catalog.listings.map(item => item.avatar), [{ shape: 'teardrop', color: 'red' }, undefined])
  const initial = await assistant.previewGrokTemplate('fixture')
  assert.deepEqual(initial.listing.avatar, { shape: 'teardrop', color: 'red' })
  assert.equal(initial.routines[0].content, 'Collect material')
  assert.deepEqual(initial.plugins, ['Grok-only tool'])
  const draft = { ...initial.template, roleTitle: initial.template.role, spaceId, visibility: 'private',
    runtime: { runtimeId: 'codex', access: 'read-only' }, work: { mode: 'none' } }
  const created = await assistant.createTemplateAgent(initial.template.id, randomUUID(), draft)
  assert.equal(created.status, 'created', created.message)
  const original = created.agent
  assert.equal(original.instructions, 'Rules 1')
  assert.equal(original.grokTemplate.version, initial.version)
  assert.equal(original.skills.length, 1)
  const firstSkill = await assistant.readSpaceSkill(spaceId, original.skills[0].libraryId)
  assert.equal(firstSkill.body, 'Skill body 1')
  assert.equal(firstSkill.sourceUrl, 'https://x.ai/bot/marketplace/bots/fixture')

  const local = await assistant.saveSpaceSkill(spaceId, { name: 'Local extra', description: '', body: 'Keep this' })
  const save = { ...draft, machineId: 'local', mcpConnectionNames: [], skillPaths: [original.skills[0].path, local.path] }
  await assistant.saveAgent(original.id, save)
  release = 2
  await assistant.refreshGrokTemplates()
  assert.equal(previewRequests, 1, 'manual mode never requests updates in the background')
  const next = await assistant.previewGrokTemplate('fixture')
  const updated = await assistant.updateGrokTemplate(original.id, next.template.id, initial.version)
  assert.equal(updated.id, original.id)
  assert.equal(updated.instructions, 'Rules 2')
  assert.deepEqual(updated.skills.map(skill => skill.name), ['Local extra', 'Outline'])
  assert.equal((await assistant.readSpaceSkill(spaceId, updated.skills[1].libraryId)).body, 'Skill body 2')
  await assistant.saveAgent(original.id, { ...save, instructions: 'My local rules', skillPaths: updated.skills.map(skill => skill.path) })
  release = 3
  const newest = await assistant.previewGrokTemplate('fixture')
  await assert.rejects(assistant.updateGrokTemplate(original.id, newest.template.id, next.version), /本地修改/)
  await assert.rejects(assistant.updateGrokTemplate(original.id, initial.template.id, next.version), /早于/)

  const automatic = await assistant.createTemplateAgent(newest.template.id, randomUUID(), {
    ...draft, name: 'Automatic fixture', instructions: newest.template.instructions, grokUpdateMode: 'automatic',
  })
  assert.equal(automatic.status, 'created', automatic.message)
  assert.equal(automatic.agent.grokTemplate.updateMode, 'automatic')
  assistant.setGrokTemplateUpdateMode(original.id, 'automatic')
  release = 4
  const beforeAuto = previewRequests
  await assistant.refreshGrokTemplates()
  assert.equal(previewRequests, beforeAuto + 1, 'automatic Agents share the same upstream fetch')
  const byId = id => assistant.snapshot().agents.find(agent => agent.id === id)
  assert.equal(byId(automatic.agent.id).instructions, 'Rules 4')
  assert.equal((await assistant.readSpaceSkill(spaceId, byId(automatic.agent.id).skills[0].libraryId)).body, 'Skill body 4')
  assert.equal(byId(original.id).instructions, 'My local rules')
  assert.match(byId(original.id).grokTemplateUpdateError, /本地修改/)
  assistant.setGrokTemplateUpdateMode(original.id, 'manual')
  assert.equal(byId(original.id).grokTemplateUpdateError, undefined)

  await assistant.close()
  const reopened = start(owner, organizationId, { sharedStore: store, transport }).assistant
  const persisted = reopened.snapshot().agents.find(agent => agent.id === original.id)
  assert.equal(reopened.snapshot().agents.find(agent => agent.id === automatic.agent.id).grokTemplate.updateMode, 'automatic')
  assert.equal(persisted.grokTemplate.updateMode, 'manual')
  assert.equal(persisted.grokTemplate.version, next.version)
  assert.equal(persisted.instructions, 'My local rules')
})

test('template creation installs and binds only selected skills, including an empty selection', async t => {
  const { start, spaceId, store, owner, organizationId } = await fixture(t)
  const assetUrl = 'https://grok-bot-marketplace-public-assets.s3.us-east-1.amazonaws.com/selection.json'
  const transport = async url => {
    if (url.endsWith('/GetPublicGrokBotMarketplaceListing')) {
      return Response.json({ listing: { slug: 'selection', name: 'Skill selection fixture' }, templateGetUrl: assetUrl })
    }
    assert.equal(url, assetUrl)
    return Response.json({ profile: { name: 'Skill selection fixture' }, skills: [
      { name: 'Skipped skill', content: 'Skip this skill' },
      { name: 'Selected skill', content: 'Install this skill' },
    ] })
  }
  const { assistant } = start(owner, organizationId, { sharedStore: store, transport })
  const { template } = await assistant.previewGrokTemplate('selection')
  const draft = { ...template, spaceId, visibility: 'private',
    runtime: { runtimeId: 'codex', access: 'read-only' }, work: { mode: 'none' } }

  const requestId = randomUUID()
  const invalid = await assistant.createTemplateAgent(template.id, requestId, { ...draft, selectedSkillIndices: [1, 2] })
  assert.equal(invalid.next, 'edit')
  assert.deepEqual(invalid.preparedSkills, [])
  assert.deepEqual(await assistant.listSpaceSkills(spaceId), [])

  const empty = await assistant.createTemplateAgent(template.id, randomUUID(), { ...draft, name: 'No skills', selectedSkillIndices: [] })
  assert.equal(empty.status, 'created', empty.message)
  assert.deepEqual(empty.agent.skills, [])
  assert.deepEqual(await assistant.listSpaceSkills(spaceId), [])

  const selectedDraft = { ...draft, selectedSkillIndices: [1] }
  const selected = await assistant.createTemplateAgent(template.id, requestId, selectedDraft)
  assert.equal(selected.status, 'created', selected.message)
  assert.deepEqual(selected.agent.skills.map(skill => skill.name), ['Selected skill'])
  assert.deepEqual((await assistant.listSpaceSkills(spaceId)).map(skill => skill.name), ['Selected skill'])

  await assistant.close()
  const { assistant: reopened } = start(owner, organizationId, { sharedStore: store, transport })
  await reopened.previewGrokTemplate('selection')
  const replay = await reopened.createTemplateAgent(template.id, requestId, selectedDraft)
  assert.equal(replay.status, 'created', replay.message)
  assert.equal(replay.agent.id, selected.agent.id)
  assert.deepEqual(replay.agent.skills.map(skill => skill.name), ['Selected skill'])
  const changedSelection = await reopened.createTemplateAgent(template.id, requestId, { ...draft, selectedSkillIndices: [] })
  assert.equal(changedSelection.status, 'failed')
  assert.match(changedSelection.message, /其他配置/)
  assert.deepEqual((await reopened.listSpaceSkills(spaceId)).map(skill => skill.name), ['Selected skill'])
})

test('template creation reports partial skills and resumes the same Agent after local persistence fails', async t => {
  const { start, spaceId, store, owner, organizationId } = await fixture(t)
  const second = store.command(owner.token, organizationId, { type: 'space.create', name: 'Template destination', key: 'TMD', description: '', visibility: 'private' }).id
  const assetUrl = 'https://grok-bot-marketplace-public-assets.s3.us-east-1.amazonaws.com/retry.json'
  const transport = async url => {
    if (url.endsWith('/GetPublicGrokBotMarketplaceListing')) {
      return Response.json({ listing: { slug: 'retry', name: 'Automation fixture', updatedAtMs: '1' }, templateGetUrl: assetUrl })
    }
    assert.equal(url, assetUrl)
    return Response.json({ profile: { name: 'Automation fixture' }, skills: [
      { name: 'Test outline', description: '', content: 'Outline fixture' },
      { name: 'Test cases', description: '', content: 'Cases fixture' },
    ] })
  }
  const { assistant, history } = start(owner, organizationId, { sharedStore: store, transport })
  const { template, skills } = await assistant.previewGrokTemplate('retry')
  const draft = { name: 'Automation fixture', avatar: template.avatar, description: 'Edited profile', instructions: 'Edited instructions', spaceId: second, visibility: 'private',
    runtime: { runtimeId: 'codex', access: 'read-only' }, work: { mode: 'space' } }
  const requestId = randomUUID()
  const seed = await assistant.createTemplateAgent(template.id, randomUUID(), { ...draft, name: 'Seed template skills' })
  assert.equal(seed.status, 'created', seed.message)
  const damaged = seed.agent.skills[1]
  const savedMarkdown = await readFile(damaged.path)
  await rm(damaged.path)
  const invalid = await assistant.createTemplateAgent(template.id, requestId, { ...draft, name: '' })
  assert.equal(invalid.next, 'edit')
  assert.deepEqual(invalid.preparedSkills, [])
  const partial = await assistant.createTemplateAgent(template.id, requestId, draft)
  assert.equal(partial.next, 'edit')
  assert.deepEqual(partial.preparedSkills, [skills[0].name])
  assert.ok(!assistant.snapshot().agents.some(item => item.name === draft.name))
  await writeFile(damaged.path, savedMarkdown)

  const originalSave = history.save
  history.save = () => { throw new Error('fixture local persistence stopped') }
  const uncertain = await assistant.createTemplateAgent(template.id, requestId, draft)
  assert.equal(uncertain.next, 'retry')
  assert.deepEqual(uncertain.preparedSkills, skills.map(skill => skill.name))
  const [created] = assistant.snapshot().agents.filter(item => item.name === draft.name)
  assert.ok(created && !created.skills.length)
  history.save = originalSave
  await assistant.close()

  const { assistant: reopened, history: recoveredHistory } = start(owner, organizationId, { sharedStore: store, transport })
  await reopened.previewGrokTemplate('retry')
  const [replayed, duplicate] = await Promise.all([
    reopened.createTemplateAgent(template.id, requestId, draft),
    reopened.createTemplateAgent(template.id, requestId, draft),
  ])
  assert.equal(replayed.status, 'created')
  assert.equal(replayed.agent.id, created.id)
  assert.equal(duplicate.agent.id, created.id)
  assert.equal(replayed.agent.instructions, draft.instructions)
  assert.deepEqual(replayed.agent.skills.map(item => item.libraryId), seed.agent.skills.map(skill => skill.libraryId))
  assert.deepEqual(await reopened.listSpaceSkills(spaceId), [])
  assert.equal((await reopened.listSpaceSkills(second)).length, skills.length)
  const preparedRun = await prepareAgent(recoveredHistory.data.agents.find(item => item.id === created.id))
  for (const skill of replayed.agent.skills) {
    const installed = await reopened.readSpaceSkill(second, skill.libraryId)
    assert.ok(preparedRun.agentInstructions.includes(installed.body))
  }
  const rejected = await reopened.createTemplateAgent(template.id, requestId, { ...draft, name: 'Different draft' })
  assert.equal(rejected.status, 'failed')
  assert.match(rejected.message, /其他配置/)
  assert.equal(reopened.snapshot().agents.filter(item => item.name === draft.name || item.name === 'Different draft').length, 1)
  const updated = await reopened.saveAgent(created.id, { ...draft, name: 'Renamed fixture', machineId: 'local',
    skillPaths: replayed.agent.skills.map(item => item.path), mcpConnectionNames: [] })
  assert.equal((await reopened.createTemplateAgent(template.id, requestId, draft)).agent.name, updated.name)
  await reopened.close()
})

test('space Git defaults are local, validated and used only for eligible new Agent conversations', async t => {
  const { start, spaceId, directory, store, owner, organizationId } = await fixture(t)
  const { assistant } = start(owner, organizationId, { sharedStore: store })
  const repository = join(directory, 'repository')
  await mkdir(repository)
  execFileSync('git', ['init', '-q', repository])
  await writeFile(join(repository, 'example.txt'), 'original')
  execFileSync('git', ['-C', repository, 'add', 'example.txt'])
  execFileSync('git', ['-C', repository, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'initial'])
  await assert.rejects(assistant.setSpaceGitRepository(spaceId, repository), /目录选择器/)
  assistant.rememberWorkspaceChoice(repository)
  await assistant.setSpaceGitRepository(spaceId, repository)
  assert.equal(start().assistant.snapshot().spaceGitRepositories[spaceId], repository)
  await assert.rejects(assistant.setSpaceGitRepository('missing', repository), /空间/)
  const agent = await assistant.saveAgent(null, { name: 'Space Git', description: '', avatar: 'code', instructions: '', spaceId,
    visibility: 'public', machineId: 'local', runtime: { runtimeId: 'codex', access: 'read-only' }, work: { mode: 'space' }, skillPaths: [], mcpConnectionNames: [] })
  assert.equal(agent.work?.mode, 'space')
  assistant.requireInstallation = async () => ({})
  const runs = []
  assistant.run = async active => {
    runs.push({ source: active.chat.gitSource, cwd: active.chat.cwd, prepareGit: active.prepareGit })
    if (active.prepareGit) await assistant.prepareGitCheckout(active.chat, active.chat.gitSource, active.gitAuthor, active.context, active.controller.signal)
    await assistant.workspace.finishTurn({ conversationId: active.chat.id, lease: active.lease, state: 'completed', reply: '' })
  }
  const send = extra => assistant.send({ conversationId: null, prompt: 'inspect', attachmentIds: [], ...extra })
  const id = await send({ agentId: agent.id })
  await assistant.active.get(id)?.done
  assert.deepEqual(runs[0].source, { kind: 'local', path: repository })
  assert.notEqual(runs[0].cwd, repository)
  assert.equal(await readFile(join(runs[0].cwd, 'example.txt'), 'utf8'), 'original')
  const task = await assistant.workspace.command({ type: 'task.create', spaceId, input: { title: 'Task', description: '' } })
  const taskChat = await send({ agentId: agent.id, taskId: task.id })
  await assistant.active.get(taskChat)?.done
  assert.deepEqual(runs[1].source, { kind: 'local', path: repository })
  const explicit = await send({ agentId: agent.id, runtime: { runtimeId: 'codex', access: 'read-only', workspaceMode: 'temporary' } })
  await assistant.active.get(explicit)?.done
  assert.equal(runs[2].source, undefined)
  const plain = await send({ runtime: { runtimeId: 'codex', access: 'read-only', workspaceMode: 'temporary' } })
  await assistant.active.get(plain)?.done
  assert.equal(runs[3].source, undefined)
  const optOut = await assistant.saveAgent(null, { name: 'No repository', description: '', avatar: 'code', instructions: '', spaceId,
    visibility: 'private', machineId: 'local', runtime: { runtimeId: 'codex', access: 'read-only' }, work: { mode: 'none' }, skillPaths: [], mcpConnectionNames: [] })
  const noRepository = await send({ agentId: optOut.id })
  await assistant.active.get(noRepository)?.done
  assert.equal(runs[4].source, undefined)
  const member = await store.authenticate({ type: 'register', name: 'Member', email: 'space-git@example.test', password: 'temporary-test-password' })
  const invitation = store.command(owner.token, organizationId, { type: 'organization.invite', email: member.account.email, role: 'member', spaces: [spaceId] })
  store.command(member.token, organizationId, { type: 'organization.join', code: invitation.code })
  const other = start(member, organizationId, { sharedStore: store }).assistant
  assert.equal(other.snapshot().spaceGitRepositories[spaceId], undefined)
  other.rememberWorkspaceChoice(repository)
  await other.setSpaceGitRepository(spaceId, repository)
  other.requireInstallation = async () => ({})
  let memberSource
  other.run = async active => { memberSource = active.chat.gitSource; await other.workspace.finishTurn({ conversationId: active.chat.id, lease: active.lease, state: 'completed', reply: '' }) }
  const memberChat = await other.send({ conversationId: null, prompt: 'inspect', attachmentIds: [], agentId: agent.id })
  await other.active.get(memberChat)?.done
  assert.deepEqual(memberSource, { kind: 'local', path: repository })
  const beginTurn = other.workspace.beginTurn.bind(other.workspace)
  other.workspace.beginTurn = async input => {
    const ticket = await beginTurn(input)
    return { ...ticket, chat: { ...ticket.chat, sharing: { ...ticket.chat.sharing, spaceId: 'other-space' } } }
  }
  await assert.rejects(other.send({ conversationId: null, prompt: 'inspect', attachmentIds: [], agentId: agent.id }), /空间/)
  await other.close()
  const guest = await store.authenticate({ type: 'register', name: 'Guest', email: 'space-git-guest@example.test', password: 'temporary-test-password' })
  const guestInvitation = store.command(owner.token, organizationId, { type: 'organization.invite', role: 'guest', spaces: [spaceId] })
  store.command(guest.token, organizationId, { type: 'organization.join', code: guestInvitation.code })
  store.command(owner.token, organizationId, { type: 'space.member', id: spaceId, accountId: guest.account.id, role: 'admin' })
  const guestAssistant = start(guest, organizationId, { sharedStore: store }).assistant
  assert.equal(guestAssistant.snapshot().workspace.spaces.find(item => item.id === spaceId)?.role, 'admin')
  await assert.rejects(guestAssistant.setSpaceGitRepository(spaceId, repository), /当前空间不可设置/)
  await guestAssistant.close()
  await assistant.setSpaceGitRepository(spaceId, null)
  assert.equal(start().assistant.snapshot().spaceGitRepositories[spaceId], undefined)
  await assistant.close()
})

test('a saved GitHub connection is account-scoped, survives restart and invalidates stale repository requests', async t => {
  const { store, owner, organizationId, start, historyFile } = await fixture(t)
  const token = 'synthetic_github_connection_token'
  const reverse = bytes => Buffer.from(bytes).reverse()
  let finishListing
  const options = {
    encryption: {
      isEncryptionAvailable: () => true,
      encryptString: value => reverse(Buffer.from(value)),
      decryptString: value => reverse(value).toString(),
    },
    transport: async (url, init) => {
      assert.equal(init.headers.Authorization, `Bearer ${token}`)
      if (new URL(url).pathname === '/user') return Response.json({ login: 'fixture-owner', id: 42 })
      assert.equal(new URL(url).pathname, '/user/repos')
      return new Promise(resolve => { finishListing = () => resolve(Response.json([{ full_name: 'fixture/private', private: true }])) })
    },
  }
  const { assistant } = start(owner, organizationId, options)
  const baseline = assistant.snapshot().githubConnection.source
  const connected = await assistant.setGitHubConnection(token)
  assert.equal(connected.source, 'saved')
  assert.equal(connected.login, 'fixture-owner')
  assert.ok(!(await readFile(historyFile, 'utf8')).includes(token))
  assert.ok(!JSON.stringify(assistant.snapshot()).includes(token))
  const { assistant: restarted } = start(owner, organizationId, options)
  assert.equal(restarted.snapshot().githubConnection.login, connected.login)
  const other = await store.authenticate({ type: 'register', name: 'Other', email: 'github-other@example.test', password: 'temporary-test-password' })
  assert.notEqual(start(other, undefined, options).assistant.snapshot().githubConnection.source, 'saved')
  const listing = restarted.githubRepositories(1)
  const disconnected = await restarted.setGitHubConnection(null)
  finishListing()
  await assert.rejects(listing, /连接已变更/)
  assert.equal(disconnected.source, baseline)
  assert.equal(start(owner, organizationId, options).assistant.snapshot().githubConnection.source, baseline)
})

test('removed built-in skills cannot be newly installed and existing copies still work after restart', async t => {
  const { start, spaceId, owner, organizationId, directory } = await fixture(t)
  const { assistant } = start()
  await assert.rejects(assistant.getMarketSkillState(spaceId, 'code-review'), /SkillHub 预览已失效/)
  await assert.rejects(assistant.installSpaceSkill(spaceId, 'code-review'), /SkillHub 预览已失效/)
  assert.deepEqual(await assistant.listSpaceSkills(spaceId), [])
  const library = new SkillLibrary(join(directory, 'skills'))
  const skill = await library.install(`${owner.account.id}:${organizationId}`, spaceId, {
    id: 'market-code-review',
    input: { name: 'Pre-existing review skill', description: '', body: 'Review instructions from an older install.' },
  }, owner.account.id)
  await assistant.listSpaceSkills(spaceId)
  const instructions = 'Existing Agent instructions'
  const agent = await assistant.saveAgent(null, {
    name: 'Existing Agent', description: '', avatar: 'bot', instructions, spaceId,
    visibility: 'private', machineId: 'local', runtime: { runtimeId: 'codex', access: 'runtime' },
    skillPaths: [skill.path], mcpConnectionNames: [],
  })
  await assert.rejects(assistant.attachMarketSkill(agent.id, 'test-plan'), /SkillHub 预览已失效/)
  const obsoleteTemplate = await assistant.createTemplateAgent('quality-engineer', randomUUID(), {
    name: 'Removed template', description: '', avatar: 'bot', instructions: '', spaceId, visibility: 'private',
    runtime: { runtimeId: 'codex', access: 'read-only' }, work: { mode: 'none' },
  })
  assert.equal(obsoleteTemplate.status, 'failed')
  const { assistant: restarted, history } = start()
  const recovered = restarted.snapshot().agents.find(item => item.id === agent.id)
  assert.equal(recovered.instructions, instructions)
  assert.deepEqual(recovered.skills.map(item => item.path), [skill.path])
  assert.deepEqual((await restarted.listSpaceSkills(spaceId)).map(item => item.libraryId), [skill.libraryId])
  const run = await prepareAgent(history.data.agents.find(item => item.id === agent.id))
  assert.ok(run.agentInstructions.includes(instructions))
  const loaded = await restarted.readSpaceSkill(spaceId, skill.libraryId)
  assert.ok(run.agentInstructions.includes(loaded.body))
})

test('library edits are scoped to the account, space, and owned SKILL.md files', async t => {
  const { store, owner, organizationId, spaceId, start } = await fixture(t)
  const anotherSpace = store.command(owner.token, organizationId, {
    type: 'space.create', name: 'Other', key: 'OTH', visibility: 'private', description: '',
  }).id
  const guest = await store.authenticate({ type: 'register', name: 'Guest', email: 'guest@example.test', password: 'temporary-test-password' })
  const { code } = store.command(owner.token, organizationId, { type: 'organization.invite', role: 'guest', spaces: [spaceId] })
  store.command(guest.token, organizationId, { type: 'organization.join', code })
  const { transport } = skillHubFixture()
  const { assistant } = start(owner, organizationId, { transport })
  const { assistant: guestApp } = start(guest)
  const draft = { name: '计划 "B"', description: '包含 \\ 的简介', body: '# 指令\n检查第二步。' }
  const created = await assistant.saveSpaceSkill(spaceId, draft)
  assert.equal(created.addedById, owner.account.id)
  assert.equal((await assistant.readSpaceSkill(spaceId, created.libraryId)).body, draft.body)
  assert.deepEqual(await assistant.listSpaceSkills(anotherSpace), [])
  assert.deepEqual(await guestApp.listSpaceSkills(spaceId), [])
  await assert.rejects(guestApp.saveSpaceSkill(spaceId, draft), /权限/)
  await assert.rejects(guestApp.listSpaceSkills(anotherSpace), /权限/)
  await assert.rejects(assistant.readSpaceSkill(spaceId, '../SKILL.md'), /无效/)
  await assert.rejects(assistant.saveSpaceSkill(spaceId, { ...draft, body: '测'.repeat(maxSkillBytes) }), /16 KB/)
  const agent = await assistant.saveAgent(null, {
    name: 'Bound Agent', description: '', avatar: 'bot', instructions: '', spaceId, machineId: 'local',
    runtime: { runtimeId: 'codex', access: 'runtime' }, mcpConnectionNames: [], skillPaths: [created.path],
  })
  const patched = await assistant.saveSpaceSkill(spaceId, { ...draft, id: created.libraryId, name: '计划更新', body: '# 更新' })
  assert.equal(patched.path, created.path)
  const { assistant: restarted } = start()
  assert.equal((await restarted.readSpaceSkill(spaceId, created.libraryId)).body, '# 更新')
  assert.equal(restarted.snapshot().agents.find(item => item.id === agent.id).skills[0].name, '计划更新')
  const preview = await assistant.previewSkillHub('example', '1.2.3')
  const market = await assistant.installSpaceSkill(spaceId, { provider: 'skillhub', previewId: preview.previewId })
  await assert.rejects(assistant.saveSpaceSkill(spaceId, { ...draft, id: market.libraryId }), /只能编辑/)
  await assert.rejects(assistant.saveAgent(null, {
    name: 'Wrong space', description: '', avatar: 'bot', instructions: '', spaceId: anotherSpace, machineId: 'local',
    runtime: { runtimeId: 'codex', access: 'runtime' }, mcpConnectionNames: [], skillPaths: [created.path],
  }), /当前空间/)
})

test('GitHub bind persists only a scoped placeholder and supports disconnect', async t => {
  const { store, owner, organizationId, spaceId, start, historyFile } = await fixture(t)
  const login = await store.authenticate({ type: 'register', name: 'Editor', email: 'editor@example.test', password: 'temporary-test-password' })
  const { code } = store.command(owner.token, organizationId, { type: 'organization.invite', role: 'member', spaces: [spaceId] })
  store.command(login.token, organizationId, { type: 'organization.join', code })
  const { assistant } = start(login)
  const connector = connectorCatalog[0]
  const setup = assistant.connectorSetup(connector.id)
  assert.match(setup.tokenVariable, /^CREWMESH_GITHUB_TOKEN_[A-F0-9]{12}$/)
  assert.equal(setup.configured, false)
  assert.notEqual(start().assistant.connectorSetup(connector.id).tokenVariable, setup.tokenVariable)
  const agent = await assistant.saveAgent(null, {
    name: 'Connected Agent', description: '', avatar: 'code', instructions: '', spaceId, machineId: 'local',
    runtime: { runtimeId: 'codex', access: 'runtime' }, skillPaths: [], mcpConnectionNames: [],
  })
  assert.throws(() => assistant.setAgentConnector(agent.id, connector.id, true), /凭据/)
  assert.throws(() => assistant.setAgentConnector(agent.id, 'custom-url', true), /不可用/)
  assert.throws(() => assistant.setAgentConnector(agent.id, connector.id, 'false'), /不可用|凭据/)
  process.env[setup.tokenVariable] = 'fake_scoped_token'
  loadConnectorCredentials()
  assert.equal(process.env[setup.tokenVariable], undefined)
  assert.equal(assistant.connectorSetup(connector.id).configured, true)
  assistant.setAgentConnector(agent.id, connector.id, true)
  const { assistant: restarted, history } = start(login)
  assert.deepEqual(restarted.snapshot().agents.find(item => item.id === agent.id).mcpConnections, [{ name: connector.id, transport: 'http' }])
  const persisted = await readFile(historyFile, 'utf8')
  assert.ok(persisted.includes(setup.tokenVariable))
  assert.ok(!persisted.includes('fake_scoped_token'))
  const settings = await prepareAgent(history.data.agents.find(item => item.id === agent.id))
  assert.deepEqual(resolveAgentMcp(settings.agentMcp), [{
    name: connector.id, type: 'http', url: 'https://api.githubcopilot.com/mcp/readonly', headers: { Authorization: 'Bearer fake_scoped_token' },
  }])
  restarted.setAgentConnector(agent.id, connector.id, false)
  assert.deepEqual(start(login).assistant.snapshot().agents.find(item => item.id === agent.id).mcpConnections, [])
})

test('GitHub verification validates the read-only MCP protocol and maps remote errors without including secrets', async t => {
  const connector = connectorCatalog[0]
  const variable = connectorTokenVariable(connector.id, 'ecosystem-probe-test')
  assert.equal(connectorIsConfigured(variable), false)
  await assert.rejects(checkConnector(connector.id, variable), /有效/)
  process.env[variable] = 'mock_secret_probe'
  loadConnectorCredentials()
  const success = { jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} } } }
  let reply = () => Response.json(success)
  const requests = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.githubcopilot.com/mcp/readonly')
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers.authorization, 'Bearer mock_secret_probe')
    if (options.method === 'DELETE') {
      assert.equal(options.headers['mcp-session-id'], 'probe-session')
      return new Response(null, { status: 204 })
    }
    assert.equal(JSON.parse(options.body).method, 'initialize')
    return reply()
  })
  await checkConnector(connector.id, variable)
  reply = () => new Response(`event: message\r\ndata: ${JSON.stringify(success)}\r\n\r\n`, {
    headers: { 'content-type': 'text/event-stream', 'mcp-session-id': 'probe-session' },
  })
  await checkConnector(connector.id, variable)
  assert.equal(requests.mock.callCount(), 3)
  reply = () => new Response('mock_secret_probe', { status: 401 })
  await assert.rejects(checkConnector(connector.id, variable), error => /拒绝了授权/.test(error.message) && !error.message.includes('mock_secret_probe'))
  reply = () => new Response(null, { status: 429 })
  await assert.rejects(checkConnector(connector.id, variable), /请求过多/)
  reply = () => Response.json({ id: 1, result: { protocolVersion: '2025-03-26' } })
  await assert.rejects(checkConnector(connector.id, variable), /未提供可用工具/)
  reply = () => new Response('invalid JSON')
  await assert.rejects(checkConnector(connector.id, variable), /没有完成初始化/)
  reply = () => { throw new Error('mock_secret_probe') }
  await assert.rejects(checkConnector(connector.id, variable), error => /无法连接/.test(error.message) && !error.message.includes('mock_secret_probe'))
})

test('SKILL.md import extracts simple front matter without executing YAML', async () => {
  const { parseSkillMarkdown } = await vite.ssrLoadModule('/src/shared/ecosystem.ts')
  assert.deepEqual(parseSkillMarkdown('---\nname: "Review"\ndescription: Check code\n---\n\n# Steps\nInspect.'), { name: 'Review', description: 'Check code', body: '# Steps\nInspect.' })
  assert.deepEqual(parseSkillMarkdown('# Plain'), { name: '', description: '', body: '# Plain' })
  assert.throws(() => parseSkillMarkdown('---\nname: A\nname: B\n---\nText'), /重复/)
})

test('Linear CSV previews stable identifiers and rejects unsafe links', async () => {
  const { transferAdapters } = await vite.ssrLoadModule('/src/shared/transfer.ts')
  const linear = transferAdapters.find(item => item.id === 'linear')
  const result = linear.parse('Identifier,Title,Description,Status,Priority,URL\nABC-12,Fix,Details,Done,High,https://linear.app/team/issue/ABC-12')
  assert.equal(result.errors.length, 0)
  assert.deepEqual(result.items[0].external, { provider: 'linear', id: 'ABC-12', url: 'https://linear.app/team/issue/ABC-12' })
  assert.equal(result.items[0].status, 'done')
  assert.equal(result.items[0].priority, 'high')
  assert.equal(linear.parse('Identifier,Title,URL\nABC-1,Test,https://evil.test/').errors.length, 1)
  assert.throws(() => linear.parse('Title\nMissing identifier'), /Identifier/)
})

test('ZIP skill import reads the reference archive and rejects unsafe or ambiguous files', async () => {
  const { parseSkillArchive, maxSkillArchiveBytes } = await vite.ssrLoadModule('/src/main/skill-archive.ts')
  const bomPreview = await parseSkillArchive(zip([['SKILL.md', '---\nname: bom\n---\n# Body'], ['bom.txt', Buffer.from([0xef, 0xbb, 0xbf, 0x41])]]))
  assert.equal(bomPreview.supportFiles[0].content, '\ufeffA')
  assert.equal(bomPreview.supportFiles[0].size, 4)
  const packagePreview = await parseSkillArchive(zip([['pkg/SKILL.md', '---\nname: multi\n---\n# Body'], ['pkg/references/guide.md', 'Help'], ['pkg/assets/image.bin', Buffer.from([0, 255, 1])]]))
  assert.deepEqual(packagePreview.supportFiles, [{ path: 'references/guide.md', encoding: 'utf8', content: 'Help', size: 4 }, { path: 'assets/image.bin', encoding: 'base64', content: 'AP8B', size: 3 }])
  await assert.rejects(parseSkillArchive(zip([['SKILL.md', 'ok'], ['aux.txt', 'bad']])), /路径/)
  await assert.rejects(parseSkillArchive(zip([['SKILL.md', 'ok'], ['dir/A.md', 'a'], ['dir/a.md', 'b']])), /重复|冲突/)
  await assert.rejects(parseSkillArchive(zip([['pkg/SKILL.md', 'ok'], ['outside.txt', 'bad']])), /同一个技能目录/)
  const sample = await readFile(new URL('./fixtures/crewmesh-import-example.zip', import.meta.url))
  const result = await parseSkillArchive(sample)
  assert.ok(result.body.length > 0)
  assert.equal((await parseSkillArchive(zip([['pkg/SKILL.md', '---\nname: Sample\n---\n# Body']]))).name, 'Sample')
  await assert.rejects(parseSkillArchive(zip([['SKILL.md', 'A'], ['pkg/SKILL.md', 'B']])), /仅包含一个/)
  await assert.rejects(parseSkillArchive(zip([['../SKILL.md', 'A']])))
  await assert.rejects(parseSkillArchive(zip([['pkg/deep/SKILL.md', 'A']])), /根目录/)
  await assert.rejects(parseSkillArchive(zip([['SKILL.md', 'A', 0o120777 << 16]])), /不安全/)
  await assert.rejects(parseSkillArchive(zip([['SKILL.md', 'a'.repeat(16385)]])), /16 KB/)
  await assert.rejects(parseSkillArchive(new Uint8Array(maxSkillArchiveBytes + 1)), /1 MB/)
})


test('Codex skill import requires discovered paths, previews bytes, and checks space authorization', async t => {
  const { start, spaceId } = await fixture(t)
  const { assistant } = start()
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-codex-skill-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await mkdir(join(directory, 'sample'))
  const path = join(directory, 'sample', 'SKILL.md')
  await writeFile(path, '---\nname: Sample\ndescription: Test\n---\n\n# Original\n')
  await mkdir(join(directory, 'sample', 'references'))
  await writeFile(join(directory, 'sample', 'references', 'guide.md'), 'original reference')
  await assert.rejects(assistant.previewCodexSkillImport(spaceId, [path]), /已发现/)
  assistant.runtimeSkillPaths.add(path)
  await assert.rejects(assistant.previewCodexSkillImport('unknown', [path]), /权限/)
  const preview = await assistant.previewCodexSkillImport(spaceId, [path])
  assert.equal(preview[0].body, '# Original')
  assert.equal(preview[0].supportFiles[0].content, 'original reference')
  await writeFile(join(directory, 'sample', 'references', 'guide.md'), 'changed reference')
  await writeFile(path, '---\nname: Changed\n---\n\n# Changed\n')
  assert.equal(await assistant.importCodexSkills(spaceId), 1)
  const saved = await assistant.listSpaceSkills(spaceId)
  const storedSkill = await assistant.readSpaceSkill(spaceId, saved[0].libraryId)
  assert.equal(storedSkill.body, '# Original')
  assert.equal(storedSkill.supportFiles[0].content, 'original reference')
  await assert.rejects(assistant.importCodexSkills(spaceId), /预览/)
  await writeFile(path, '---\nname: x\nname: y\n---\nbody')
  await assert.rejects(assistant.previewCodexSkillImport(spaceId, [path]), /重复/)
  assert.equal((await assistant.listSpaceSkills(spaceId)).length, 1)
})

test('remote Agent chat routes through the team queue while local execution is paused', async t => {
  const { store, owner, organizationId, spaceId, start } = await fixture(t)
  const command = input => store.command(owner.token, organizationId, input)
  const agent = store.saveAgent(owner.token, organizationId, { id: null, spaceId, visibility: 'private',
    config: { name: 'Remote reviewer', avatar: 'code', description: '', instructions: 'Review.', runtime: { runtimeId: 'codex', access: 'read-only' } } })
  const pair = command({ type: 'machine.pair' }).machinePair
  const machine = store.enrollMachine({ code: pair.code, name: 'Remote host', platform: 'linux', architecture: 'x64', codexVersion: '1.2.3' })
  store.machineHeartbeat(machine.token, { acceptsRuns: true })
  command({ type: 'agent.remoteMachine', id: agent, machineId: machine.machineId })
  const { assistant } = start(owner, organizationId, { sharedStore: store })
  assistant.setLocalExecutionEnabled(false)
  // The remote branch must never try to find or launch a local Codex installation.
  assistant.requireInstallation = () => { throw new Error('unexpected local launch') }
  const input = { conversationId: null, agentId: agent, prompt: 'Review this', attachmentIds: [], remoteTargetId: machine.machineId, requestId: randomUUID() }
  await assert.rejects(assistant.send({ ...input, remoteTargetId: 'stale-machine' }))
  await assert.rejects(assistant.send({ ...input, attachmentIds: ['image'] }))
  await assert.rejects(assistant.send({ ...input, runtime: { runtimeId: 'codex', access: 'read-only' } }))
  await assert.rejects(assistant.send({ ...input, confirmFullAccess: true }))
  assert.equal(store.claimMachineRun(machine.token).job, null)
  const id = await assistant.send(input)
  assert.equal(assistant.snapshot().conversations.find(chat => chat.id === id).sharing.remoteRun.state, 'queued')
  const job = store.claimMachineRun(machine.token).job
  assert.equal(job.prompt, 'Review this')
  assert.deepEqual(store.finishMachineRun(machine.token, { id: job.id, lease: job.lease, state: 'completed', output: 'Reviewed' }), { accepted: true })
  const chat = assistant.snapshot().conversations.find(item => item.id === id)
  assert.equal(chat.turns[0].reply, 'Reviewed')
  assert.equal(chat.turns[0].state, 'completed')
  const stopped = await assistant.send({ ...input, prompt: 'Stop me', requestId: randomUUID() })
  const stoppedJob = store.claimMachineRun(machine.token).job
  await assistant.stop(stopped)
  assert.deepEqual(store.renewMachineRun(machine.token, { id: stoppedJob.id, lease: stoppedJob.lease }), { proceed: false })
  assert.equal(assistant.snapshot().conversations.find(item => item.id === stopped).sharing.remoteRun, undefined)
})

test('remote task conversations keep their task and never start on the desktop', async t => {
  const { store, owner, organizationId, spaceId, start } = await fixture(t)
  const command = input => store.command(owner.token, organizationId, input)
  const taskId = command({ type: 'task.create', spaceId, input: { title: 'Check the release', description: 'Confirm the expected record.' } }).id
  const agentId = store.saveAgent(owner.token, organizationId, { id: null, spaceId, visibility: 'private',
    config: { name: 'Task reviewer', avatar: 'code', description: '', instructions: 'Review.', runtime: { runtimeId: 'codex', access: 'read-only' } } })
  const pair = command({ type: 'machine.pair' }).machinePair
  const machine = store.enrollMachine({ code: pair.code, name: 'Task host', platform: 'linux', architecture: 'x64', codexVersion: '1.2.3' })
  store.machineHeartbeat(machine.token, { acceptsRuns: true })
  command({ type: 'agent.remoteMachine', id: agentId, machineId: machine.machineId })
  const { assistant } = start(owner, organizationId, { sharedStore: store })
  assistant.setLocalExecutionEnabled(false)
  assistant.requireInstallation = () => { throw new Error('unexpected local launch') }
  const task = assistant.snapshot().workspace.project.tasks.find(item => item.id === taskId)
  const request = { conversationId: null, taskId, agentId, prompt: 'Read the task and summarize it.', attachmentIds: [], remoteTargetId: machine.machineId,
    assignTaskRevision: task.updatedAt, requestId: randomUUID() }
  await assert.rejects(assistant.send({ ...request, remoteTargetId: 'wrong-host' }))
  const id = await assistant.send(request)
  assert.equal(await assistant.send(request), id)
  let chat = assistant.snapshot().conversations.find(item => item.id === id)
  assert.equal(chat.sharing.taskId, taskId)
  assert.equal(chat.sharing.remoteTask, true)
  assert.deepEqual(assistant.snapshot().workspace.project.tasks.find(item => item.id === taskId).assignee, { kind: 'agent', id: agentId })
  let job = store.claimMachineRun(machine.token).job
  assert.match(job.prompt, /Read the task and summarize it\./)
  assert.match(job.prompt, /Confirm the expected record\./)
  assert.deepEqual(store.finishMachineRun(machine.token, { id: job.id, lease: job.lease, state: 'completed', output: 'Reviewed task context' }), { accepted: true })
  chat = assistant.snapshot().conversations.find(item => item.id === id)
  assert.equal(chat.turns[0].reply, 'Reviewed task context')
  const continuation = { conversationId: id, prompt: 'What remains?', attachmentIds: [], remoteTargetId: machine.machineId, requestId: randomUUID() }
  assert.equal(await assistant.send(continuation), id)
  job = store.claimMachineRun(machine.token).job
  assert.match(job.prompt, /Reviewed task context/)
  assert.match(job.prompt, /What remains\?/)
  await assistant.stop(id)
  assert.deepEqual(store.renewMachineRun(machine.token, { id: job.id, lease: job.lease }), { proceed: false })
  await assistant.workspaceCommand({ type: 'agent.remoteMachine', id: agentId, machineId: null })
  await assert.rejects(assistant.send({ ...continuation, remoteTargetId: undefined, requestId: randomUUID() }), /执行机器已变更/)
})

test('managed workspace cleanup rechecks task state and invalidates native context before removal', async t => {
  const { store, owner, organizationId, spaceId, start, directory, historyFile } = await fixture(t)
  const { assistant, history } = start(owner, organizationId, { sharedStore: store })
  const command = input => store.command(owner.token, organizationId, input)
  const workspaceRoot = join(directory, 'runtime')
  async function seedWorkspace(title, status, source = 'temporary') {
    const taskId = command({ type: 'task.create', spaceId, input: { title, description: '', status } }).id
    const ticket = store.beginTurn(owner.token, organizationId, { conversationId: null, taskId, prompt: 'Review the task', attachments: [] })
    store.finishTurn(owner.token, { conversationId: ticket.chat.id, lease: ticket.lease, state: 'completed', reply: title })
    const chat = store.snapshot(owner.token, organizationId).conversations.find(item => item.id === ticket.chat.id)
    const cwd = join(workspaceRoot, owner.account.id, chat.id)
    await mkdir(cwd, { recursive: true })
    await writeFile(join(cwd, 'artifact.txt'), title)
    history.data.conversations.push({ ...chat, cwd, accountId: owner.account.id, workspaceSource: source, sessionId: 'previous-native-thread' })
    return { taskId, id: chat.id, cwd }
  }
  const finished = await seedWorkspace('Finished output', 'done')
  const working = await seedWorkspace('In progress', 'doing')
  const explicit = await seedWorkspace('Explicitly chosen workspace', 'done', 'manual')
  history.save()
  const cleanup = new ManagedStorageCleanup({ workspaceRoot, daemonRoot: join(directory, 'daemon'), statePath: join(directory, 'cleanup.json'),
    workspaceCandidates: () => assistant.managedStorageCandidates(),
    withWorkspaceRemoval: (candidate, remove) => assistant.withManagedWorkspaceRemoval(candidate, async () => {
      const saved = JSON.parse(await readFile(historyFile, 'utf8')).conversations.find(chat => chat.id === finished.id)
      assert.equal(saved.workspaceRemoved, true)
      assert.equal(saved.sessionId, undefined)
      return remove()
    }) })
  let preview = await cleanup.preview({ mode: 'status', statuses: ['completed'] })
  assert.equal(preview.workspaceCount, 1)
  command({ type: 'task.update', id: finished.taskId, patch: { status: 'doing' } })
  assert.equal((await cleanup.apply(preview.token)).skipped, 1)
  assert.equal(await readFile(join(finished.cwd, 'artifact.txt'), 'utf8'), 'Finished output')
  command({ type: 'task.update', id: finished.taskId, patch: { status: 'done' } })
  const candidate = assistant.managedStorageCandidates().find(item => item.path === finished.cwd)
  assert.ok(candidate)
  assert.equal(await assistant.withManagedWorkspaceRemoval(candidate, async () => false), false)
  const retained = JSON.parse(await readFile(historyFile, 'utf8')).conversations.find(chat => chat.id === finished.id)
  assert.equal(retained.workspaceRemoved, undefined)
  assert.equal(retained.sessionId, 'previous-native-thread')
  preview = await cleanup.preview({ mode: 'all' })
  assert.equal(preview.workspaceCount, 1)
  assert.equal((await cleanup.apply(preview.token)).removedWorkspaces, 1)
  await assert.rejects(readFile(join(finished.cwd, 'artifact.txt')), { code: 'ENOENT' })
  assert.equal(await readFile(join(working.cwd, 'artifact.txt'), 'utf8'), 'In progress')
  assert.equal(await readFile(join(explicit.cwd, 'artifact.txt'), 'utf8'), 'Explicitly chosen workspace')
  const recovered = assistant.snapshot().conversations.find(chat => chat.id === finished.id)
  assert.equal(recovered.cwd, '')
  assert.equal(recovered.canCompact, false)
  assert.equal(recovered.turns[0].reply, 'Finished output')
  await assert.rejects(assistant.conversationWorkspacePath(finished.id))
})

test('full cleanup waits for permitted local workers and skips unconfirmed or changed targets', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { store, owner, organizationId, start, directory, historyFile } = await fixture(t)
  const { assistant, history } = start(owner, organizationId, { sharedStore: store })
  const workspaceRoot = join(directory, 'runtime'), context = assistant.context()
  async function seed(title, running, release = true, source = 'temporary') {
    const ticket = store.beginTurn(owner.token, organizationId, { conversationId: null, prompt: title, attachments: [] })
    if (!running) store.finishTurn(owner.token, { conversationId: ticket.chat.id, lease: ticket.lease, state: 'completed', reply: title })
    const remote = store.snapshot(owner.token, organizationId).conversations.find(item => item.id === ticket.chat.id)
    const cwd = join(workspaceRoot, owner.account.id, remote.id), file = join(cwd, 'changes.txt')
    await mkdir(cwd, { recursive: true })
    await writeFile(file, title)
    const chat = { ...remote, cwd, title, accountId: owner.account.id, workspaceSource: source, sessionId: 'native-thread' }
    history.data.conversations.push(chat)
    let aborted, finish, done
    if (running) {
      const controller = new AbortController()
      aborted = new Promise(resolve => controller.signal.addEventListener('abort', resolve, { once: true }))
      const wait = new Promise(resolve => { finish = resolve })
      const active = { kind: 'turn', chat, turn: chat.turns.at(-1), controller, lease: ticket.lease, context, access: 'workspace-write' }
      done = assistant.startActive({ cleanupId: randomUUID(), workspace: { path: cwd, access: active.access } }, active, async () => {
        await aborted
        await wait
        await writeFile(file, `${title} shutdown wrote final output`)
        if (release) active.runtimeReleased = true
        store.finishTurn(owner.token, { conversationId: remote.id, lease: ticket.lease, state: 'stopped', reply: 'partial reply' })
      })
    }
    return { chat, file, aborted, finish, done }
  }
  const safe = await seed('active permitted', true)
  const unsafe = await seed('active without exit confirmation', true, false)
  const timed = await seed('active until after timeout', true)
  const stale = await seed('changed after preview', false)
  const manual = await seed('user-picked path', false, true, 'manual')
  const queued = await seed('queued local continuation', false)
  history.save()
  const pending = new Promise((admit, reject) => assistant.runQueue.push({ conversationId: queued.chat.id, context, workflow: false,
    cleanupId: randomUUID(), expiresAt: Date.now() + 10_000, admit, reject }))
  const rejected = assert.rejects(pending, /已取消/)
  const engine = new ManagedStorageCleanup({ workspaceRoot, daemonRoot: join(directory, 'daemon'), statePath: join(directory, 'cleanup.json'), workspaceCandidates: () => [] })
  const plan = await engine.previewFullCleanup(context, assistant.managedFullCleanupCandidates())
  assert.equal(plan.workspaceCount, 5)
  assert.equal(plan.activeCount, 3)
  assert.equal(plan.queuedCount, 1)
  assert.equal(await readFile(safe.file, 'utf8'), 'active permitted')
  const runningRecord = JSON.parse(await readFile(historyFile, 'utf8')).conversations.find(item => item.id === safe.chat.id)
  assert.equal(runningRecord.managedRuntimePending, true)
  await writeFile(stale.file, 'changed after preview issued')
  const applying = engine.applyFullCleanup(context, plan.token, (targets, remove) => assistant.withFullWorkspaceCleanup(context, targets, remove))
  await Promise.all([safe.aborted, unsafe.aborted, timed.aborted, rejected])
  assert.equal(await readFile(safe.file, 'utf8'), 'active permitted')
  assert.throws(() => assistant.reserveRun({ conversationId: null, context, workflow: false }), /当前操作|暂停/)
  safe.finish(); unsafe.finish()
  await Promise.all([safe.done, unsafe.done])
  t.mock.timers.tick(15_000)
  const result = await applying
  assert.equal(result.removedWorkspaces, 2)
  assert.equal(result.stoppedRuns, 1)
  assert.equal(result.cancelledQueued, 1)
  assert.equal(result.skipped, 3)
  for (const item of [safe, queued]) await assert.rejects(readFile(item.file), { code: 'ENOENT' })
  assert.match(await readFile(unsafe.file, 'utf8'), /final output/)
  assert.equal(await readFile(stale.file, 'utf8'), 'changed after preview issued')
  assert.equal(await readFile(manual.file, 'utf8'), 'user-picked path')
  assert.equal(await readFile(timed.file, 'utf8'), 'active until after timeout')
  timed.finish()
  await timed.done
  assert.equal(assistant.snapshot().conversations.find(item => item.id === safe.chat.id).turns.at(-1).reply, 'partial reply')
  assert.ok(!assistant.managedFullCleanupCandidates().some(item => item.path === unsafe.chat.cwd))
  const restarted = start(owner, organizationId, { sharedStore: store })
  assert.ok(!restarted.assistant.managedFullCleanupCandidates().some(item => item.path === unsafe.chat.cwd))
  assert.equal(restarted.history.data.conversations.find(item => item.id === unsafe.chat.id).managedRuntimePending, true)
  const stalePlan = assistant.managedFullCleanupCandidates().find(item => item.path === stale.chat.cwd)
  await assistant.withFullWorkspaceCleanup(context, [stalePlan], async (_path, beforeDelete) => {
    beforeDelete()
    throw new Error('partially deleted directory')
  })
  assert.equal(stale.chat.workspaceRemoved, true)
  assert.equal(stale.chat.sessionId, undefined)
})

test('storage migration restart waits for local execution and blocks admission until shutdown', async t => {
  const { start } = await fixture(t)
  const { assistant } = start()
  assistant.requireInstallation = async () => ({})
  let started, finish, settled
  const working = new Promise(resolve => { started = resolve })
  const untilFinish = new Promise(resolve => { finish = resolve })
  const completed = new Promise(resolve => { settled = resolve })
  assistant.run = async active => {
    started()
    await untilFinish
    await assistant.workspace.finishTurn({ conversationId: active.chat.id, lease: active.lease, state: 'completed', reply: 'Done' })
    settled()
  }
  const input = { conversationId: null, prompt: 'Inspect this work', attachmentIds: [], runtime: { runtimeId: 'codex', access: 'read-only', workspaceMode: 'temporary' } }
  try {
    await assistant.send(input)
    await working
    await assert.rejects(assistant.scheduleStorageRestart(async () => assert.fail('scheduled storage migration during local execution')), /运行和排队请求/)
    await assert.rejects(assistant.scheduleRestart(() => assert.fail('scheduled workspace switch during local execution'), 'Workspace switch blocked'), /Workspace switch blocked/)
    finish()
    await completed
    await new Promise(resolve => setImmediate(resolve))
    await assert.rejects(assistant.scheduleStorageRestart(async () => { throw new Error('cannot persist intent') }), /cannot persist intent/)
    let scheduled = false
    await assistant.scheduleStorageRestart(async () => { scheduled = true })
    assert.equal(scheduled, true)
    await assert.rejects(assistant.send(input), /当前操作结束/)
  } finally {
    finish()
    await assistant.close()
  }
})

test('local execution pause persists, preserves pending schedules, and resumes without claiming while paused', async t => {
  const { start, spaceId } = await fixture(t)
  const { assistant } = start()
  const workspace = assistant.workspace
  const view = workspace.view
  const pending = { id: 'rule-1', occurrence: '2026-11-20T00:00:00Z', agentId: 'agent-1' }
  Object.defineProperty(workspace, 'view', { get: () => ({ ...view, operations: { ...view.operations, pending } }) })
  workspace.refresh = async () => false
  assistant.codex = { state: 'ready' }
  let calls = 0
  assistant.setLocalExecutionEnabled(false)
  await assert.rejects(assistant.send({ conversationId: null, prompt: 'hello', attachmentIds: [] }), /暂停/)
  assistant.send = async input => { calls++; assert.equal(input.operation.occurrence, pending.occurrence); return 'chat' }
  assistant.setLocalExecutionEnabled(false)
  assert.equal(assistant.snapshot().localExecution.enabled, false)
  assert.equal(start().assistant.snapshot().localExecution.enabled, false)
  await assistant.synchronize()
  assert.equal(calls, 0)
  assert.equal(workspace.view.operations.pending, pending)
  await assert.rejects(assistant.compactConversation('chat'), /暂停/)
  assistant.setLocalExecutionEnabled(true)
  await assistant.synchronize()
  assert.equal(calls, 1)
  assert.equal(assistant.snapshot().localExecution.occupied, 0)
  assert.throws(() => assistant.setLocalExecutionEnabled('yes'), /无效/)
  assert.equal(spaceId.length > 0, true)
})

test('pausing does not prevent stopping an existing run', async t => {
  const { start } = await fixture(t)
  const { assistant } = start()
  const controller = new AbortController()
  const turn = { state: 'running' }
  assistant.active.set('test', { kind: 'turn', context: assistant.context(), chat: { id: 'test' }, turn, controller })
  assistant.setLocalExecutionEnabled(false)
  assert.equal(assistant.snapshot().localExecution.occupied, 1)
  assistant.stop()
  assert.equal(controller.signal.aborted, true)
  assert.equal(turn.state, 'stopping')
})

test('local concurrency queues runs, advances FIFO and stops only the selected chat', async t => {
  const { start } = await fixture(t)
  const { assistant } = start()
  assistant.requireInstallation = async () => ({})
  const running = new Map()
  assistant.run = async active => {
    await new Promise(resolve => running.set(active.chat.id, resolve))
    await assistant.workspace.finishTurn({ conversationId: active.chat.id, lease: active.lease,
      state: active.controller.signal.aborted ? 'stopped' : 'completed', reply: '' })
    await assistant.workspace.refresh()
  }
  assert.equal(assistant.snapshot().localExecution.capacity, defaultLocalRunPolicy.maxConcurrent)
  assistant.setLocalRunPolicy({ ...defaultLocalRunPolicy, maxConcurrent: 2 })
  const input = prompt => ({ conversationId: null, prompt, attachmentIds: [], requestId: randomUUID(),
    runtime: { runtimeId: 'codex', access: 'read-only', workspaceMode: 'temporary' } })
  const first = await assistant.send(input('first'))
  const second = await assistant.send(input('second'))
  const thirdPromise = assistant.send(input('third'))
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(assistant.snapshot().localExecution.queued, 1)
  assert.deepEqual(new Set(assistant.snapshot().activeOperations.map(row => row.conversationId)), new Set([first, second]))
  assistant.stop(second)
  assert.equal(assistant.active.get(second).controller.signal.aborted, true)
  assert.equal(assistant.active.get(first).controller.signal.aborted, false)
  running.get(first)()
  const third = await thirdPromise
  assert.equal(assistant.snapshot().localExecution.queued, 0)
  assert.ok(assistant.active.has(third))
  running.get(second)()
  running.get(third)()
  await assistant.close()
})

test('detaching an agent aborts its native run and rejects its queued request', async t => {
  const { start, spaceId, directory } = await fixture(t)
  const { assistant } = start()
  assistant.setLocalRunPolicy({ ...defaultLocalRunPolicy, maxConcurrent: 1 })
  const script = join(directory, 'binding-cli.cjs')
  const log = join(directory, 'binding-cli.log')
  await writeFile(script, `const fs = require('node:fs'), readline = require('node:readline');
    const send = value => console.log(JSON.stringify(value));
    readline.createInterface({ input: process.stdin }).on('line', line => {
      const message = JSON.parse(line), { id, method, params } = message;
      fs.appendFileSync(${JSON.stringify(log)}, line + '\\n');
      const reply = result => send({ id, result });
      if (method === 'initialize') reply({ userAgent: 'codex-cli/0.160.1' });
      else if (method === 'config/read') reply({ config: {} });
      else if (method === 'thread/start' || method === 'thread/resume') reply({ thread: { id: 'binding-thread' }, model: 'fixture', reasoningEffort: 'medium', sandbox: { type: 'readOnly' }, approvalPolicy: params.approvalPolicy });
      else if (method === 'turn/start') { const turn = { id: 'binding-turn', status: 'inProgress', items: [] }; reply({ turn }); send({ method: 'turn/started', params: { threadId: 'binding-thread', turn } }); }
      else if (id !== undefined) reply({ data: [], nextCursor: null });
    });`)
  const executable = join(directory, process.platform === 'win32' ? 'binding-codex.cmd' : 'binding-codex')
  await writeFile(executable, process.platform === 'win32' ? `@"${process.execPath}" "${script}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 })
  assistant.requireInstallation = async () => ({ kind: 'available', via: 'executable', command: executable })
  const base = { description: '', avatar: 'bot', instructions: '', spaceId, machineId: 'local', runtime: { runtimeId: 'codex', access: 'read-only' }, skillPaths: [], mcpConnectionNames: [] }
  const agent = await assistant.saveAgent(null, { ...base, name: 'Binding target' })
  const other = await assistant.saveAgent(null, { ...base, name: 'Binding neighbor' })
  const input = prompt => ({ conversationId: null, agentId: agent.id, prompt, attachmentIds: [], requestId: randomUUID() })
  const conversationId = await assistant.send(input('active'))
  const active = assistant.active.get(conversationId)
  for (let attempt = 0; attempt < 100; attempt++) {
    if ((await readFile(log, 'utf8').catch(() => '')).includes('turn/start')) break
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  assert.match(await readFile(log, 'utf8'), /turn\/start/)
  const queued = assistant.send(input('queued'))
  const rejected = assert.rejects(queued, /未绑定/)
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(assistant.snapshot().localExecution.queued, 1)
  await assistant.workspaceCommand({ type: 'agent.machineBinding', ids: [agent.id], binding: 'unbound' })
  assert.equal(active.controller.signal.aborted, true)
  await rejected
  await active.done
  const detached = assistant.snapshot().agents.find(item => item.id === agent.id)
  assert.equal(detached.machineId, null)
  assert.ok(assistant.snapshot().agents.some(item => item.id === other.id))
  assistant.setAgentLocalRuntime(agent.id, { limits: { chatConcurrency: 2 } })
  assert.equal(assistant.snapshot().agents.find(item => item.id === agent.id).machineId, null)
  await assistant.workspaceCommand({ type: 'agent.machineBinding', ids: [agent.id], binding: 'local' })
  assert.equal(assistant.snapshot().agents.find(item => item.id === agent.id).machineId, 'local')
  const rebound = await assistant.send(input('rebound'))
  assert.ok(assistant.active.has(rebound))
  assistant.stop(rebound)
})

test('pausing rejects queued sends and workflow opt-out preserves scheduled claims', async t => {
  const { start } = await fixture(t)
  const { assistant } = start()
  assistant.setLocalRunPolicy({ ...defaultLocalRunPolicy, maxConcurrent: 1 })
  assistant.requireInstallation = async () => ({})
  let release
  assistant.run = async active => {
    await new Promise(resolve => { release = resolve })
    await assistant.workspace.finishTurn({ conversationId: active.chat.id, lease: active.lease, state: 'completed', reply: '' })
  }
  const input = prompt => ({ conversationId: null, prompt, attachmentIds: [], requestId: randomUUID(),
    runtime: { runtimeId: 'codex', access: 'read-only', workspaceMode: 'temporary' } })
  await assistant.send(input('first'))
  const queued = assistant.send(input('queued'))
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(assistant.snapshot().localExecution.queued, 1)
  assistant.setLocalExecutionEnabled(false)
  await assert.rejects(queued, /暂停|取消/)
  release()
  await assistant.close()

  const { assistant: workflows } = start()
  const workspace = workflows.workspace
  const view = workspace.view
  const pending = { id: 'rule-1', occurrence: '2026-11-20T00:00:00Z', agentId: 'agent-1' }
  Object.defineProperty(workspace, 'view', { get: () => ({ ...view, operations: { ...view.operations, pending } }) })
  workflows.codex = { state: 'ready' }
  workflows.setLocalExecutionEnabled(true)
  workflows.setLocalRunPolicy({ ...defaultLocalRunPolicy, allowWorkflows: false })
  let claims = 0
  workflows.send = async () => { claims++; return 'chat' }
  await workflows.synchronize()
  assert.equal(claims, 0)
  assert.equal(workspace.view.operations.pending, pending)
})

test('cancelling a queued request removes it without creating a team turn', async t => {
  const { start } = await fixture(t)
  const { assistant } = start()
  assistant.setLocalRunPolicy({ ...defaultLocalRunPolicy, maxConcurrent: 1 })
  assistant.requireInstallation = async () => ({})
  let release
  assistant.run = async active => {
    await new Promise(resolve => { release = resolve })
    await assistant.workspace.finishTurn({ conversationId: active.chat.id, lease: active.lease, state: 'completed', reply: '' })
  }
  const requestId = randomUUID()
  const input = prompt => ({ conversationId: null, prompt, attachmentIds: [], requestId: randomUUID(),
    runtime: { runtimeId: 'codex', access: 'read-only', workspaceMode: 'temporary' } })
  await assistant.send(input('active'))
  const count = assistant.workspace.view.conversations.length
  const queued = assistant.send({ ...input('cancelled'), requestId })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(assistant.snapshot().localExecution.queuedRequestIds, [requestId])
  assistant.cancelLocalRun(requestId)
  await assert.rejects(queued, /取消/)
  assert.deepEqual(assistant.snapshot().localExecution.queuedRequestIds, [])
  assert.equal(assistant.workspace.view.conversations.length, count)
  release()
  await assistant.close()
})

test('reducing capacity waits for enough active turns before admitting queued work', async t => {
  const { start } = await fixture(t)
  const { assistant } = start()
  assistant.requireInstallation = async () => ({})
  const running = new Map()
  assistant.run = async active => {
    await new Promise(resolve => running.set(active.chat.id, resolve))
    await assistant.workspace.finishTurn({ conversationId: active.chat.id, lease: active.lease, state: 'completed', reply: '' })
  }
  const input = prompt => ({ conversationId: null, prompt, attachmentIds: [], requestId: randomUUID(),
    runtime: { runtimeId: 'codex', access: 'read-only', workspaceMode: 'temporary' } })
  assistant.setLocalRunPolicy({ ...defaultLocalRunPolicy, maxConcurrent: 2 })
  const first = await assistant.send(input('first'))
  const second = await assistant.send(input('second'))
  assistant.setLocalRunPolicy({ ...defaultLocalRunPolicy, maxConcurrent: 1 })
  const queued = assistant.send(input('third'))
  running.get(first)()
  await assistant.active.get(first).done
  assert.equal(assistant.snapshot().localExecution.queued, 1)
  running.get(second)()
  const third = await queued
  running.get(third)()
  await assistant.close()
})

test('overlapping writable workspaces are rejected before creating a team turn', async t => {
  const { start, directory } = await fixture(t)
  const { assistant } = start()
  assistant.requireInstallation = async () => ({})
  let release
  assistant.run = async active => {
    await new Promise(resolve => { release = resolve })
    await assistant.workspace.finishTurn({ conversationId: active.chat.id, lease: active.lease, state: 'completed', reply: '' })
  }
  assistant.setLocalRunPolicy({ ...defaultLocalRunPolicy, maxConcurrent: 2 })
  assistant.rememberWorkspaceChoice(directory)
  const input = prompt => ({ conversationId: null, prompt, attachmentIds: [], requestId: randomUUID(),
    runtime: { runtimeId: 'codex', access: 'workspace-write', workspaceOverride: directory } })
  await assistant.send(input('first'))
  const count = assistant.workspace.view.conversations.length
  await assert.rejects(assistant.send(input('overlap')), /工作目录正由另一会话使用/)
  assert.equal(assistant.workspace.view.conversations.length, count)
  release()
  await assistant.close()
})

test('skill library records the adding account for new skills and preserves legacy unknown authors', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-skill-author-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const library = new SkillLibrary(directory)
  const input = { name: 'Example', description: '', body: '# Guidance' }
  const legacy = await library.save('account:org', 'space', input)
  const created = await library.save('account:org', 'space', input, 'account-1')
  assert.equal((await library.read('account:org', 'space', legacy.libraryId)).addedById, undefined)
  assert.equal((await library.read('account:org', 'space', created.libraryId)).addedById, 'account-1')
  assert.equal((await library.save('account:org', 'space', { ...input, id: created.libraryId }, 'account-2')).addedById, 'account-1')
  assert.equal((await library.save('account:org', 'space', { ...input, id: legacy.libraryId }, 'account-2')).addedById, undefined)
  assert.deepEqual((await library.list('other:org', 'space')), [])
})

test('Skills.sh URL preview checks target space before and after network access', async t => {
  const { start, spaceId } = await fixture(t)
  const { assistant } = start()
  const workspace = assistant.workspace; const view = workspace.view
  let release; let called = 0
  const oldFetch = assistant.transport
  assistant.transport = async () => { called++; return await new Promise(resolve => { release = () => resolve(new Response(JSON.stringify({ files: [{ path: 'SKILL.md', contents: '---\nname: safe\ndescription: test\n---\n\n# Body' }] }))) }) }
  try {
    await assert.rejects(assistant.previewSkillUrlImport('invalid-space', 'https://skills.sh/a/b/c'), /权限/)
    assert.equal(called, 0)
    const pending = assistant.previewSkillUrlImport(spaceId, 'https://skills.sh/a/b/c')
    await new Promise(resolve => setTimeout(resolve, 0))
    Object.defineProperty(workspace, 'view', { get: () => ({ ...view, spaces: view.spaces.filter(space => space.id !== spaceId) }) })
    release()
    await assert.rejects(pending, /权限/)
    assert.equal(called, 1)
  } finally { assistant.transport = oldFetch }
})

test('Notion connector uses account-scoped credentials and a fixed read-only stdio bridge', async t => {
  const { start, spaceId, historyFile } = await fixture(t)
  const { assistant } = start()
  const setup = assistant.connectorSetup('crewmesh-notion')
  process.env[setup.tokenVariable] = 'ntn_local_test_only'
  loadConnectorCredentials()
  const agent = await assistant.saveAgent(null, { name: 'Notion reader', description: '', avatar: 'code', instructions: '', spaceId, machineId: 'local', runtime: { runtimeId: 'codex', access: 'runtime' }, skillPaths: [], mcpConnectionNames: [] })
  assistant.setAgentConnector(agent.id, 'crewmesh-notion', true)
  const { history } = start()
  const saved = await readFile(historyFile, 'utf8')
  assert.ok(saved.includes(setup.tokenVariable)); assert.equal(saved.includes('ntn_local_test_only'), false)
  const settings = await prepareAgent(history.data.agents.find(item => item.id === agent.id))
  const [server] = resolveAgentMcp(settings.agentMcp)
  assert.equal(server.command, process.execPath); assert.equal(server.env.CREWMESH_NOTION_BRIDGE_TOKEN, 'ntn_local_test_only')
  assert.equal(server.env.ELECTRON_RUN_AS_NODE, '1'); assert.match(server.args[1], /notion_search/)
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.notion.com/v1/search'); assert.equal(options.headers.Authorization, 'Bearer ntn_local_test_only')
    assert.equal(options.headers['Notion-Version'], '2025-09-03'); assert.equal(options.redirect, 'error')
    return Response.json({ results: [] })
  })
  await checkConnector('crewmesh-notion', setup.tokenVariable)
})

test('skill provenance is canonical, persisted, immutable on edit and compatible with older files', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-skill-source-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const library = new SkillLibrary(directory)
  const input = { name: 'Sample', description: '', body: '# Content' }
  const sourceUrl = 'https://skills.sh/vercel-labs/skills/find-skills'
  const created = await library.save('account:org', 'space', { ...input, sourceUrl }, 'account-1')
  assert.equal(created.sourceUrl, sourceUrl)
  assert.equal((await library.read('account:org', 'space', created.libraryId)).sourceUrl, sourceUrl)
  const edited = await library.save('account:org', 'space', { ...input, id: created.libraryId, sourceUrl: 'https://skills.sh/other/repo/another' }, 'account-1')
  assert.equal(edited.sourceUrl, sourceUrl)
  assert.equal((await library.list('account:org', 'space')).find(item => item.libraryId === created.libraryId).sourceUrl, sourceUrl)
  const legacy = await library.save('account:org', 'space', input, 'account-1')
  assert.equal((await library.read('account:org', 'space', legacy.libraryId)).sourceUrl, undefined)
  assert.equal((await library.save('account:org', 'space', { ...input, id: legacy.libraryId, sourceUrl }, 'account-1')).sourceUrl, undefined)
  for (const invalid of ['https://www.skills.sh/a/b/c', 'https://skills.sh/a/b/c?redirect=x', 'https://skills.sh/a/b/../c', 'https://evil.example/a/b/c', 'http://skills.sh/a/b/c']) await assert.rejects(library.save('account:org', 'space', { ...input, sourceUrl: invalid }), /来源/)
})


test('skill packages retain support files and immutable paths across edits and reload', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-skill-package-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const library = new SkillLibrary(directory)
  const input = { name: 'Package', description: '', body: '# Body', supportFiles: [
    { path: 'references/help.md', encoding: 'utf8', content: 'Help', size: 4 },
    { path: 'assets/binary.dat', encoding: 'base64', content: 'AP8B', size: 3 },
  ] }
  const created = await library.save('account:org', 'space', input, 'actor')
  assert.equal(created.fileCount, 3)
  assert.deepEqual((await readFile(join(created.path, '..', 'assets', 'binary.dat'))), Buffer.from([0, 255, 1]))
  const edited = await library.save('account:org', 'space', { id: created.libraryId, name: 'Edited', description: '', body: '# New' }, 'actor')
  assert.equal(edited.path, created.path)
  assert.deepEqual(edited.supportFiles, created.supportFiles)
  assert.equal((await new SkillLibrary(directory).read('account:org', 'space', created.libraryId)).fileCount, 3)
  await assert.rejects(library.save('account:org', 'space', { ...input, id: created.libraryId }, 'actor'), /不能替换/)
  for (const path of ['../bad', 'dir/CON.txt', 'dir/a:secret', 'dir/trailing.', 'SKILL.MD']) {
    await assert.rejects(library.save('account:org', 'space', { ...input, supportFiles: [{ path, encoding: 'utf8', content: 'x', size: 1 }] }, 'actor'))
  }
  await assert.rejects(library.save('account:org', 'space', { ...input, supportFiles: [{ path: 'A/x', encoding: 'utf8', content: '', size: 0 }, { path: 'a/y', encoding: 'utf8', content: '', size: 0 }] }, 'actor'), /冲突/)
  await assert.rejects(library.save('account:org', 'space', { ...input, supportFiles: [{ path: 'x', encoding: 'base64', content: 'AA==', size: 5 }] }, 'actor'), /大小/)
  assert.equal((await library.list('account:org', 'space')).length, 1)
})

test('a selected skill folder previews immutable files and rechecks access after the picker', async t => {
  const { directory, start, store, owner, organizationId, spaceId } = await fixture(t)
  const { assistant } = start(owner, organizationId, { sharedStore: store })
  const folder = join(directory, 'selected')
  const guide = join(folder, 'references', 'guide.md')
  await mkdir(join(folder, 'references'), { recursive: true })
  assert.equal(await assistant.chooseSpaceSkillFolder(spaceId, async () => undefined), null)
  await assert.rejects(assistant.chooseSpaceSkillFolder(spaceId, async () => folder), /根目录中包含 SKILL.md/)
  const main = join(folder, 'SKILL.md')
  await writeFile(main, '# Missing metadata')
  await assert.rejects(assistant.chooseSpaceSkillFolder(spaceId, async () => folder), /元数据/)
  await writeFile(main, '---\nname: Folder fixture\ndescription: Verify package files\n---\n\n# Review')
  await writeFile(guide, 'Original guide')
  const preview = await assistant.chooseSpaceSkillFolder(spaceId, async () => folder)
  assert.equal(preview.name, 'selected')
  assert.deepEqual(preview.input.supportFiles.map(file => file.path), ['references/guide.md'])
  assert.deepEqual(await assistant.listSpaceSkills(spaceId), [])
  await writeFile(guide, 'Edited after preview')
  const saved = await assistant.saveSpaceSkillBatchItem(spaceId, owner.account.id, organizationId, randomUUID(), preview.input)
  assert.equal((await assistant.readSpaceSkill(spaceId, saved.libraryId)).supportFiles[0].content, 'Original guide')
  await assert.rejects(assistant.chooseSpaceSkillFolder(spaceId, async () => {
    store.command(owner.token, organizationId, { type: 'space.archive', id: spaceId, archived: true })
    return folder
  }), /技能权限/)
  await assert.rejects(assistant.chooseSpaceSkillFolder(spaceId, async () => assert.fail('No picker without write access')), /技能权限/)
})

test('batch skill requests survive retry, restart and attachment encoding differences', async t => {
  const { start, owner, organizationId, spaceId } = await fixture(t)
  const { assistant } = start()
  const requestId = randomUUID()
  const attachment = { path: 'references/note.txt', encoding: 'utf8', content: 'fixture', size: 7 }
  const input = { name: 'Batch fixture', description: 'A local skill', body: '# Batch instructions', supportFiles: [attachment] }
  const save = (app, request, fields = input) => app.saveSpaceSkillBatchItem(spaceId, owner.account.id, organizationId, request, fields)

  await assert.rejects(assistant.saveSpaceSkillBatchItem(spaceId, 'different-account', organizationId, requestId, input), /账号或组织/)
  assert.deepEqual(await assistant.listSpaceSkills(spaceId), [])
  const first = await save(assistant, requestId)
  const equivalent = { ...input, supportFiles: [{ ...attachment, encoding: 'base64', content: Buffer.from('fixture').toString('base64') }] }
  const { assistant: reopened } = start()
  assert.deepEqual(await save(reopened, requestId, equivalent), first)
  await assert.rejects(save(reopened, requestId, { ...input, body: '# Different instructions' }), /不同的技能内容/)
  await assert.rejects(save(reopened, randomUUID(), { ...input, name: 'ＢＡＴＣＨ ＦＩＸＴＵＲＥ' }), /同名技能/)
  assert.deepEqual(await reopened.listSpaceSkills(spaceId), [first])
  const persisted = await reopened.readSpaceSkill(spaceId, first.libraryId)
  assert.equal(persisted.body, input.body)
  assert.deepEqual(persisted.supportFiles, [attachment])
  await Promise.all([assistant.close(), reopened.close()])
})

test('batch skill saves serialize name conflicts and do not commit after access changes', async t => {
  const { directory } = await fixture(t)
  const library = new SkillLibrary(join(directory, 'batch-test'))
  const input = { name: 'Shared name', description: '', body: '# Example' }
  const result = await Promise.allSettled([
    library.saveBatchItem('account:org', 'space', randomUUID(), input, 'account'),
    library.saveBatchItem('account:org', 'space', randomUUID(), { ...input, name: 'SHARED NAME' }, 'account'),
  ])
  assert.equal(result.filter(item => item.status === 'fulfilled').length, 1)
  assert.match(result.find(item => item.status === 'rejected').reason.message, /同名技能/)
  const independent = await library.saveBatchItem('another-account:org', 'space', randomUUID(), input, 'another-account')
  assert.notEqual(independent.path, result.find(item => item.status === 'fulfilled').value.path)

  let checks = 0
  await assert.rejects(library.saveBatchItem('account:org', 'space', randomUUID(), { ...input, name: 'Permission changed' }, 'account', () => {
    if (++checks === 2) throw new Error('Fixture lost write access')
  }), /lost write access/)
  assert.equal(checks, 2)
  assert.deepEqual((await library.list('account:org', 'space')).map(item => item.name), ['Shared name'])
})

test('UTF-8 BOM in supporting files is saved byte-for-byte', async t => {
  const { encodeSupportFile, validateSupportFiles } = await vite.ssrLoadModule('/src/shared/skill-package.ts')
  const bytes = Buffer.from([0xef, 0xbb, 0xbf, 0x41])
  const file = encodeSupportFile('references/bom.txt', bytes)
  assert.equal(file.encoding, 'utf8')
  assert.equal(file.content, '\ufeffA')
  assert.deepEqual(validateSupportFiles([file], 1)[0].bytes, bytes)
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-skill-bom-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const library = new SkillLibrary(directory)
  const saved = await library.save('account:org', 'space', { name: 'BOM', description: '', body: '# Body', supportFiles: [file] }, 'actor')
  assert.deepEqual(await readFile(join(saved.path, '..', 'references', 'bom.txt')), bytes)
  assert.equal((await library.read('account:org', 'space', saved.libraryId)).supportFiles[0].content, '\ufeffA')
})

test('near-limit URL skills remain previewable and can be shortened to save', async t => {
  const { previewSkillUrl } = await vite.ssrLoadModule('/src/main/skill-url-import.ts')
  const directory = await mkdtemp(join(tmpdir(), 'crewmesh-skill-limit-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const header = '---\nname: x\n---\n'
  const source = header + 'a'.repeat(16384 - Buffer.byteLength(header))
  const preview = await previewSkillUrl('https://skills.sh/a/b/c', async () => new Response(JSON.stringify({ files: [{ path: 'SKILL.md', contents: source }] })))
  const library = new SkillLibrary(directory)
  await assert.rejects(library.save('account:org', 'space', preview, 'actor'), /缩短/)
  const saved = await library.save('account:org', 'space', { ...preview, body: preview.body.slice(0, -512) }, 'actor')
  assert.ok(saved.body.length > 0)
})

test('Agent local runtime encrypts credentials, survives editing and merges over machine settings', async t => {
  const { start, spaceId, historyFile, store, owner, organizationId } = await fixture(t)
  const reverse = bytes => Buffer.from(bytes).reverse()
  const encryption = { isEncryptionAvailable: () => true, encryptString: value => reverse(Buffer.from(value)), decryptString: value => reverse(value).toString() }
  const { assistant, history } = start(owner, organizationId, { encryption })
  const input = { name: 'Runtime Agent', description: '', avatar: 'bot', instructions: '', spaceId, machineId: 'local', runtime: { runtimeId: 'codex', access: 'runtime' }, skillPaths: [], mcpConnectionNames: [] }
  const agent = await assistant.saveAgent(null, input)
  const { updateCodexRuntimeSettings } = await vite.ssrLoadModule('/src/main/codex-launch-settings.ts')
  history.data.codexRuntimeSettings = updateCodexRuntimeSettings(undefined, {
    parameters: [{ key: 'model_reasoning_effort', value: 'low' }, { key: 'personality', value: 'friendly' }],
    environment: [{ name: 'SHARED_TEST', value: 'machine_secret' }, { name: 'MACHINE_ONLY', value: 'machine_only_secret' }],
  }, encryption)
  await assistant.setAgentLocalRuntime(agent.id, {
    parameters: [{ key: 'model_reasoning_effort', value: 'high' }],
    environment: [{ name: 'SHARED_TEST', value: 'agent_secret' }, { name: 'AGENT_ONLY', value: 'agent_only_secret' }],
    limits: { taskConcurrency: 2, chatConcurrency: 3, queueTimeoutHours: 4 },
  })
  const launch = assistant.codexLaunch(agent.id)
  assert.deepEqual(Object.fromEntries(launch.parameters.map(row => [row.key, row.value])), { model_reasoning_effort: 'high', personality: 'friendly' })
  assert.deepEqual(launch.environment, { SHARED_TEST: 'agent_secret', MACHINE_ONLY: 'machine_only_secret', AGENT_ONLY: 'agent_only_secret' })
  for (const secret of ['agent_secret', 'agent_only_secret']) {
    assert.ok(!(await readFile(historyFile, 'utf8')).includes(secret))
    assert.ok(!JSON.stringify(store.snapshot(owner.token, organizationId)).includes(secret))
    assert.ok(!JSON.stringify(assistant.snapshot()).includes(secret))
  }
  await assistant.saveAgent(agent.id, { ...input, name: 'Renamed' })
  const restarted = start(owner, organizationId, { encryption }).assistant
  assert.equal(restarted.codexLaunch(agent.id).environment.SHARED_TEST, 'agent_secret')
  assert.deepEqual(restarted.snapshot().agents.find(item => item.id === agent.id).localRuntime.limits, { taskConcurrency: 2, chatConcurrency: 3, queueTimeoutHours: 4 })
  await restarted.setAgentLocalRuntime(agent.id, { environment: [{ name: 'SHARED_TEST' }, { name: 'AGENT_ONLY' }] })
  assert.equal(restarted.codexLaunch(agent.id).environment.AGENT_ONLY, 'agent_only_secret')
  await assert.rejects(async () => restarted.setAgentLocalRuntime('missing-agent', { limits: { chatConcurrency: 1 } }))
  const guest = await store.authenticate({ type: 'register', name: 'Guest', email: 'runtime-guest@example.test', password: 'temporary-test-password' })
  await assert.rejects(async () => start(guest, organizationId, { encryption }).assistant.setAgentLocalRuntime(agent.id, { limits: { chatConcurrency: 1 } }))
})

test('Agent task and chat slots are independent, eligible requests advance FIFO, and expired requests create no turn', async t => {
  const { start, store, owner, organizationId, spaceId } = await fixture(t)
  const taskIds = ['one', 'two'].map(title => store.command(owner.token, organizationId, { type: 'task.create', spaceId, input: { title, description: '' } }).id)
  const { assistant } = start()
  const agent = await assistant.saveAgent(null, { name: 'Limited', description: '', avatar: 'bot', instructions: '', spaceId, machineId: 'local', runtime: { runtimeId: 'codex', access: 'runtime' }, skillPaths: [], mcpConnectionNames: [] })
  await assistant.setAgentLocalRuntime(agent.id, { limits: { taskConcurrency: 1, chatConcurrency: 1, queueTimeoutHours: 1 } })
  assistant.setLocalRunPolicy({ ...defaultLocalRunPolicy, maxConcurrent: 4 })
  assistant.requireInstallation = async () => ({})
  const running = new Map()
  assistant.run = async active => {
    await new Promise(resolve => running.set(active.chat.id, resolve))
    await assistant.workspace.finishTurn({ conversationId: active.chat.id, lease: active.lease, state: 'completed', reply: '' })
  }
  const input = (prompt, extra = {}) => ({ conversationId: null, prompt, attachmentIds: [], requestId: randomUUID(), agentId: agent.id, runtime: { runtimeId: 'codex', access: 'read-only', workspaceMode: 'temporary' }, ...extra })
  const firstChat = await assistant.send(input('first chat'))
  const queuedChat1 = assistant.send(input('second chat'))
  const queuedChat2 = assistant.send(input('third chat'))
  const task = await assistant.send(input('first task', { taskId: taskIds[0] }))
  const expired = assistant.send(input('expired task', { taskId: taskIds[1] }))
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(assistant.runQueue.length, 3)
  const count = assistant.workspace.view.conversations.length
  assistant.runQueue.at(-1).expiresAt = Date.now() - 1
  assistant.drainRuns()
  await assert.rejects(expired, /超时|过期/)
  assert.equal(assistant.workspace.view.conversations.length, count)
  running.get(firstChat)()
  const secondChat = await queuedChat1
  assert.equal(assistant.runQueue.length, 1)
  running.get(secondChat)()
  const thirdChat = await queuedChat2
  running.get(task)()
  running.get(thirdChat)()
  await assistant.close()
})

test('closed Agent work hours queue runs without blocking another Agent and changes wake the queue', async t => {
  const { start, spaceId } = await fixture(t)
  const { assistant } = start()
  const base = { description: '', avatar: 'bot', instructions: '', spaceId, machineId: 'local', runtime: { runtimeId: 'codex', access: 'runtime' }, skillPaths: [], mcpConnectionNames: [] }
  const closed = await assistant.saveAgent(null, { ...base, name: 'Closed' })
  const other = await assistant.saveAgent(null, { ...base, name: 'Other' })
  const tomorrow = (new Date().getUTCDay() + 1) % 7
  await assistant.setAgentLocalRuntime(closed.id, { limits: { workHours: { enabled: true, days: [tomorrow], start: '00:00', end: '23:59', timeZone: 'UTC' } } })
  assistant.setLocalRunPolicy({ ...defaultLocalRunPolicy, maxConcurrent: 4 })
  assistant.requireInstallation = async () => ({})
  const running = new Map()
  assistant.run = async active => {
    await new Promise(resolve => running.set(active.chat.id, resolve))
    await assistant.workspace.finishTurn({ conversationId: active.chat.id, lease: active.lease, state: 'completed', reply: '' })
  }
  const input = agentId => ({ conversationId: null, prompt: 'work', attachmentIds: [], requestId: randomUUID(), agentId, runtime: { runtimeId: 'codex', access: 'read-only', workspaceMode: 'temporary' } })
  const waiting = assistant.send(input(closed.id))
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(assistant.runQueue.length, 1)
  const otherChat = await assistant.send(input(other.id))
  assert.equal(assistant.runQueue.length, 1)
  await assistant.setAgentLocalRuntime(closed.id, { limits: {} })
  const closedChat = await waiting
  assert.equal(assistant.runQueue.length, 0)
  running.get(otherChat)()
  running.get(closedChat)()
  await assistant.close()
})

test('closed work hours defer pending automation without blocking synchronization or active lease checks', async t => {
  const { start, spaceId } = await fixture(t)
  const { assistant } = start()
  const agent = await assistant.saveAgent(null, { name: 'Scheduled', description: '', avatar: 'bot', instructions: '', spaceId, machineId: 'local', runtime: { runtimeId: 'codex', access: 'runtime' }, skillPaths: [], mcpConnectionNames: [] })
  const tomorrow = (new Date().getUTCDay() + 1) % 7
  await assistant.setAgentLocalRuntime(agent.id, { limits: { workHours: { enabled: true, days: [tomorrow], start: '00:00', end: '23:59', timeZone: 'UTC' } } })
  assistant.setLocalRunPolicy({ ...defaultLocalRunPolicy, maxConcurrent: 4, allowWorkflows: true })
  assistant.codex = { state: 'ready' }
  const workspace = assistant.workspace, view = workspace.view
  const pending = { id: 'rule-closed', occurrence: '2026-11-20T00:00:00Z', agentId: agent.id }
  Object.defineProperty(workspace, 'view', { get: () => ({ ...view, conversations: [{ id: 'active', sharing: { canSend: true } }], operations: { ...view.operations, pending } }) })
  let refreshes = 0, checks = 0, sends = 0
  workspace.refresh = async () => { refreshes++; return false }
  workspace.checkRun = async () => { checks++; return true }
  const active = { kind: 'turn', context: assistant.context(), chat: { id: 'active' }, lease: 'lease', controller: new AbortController(), lastConfirmedAt: Date.now() }
  assistant.active.set('active', active)
  assistant.send = async () => { sends++; return 'chat' }
  await assistant.synchronize()
  await assistant.synchronize()
  assert.equal(refreshes, 2)
  assert.equal(checks, 2)
  assert.equal(sends, 0)
  assert.equal(assistant.runQueue.length, 0)
  assert.equal(workspace.view.operations.pending, pending)
  assert.equal(active.controller.signal.aborted, false)
  assistant.publish = () => {}
  await assistant.setAgentLocalRuntime(agent.id, { limits: {} })
  await assistant.synchronize()
  assert.equal(checks, 3)
  assert.equal(sends, 1)
  assistant.active.delete('active')
  await assistant.close()
})

test('closed delegate is refused before creating a crew child stage', async t => {
  const { start, spaceId } = await fixture(t)
  const { assistant } = start()
  const agent = await assistant.saveAgent(null, { name: 'Delegate', description: '', avatar: 'bot', instructions: '', spaceId, machineId: 'local', runtime: { runtimeId: 'codex', access: 'runtime' }, skillPaths: [], mcpConnectionNames: [] })
  const tomorrow = (new Date().getUTCDay() + 1) % 7
  await assistant.setAgentLocalRuntime(agent.id, { limits: { workHours: { enabled: true, days: [tomorrow], start: '00:00', end: '23:59', timeZone: 'UTC' } } })
  let confirmed = 0, stages = 0
  assistant.confirmRun = async () => { confirmed++ }
  assistant.workspace.beginCrewDelegate = async () => { stages++; throw new Error('unexpected child stage') }
  const active = { chat: { id: 'lead-chat', agent: { id: 'lead' } }, turn: {}, lease: 'lease', controller: new AbortController() }
  await assert.rejects(assistant.performCrewRelay(active, agent.id, 'Review', Date.now() + 60_000, 1), /工作时段/)
  assert.equal(confirmed, 1)
  assert.equal(stages, 0)
  assert.equal(active.delegateSeat, undefined)
  assert.equal(active.turn.crewRelay, undefined)
  await assistant.close()
})

test('variant skill overrides survive empty saves and can atomically restore live inheritance', async t => {
  const { start, store, owner, organizationId, spaceId } = await fixture(t)
  const { assistant, history } = start(owner, organizationId, { sharedStore: store })
  const base = { description: '', avatar: 'bot', instructions: '', spaceId, machineId: 'local', runtime: { runtimeId: 'codex', access: 'read-only' }, skillPaths: [], mcpConnectionNames: [] }
  const source = await assistant.saveSpaceSkill(spaceId, { name: 'Source skill', description: 'Source', body: 'Use the source procedure.' })
  const replacement = await assistant.saveSpaceSkill(spaceId, { name: 'Local skill', description: 'Variant', body: 'Use the local procedure.' })
  const parent = await assistant.saveAgent(null, { ...base, name: 'Source', skillPaths: [source.path] })
  const { id } = store.command(owner.token, organizationId, { type: 'agent.duplicate', id: parent.id, spaceId, variant: true })
  const child = instance => instance.snapshot().agents.find(item => item.id === id)
  assert.equal(child(assistant).skillInheritance, 'parent')
  assert.deepEqual(child(assistant).skills.map(item => item.path), [source.path])
  assert.throws(() => assistant.setVariantInheritance(parent.id, 'skills', false), /不支持/)

  assistant.setVariantInheritance(id, 'skills', false)
  await assistant.saveAgent(id, { ...base, name: 'Variant' })
  assert.equal(child(assistant).skillInheritance, 'local')
  assert.deepEqual(child(assistant).skills, [])
  await assistant.saveAgent(id, { ...base, name: 'Variant', skillPaths: [replacement.path] })
  assert.deepEqual(child(assistant).skills.map(item => item.path), [replacement.path])
  await assert.rejects(assistant.saveAgent(id, { ...base, name: 'Stale save', expectedLocalSkillPaths: [] }), /技能来源或列表已在其他位置更改/)
  assert.equal(child(assistant).name, 'Variant')
  assert.deepEqual(child(assistant).skills.map(item => item.path), [replacement.path])

  delete history.data.agents.find(item => item.id === id).localVariantSkills
  assert.equal(child(assistant).skillInheritance, 'local')
  const save = history.save.bind(history)
  history.save = () => { throw new Error('simulated storage failure') }
  assert.throws(() => assistant.setVariantInheritance(id, 'skills', true), /simulated storage failure/)
  assert.deepEqual(child(assistant).skills.map(item => item.path), [replacement.path])
  history.save = save
  assistant.setVariantInheritance(id, 'skills', true)
  assert.deepEqual(history.data.agents.find(item => item.id === id).skills, [])
  const reopened = start(owner, organizationId).assistant
  assert.equal(child(reopened).skillInheritance, 'parent')
  assert.deepEqual(child(reopened).skills.map(item => item.path), [source.path])
  await reopened.workspaceCommand({ type: 'agent.archive', id: parent.id, archived: true })
  assert.equal(child(reopened).skillInheritance, 'unavailable')
  assert.deepEqual(child(reopened).skills, [])
  reopened.setVariantInheritance(id, 'skills', false)
  assert.equal(child(reopened).skillInheritance, 'local')
  assert.deepEqual(child(reopened).skills, [])
  await reopened.close()
  await assistant.close()
})

test('variant runtime inherits masked settings, preserves local overrides and survives restart', async t => {
  const { start, spaceId, store, owner, organizationId, historyFile, directory } = await fixture(t)
  const reverse = bytes => Buffer.from(bytes).reverse()
  const encryption = { isEncryptionAvailable: () => true, encryptString: value => reverse(Buffer.from(value)), decryptString: value => reverse(value).toString() }
  let assistant = start(owner, organizationId, { encryption }).assistant
  const base = { description: '', avatar: 'bot', instructions: '', spaceId, machineId: 'local', runtime: { runtimeId: 'codex', access: 'runtime' }, skillPaths: [], mcpConnectionNames: [] }
  const parent = await assistant.saveAgent(null, { ...base, name: 'Runtime parent' })
  const currentStore = new TeamStore(join(directory, 'workspace.json'), '本机')
  const childId = currentStore.command(owner.token, organizationId, { type: 'agent.duplicate', id: parent.id, spaceId, variant: true }).id
  assistant = start(owner, organizationId, { encryption }).assistant
  const hours = { enabled: true, days: [1], start: '09:00', end: '17:00', timeZone: 'UTC' }
  await assistant.setAgentLocalRuntime(parent.id, { parameters: [{ key: 'personality', value: 'friendly' }], environment: [{ name: 'INHERITED_SECRET', value: 'parent-secret-value' }], limits: { workHours: hours, taskConcurrency: 5 } })
  let child = assistant.snapshot().agents.find(item => item.id === childId)
  assert.deepEqual(child.localRuntimeInheritance, { parameters: 'parent', environment: 'parent', workHours: 'parent' })
  assert.deepEqual(child.inheritedLocalRuntime.parameters, [{ key: 'personality', value: 'friendly' }])
  assert.deepEqual(child.inheritedLocalRuntime.environment, ['INHERITED_SECRET'])
  assert.deepEqual(child.inheritedLocalRuntime.limits.workHours, hours)
  assert.equal(assistant.codexLaunch(childId).environment.INHERITED_SECRET, 'parent-secret-value')
  assert.equal(assistant.codexLaunch(childId).parameters.find(row => row.key === 'personality').value, 'friendly')
  assert.ok(!JSON.stringify(assistant.snapshot()).includes('parent-secret-value'))
  await assistant.setAgentLocalRuntime(childId, { inheritance: { parameters: 'local', environment: 'local', workHours: 'local' }, parameters: [{ key: 'personality', value: 'pragmatic' }], environment: [{ name: 'CHILD_SECRET', value: 'child-secret-value' }], limits: { taskConcurrency: 1, workHours: { ...hours, enabled: false } } })
  await assistant.setAgentLocalRuntime(childId, { inheritance: { parameters: 'parent', environment: 'parent', workHours: 'parent' } })
  assistant = start(owner, organizationId, { encryption }).assistant
  child = assistant.snapshot().agents.find(item => item.id === childId)
  assert.equal(child.localRuntime.limits.taskConcurrency, 1)
  assert.deepEqual(child.localRuntime.environment, ['CHILD_SECRET'])
  assert.equal(assistant.codexLaunch(childId).environment.INHERITED_SECRET, 'parent-secret-value')
  await assistant.setAgentLocalRuntime(childId, { inheritance: { parameters: 'local', environment: 'local', workHours: 'local' } })
  assert.equal(assistant.codexLaunch(childId).environment.CHILD_SECRET, 'child-secret-value')
  assert.equal(assistant.codexLaunch(childId).parameters.find(row => row.key === 'personality').value, 'pragmatic')
  assert.equal(assistant.snapshot().agents.find(item => item.id === childId).localRuntime.limits.workHours.enabled, false)
  const persisted = await readFile(historyFile, 'utf8')
  assert.ok(!persisted.includes('parent-secret-value') && !persisted.includes('child-secret-value'))
})

test('inherited work hours wake queued variants while their own quotas remain independent', async t => {
  const { start, spaceId, owner, organizationId, directory } = await fixture(t)
  let { assistant } = start()
  const base = { description: '', avatar: 'bot', instructions: '', spaceId, machineId: 'local', runtime: { runtimeId: 'codex', access: 'runtime' }, skillPaths: [], mcpConnectionNames: [] }
  const parent = await assistant.saveAgent(null, { ...base, name: 'Schedule parent' })
  const currentStore = new TeamStore(join(directory, 'workspace.json'), '本机')
  const childId = currentStore.command(owner.token, organizationId, { type: 'agent.duplicate', id: parent.id, spaceId, variant: true }).id
  assistant = start().assistant
  const tomorrow = (new Date().getUTCDay() + 1) % 7
  await assistant.setAgentLocalRuntime(parent.id, { limits: { taskConcurrency: 5, chatConcurrency: 5, workHours: { enabled: true, days: [tomorrow], start: '00:00', end: '23:59', timeZone: 'UTC' } } })
  await assistant.setAgentLocalRuntime(childId, { limits: { chatConcurrency: 1 } })
  assistant.setLocalRunPolicy({ ...defaultLocalRunPolicy, maxConcurrent: 4 })
  assistant.requireInstallation = async () => ({})
  const running = new Map()
  assistant.run = async active => { await new Promise(resolve => running.set(active.chat.id, resolve)); await assistant.workspace.finishTurn({ conversationId: active.chat.id, lease: active.lease, state: 'completed', reply: '' }) }
  const input = () => ({ conversationId: null, prompt: 'work', attachmentIds: [], requestId: randomUUID(), agentId: childId, runtime: { runtimeId: 'codex', access: 'read-only', workspaceMode: 'temporary' } })
  const first = assistant.send(input()); const second = assistant.send(input())
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(assistant.runQueue.length, 2)
  await assistant.setAgentLocalRuntime(parent.id, { limits: {} })
  const firstChat = await first
  assert.equal(assistant.runQueue.length, 1)
  running.get(firstChat)()
  const secondChat = await second
  running.get(secondChat)()
  await assistant.close()
})

test('inherited runtime secrets are scoped to the account and a source-bound run lease', async t => {
  const { start, spaceId, owner, organizationId, directory } = await fixture(t)
  const bytes = value => Buffer.from(value).reverse()
  const options = { encryption: { isEncryptionAvailable: () => true, encryptString: value => bytes(value), decryptString: value => bytes(value).toString() } }
  const { assistant: creator } = start(owner, organizationId, options)
  const parent = await creator.saveAgent(null, { name: 'Source', description: '', avatar: 'bot', instructions: '', spaceId, machineId: 'local', runtime: { runtimeId: 'codex', access: 'read-only' }, skillPaths: [], mcpConnectionNames: [] })
  await creator.setAgentLocalRuntime(parent.id, { environment: [{ name: 'SOURCE_TOKEN', value: 'synthetic-test-token' }] })
  const current = new TeamStore(join(directory, 'workspace.json'), '本机')
  const command = input => current.command(owner.token, organizationId, input)
  const variant = command({ type: 'agent.duplicate', id: parent.id, spaceId, variant: true }).id
  const member = await current.authenticate({ type: 'register', name: 'Colleague', email: 'variant-colleague@example.test', password: 'temporary-test-password' })
  const invitation = command({ type: 'organization.invite', role: 'member', spaces: [spaceId] })
  current.command(member.token, organizationId, { type: 'organization.join', code: invitation.code })
  for (const id of [parent.id, variant]) command({ type: 'agent.policy', id, spaceId, visibility: 'private', grants: [{ accountId: member.account.id, permission: 'manage' }], clone: 'manage', variant: 'manage' })
  const colleague = start(member, organizationId, options).assistant
  assert.equal(colleague.snapshot().agents.find(item => item.id === variant).localRuntimeInheritance.environment, 'parent')
  assert.equal(colleague.snapshot().agents.find(item => item.id === variant).inheritedLocalRuntime, undefined)
  assert.equal(colleague.codexLaunch(variant).environment.SOURCE_TOKEN, undefined)
  const { assistant } = start(owner, organizationId, options)
  assistant.requireInstallation = async () => ({})
  const begun = Promise.withResolvers()
  assistant.run = async active => {
    begun.resolve(active)
    await new Promise(resolve => active.controller.signal.addEventListener('abort', resolve, { once: true }))
  }
  const id = await assistant.send({ conversationId: null, prompt: 'Inspect', attachmentIds: [], agentId: variant, runtime: { runtimeId: 'codex', access: 'read-only', workspaceMode: 'temporary' } })
  const active = await begun.promise
  assert.equal(active.chat.id, id)
  assert.equal(active.variantRuntimeParentId, parent.id)
  assert.equal(assistant.codexLaunch(variant, active.variantRuntimeParentId).environment.SOURCE_TOKEN, 'synthetic-test-token')
  assert.equal(assistant.codexLaunch(variant, null).environment.SOURCE_TOKEN, undefined)
  await assistant.workspaceCommand({ type: 'agent.archive', id: parent.id, archived: true })
  await assistant.synchronize()
  assert.equal(active.controller.signal.aborted, true)
  assert.equal(assistant.snapshot().agents.find(item => item.id === variant).localRuntimeInheritance.environment, 'unavailable')
  assert.equal(assistant.codexLaunch(variant, parent.id).environment.SOURCE_TOKEN, undefined)
  await assistant.close()
})

test('a native plan receives a scoped answer, records the plan and can continue in Default mode', { timeout: 20_000 }, async t => {
  const { start, directory, spaceId, historyFile } = await fixture(t)
  const { assistant } = start()
  const script = join(directory, 'plan-server.cjs')
  const log = join(directory, 'plan-wire.jsonl')
  await writeFile(script, `const fs = require('node:fs'), readline = require('node:readline');
    const send = value => console.log(JSON.stringify(value));
    let threadId = 'native-thread', turnId = 'native-plan';
    const finish = (item) => {
      send({ method:'item/completed', params:{threadId,turnId,item} });
      send({ method:'turn/completed', params:{threadId,turn:{id:turnId,status:'completed',items:[item]}} });
    };
    readline.createInterface({ input:process.stdin }).on('line', line => {
      const message = JSON.parse(line), {id, method, params} = message;
      fs.appendFileSync(${JSON.stringify(log)}, line+'\\n');
      const reply = result => send({id,result});
      if (method==='initialize') reply({userAgent:'codex-cli/0.160.1'});
      else if (method==='config/read') reply({config:{mcp_servers:{example:{command:'record-test-only'}}}});
      else if (method==='collaborationMode/list') reply({data:[{mode:'default',name:'Default'},{mode:'plan',name:'Plan'}]});
      else if (method==='thread/start' || method==='thread/resume') reply({thread:{id:threadId},model:'fixture-model',reasoningEffort:'medium',sandbox:{type:params.sandbox==='workspace-write' ? 'workspaceWrite' : 'readOnly'},approvalPolicy:params.approvalPolicy,approvalsReviewer:params.approvalsReviewer});
      else if (method==='turn/start') {
        const plan = params.collaborationMode?.mode==='plan';
        turnId = plan ? 'native-plan' : 'native-default';
        const turn = {id:turnId,status:'inProgress',items:[]};
        reply({turn});
        send({method:'turn/started',params:{threadId,turn}});
        if (plan) send({id:33,method:'item/tool/requestUserInput',params:{threadId,turnId,itemId:'q',questions:[
          {id:'target',header:'Target',question:'Choose scope',isOther:false,isSecret:false,options:[{label:'A',description:'First'}]},
          {id:'private',header:'Preference',question:'Enter a value',isOther:true,isSecret:true,options:null}
        ]}});
        else finish({type:'agentMessage',id:'answer',text:'Default mode result'});
      } else if (id===33 && message.result) finish({type:'plan',id:'plan',text:'# Proposed plan\\n\\n1. Inspect the project.'});
      else if (id!==undefined) reply({data:[],nextCursor:null});
    });`)
  const executable = join(directory, process.platform === 'win32' ? 'codex.cmd' : 'codex')
  await writeFile(executable, process.platform === 'win32' ? `@"${process.execPath}" "${script}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 })
  assistant.requireInstallation = async () => ({ kind: 'available', via: 'executable', command: executable })
  const agent = await assistant.saveAgent(null, { name: 'Planner', description: '', avatar: 'bot', instructions: '', spaceId, machineId: 'local', runtime: { runtimeId: 'codex', access: 'workspace-write', collaborationMode: 'plan' }, skillPaths: [], mcpConnectionNames: [] })
  const conversationId = await assistant.send({ conversationId: null, agentId: agent.id, prompt: 'Plan the work', attachmentIds: [] })
  const active = assistant.active.get(conversationId)
  let request
  for (let attempt = 0; !request && attempt < 100; attempt++) {
    request = assistant.snapshot().pendingUserInput[0]
    if (!request) await new Promise(resolve => setTimeout(resolve, 25))
  }
  assert.ok(request, active?.turn.error ?? 'No question was delivered')
  assert.equal(request.conversationId, conversationId)
  assert.equal(request.questions[1].isSecret, true)
  await assert.rejects(assistant.setConversationCollaborationMode(conversationId, 'default'), /结束/)
  const answer = { id: request.id, turnId: request.turnId, conversationId, answers: { target: { option: 'A' }, private: { note: 'synthetic-answer' } } }
  await assert.rejects(assistant.answerCodexUserInput({ ...answer, turnId: 'another-turn' }), /失效/)
  await assert.rejects(assistant.answerCodexUserInput({ ...answer, answers: { target: { option: 'Unknown' } } }), /无效/)
  const [sent, duplicate] = await Promise.allSettled([assistant.answerCodexUserInput(answer), assistant.answerCodexUserInput(answer)])
  assert.equal(sent.status, 'fulfilled', sent.reason?.message)
  assert.equal(duplicate.status, 'rejected')
  await active.done
  const plan = assistant.snapshot().conversations.find(item => item.id === conversationId)
  assert.equal(plan.turns[0].state, 'completed', plan.turns[0].error)
  assert.match(plan.turns[0].reply, /Proposed plan/)
  assert.deepEqual(assistant.snapshot().pendingUserInput, [])
  await assert.rejects(assistant.answerCodexUserInput(answer), /失效/)
  assert.ok(!(await readFile(historyFile, 'utf8')).includes('synthetic-answer'))
  await assistant.setConversationCollaborationMode(conversationId, 'default')
  await assistant.send({ conversationId, prompt: 'Now proceed', attachmentIds: [] })
  await assistant.active.get(conversationId)?.done
  const calls = (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse)
  assert.deepEqual(calls.filter(item => item.method === 'turn/start').map(item => item.params.collaborationMode?.mode), ['plan', 'default'])
  assert.equal(calls.find(item => item.method === 'thread/start').params.sandbox, 'read-only')
  assert.deepEqual(calls.find(item => item.method === 'thread/start').params.config.mcp_servers, { example: { enabled: false } })
  assert.equal(calls.find(item => item.method === 'thread/resume').params.sandbox, 'workspace-write')
  assert.deepEqual(calls.filter(item => item.id === 33 && item.result), [{ id: 33, result: { answers: { target: { answers: ['A'] }, private: { answers: ['user_note: synthetic-answer'] } } } }])
  const continued = assistant.snapshot().conversations.find(item => item.id === conversationId)
  assert.equal(continued.turns[1].state, 'completed', continued.turns[1].error)
})

test('Codex streams command and file activity, steers the active turn, queues follow-ups and answers async questions', { timeout: 20_000 }, async t => {
  const { start, directory } = await fixture(t)
  const { assistant } = start()
  const script = join(directory, 'follow-up-server.cjs')
  const log = join(directory, 'follow-up-wire.jsonl')
  await writeFile(script, `const fs = require('node:fs'), readline = require('node:readline');
    const send = m => console.log(JSON.stringify(m)), threadId = 'native-followups';
    let turnId;
    const emit = (method, params) => send({method,params:{threadId,turnId,...params}});
    const finish = text => {
      const item = {type:'agentMessage',id:'last',text};
      emit('item/completed',{item});
      emit('turn/completed',{turn:{id:turnId,status:'completed',items:[item]}});
    };
    function question(id, title) {
      const item = {type:'agentMessage',id,text:title,delivery:'async',questions:[{title,options:['A','B']}]};
      emit('item/started',{item});
      emit('item/agentMessage/delta',{itemId:id,delta:title});
      emit('item/completed',{item});
    }
    readline.createInterface({input:process.stdin}).on('line', line => {
      fs.appendFileSync(${JSON.stringify(log)},line+'\\n');
      const {id,method,params} = JSON.parse(line);
      if (id===undefined) return;
      const reply = result => send({id,result});
      if (method==='thread/start' || method==='thread/resume') reply({thread:{id:threadId},model:'fixture',sandbox:{type:'readOnly'},approvalPolicy:'never'});
      else if (method==='turn/start') {
        const text = params.input[0].text;
        turnId = params.clientUserMessageId;
        reply({turn:{id:turnId}});
        if (!text.includes('Run follow-up fixture')) return finish(text.startsWith('<send_user_message_question_reply>') ? 'Late answer received' : 'Queued turn result');
        emit('item/started',{item:{type:'reasoning',id:'summary',summary:[],content:[]}});
        emit('item/reasoning/summaryTextDelta',{itemId:'summary',summaryIndex:0,delta:'Summarized verification'});
        emit('item/reasoning/textDelta',{itemId:'summary',contentIndex:0,delta:'fixture-private-reasoning'});
        emit('item/completed',{item:{type:'reasoning',id:'summary',summary:['Summarized verification'],content:['fixture-private-reasoning']}});
        emit('item/agentMessage/delta',{itemId:'progress',delta:'Checking the workspace.'});
        emit('item/started',{item:{type:'commandExecution',id:'cmd',command:'git status'}});
        emit('item/commandExecution/outputDelta',{itemId:'cmd',delta:'live command output'});
        emit('item/completed',{item:{type:'agentMessage',id:'notice',text:'An async notice.',delivery:'async'}});
        question('question-now','Which option?');
      } else if (method==='turn/steer') {
        if (params.expectedTurnId!==turnId) throw new Error('wrong steer target');
        reply({turnId});
        if (!params.input[0].text.startsWith('<send_user_message_question_reply>')) return;
        emit('item/completed',{item:{type:'commandExecution',id:'cmd',exitCode:0}});
        emit('item/completed',{item:{type:'fileChange',id:'file',status:'completed',changes:[{path:'test.md',diff:'+updated',kind:{type:'update'}}]}});
        emit('turn/diff/updated',{diff:'diff --git a/test.md b/test.md\\n--- a/test.md\\n+++ b/test.md\\n@@ -1 +1 @@\\n-old\\n+updated\\ndiff --git a/add.md b/add.md\\nnew file mode 100644\\n--- /dev/null\\n+++ b/add.md\\n@@ -0,0 +1 @@\\n+new'});
        question('question-later','Which follow-up?');
        finish('Workspace checked.');
      } else reply({});
    });`)
  const executable = join(directory, process.platform === 'win32' ? 'codex.cmd' : 'codex')
  await writeFile(executable, process.platform === 'win32' ? `@"${process.execPath}" "${script}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 })
  assistant.requireInstallation = async () => ({ kind: 'available', via: 'executable', command: executable })
  const waitFor = async predicate => {
    for (let attempt = 0; attempt < 150; attempt++) {
      const found = predicate(assistant.snapshot())
      if (found) return found
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    throw new Error('Timed out waiting for follow-up state')
  }
  const conversationId = await assistant.send({ conversationId: null, prompt: 'Run follow-up fixture', attachmentIds: [], runtime: { runtimeId: 'codex', access: 'read-only' } })
  const current = () => assistant.snapshot().conversations.find(chat => chat.id === conversationId)
  const first = await waitFor(snapshot => snapshot.pendingUserInput[0])
  assert.equal(first.delivery, 'async')
  assert.equal(current().turns[0].activity[0].output, 'live command output')
  assert.equal(assistant.snapshot().activeOperations[0].codexFollowUp, 'steer')
  const queue = prompt => assistant.send({ conversationId, followUp: 'queue', requestId: randomUUID(), prompt, attachmentIds: [] })
  await queue('Cancel this message')
  await queue('Queued first')
  await queue('Queued second')
  const [cancelled, ...queued] = assistant.snapshot().queuedFollowUps
  assert.deepEqual(queued.map(item => item.text), ['Queued first', 'Queued second'])
  assistant.cancelLocalRun(cancelled.requestId)
  await assistant.send({ conversationId, followUp: 'steer', prompt: 'Check the changed files too', attachmentIds: [] })
  await assistant.answerCodexUserInput({ conversationId, turnId: first.turnId, id: first.id, answers: { 0: { option: 'A' } } })
  await waitFor(() => current().turns.length === 3 && current().turns[2].state === 'completed')
  assert.deepEqual(current().turns.map(turn => turn.prompt), ['Run follow-up fixture', 'Queued first', 'Queued second'])
  const original = current().turns[0]
  assert.match(original.reply, /Checking the workspace\.[\s\S]+Workspace checked\./)
  assert.doesNotMatch(original.reply, /Which option/)
  assert.deepEqual(original.changedFiles.map(file => [file.path,file.kind]), [['test.md','update'],['add.md','add']])
  assert.equal(original.activity[0].exitCode, 0)
  assert.equal(original.activity[0].replyOffset, 'Checking the workspace.'.length)
  assert.equal(original.steered[0].text, 'Check the changed files too')
  assert.equal(original.codexNotices[0].text, 'An async notice.')
  assert.deepEqual(original.reasoning.map(item => [item.state, item.parts[0]]), [['completed', 'Summarized verification']])
  assert.ok(original.reasoning[0].order < original.activity[0].order)
  assert.doesNotMatch(JSON.stringify(current()), /fixture-private-reasoning/)
  const later = assistant.snapshot().pendingUserInput.find(request => request.id === 'question-later')
  assert.ok(later)
  await assistant.answerCodexUserInput({ conversationId, turnId: later.turnId, id: later.id, answers: { 0: { note: 'Later response' } } })
  await waitFor(snapshot => current().turns.length === 4 && current().turns[3].state === 'completed' && !snapshot.activeOperations.some(row => row.conversationId === conversationId))
  assert.equal(current().turns[3].reply, 'Late answer received')
  assert.equal(assistant.snapshot().pendingUserInput.length, 0)
  const calls = (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse)
  const steers = calls.filter(call => call.method === 'turn/steer')
  assert.equal(steers.length, 2)
  assert.equal(steers[0].params.expectedTurnId, original.id)
  assert.match(steers[1].params.input[0].text, /request_user_input_async/)
  assert.match(calls.filter(call => call.method === 'turn/start').at(-1).params.input[0].text, /^<send_user_message_question_reply>/)
})

test('native approvals are scoped and selective, while full access requires confirmation on every send', { timeout: 20_000 }, async t => {
  const { start, directory, spaceId } = await fixture(t)
  const { assistant } = start()
  const script = join(directory, 'approval-server.cjs')
  const log = join(directory, 'approval-wire.jsonl')
  await writeFile(script, `const fs = require('node:fs'), readline = require('node:readline');
    const send = value => console.log(JSON.stringify(value));
    const threadId = 'approval-thread', turnId = 'native-approval-turn';
    let approvalPolicy;
    const finish = decision => {
      const item = {type:'agentMessage',id:'result',text:decision};
      send({method:'item/completed',params:{threadId,turnId,item}});
      send({method:'turn/completed',params:{threadId,turn:{id:turnId,status:'completed',items:[item]}}});
    };
    readline.createInterface({input:process.stdin}).on('line', line => {
      const message = JSON.parse(line), {method,id,params} = message;
      fs.appendFileSync(${JSON.stringify(log)}, line+'\\n');
      const reply = result => send({id,result});
      if (method==='initialize') reply({userAgent:'codex-cli/0.169.1'});
      else if (method==='thread/start' || method==='thread/resume') {
        approvalPolicy = params.approvalPolicy;
        const sandbox = {'danger-full-access':'dangerFullAccess','workspace-write':'workspaceWrite','read-only':'readOnly'}[params.sandbox];
        reply({thread:{id:threadId},model:'fixture-model',sandbox:{type:sandbox},approvalPolicy,approvalsReviewer:params.approvalsReviewer});
      } else if (method==='turn/start') {
        const turn = {id:turnId,status:'inProgress',items:[]}; reply({turn}); send({method:'turn/started',params:{threadId,turn}});
        const prompt = (params.input ?? []).map(item=>item.text ?? '').join(' ');
        if (prompt.includes('Select permissions') || prompt.includes('Read-only permissions probe')) {
          const cwd=process.cwd();
          send({id:78,method:'item/permissions/requestApproval',params:{threadId,turnId,itemId:'permissions',cwd,startedAtMs:Date.now(),permissions:{fileSystem:{read:[require('node:path').join(cwd,'allowed.txt')],write:[require('node:path').join(cwd,'blocked.txt')]},network:{enabled:true}}}});
        } else if (approvalPolicy==='on-request') {
          const item = {type:'commandExecution',id:'command',command:'echo fixture',cwd:process.cwd(),status:'inProgress',commandActions:[]};
          send({method:'item/started',params:{threadId,turnId,item}});
          send({id:77,method:'item/commandExecution/requestApproval',params:{threadId,turnId,itemId:'command',command:item.command,cwd:item.cwd,availableDecisions:['accept','decline','cancel']}});
        } else finish('Confirmed full access');
      } else if (id===77 && message.result) { if (message.result.decision!=='cancel') finish(message.result.decision); }
      else if (id===78 && message.result) finish(Object.keys(message.result.permissions).length ? 'Subset approved' : 'No additional permissions');
      else if (method==='turn/interrupt') { reply({}); send({method:'turn/completed',params:{threadId,turn:{id:turnId,status:'interrupted',items:[]}}}); }
      else if (id!==undefined) reply({});
    });`)
  const executable = join(directory, process.platform === 'win32' ? 'codex.cmd' : 'codex')
  await writeFile(executable, process.platform === 'win32' ? `@"${process.execPath}" "${script}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 })
  assistant.requireInstallation = async () => ({ kind: 'available', via: 'executable', command: executable })
  const agent = await assistant.saveAgent(null, { name: 'Approver', description: '', avatar: 'bot', instructions: '', spaceId, machineId: 'local', runtime: { runtimeId: 'codex', access: 'request-approval' }, skillPaths: [], mcpConnectionNames: [] })
  const conversationId = await assistant.send({ conversationId: null, agentId: agent.id, prompt: 'Read the fixture', attachmentIds: [] })
  const next = () => assistant.send({ conversationId, prompt: 'Continue', attachmentIds: [] })
  const waitForApproval = async () => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const request = assistant.snapshot().pendingApproval[0]
      if (request) return request
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    throw new Error('Native approval was not delivered')
  }
  let active = assistant.active.get(conversationId)
  const first = await waitForApproval()
  assert.equal(first.kind, 'command')
  assert.equal(first.command, 'echo fixture')
  const answer = { conversationId, turnId: first.turnId, id: first.id, decision: 'accept' }
  await assert.rejects(assistant.answerCodexApproval({ ...answer, conversationId: 'another-conversation' }), /失效/)
  await assert.rejects(assistant.answerCodexApproval({ ...answer, decision: 'acceptForSession' }), /无效/)
  assert.ok(!(await readFile(log, 'utf8')).includes('"decision":"accept"'))
  const submissions = await Promise.allSettled([assistant.answerCodexApproval(answer), assistant.answerCodexApproval(answer)])
  assert.deepEqual(submissions.map(result => result.status), ['fulfilled', 'rejected'])
  await active.done
  assert.deepEqual(assistant.snapshot().pendingApproval, [])
  await assistant.send({ conversationId, prompt: 'Select permissions', attachmentIds: [] })
  active = assistant.active.get(conversationId)
  const permissions = await waitForApproval()
  assert.equal(permissions.kind, 'permissions')
  assert.deepEqual(permissions.grants.map(grant => grant.kind).sort(), ['network', 'read', 'write'])
  const scoped = { conversationId, turnId: permissions.turnId, id: permissions.id, decision: 'acceptForSession' }
  const readGrant = permissions.grants.find(grant => grant.kind === 'read')
  await assert.rejects(assistant.answerCodexApproval(scoped), /有效权限/)
  await assert.rejects(assistant.answerCodexApproval({ ...scoped, grantIds: [readGrant.id, 'forged'] }), /有效权限/)
  await assert.rejects(assistant.answerCodexApproval({ ...scoped, decision: 'decline', grantIds: [readGrant.id] }), /不接受权限范围/)
  await assistant.answerCodexApproval({ ...scoped, grantIds: [readGrant.id] })
  await active.done
  assert.equal(active.turn.reply, 'Subset approved')
  assert.deepEqual(assistant.snapshot().pendingApproval, [])
  await next()
  active = assistant.active.get(conversationId)
  const second = await waitForApproval()
  assert.notEqual(second.id, first.id)
  await assistant.answerCodexApproval({ conversationId, turnId: second.turnId, id: second.id, decision: 'cancel' })
  await active.done
  assert.notEqual(active.turn.state, 'completed')
  assert.deepEqual(assistant.snapshot().pendingApproval, [])
  await assistant.setConversationAccess(conversationId, 'read-only')
  await assistant.send({ conversationId, prompt: 'Read-only permissions probe', attachmentIds: [] })
  await assistant.active.get(conversationId)?.done
  assert.deepEqual(assistant.snapshot().pendingApproval, [])
  await assistant.setConversationAccess(conversationId, 'full-access')
  const before = assistant.snapshot().conversations.find(chat => chat.id === conversationId).turns.length
  await assert.rejects(next(), /确认完全访问/)
  assert.equal(assistant.snapshot().conversations.find(chat => chat.id === conversationId).turns.length, before)
  await assistant.send({ conversationId, prompt: 'Confirm this one turn', attachmentIds: [], confirmFullAccess: true })
  await assistant.active.get(conversationId)?.done
  await assert.rejects(next(), /确认完全访问/)
  const wire = (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse)
  assert.deepEqual(wire.filter(item => item.id === 77 && item.result).map(item => item.result.decision), ['accept', 'cancel'])
  const granted = wire.filter(item => item.id === 78 && item.result).map(item => item.result)
  assert.deepEqual(granted[0], { permissions: { fileSystem: { read: [readGrant.target] } }, scope: 'session' })
  assert.deepEqual(granted[1].permissions, {})
  assert.equal(wire.filter(item => item.method === 'thread/resume').at(-1).params.sandbox, 'danger-full-access')
})


test('crew shared task workspace reaches read-only delegation and summary; disabled sharing isolates both', async t => {
  const { start, spaceId, directory, store, owner, organizationId } = await fixture(t)
  const { assistant } = start(owner, organizationId, { sharedStore: store })
  const script = join(directory, 'crew-server.cjs'), log = join(directory, 'crew-wire.jsonl')
  await writeFile(script, `const fs=require('node:fs'),readline=require('node:readline');
    let cwd; const send=x=>console.log(JSON.stringify(x));
    readline.createInterface({input:process.stdin}).on('line',line=>{const {id,method,params}=JSON.parse(line),reply=result=>send({id,result});
      if(method==='initialize') reply({userAgent:'codex-cli/0.160.1'});
      else if(method==='config/read') reply({config:{mcp_servers:{}}});
      else if(method==='collaborationMode/list') reply({data:[{mode:'default',name:'Default'}]});
      else if(method==='thread/start'||method==='thread/resume'){cwd=params.cwd;fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({cwd,sandbox:params.sandbox})+'\\n');reply({thread:{id:'thread'},model:'fixture',sandbox:{type:params.sandbox==='workspace-write'?'workspaceWrite':'readOnly'},approvalPolicy:params.approvalPolicy,approvalsReviewer:params.approvalsReviewer});}
      else if(method==='turn/start'){const prompt=params.input.map(x=>x.text||'').join('');let text;
        if(prompt.includes('<crewmesh-crew-delegation>')){fs.writeFileSync(require('node:path').join(cwd,'lead.txt'),'lead output');const roster=JSON.parse(prompt.match(/<crewmesh-crew-delegation>\\s*([\\s\\S]*?)\\s*<\\/crewmesh-crew-delegation>/)[1]);text=JSON.stringify({delegate:roster.agents[0].id,request:'Review'});}
        else {const present=fs.existsSync(require('node:path').join(cwd,'lead.txt'));text=present?'file visible':'file absent';fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({stage:prompt.includes('<crewmesh-crew-task>')?'delegate':'summary',present})+'\\n');}
        const turn={id:'turn',status:'inProgress',items:[]},item={type:'agentMessage',id:'answer',text};reply({turn});send({method:'turn/started',params:{threadId:'thread',turn}});send({method:'item/completed',params:{threadId:'thread',turnId:'turn',item}});send({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn',status:'completed',items:[item]}}});}
      else if(id!==undefined) reply({data:[],nextCursor:null});});`)
  const executable=join(directory,process.platform==='win32'?'crew-codex.cmd':'crew-codex')
  await writeFile(executable,process.platform==='win32'?`@"${process.execPath}" "${script}" %*\r\n`:`#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`,{mode:0o755})
  assistant.requireInstallation=async()=>({kind:'available',via:'executable',command:executable})
  const base={description:'',avatar:'bot',instructions:'',spaceId,machineId:'local',visibility:'public',runtime:{runtimeId:'codex',access:'read-only'},skillPaths:[],mcpConnectionNames:[]}
  const lead=await assistant.saveAgent(null,{...base,name:'Lead'}), delegate=await assistant.saveAgent(null,{...base,name:'Delegate'})
  const crew=(await assistant.workspace.command({type:'crew.save',spaceId,settings:{name:'Crew',instructions:'',description:'',leadId:lead.id,agentIds:[lead.id,delegate.id],visibility:'public',autoCollaborate:true,shareTaskDirectory:true}})).id
  async function run(title){const task=(await assistant.workspace.command({type:'task.create',spaceId,input:{title,description:''}})).id;const id=await assistant.send({conversationId:null,prompt:'Inspect',attachmentIds:[],agentId:lead.id,taskId:task,operation:{type:'crew',id:crew}});await assistant.active.get(id)?.done;const chat=assistant.snapshot().conversations.find(x=>x.id===id);assert.equal(chat.turns[0].state,'completed',chat.turns[0].error);return chat}
  const shared=await run('Shared task');let records=(await readFile(log,'utf8')).trim().split('\n').map(JSON.parse);let paths=records.filter(x=>x.cwd);assert.equal(paths.length,3);assert.equal(paths[1].cwd,paths[0].cwd);assert.equal(paths[2].cwd,paths[0].cwd);assert.equal(paths[1].sandbox,'read-only');assert.equal(paths[2].sandbox,'read-only');assert.deepEqual(records.filter(x=>x.stage).map(x=>x.present),[true,true])
  const firstPath=paths[0].cwd;await writeFile(log,'');const handoff=await assistant.send({conversationId:null,prompt:'Continue review',attachmentIds:[],agentId:delegate.id,operation:{type:'crew',id:crew,from:shared.id}});await assistant.active.get(handoff)?.done;const handoffChat=assistant.snapshot().conversations.find(x=>x.id===handoff);assert.equal(handoffChat.turns[0].state,'completed',handoffChat.turns[0].error);records=(await readFile(log,'utf8')).trim().split('\n').map(JSON.parse);assert.equal(records.find(x=>x.cwd).cwd,firstPath)
  await writeFile(log,'');await assistant.send({conversationId:handoff,prompt:'Continue',attachmentIds:[]});await assistant.active.get(handoff)?.done;records=(await readFile(log,'utf8')).trim().split('\n').map(JSON.parse);assert.equal(records.find(x=>x.cwd).cwd,firstPath)
  assert.equal(await readFile(join(firstPath,'lead.txt'),'utf8'),'lead output')
  const restarted=start(owner,organizationId,{sharedStore:store}).assistant;restarted.requireInstallation=async()=>({kind:'available',via:'executable',command:executable})
  await writeFile(log,'');const restartId=await restarted.send({conversationId:null,prompt:'Inspect after restart',attachmentIds:[],agentId:lead.id,taskId:shared.sharing.taskId,operation:{type:'crew',id:crew}});await restarted.active.get(restartId)?.done;const restartChat=restarted.snapshot().conversations.find(x=>x.id===restartId);assert.equal(restartChat.turns[0].state,'completed',restartChat.turns[0].error);records=(await readFile(log,'utf8')).trim().split('\n').map(JSON.parse);assert.equal(records.find(x=>x.cwd).cwd,firstPath);assert.deepEqual(records.filter(x=>x.stage).map(x=>x.present),[true,true]);await restarted.close()
  await writeFile(log,'');await run('Different shared task');records=(await readFile(log,'utf8')).trim().split('\n').map(JSON.parse);paths=records.filter(x=>x.cwd);assert.notEqual(paths[0].cwd,firstPath);assert.equal(paths[1].cwd,paths[0].cwd);assert.equal(paths[2].cwd,paths[0].cwd)
  await writeFile(log,'');await assistant.workspace.command({type:'crew.runSettings',id:crew,shareTaskDirectory:false});const independent=await run('Isolated task');records=(await readFile(log,'utf8')).trim().split('\n').map(JSON.parse);paths=records.filter(x=>x.cwd);const independentPath=paths[0].cwd;assert.notEqual(paths[1].cwd,independentPath);assert.notEqual(paths[2].cwd,independentPath);assert.deepEqual(records.filter(x=>x.stage).map(x=>x.present),[false,false])
  await assistant.workspace.command({type:'crew.runSettings',id:crew,shareTaskDirectory:true});await writeFile(log,'');const adopted=await assistant.send({conversationId:null,prompt:'New shared run',attachmentIds:[],agentId:lead.id,taskId:independent.sharing.taskId,operation:{type:'crew',id:crew}});await assistant.active.get(adopted)?.done;const adoptedChat=assistant.snapshot().conversations.find(x=>x.id===adopted);assert.equal(adoptedChat.turns[0].state,'completed',adoptedChat.turns[0].error);records=(await readFile(log,'utf8')).trim().split('\n').map(JSON.parse);assert.notEqual(records.find(x=>x.cwd).cwd,independentPath)
  await writeFile(log,'');await assistant.send({conversationId:independent.id,prompt:'Continue independent',attachmentIds:[]});await assistant.active.get(independent.id)?.done;records=(await readFile(log,'utf8')).trim().split('\n').map(JSON.parse);assert.equal(records.find(x=>x.cwd).cwd,independentPath)
  await rename(firstPath,`${firstPath}-moved`);const before=assistant.workspace.view.conversations.length;await assert.rejects(assistant.send({conversationId:null,prompt:'Missing shared directory',attachmentIds:[],agentId:lead.id,taskId:shared.sharing.taskId,operation:{type:'crew',id:crew}}),/共享|目录|不可用/);assert.equal(assistant.workspace.view.conversations.length,before);await mkdir(firstPath);await assert.rejects(assistant.send({conversationId:null,prompt:'Replaced shared directory',attachmentIds:[],agentId:lead.id,taskId:shared.sharing.taskId,operation:{type:'crew',id:crew}}),/共享|目录|不可用/);assert.equal(assistant.workspace.view.conversations.length,before)
})



test('concurrent initial writable crew task runs cannot use separate directories', async t => {
  const { start,spaceId,store,owner,organizationId }=await fixture(t)
  const { assistant }=start(owner,organizationId,{sharedStore:store})
  const base={description:'',avatar:'bot',instructions:'',spaceId,machineId:'local',visibility:'public',runtime:{runtimeId:'codex',access:'workspace-write'},skillPaths:[],mcpConnectionNames:[]}
  const lead=await assistant.saveAgent(null,{...base,name:'Concurrent lead'}),delegate=await assistant.saveAgent(null,{...base,name:'Concurrent delegate'})
  const crew=(await assistant.workspace.command({type:'crew.save',spaceId,settings:{name:'Concurrent crew',instructions:'',description:'',leadId:lead.id,agentIds:[lead.id,delegate.id],visibility:'public',shareTaskDirectory:true}})).id
  const task=(await assistant.workspace.command({type:'task.create',spaceId,input:{title:'Concurrent task',description:''}})).id
  assistant.setLocalRunPolicy({ ...defaultLocalRunPolicy, maxConcurrent: 4 });await assistant.setAgentLocalRuntime(lead.id,{limits:{taskConcurrency:2}});assistant.requireInstallation=async()=>({});let release;const held=new Promise(resolve=>{release=resolve});const running=[]
  assistant.run=async active=>{running.push(active.chat.cwd);await held;await assistant.workspace.finishTurn({conversationId:active.chat.id,lease:active.lease,state:'completed',reply:''})}
  const input=agentId=>({conversationId:null,prompt:'work',attachmentIds:[],agentId,taskId:task,operation:{type:'crew',id:crew},runtime:{runtimeId:'codex',access:'workspace-write'}})
  try {const results=await Promise.allSettled([assistant.send(input(lead.id)),assistant.send(input(lead.id))]);assert.equal(results.filter(x=>x.status==='fulfilled').length,1,JSON.stringify(results));assert.equal(results.filter(x=>x.status==='rejected').length,1,JSON.stringify(results));assert.match(results.find(x=>x.status==='rejected').reason.message,/工作目录|共享|使用/);assert.equal(running.length,1)}
  finally {release();await Promise.all([...assistant.active.values()].map(x=>x.done))}
  const retried=await assistant.send(input(lead.id));await assistant.active.get(retried)?.done;assert.equal(running.length,2);assert.equal(running[1],running[0])
})





test('market skill state reflects actual packages, scoped reads and atomic concurrent installation', async t => {
  const { store, owner, organizationId, spaceId, start, directory } = await fixture(t)
  const otherSpace = store.command(owner.token, organizationId, {
    type: 'space.create', name: 'Other market', key: 'OMKT', visibility: 'private', description: '',
  }).id
  const guest = await store.authenticate({ type: 'register', name: 'Market guest', email: 'market-guest@example.test', password: 'temporary-test-password' })
  const invite = store.command(owner.token, organizationId, { type: 'organization.invite', role: 'guest', spaces: [spaceId] })
  store.command(guest.token, organizationId, { type: 'organization.join', code: invite.code })
  const { transport } = skillHubFixture()
  const { assistant } = start(owner, organizationId, { sharedStore: store, transport })
  const { assistant: guestApp } = start(guest, organizationId, { sharedStore: store, transport })
  const preview = await assistant.previewSkillHub('example', '1.2.3')
  const reference = { provider: 'skillhub', previewId: preview.previewId }
  const marketPackage = { id: 'market-skillhub-example', input: preview.input, sourceVersion: preview.entry.version }
  const supportFile = preview.input.supportFiles.find(file => file.encoding === 'utf8')
  assert.ok(supportFile)
  const original = await assistant.getMarketSkillState(spaceId, reference)
  assert.equal(original.catalog.fileCount, 1 + preview.input.supportFiles.length)
  assert.match(original.catalog.revision, /^[a-f0-9]{64}$/)
  assert.equal(original.installed, undefined)
  assert.deepEqual((await assistant.getMarketSkillState(otherSpace, reference)).catalog, original.catalog)
  await assert.rejects(guestApp.getMarketSkillState(otherSpace, reference), /权限|空间/)

  const library = new SkillLibrary(join(directory, 'market-library'))
  const context = 'fixture-organization:fixture-account'
  assert.deepEqual(await library.marketSkillState(context, null, marketPackage), { catalog: original.catalog })
  const [first, second] = await Promise.all([
    library.install(context, 'one', marketPackage, 'first'),
    library.install(context, 'one', marketPackage, 'second'),
  ])
  assert.equal(first.path, second.path)
  assert.equal(first.libraryId, second.libraryId)
  const installed = await library.marketSkillState(context, 'one', marketPackage)
  assert.deepEqual(installed.catalog, original.catalog)
  assert.deepEqual(installed.installed, { ...original.catalog, path: first.path, libraryId: first.libraryId, sourceVersion: preview.entry.version })
  const reopened = new SkillLibrary(join(directory, 'market-library'))
  assert.deepEqual(await reopened.marketSkillState(context, 'one', marketPackage), installed)
  await reopened.install(context, 'two', marketPackage, 'different-user')
  assert.equal((await reopened.marketSkillState(context, 'two', marketPackage)).installed.revision, installed.installed.revision)
  assert.equal((await reopened.marketSkillState(context, 'three', marketPackage)).installed, undefined)

  const supportPath = join(first.path, '..', ...supportFile.path.split('/'))
  const editedSupport = (await readFile(supportPath, 'utf8')) + '\nLocal changes retained.\n'
  await writeFile(supportPath, editedSupport)
  const modified = await reopened.marketSkillState(context, 'one', marketPackage)
  assert.notEqual(modified.installed.revision, modified.catalog.revision)
  assert.equal(modified.installed.fileCount, original.catalog.fileCount)
  await reopened.install(context, 'one', marketPackage, 'third')
  assert.equal(await readFile(supportPath, 'utf8'), editedSupport)
  let calls = 0
  await assert.rejects(reopened.install(context, 'four', marketPackage, 'user', () => {
    if (++calls >= 2) throw new Error('authorization changed')
  }), /authorization changed/)
  assert.ok(calls >= 2)
  assert.equal((await reopened.marketSkillState(context, 'four', marketPackage)).installed, undefined)
  assert.equal(await readFile(supportPath, 'utf8'), editedSupport)

  const actual = await assistant.installSpaceSkill(spaceId, reference)
  assert.equal((await assistant.getMarketSkillState(spaceId, reference)).installed.revision, original.catalog.revision)
  assert.equal((await assistant.getMarketSkillState(otherSpace, reference)).installed, undefined)
  const editedManifest = (await readFile(actual.path, 'utf8')) + '\nUser-authored instruction retained.\n'
  await writeFile(actual.path, editedManifest)
  const editedState = await assistant.getMarketSkillState(spaceId, reference)
  assert.notEqual(editedState.installed.revision, editedState.catalog.revision)
  assert.equal((await assistant.installSpaceSkill(spaceId, reference)).path, actual.path)
  assert.equal(await readFile(actual.path, 'utf8'), editedManifest)
  assert.equal((await assistant.getMarketSkillState(spaceId, reference)).installed.revision, editedState.installed.revision)
  const agent = await assistant.saveAgent(null, {
    name: 'Market attachment', description: '', avatar: 'bot', instructions: '', spaceId, machineId: 'local',
    runtime: { runtimeId: 'codex', access: 'read-only' }, skillPaths: [], mcpConnectionNames: [],
  })
  await assistant.attachMarketSkill(agent.id, reference)
  assert.equal(assistant.snapshot().agents.find(item => item.id === agent.id).skills[0].path, actual.path)
  assert.equal(await readFile(actual.path, 'utf8'), editedManifest)
  assert.equal((await assistant.getMarketSkillState(spaceId, reference)).installed.revision, editedState.installed.revision)

  const damaged = await reopened.install(context, 'damaged', marketPackage, 'user')
  await rm(damaged.path)
  await assert.rejects(reopened.marketSkillState(context, 'damaged', marketPackage))
  await assert.rejects(reopened.install(context, 'damaged', marketPackage, 'user'))
})
