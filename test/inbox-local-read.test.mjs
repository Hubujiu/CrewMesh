import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { builtInAssistantBasePrompt } = await vite.ssrLoadModule('/src/shared/assistant.ts')
const { Assistant } = await vite.ssrLoadModule('/src/main/assistant.ts')
const { History } = await vite.ssrLoadModule('/src/main/history.ts')
const { SkillLibrary } = await vite.ssrLoadModule('/src/main/ecosystem.ts')
const { TeamStore } = await vite.ssrLoadModule('/test/fixtures/source-team-store.mjs')
const { categorizeInbox } = await vite.ssrLoadModule('/src/shared/inbox-items.ts')

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'crewmesh-inbox-local-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = new TeamStore(join(dir, 'team.json'), '本机'), owner = await store.registerFixtureOwner()
  const org = store.snapshot(owner.token, null).organizationId, space = store.snapshot(owner.token, org).spaces[0].id
  const task = store.command(owner.token, org, { type: 'task.create', spaceId: space, input: { title: 'Run task', description: '', status: 'todo' } }).id
  const ticket = store.beginTurn(owner.token, org, { conversationId: null, taskId: task, prompt: 'Run', attachments: [] })
  store.finishTurn(owner.token, { conversationId: ticket.chat.id, lease: ticket.lease, state: 'completed', reply: 'Done' })
  const state = { oldServer: false, org, account: owner.account, omitChat: false, operation: false, startedAt: 12345, commands: [] }
  const historyFile = join(dir, 'history.json')
  function start() {
    const history = new History(historyFile)
    const workspace = {
      get view() {
        const v = store.snapshot(owner.token, org)
        delete v.requiresPairedConversationRuns // The fixture implements direct beginTurn.
        v.organizationId = state.org; v.account = state.account
        if (state.oldServer) { delete v.supportsInboxReadState; delete v.inboxReadableIds; delete v.inboxReadIds }
        if (state.omitChat) v.conversations = []
        if (state.operation) {
          v.conversations = v.conversations.map(chat => ({ ...chat, sharing: { ...chat.sharing, taskId: undefined } }))
          v.operations = { ...(v.operations ?? {}), runs: [{ conversationId: ticket.chat.id, title: 'Fixture operation', startedAt: state.startedAt, state: 'completed' }] }
        }
        return v
      },
      get context() { return `${state.account.id}:${state.org}` },
      get account() { return { current: state.account, remembered: [] } },
      async command(input) { state.commands.push(input); return store.command(owner.token, org, input) },
      async beginTurn(input) { return store.beginTurn(owner.token, org, input) },
      async finishTurn(input) { return store.finishTurn(owner.token, input) },
      async refresh() { return false },
    }
    return { assistant: new Assistant(history, workspace, join(dir, 'runtime'), new SkillLibrary(join(dir, 'skills')), () => {}), history }
  }
  return { store, owner, org, space, task, ticket, state, start }
}

test('old server exposes visible local runs and saves read state per account and organization', async t => {
  const f = await fixture(t); f.state.oldServer = true
  const id = `run:${f.ticket.turnId}`, { assistant } = f.start()
  let view = assistant.snapshot().workspace
  assert.equal(view.supportsInboxReadState, true)
  assert.ok(view.inboxLocalReadableIds.includes(id)); assert.ok(!view.inboxReadIds.includes(id))
  await assistant.workspaceCommand({ type: 'inbox.read', ids: [id], read: true })
  assert.equal(f.state.commands.length, 0)
  assert.ok(f.start().assistant.snapshot().workspace.inboxReadIds.includes(id))
  f.state.org = 'other-organization'
  assert.ok(!f.start().assistant.snapshot().workspace.inboxReadIds.includes(id))
  f.state.org = f.org; f.state.account = { ...f.owner.account, id: 'other-account' }
  assert.ok(!f.start().assistant.snapshot().workspace.inboxReadIds.includes(id))
  f.state.account = f.owner.account; f.state.omitChat = true
  assert.ok(!f.start().assistant.snapshot().workspace.inboxReadableIds.includes(id))
  await assert.rejects(assistant.workspaceCommand({ type: 'inbox.read', ids: [id], read: false }))
})

