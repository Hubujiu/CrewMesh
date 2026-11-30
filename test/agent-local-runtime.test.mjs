import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'

test('agent runtime masks secrets, merges overrides and restores defaults', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null, ws: false }, appType: 'custom' })
  try {
    const { updateAgentLocalRuntime, agentLocalRuntimeView, resolveAgentLaunch } = await server.ssrLoadModule('/src/main/agent-local-runtime.ts')
    const { parseAgentLaunchParameters, validateAgentRunLimits } = await server.ssrLoadModule('/src/shared/agent-local-runtime.ts')
    const encryption = { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(`protected:${value}`), decryptString: value => value.toString().slice(10) }
    const parameters = parseAgentLaunchParameters(`-c model_reasoning_effort="high"\n--config 'personality=pragmatic'`)
    const stored = updateAgentLocalRuntime(undefined, { parameters, environment: [{ name: 'secret', value: 'secret-content' }], limits: { taskConcurrency: 2 } }, encryption)
    assert.deepEqual(agentLocalRuntimeView(stored).environment, ['SECRET'])
    assert.ok(!JSON.stringify(agentLocalRuntimeView(stored)).includes('secret-content'))
    const retained = updateAgentLocalRuntime(stored, { environment: [{ name: 'SECRET' }] }, encryption)
    assert.deepEqual(resolveAgentLaunch({ parameters: [{ key: 'model_reasoning_effort', value: 'low' }], environment: { SECRET: 'machine', OTHER: 'machine' } }, retained, encryption), { parameters, environment: { SECRET: 'secret-content', OTHER: 'machine' } })
    assert.deepEqual(agentLocalRuntimeView(updateAgentLocalRuntime(stored, { parameters: [], environment: [], limits: {} }, encryption)).limits, {})
    assert.throws(() => validateAgentRunLimits({ taskConcurrency: 21 }))
    assert.throws(() => validateAgentRunLimits({ queueTimeoutHours: 0 }))
    assert.throws(() => parseAgentLaunchParameters('model=foo'))
    assert.throws(() => parseAgentLaunchParameters('personality=none\npersonality=friendly'))
    assert.throws(() => parseAgentLaunchParameters('personality="friendly'))
  } finally { await server.close() }
})

test('work hours round trip and evaluate weekdays, overnight windows and DST', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null, ws: false }, appType: 'custom' })
  try {
    const { validateAgentRunLimits, isAgentWorkHoursOpen } = await server.ssrLoadModule('/src/shared/agent-local-runtime.ts')
    const { updateAgentLocalRuntime, agentLocalRuntimeView } = await server.ssrLoadModule('/src/main/agent-local-runtime.ts')
    const workHours = { enabled: true, days: [1, 3], start: '09:00', end: '17:00', timeZone: 'America/New_York' }
    assert.deepEqual(agentLocalRuntimeView(updateAgentLocalRuntime(undefined, { limits: { workHours } })).limits.workHours, workHours)
    const open = (hours, date) => isAgentWorkHoursOpen(hours, Date.parse(date))
    assert.equal(open(workHours, '2026-03-09T13:00:00Z'), true) // Monday after DST begins
    assert.equal(open(workHours, '2026-03-09T21:00:00Z'), false)
    assert.equal(open(workHours, '2026-03-10T14:00:00Z'), false)
    const overnight = { ...workHours, days: [6], start: '22:00', end: '03:00' }
    assert.equal(open(overnight, '2026-11-01T05:30:00Z'), true) // repeated 01:30
    assert.equal(open(overnight, '2026-11-01T06:30:00Z'), true)
    assert.equal(open(overnight, '2026-11-01T08:00:00Z'), false)
    assert.equal(open({ ...workHours, enabled: false }, '2026-03-10T14:00:00Z'), true)
    assert.throws(() => validateAgentRunLimits({ workHours: { ...workHours, timeZone: 'invalid/zone' } }))
    assert.throws(() => validateAgentRunLimits({ workHours: { ...workHours, start: '17:00' } }))
    assert.throws(() => validateAgentRunLimits({ workHours: { ...workHours, days: [] } }))
  } finally { await server.close() }
})

test('Codex custom launch accepts native config forms and canonical typed values within the existing permissions', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null, ws: false }, appType: 'custom' })
  try {
    const { parseAgentLaunchParameters } = await server.ssrLoadModule('/src/shared/agent-local-runtime.ts')
    const { codexNativeArgument } = await server.ssrLoadModule('/src/shared/codex-launch.ts')
    const pattern = [
      '-c model_context_window=128000',
      "--config='model_post_turn_compact_threshold_percent=75'",
      'compact_prompt="Keep the important decisions and \\"quoted text\\"."',
      "project_doc_fallback_filenames = ['TEAM NOTES.md', \"README.md\",]",
      '--disable fast_mode',
      'tool_output_token_limit 1024',
    ].join('\r\n')
    assert.deepEqual(parseAgentLaunchParameters(pattern).map(row => [row.key, codexNativeArgument(row)]), [
      ['model_context_window', '128000'],
      ['model_post_turn_compact_threshold_percent', '75'],
      ['compact_prompt', JSON.stringify('Keep the important decisions and "quoted text".')],
      ['project_doc_fallback_filenames', '["TEAM NOTES.md","README.md"]'],
      ['features.fast_mode', 'false'],
      ['tool_output_token_limit', '1024'],
    ])
    for (const invalid of ['compact_prompt=unquoted text', 'compact_prompt="unclosed', 'tool_output_token_limit=-1',
      'model_post_turn_compact_threshold_percent=101', 'model_context_window=1e6', 'project_doc_fallback_filenames=["../outside.md"]',
      'project_doc_fallback_filenames=["C:/outside.md"]', 'approval_policy=never', 'sandbox_workspace_write.network_access=true',
      '--enable hooks', '--disable guardian_approval', '--cd C:/work', 'mcp_servers.tool.command=unexpected']) {
      assert.throws(() => parseAgentLaunchParameters(invalid), undefined, invalid)
    }
  } finally { await server.close() }
})

