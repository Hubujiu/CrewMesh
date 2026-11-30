import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer as createHttpServer } from 'node:http'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const {
  dedupeSlashCommands,
  detectSlashQuery,
  filterAndGroupSlashCommands,
  parseInlineSlashInvocation,
  stripSlashToken,
} = await vite.ssrLoadModule('/src/shared/slash-commands.ts')
const { parseSkillMarkdown } = await vite.ssrLoadModule('/src/shared/ecosystem.ts')
const { buildHarnessSlashDirective, collectSlashCommands, getHarnessSlashCommands } = await vite.ssrLoadModule('/src/main/slash-commands.ts')
const { getMcpServerPrompt, McpPromptRegistry } = await vite.ssrLoadModule('/src/main/mcp-prompts.ts')

const sampleCommands = [
  {
    id: 'session:clear',
    name: 'clear',
    aliases: ['new'],
    description: '清空上下文并开启新会话',
    origin: 'session',
    originLabel: '会话',
    group: 'session',
    mode: 'action',
    icon: 'clear',
    keywords: ['清空', '新会话'],
    execution: { kind: 'host-action', actionId: 'clear' },
  },
  {
    id: 'workspace:task',
    name: 'task',
    aliases: ['new-task'],
    description: '创建新任务',
    argumentHint: '[任务标题]',
    origin: 'crewmesh',
    originLabel: 'CrewMesh',
    group: 'workspace',
    mode: 'chip',
    icon: 'task',
    keywords: ['创建任务', '任务'],
    execution: { kind: 'host-action', actionId: 'create-task' },
  },
  {
    id: 'workspace:agent',
    name: 'agent',
    aliases: ['new-agent'],
    description: '创建新的自定义 Agent',
    origin: 'crewmesh',
    originLabel: 'CrewMesh',
    group: 'workspace',
    mode: 'action',
    icon: 'agent',
    keywords: ['创建agent', '智能体'],
    execution: { kind: 'host-action', actionId: 'create-agent' },
  },
]

test('detectSlashQuery triggers at start or after whitespace and ignores paths/URLs', () => {
  assert.deepEqual(detectSlashQuery('/', 1), { start: 0, end: 1, query: '' })
  assert.deepEqual(detectSlashQuery('/ta', 3), { start: 0, end: 3, query: 'ta' })
  assert.deepEqual(detectSlashQuery('hello /comp', 11), { start: 6, end: 11, query: 'comp' })
  assert.deepEqual(detectSlashQuery('line1\n/task', 11), { start: 6, end: 11, query: 'task' })
  assert.equal(detectSlashQuery('https://example.com', 19), null)
  assert.equal(detectSlashQuery('/usr/local/bin', 14), null)
  assert.equal(detectSlashQuery('/task title', 11), null)
  assert.equal(detectSlashQuery('abc/def', 7), null)
})

test('stripSlashToken cleanly removes the active token', () => {
  const match = detectSlashQuery('/ta', 3)
  assert.ok(match)
  assert.deepEqual(stripSlashToken('/ta', match), { text: '', caret: 0 })

  const mid = detectSlashQuery('请帮我 /task', 9)
  assert.ok(mid)
  assert.deepEqual(stripSlashToken('请帮我 /task', mid), { text: '请帮我 ', caret: 4 })
})

test('filterAndGroupSlashCommands supports recents, origin filtering, and Chinese/English ranking', () => {
  const grouped = filterAndGroupSlashCommands(sampleCommands, '', 'all', ['workspace:task'])
  assert.equal(grouped[0].group, 'recent')
  assert.deepEqual(grouped[0].items.map(item => item.id), ['workspace:task'])
  assert.ok(grouped.some(section => section.group === 'workspace' && section.items.length === 1))

  const byChinese = filterAndGroupSlashCommands(sampleCommands, '创建任务')
  assert.equal(byChinese.length, 1)
  assert.equal(byChinese[0].items[0].id, 'workspace:task')

  const byAlias = filterAndGroupSlashCommands(sampleCommands, 'new')
  assert.equal(byAlias[0].items[0].id, 'session:clear')

  const filteredOrigin = filterAndGroupSlashCommands(sampleCommands, '', 'session')
  assert.equal(filteredOrigin.length, 1)
  assert.deepEqual(filteredOrigin[0].items.map(item => item.id), ['session:clear'])
})

test('dedupeSlashCommands namespaces colliding skill names and preserves core commands', () => {
  const deduped = dedupeSlashCommands([
    sampleCommands[1],
    {
      id: 'skill:task',
      name: 'task',
      description: 'Custom task skill',
      origin: 'skill',
      originLabel: 'Skill',
      group: 'skill',
      mode: 'chip',
      icon: 'skill',
      execution: { kind: 'skill', skillName: 'task' },
    },
  ])
  assert.deepEqual(deduped.map(item => item.name), ['task', 'skill:task'])
})