test('local operation read state is durable, independent of dispositions, and mixed batches fail atomically', async t => {
  const f = await fixture(t); f.state.operation = true
  const { assistant } = f.start(), snapshot = assistant.snapshot()
  const id = snapshot.workspace.inboxLocalReadableIds.find(id => id.startsWith('operation:'))
  assert.ok(id)
  assert.ok(categorizeInbox(snapshot, Date.now()).some(item => item.id === id))
  f.store.command(f.owner.token, f.org, { type: 'task.update', id: f.task, patch: { assignee: { kind: 'member', id: f.owner.account.id } } })
  const serverId = `assignment:${f.task}`
  assert.ok(assistant.snapshot().workspace.inboxReadableIds.includes(serverId))
  await assert.rejects(assistant.workspaceCommand({ type: 'inbox.read', ids: [id, serverId], read: true }))
  assert.ok(!assistant.snapshot().workspace.inboxReadIds.includes(id)); assert.equal(f.state.commands.length, 0)
  await assistant.workspaceCommand({ type: 'inbox.read', ids: [id], read: true })
  await assistant.workspaceCommand({ type: 'inbox.set', ids: [id], state: 'cleared' })
  let next = f.start().assistant.snapshot()
  assert.ok(next.workspace.inboxReadIds.includes(id))
  assert.equal(categorizeInbox(next, Date.now()).find(item => item.id === id).state, 'cleared')
  await assistant.workspaceCommand({ type: 'inbox.read', ids: [id], read: false })
  next = f.start().assistant.snapshot()
  assert.ok(!next.workspace.inboxReadIds.includes(id))
  assert.equal(categorizeInbox(next, Date.now()).find(item => item.id === id).state, 'cleared')
})

test('server IDs remain server-backed while local save failure and a new operation are isolated', async t => {
  const f = await fixture(t); f.state.operation = true
  const { assistant, history } = f.start()
  const id = assistant.snapshot().workspace.inboxLocalReadableIds[0]
  f.store.command(f.owner.token, f.org, { type: 'task.update', id: f.task, patch: { assignee: { kind: 'member', id: f.owner.account.id } } })
  const serverId = `assignment:${f.task}`
  await assistant.workspaceCommand({ type: 'inbox.read', ids: [serverId], read: true })
  assert.equal(f.state.commands.at(-1).ids[0], serverId)
  assert.ok(f.store.snapshot(f.owner.token, f.org).inboxReadIds.includes(serverId))
  const originalSave = history.save.bind(history)
  history.save = () => { throw new Error('disk unavailable') }
  await assert.rejects(assistant.workspaceCommand({ type: 'inbox.read', ids: [id], read: true }))
  assert.ok(!assistant.snapshot().workspace.inboxReadIds.includes(id))
  history.save = originalSave
  await assistant.workspaceCommand({ type: 'inbox.read', ids: [id], read: true })
  f.state.startedAt++
  const newSnapshot = f.start().assistant.snapshot(), newId = newSnapshot.workspace.inboxLocalReadableIds[0]
  assert.notEqual(newId, id)
  assert.ok(!newSnapshot.workspace.inboxReadIds.includes(newId))
  await assert.rejects(assistant.workspaceCommand({ type: 'inbox.read', ids: [id], read: false }))
})

