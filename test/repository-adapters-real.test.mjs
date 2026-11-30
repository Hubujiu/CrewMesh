import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import test from 'node:test'
import { createServer } from 'vite'

const codex = process.env.CREWMESH_ACCEPTANCE_CODEX
const copilot = process.env.CREWMESH_ACCEPTANCE_COPILOT

// Deterministic model replies keep both real CLI transports, MCP sessions and permissions under test without API credentials.
async function modelFixture() {
  let count = 0
  const seen = { codex: [], copilot: [] }
  const server = createHttpServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const model = 'gpt-5.2'
    if (request.method === 'GET') {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data: [{ id: model, object: 'model' }] }))
      return
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const id = ++count
    const chat = request.url?.endsWith('/chat/completions')
    const rows = chat ? body.messages ?? [] : body.input ?? []
    const user = rows.findLastIndex(item => item.role === 'user')
    const toolResult = rows.slice(Math.max(0, user)).some(item => item.type === 'function_call_output' || item.role === 'tool')
    const command = /probe:([a-z_]+):([\w-]+)/.exec(JSON.stringify(rows[user]))
    const method = command?.[1] ?? 'list_sessions'
    const args = command ? Buffer.from(command[2], 'base64url').toString('utf8') : '{}'
    const available = (body.tools ?? []).flatMap(tool => tool.type === 'namespace' ? tool.tools.map(item => ({ name: item.name, namespace: tool.name }))
      : tool.type === 'function' ? [{ name: tool.function?.name ?? tool.name }] : [])
    const found = available.find(tool => tool.name === method || ['-', '_', '.'].some(prefix => tool.name.endsWith(prefix + method)))
    seen[chat ? 'copilot' : 'codex'].push({ listed: !!found, toolResult })
    const usesTool = !!found && !toolResult
    const output = toolResult ? 'repository tool completed' : 'repository tool unavailable'
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
    const data = item => response.write(`data: ${JSON.stringify(item)}\n\n`)
    if (chat) {
      const send = (delta, finish_reason = null) => data({ id: `chatcmpl-${id}`, object: 'chat.completion.chunk', created: 1,
        model, choices: [{ index: 0, delta, finish_reason }], usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } })
      send({ role: 'assistant' })
      if (usesTool) send({ tool_calls: [{ index: 0, id: `call_${id}`, type: 'function', function: { name: found.name, arguments: args } }] })
      else send({ content: output })
      send({}, usesTool ? 'tool_calls' : 'stop')
      response.end('data: [DONE]\n\n')
      return
    }
    const event = (type, item) => data({ type, ...item })
    const active = { id: `resp_${id}`, object: 'response', created_at: 1, status: 'in_progress', model, output: [] }
    const item = usesTool ? { type: 'function_call', id: `fc_${id}`, call_id: `call_${id}`, ...found, arguments: args, status: 'completed' }
      : { type: 'message', id: `msg_${id}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: output, annotations: [] }] }
    event('response.created', { response: active })
    event('response.output_item.added', { output_index: 0, item: { ...item, status: 'in_progress', ...(usesTool ? { arguments: '' } : { content: [] }) } })
    if (usesTool) event('response.function_call_arguments.delta', { item_id: item.id, output_index: 0, delta: args })
    else event('response.output_text.delta', { item_id: item.id, output_index: 0, content_index: 0, delta: output })
    event('response.output_item.done', { output_index: 0, item })
    event('response.completed', { response: { ...active, status: 'completed', output: [item], usage: { input_tokens: 5, output_tokens: 2,
      total_tokens: 7, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } })
    response.end()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, seen, close: () => { server.close(); server.closeAllConnections() } }
}

test('real Codex ACP and Copilot CLI exchange repository messages and resume independent sessions', { skip: !codex || !copilot, timeout: 150_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh adapter probes '))
  const controller = new AbortController(), signal = controller.signal
  const fixture = await modelFixture()
  const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
  const { openCodex } = await vite.ssrLoadModule('/src/main/codex.ts')
  const { openCopilot, validateCopilotExecutable } = await vite.ssrLoadModule('/src/runtime/copilot.ts')
  const { openRuntimeMcp } = await vite.ssrLoadModule('/src/cli/crew-workspace-mcp.ts')
  const { identifyRepository } = await vite.ssrLoadModule('/src/main/repository-git.ts')
  const { RepositoryCoordinator } = await vite.ssrLoadModule('/src/main/repository-collaboration.ts')
  const coordinator = new RepositoryCoordinator(join(root, 'repository.sqlite'), () => 'idle')
  const calls = []
  const sessions = []
  try {
    const codexCwd = join(root, 'Codex checkout')
    await Promise.all([mkdir(codexCwd), mkdir(join(root, 'codex-state')), mkdir(join(root, 'copilot-state'))])
    const git = promisify(execFile)
    await git('git', ['init', '-b', 'main'], { cwd: codexCwd })
    await git('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false',
      'commit', '--allow-empty', '-m', 'Fixture baseline'], { cwd: codexCwd })
    const repository = await identifyRepository(codexCwd)
    const scope = 'Windows runtime acceptance'
    await coordinator.register({ id: 'codex', scope, title: 'Provider', runtime: 'codex' }, repository)
    const copilotCwd = await coordinator.reserve('copilot', scope, repository, join(root, 'Copilot checkout'), true)
    await coordinator.register({ id: 'copilot', scope, title: 'Consumer', runtime: 'copilot' }, await identifyRepository(copilotCwd), { origin: repository })
    const endpoint = name => openRuntimeMcp('crewmesh_repository', 'Acceptance fixture', coordinator.tools(name, () => {}).map(tool => ({ ...tool,
      async invoke(args) { calls.push(`${name}/${tool.name}`); return tool.invoke(args) },
    })), signal)
    const loopbackEnvironment = { HTTP_PROXY: '', HTTPS_PROXY: '', ALL_PROXY: '', NO_PROXY: '127.0.0.1,localhost' }
    const codexLaunch = { environment: { ...loopbackEnvironment, CREWMESH_MODEL_FIXTURE_KEY: 'test-only', CODEX_HOME: join(root, 'codex-state') }, parameters: [
      { key: 'model_provider', value: '"crewmesh_fixture"' }, { key: 'model_providers.crewmesh_fixture.name', value: '"Local fixture"' },
      { key: 'model_providers.crewmesh_fixture.base_url', value: JSON.stringify(fixture.baseUrl) },
      { key: 'model_providers.crewmesh_fixture.wire_api', value: '"responses"' }, { key: 'model_providers.crewmesh_fixture.env_key', value: '"CREWMESH_MODEL_FIXTURE_KEY"' },
    ] }
    const copilotLaunch = { parameters: [], environment: { ...loopbackEnvironment, COPILOT_HOME: join(root, 'copilot-state'), COPILOT_PROVIDER_BASE_URL: fixture.baseUrl,
      COPILOT_PROVIDER_WIRE_API: 'completions', COPILOT_MODEL: 'gpt-5.2', COPILOT_PROVIDER_API_KEY: 'test-only', COPILOT_MCP_TOOL_CACHE: 'false' } }
    const copilotInstallation = await validateCopilotExecutable(copilot)
    const openCodexProbe = async resume => openCodex({ kind: 'available', via: 'executable', command: codex, version: '0.169.1' }, {
      cwd: codexCwd, access: 'read-only', signal, model: 'gpt-5.2', launch: codexLaunch, mcpServers: [(await endpoint('codex')).mcp], resume,
    })
    const openCopilotProbe = async resume => openCopilot(copilotInstallation, { cwd: copilotCwd, name: 'CrewMesh real adapter fixture',
      access: 'read-only', signal, model: 'gpt-5.2', launch: copilotLaunch, sessionMcp: await endpoint('copilot'), resume })
    const [a, b] = await Promise.all([openCodexProbe().then(session => { sessions.push(session); return session }),
      openCopilotProbe().then(session => { sessions.push(session); return session })])
    const aEvents = [], bEvents = []
    a.events(event => aEvents.push(event.kind))
    b.events(event => bEvents.push(event.kind))
    const codexPrompt = (session, text) => session.prompt(text, { signal, timeoutMs: 30_000 })
    const copilotPrompt = (session, text) => session.send(text, [], 30_000)
    const prompt = (tool, args) => `probe:${tool}:${Buffer.from(JSON.stringify(args)).toString('base64url')}`
    const results = await Promise.all([codexPrompt(a, 'Query the repository sessions.'), copilotPrompt(b, 'Query the repository sessions.')])
    assert.ok(calls.includes('codex/list_sessions') && calls.includes('copilot/list_sessions'), JSON.stringify({ calls, seen: fixture.seen, results }))
    assert.ok(aEvents.includes('tool_call_ended') && bEvents.includes('toolEnd'), JSON.stringify({ aEvents, bEvents }))
    assert.match(await copilotPrompt(b, prompt('send_message', { to: 'codex', text: 'Will name remain?', requestId: 'fixture-question' })), /tool completed/)
    const question = (await coordinator.view('codex')).messages[0]
    assert.equal(question.from, 'copilot')
    await Promise.all([a.dispose(), b.dispose()])
    const resumedA = await openCodexProbe(a.id), resumedB = await openCopilotProbe(b.id)
    sessions.push(resumedA, resumedB)
    assert.equal(resumedA.id, a.id)
    assert.equal(resumedB.id, b.id)
    assert.equal((await codexPrompt(resumedA, prompt('read_inbox', {}))).kind, 'completed')
    assert.equal((await codexPrompt(resumedA, prompt('send_message', { to: 'copilot', text: 'Yes, for this release.', replyTo: question.id,
      requestId: 'fixture-reply' }))).kind, 'completed')
    assert.match(await copilotPrompt(resumedB, prompt('read_inbox', {})), /tool completed/)
    const messages = (await coordinator.view('copilot')).messages
    assert.equal(messages[0].state, 'replied')
    assert.equal(messages[1].state, 'delivered')
    assert.deepEqual(calls.sort(), ['codex/list_sessions', 'codex/read_inbox', 'codex/send_message', 'copilot/list_sessions', 'copilot/read_inbox', 'copilot/send_message'])
  } finally {
    controller.abort()
    await Promise.allSettled(sessions.map(session => session.dispose()))
    coordinator.close()
    fixture.close()
    await vite.close()
    await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 })
  }
})