test('parseInlineSlashInvocation parses command and arguments', () => {
  const withArgs = parseInlineSlashInvocation('/task 修复登录闪烁', sampleCommands)
  assert.equal(withArgs?.command.id, 'workspace:task')
  assert.equal(withArgs?.args, '修复登录闪烁')

  const viaAlias = parseInlineSlashInvocation('/new', sampleCommands)
  assert.equal(viaAlias?.command.id, 'session:clear')
  assert.equal(viaAlias?.args, '')

  assert.equal(parseInlineSlashInvocation('/unknown foo', sampleCommands), null)
  assert.equal(parseInlineSlashInvocation('normal message', sampleCommands), null)
})

test('parseSkillMarkdown parses argument-hint and user-invocable frontmatter', () => {
  const parsed = parseSkillMarkdown([
    '---',
    'name: code-audit',
    'description: Audit security and regressions',
    'argument-hint: "[path]"',
    'user-invocable: true',
    '---',
    '# Audit steps',
  ].join('\n'))
  assert.equal(parsed.name, 'code-audit')
  assert.equal(parsed.argumentHint, '[path]')
  assert.equal(parsed.userInvocable, true)

  const hidden = parseSkillMarkdown([
    '---',
    'name: internal-only',
    'description: Model-only skill',
    'user-invocable: false',
    '---',
    'body',
  ].join('\n'))
  assert.equal(hidden.userInvocable, false)
})

test('collectSlashCommands aggregates skills, filters user-invocable=false, and adapts per harness + ACP', async t => {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-slash-skills-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const visibleDir = join(root, 'release-check')
  const hiddenDir = join(root, 'background-only')
  await mkdir(visibleDir, { recursive: true })
  await mkdir(hiddenDir, { recursive: true })
  const visiblePath = join(visibleDir, 'SKILL.md')
  const hiddenPath = join(hiddenDir, 'SKILL.md')
  await writeFile(visiblePath, [
    '---',
    'name: release-check',
    'description: Run release readiness checks',
    'argument-hint: "[tag]"',
    '---',
    'Check tests and changelog.',
  ].join('\n'))
  await writeFile(hiddenPath, [
    '---',
    'name: background-only',
    'description: Should stay hidden from slash menu',
    'user-invocable: false',
    '---',
    'Internal.',
  ].join('\n'))

  const items = await collectSlashCommands({
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    cwd: root,
    boundLocalSkills: [
      { name: 'release-check', path: visiblePath },
      { name: 'background-only', path: hiddenPath },
    ],
    sharedSkills: [
      { id: 's1', spaceId: 'sp1', name: 'team-standup', description: 'Summarize daily updates' },
    ],
    acpCommands: [
      { name: 'goal', description: 'Run autonomous goal mode', argumentHint: '<goal>' },
      { name: 'compact', description: 'Ignored duplicate handled by host' },
    ],
    discoverSkills: async () => [],
  })

  const names = items.map(item => item.name)
  assert.ok(names.includes('goal'))
  assert.ok(names.includes('plan'))
  assert.ok(names.includes('review'))
  assert.ok(names.includes('init'))
  assert.ok(names.includes('release-check'))
  assert.ok(names.includes('team-standup'))
  assert.ok(!names.includes('background-only'))
  assert.ok(!names.includes('compact'))

  const releaseSkill = items.find(item => item.name === 'release-check')
  assert.equal(releaseSkill?.argumentHint, '[tag]')
  assert.equal(releaseSkill?.mode, 'chip')

  const piCommands = getHarnessSlashCommands({ runtimeId: 'pi', runtimeLabel: 'Pi' }).map(item => item.name)
  assert.deepEqual(piCommands, ['plan'])
  const copilotCommands = getHarnessSlashCommands({ runtimeId: 'copilot', runtimeLabel: 'GitHub Copilot' }).map(item => item.name)
  assert.deepEqual(copilotCommands, ['plan', 'review', 'delegate'])
})

test('buildHarnessSlashDirective maps /plan to plan collaborationMode', () => {
  const plan = buildHarnessSlashDirective('plan', '设计鉴权模块')
  assert.equal(plan.collaborationMode, 'plan')
  assert.equal(plan.displayPrompt, '/plan 设计鉴权模块')
  assert.ok(plan.directive?.includes('设计鉴权模块'))
})