test('a previous operation disposition never hides a later run', async t => {
  const f = await fixture(t); f.state.operation = true
  const { assistant } = f.start(), first = assistant.snapshot().workspace.inboxLocalReadableIds[0]
  f.store.command(f.owner.token, f.org, { type: 'inbox.set', ids: [first, `operation:${f.ticket.chat.id}`], state: 'cleared' })
  assert.equal(categorizeInbox(assistant.snapshot(), Date.now()).find(item => item.id === first).state, 'cleared')
  f.state.startedAt++
  const snapshot = assistant.snapshot(), second = snapshot.workspace.inboxLocalReadableIds[0]
  assert.notEqual(first, second)
  assert.equal(categorizeInbox(snapshot, Date.now()).find(item => item.id === second).state, 'active')
})

test('built-in instructions persist by account and organization and roll back on save failure', async t => {
  const f = await fixture(t), { assistant, history } = f.start()
  assistant.setBuiltInAssistantInstructions('  fixture instruction\r\nsecond line  ')
  assert.equal(f.start().assistant.snapshot().builtInAssistantInstructions, 'fixture instruction\nsecond line')
  f.state.org = 'other-org'; assert.equal(f.start().assistant.snapshot().builtInAssistantInstructions, '')
  f.state.org = f.org; f.state.account = { ...f.owner.account, id: 'other-account' }
  assert.equal(f.start().assistant.snapshot().builtInAssistantInstructions, '')
  f.state.account = f.owner.account
  for (const input of ['x'.repeat(24001), 'bad\0text', null]) assert.throws(() => assistant.setBuiltInAssistantInstructions(input))
  const save = history.save.bind(history); history.save = () => { throw new Error('disk unavailable') }
  assert.throws(() => assistant.setBuiltInAssistantInstructions('not saved'))
  assert.equal(assistant.snapshot().builtInAssistantInstructions, 'fixture instruction\nsecond line')
  history.save = save; assistant.setBuiltInAssistantInstructions('')
  assert.equal(f.start().assistant.snapshot().builtInAssistantInstructions, '')
})

test('built-in instructions enter only new built-in chat, not existing or Agent sessions', async t => {
  const f = await fixture(t), { assistant } = f.start()
  assistant.requireInstallation = async () => ({})
  const launched = []
  assistant.run = async active => {
    launched.push({ id: active.chat.id, instructions: active.chat.agentInstructions })
    await assistant.workspace.finishTurn({ conversationId: active.chat.id, lease: active.lease, state: 'completed', reply: 'Done' })
  }
  const send = async input => {
    const id = await assistant.send({ prompt: 'Run fixture', attachmentIds: [], runtime: { runtimeId: 'codex', access: 'read-only', workspaceMode: 'temporary' }, ...input })
    for (let i = 0; i < 100 && !launched.some(item => item.id === id); i++) await new Promise(resolve => setTimeout(resolve, 5))
    return id
  }
  assistant.setBuiltInAssistantInstructions('Only built-in fixture')
  const fresh = await send({ conversationId: null })
  assert.equal(launched.find(item => item.id === fresh).instructions, [builtInAssistantBasePrompt, 'Only built-in fixture'].join('\n\n'))
  const old = await send({ conversationId: f.ticket.chat.id })
  assert.ok(!launched.find(item => item.id === old).instructions?.includes('Only built-in fixture'))
  const agent = f.store.saveAgent(f.owner.token, f.org, { id: null, spaceId: f.space, visibility: 'private', config: { name: 'Fixture Agent', avatar: 'code', description: '', instructions: 'Agent-specific', runtime: { runtimeId: 'codex', access: 'read-only' } } })
  const agentChat = await send({ conversationId: null, agentId: agent })
  assert.match(launched.find(item => item.id === agentChat).instructions, /Agent-specific/)
  assert.ok(!launched.find(item => item.id === agentChat).instructions.includes('Only built-in fixture'))
  const draft = await send({ conversationId: null, taskDraft: { spaceId: f.space, attributes: {}, autoCreate: false } })
  assert.ok(!launched.find(item => item.id === draft).instructions?.includes('Only built-in fixture'))
  await assistant.close()
})