test('MCP Prompts HTTP (JSON + SSE) discovery, caching, timeout degradation, and prompts/get', async t => {
  let listCalls = 0
  const server = createHttpServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (body.id === undefined) {
      res.writeHead(202).end()
      return
    }
    if (req.url === '/slow') {
      await new Promise(resolve => setTimeout(resolve, 600))
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: {} }))
      return
    }
    if (req.url === '/no-prompts') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } },
      }))
      return
    }
    if (body.method === 'initialize') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'sess-1' }).end(JSON.stringify({
        jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18', capabilities: { prompts: {} } },
      }))
      return
    }
    if (body.method === 'prompts/list') {
      listCalls++
      // Exercise SSE response format as well
      res.writeHead(200, { 'Content-Type': 'text/event-stream' }).end(
        `data: ${JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            prompts: [
              {
                name: 'review_pr',
                description: 'Review a GitHub pull request',
                arguments: [
                  { name: 'pr', description: 'PR number', required: true },
                  { name: 'focus', description: 'Optional focus area', required: false },
                ],
              },
            ],
          },
        })}\n\n`,
      )
      return
    }
    if (body.method === 'prompts/get') {
      const pr = body.params?.arguments?.pr ?? 'unknown'
      const focus = body.params?.arguments?.focus ?? 'general'
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        jsonrpc: '2.0',
        id: body.id,
        result: {
          messages: [
            { role: 'user', content: { type: 'text', text: `Review PR #${pr} focusing on ${focus}.` } },
          ],
        },
      }))
      return
    }
    res.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const { port } = server.address()

  const mcpServers = [
    { name: 'github', type: 'http', url: `http://127.0.0.1:${port}/mcp` },
    { name: 'no-prompts', type: 'http', url: `http://127.0.0.1:${port}/no-prompts` },
    { name: 'slow-srv', type: 'http', url: `http://127.0.0.1:${port}/slow` },
  ]
  const registry = new McpPromptRegistry(60_000)

  const items = await collectSlashCommands({
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    mcpServers,
    mcpPromptRegistry: registry,
    mcpTimeoutMs: 250,
    discoverSkills: async () => [],
  })

  const mcpItem = items.find(item => item.id === 'mcp:github:review_pr')
  assert.ok(mcpItem)
  assert.equal(mcpItem.name, 'mcp:github:review_pr')
  assert.equal(mcpItem.argumentHint, '<pr> [focus]')
  assert.equal(mcpItem.origin, 'mcp')
  assert.equal(mcpItem.originLabel, 'MCP · github')
  assert.equal(listCalls, 1)

  // Cached second call should not hit prompts/list again
  await collectSlashCommands({
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    mcpServers,
    mcpPromptRegistry: registry,
    mcpTimeoutMs: 250,
    discoverSkills: async () => [],
  })
  assert.equal(listCalls, 1)

  // Force refresh bypasses cache
  await collectSlashCommands({
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    mcpServers,
    mcpPromptRegistry: registry,
    forceMcpRefresh: true,
    mcpTimeoutMs: 250,
    discoverSkills: async () => [],
  })
  assert.equal(listCalls, 2)

  // prompts/get resolves rendered template
  const rendered = await getMcpServerPrompt(mcpServers[0], 'review_pr', { pr: '42', focus: 'security' })
  assert.equal(rendered, 'Review PR #42 focusing on security.')
})

test('MCP Prompts stdio transport discovers prompts and renders prompts/get cleanly', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'crewmesh-mcp-stdio-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const script = join(dir, 'mock-mcp.cjs')
  await writeFile(script, `
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', line => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18', capabilities: { prompts: {} } } }) + '\\n');
  } else if (msg.method === 'prompts/list') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { prompts: [{ name: 'release_notes', description: 'Draft release notes', arguments: [{ name: 'version', required: true }] }] } }) + '\\n');
  } else if (msg.method === 'prompts/get') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { messages: [{ role: 'user', content: [{ type: 'text', text: 'Release notes for ' + (msg.params.arguments?.version || 'latest') }] }] } }) + '\\n');
  }
});
`)

  const stdioServer = { name: 'local-tools', command: process.execPath, args: [script] }
  const registry = new McpPromptRegistry()
  const discovered = await registry.discover([stdioServer], { cwd: dir, timeoutMs: 3000 })
  assert.equal(discovered.length, 1)
  assert.equal(discovered[0].server, 'local-tools')
  assert.equal(discovered[0].name, 'release_notes')
  assert.equal(discovered[0].arguments[0]?.required, true)

  const rendered = await getMcpServerPrompt(stdioServer, 'release_notes', { version: 'v0.3.0' }, { cwd: dir, timeoutMs: 3000 })
  assert.equal(rendered, 'Release notes for v0.3.0')
})
