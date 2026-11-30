import { errorText } from './error-text'
import { createReadStream } from 'node:fs'
import { basename, isAbsolute } from 'node:path'
import { createInterface } from 'node:readline'
import { isDeepStrictEqual } from 'node:util'
import spawn from 'cross-spawn'
import { openCodexAcp } from '../shared/codex-acp'
import type { CodexAcpOptions, CodexInteractions, CodexSession } from '../shared/codex-acp'
import { codexModelEntries, CodexExitUnconfirmedError, findCodex, queryCodex } from '../shared/codex-app-server'
import type { CodexInstallation as AvailableInstallation } from '../shared/codex-app-server'
import { codexNativeArgument, codexNativeValue, isAdvancedCodexParameter } from '../shared/codex-launch'
import type { CodexRuntimeLaunch } from '../shared/codex-launch'
import type { AccessMode, AgentSkill, CodexStatus, ConversationContext, McpConnection, RuntimeCatalog, RuntimeSettings } from '../shared/assistant'
import { isAgentSkillFile } from '../runtime/agent-skill-instructions'
import { validateCodexExecutable } from './codex-executable'

function childEnvironment(launch?: CodexRuntimeLaunch, overrides?: Record<string, string | null>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const [key, value] of Object.entries({ ...launch?.environment, ...overrides })) {
    if (process.platform === 'win32') {
      for (const existing of Object.keys(env)) if (existing.toUpperCase() === key.toUpperCase()) delete env[existing]
    }
    if (value == null) delete env[key]
    else env[key] = value
  }
  for (const key of Object.keys(env)) if (key.toUpperCase() === 'CREWMESH_MACHINE_CODE') delete env[key]
  return env
}

function object(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return
  return value as Record<string, unknown>
}

function tokenCount(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value
}

function contextUsage(total: unknown, window: unknown, input: unknown, cachedInput: unknown, output: unknown): ConversationContext | undefined {
  const usedTokens = tokenCount(total)
  if (usedTokens === undefined) return
  const inputTokens = tokenCount(input)
  const cached = tokenCount(cachedInput)
  return {
    usedTokens,
    windowTokens: tokenCount(window) || undefined,
    inputTokens,
    cachedInputTokens: inputTokens !== undefined && cached !== undefined && cached <= inputTokens ? cached : undefined,
    outputTokens: tokenCount(output),
  }
}

export async function detectCodex(executable?: string, launch?: CodexRuntimeLaunch): Promise<{ status: CodexStatus; installation?: AvailableInstallation }> {
  try {
    if (executable) await validateCodexExecutable(executable)
    const env = childEnvironment()
    const installation = await findCodex(env, executable || env.CREWMESH_CODEX_BIN || env.OAR_CODEX_BIN)
    if (!installation) return { status: { state: 'unavailable', detail: '未找到 Codex CLI。安装后点击重新检测。' } }
    const binary = { version: installation.version, executable: installation.command }
    const account = await readAppServer(installation, process.cwd(), 'account/read', { refreshToken: false }, launch).catch(() => undefined)
    if (account?.account || account?.requiresOpenaiAuth === false) return { installation, status: { ...binary, state: 'ready' } }
    if (account?.requiresOpenaiAuth === true) return { installation, status: { ...binary, state: 'signed-out', detail: '请在终端运行 codex login，完成后重新检测。' } }
    return { installation, status: { ...binary, state: 'unknown', detail: '无法确认 Codex 登录状态。' } }
  } catch (error) {
    return { status: { state: 'unknown', detail: errorText(error) } }
  }
}

function launchArgs(launch?: CodexRuntimeLaunch): string[] {
  return (launch?.parameters ?? []).flatMap(row => ['-c', `${row.key}=${codexNativeArgument(row)}`])
}

type AppServerMethod = 'config/read' | 'thread/read' | 'thread/start' | 'thread/unsubscribe' | 'model/list' | 'account/read' | 'skills/list'
type AppServerRequester = (method: AppServerMethod, params: Record<string, unknown>) => Promise<Record<string, unknown>>

async function withAppServer<T>(
  installation: AvailableInstallation, cwd: string, launch: CodexRuntimeLaunch | undefined, run: (request: AppServerRequester) => Promise<T>,
): Promise<T> {
  return queryCodex(installation.command, cwd, childEnvironment(launch), launchArgs(launch), AbortSignal.timeout(12_000), run)
}

function readAppServer(
  installation: AvailableInstallation, cwd: string, method: AppServerMethod, params: Record<string, unknown>, launch?: CodexRuntimeLaunch,
): Promise<Record<string, unknown>> {
  return withAppServer(installation, cwd, launch, request => request(method, params))
}

async function readConfig(installation: AvailableInstallation, cwd: string, launch?: CodexRuntimeLaunch): Promise<Record<string, unknown>> {
  const reply = await readAppServer(installation, cwd, 'config/read', { cwd, includeLayers: false }, launch)
  const config = object(reply.config)
  if (!config) throw new Error('Codex 未返回有效的配置。')
  return config
}

export async function verifyCodexAppServer(installation: AvailableInstallation, cwd: string, launch: CodexRuntimeLaunch): Promise<void> {
  verifyCodexParameterReadback(await readConfig(installation, cwd, launch), launch)
}

function verifyCodexParameterReadback(config: Record<string, unknown>, launch: CodexRuntimeLaunch): void {
  for (const parameter of launch.parameters.filter(row => isAdvancedCodexParameter(row.key))) {
    const actual = parameter.key.split('.').reduce<unknown>((parent, key) => object(parent)?.[key], config)
    const expected = codexNativeValue(parameter)
    const tierAlias = parameter.key === 'service_tier' && expected === 'fast' && actual === 'priority'
    if (!tierAlias && !isDeepStrictEqual(actual, expected)) {
      throw new Error(`本机 Codex 未采用参数 ${parameter.key}。请核对 CLI 版本或本机配置。`)
    }
  }
}

export async function readCodexMcp(installation: AvailableInstallation, cwd: string, launch?: CodexRuntimeLaunch): Promise<McpConnection[]> {
  return configuredMcp(await readConfig(installation, cwd, launch))
}

export async function readCodexMcpServers(installation: AvailableInstallation, cwd: string, launch?: CodexRuntimeLaunch): Promise<import('../shared/codex-acp').McpServer[]> {
  const config = await readConfig(installation, cwd, launch)
  const servers: import('../shared/codex-acp').McpServer[] = []
  for (const [name, value] of Object.entries(object(config.mcp_servers) ?? {})) {
    const server = object(value)
    if (!server || server.enabled === false) continue
    if (typeof server.url === 'string' && /^https?:\/\//i.test(server.url)) {
      const rawHeaders = object(server.http_headers) ?? object(server.headers)
      const headers = rawHeaders
        ? Object.fromEntries(Object.entries(rawHeaders).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
        : undefined
      servers.push({ name, type: 'http', url: server.url, ...(headers && Object.keys(headers).length ? { headers } : {}) })
    } else if (typeof server.command === 'string' && server.command.trim()) {
      const args = Array.isArray(server.args) ? server.args.filter((item): item is string => typeof item === 'string') : undefined
      const rawEnv = object(server.env)
      const env = rawEnv
        ? Object.fromEntries(Object.entries(rawEnv).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
        : undefined
      servers.push({ name, command: server.command.trim(), ...(args?.length ? { args } : {}), ...(env && Object.keys(env).length ? { env } : {}) })
    }
  }
  return servers
}

function configuredMcp(config: Record<string, unknown>): McpConnection[] {
  return Object.entries(object(config.mcp_servers) ?? {}).flatMap(([name, value]) => {
    const server = object(value)
    if (!server) return []
    const transport = typeof server.url === 'string' ? 'http' : typeof server.command === 'string' ? 'stdio' : undefined
    return [{ name, transport, enabled: server.enabled !== false }]
  })
}

export async function readCodexSkills(installation: AvailableInstallation, cwd: string, launch?: CodexRuntimeLaunch): Promise<AgentSkill[]> {
  const result = await readAppServer(installation, cwd, 'skills/list', { cwds: [cwd] }, launch)
    .catch(error => { throw new Error(`无法读取 Codex 技能。${errorText(error)}`) })
  if (!Array.isArray(result.data)) throw new Error('Codex 未返回有效的技能列表。')
  const skills = result.data.flatMap(entry => Array.isArray(entry?.skills) ? entry.skills : [])
  const discovered = await Promise.all(skills.map(async (value): Promise<AgentSkill | undefined> => {
    const { name, path, description, enabled } = object(value) ?? {}
    if (typeof name === 'string' && typeof path === 'string' && enabled !== false && await isAgentSkillFile(path)) {
      return { name, path, description: typeof description === 'string' ? description : undefined, source: 'runtime' }
    }
  }))
  return [...new Map(discovered.filter(item => item !== undefined).map(skill => [skill.path, skill])).values()]
}

export async function readSavedCodexContext(
  installation: AvailableInstallation, cwd: string, threadId: string, launch?: CodexRuntimeLaunch,
): Promise<ConversationContext | undefined> {
  try {
    const reply = await readAppServer(installation, cwd, 'thread/read', { threadId, includeTurns: false }, launch)
    const thread = object(reply.thread)
    const path = thread?.path
    if (thread?.id !== threadId || typeof path !== 'string' || !isAbsolute(path) || !basename(path).endsWith(`-${threadId}.jsonl`)) return

    const input = createReadStream(path, { encoding: 'utf8', signal: AbortSignal.timeout(5_000) })
    const lines = createInterface({ input, crlfDelay: Infinity })
    let failed = false
    let compacted = false
    let context: ConversationContext | undefined
    input.on('error', () => { failed = true; lines.close() })
    try {
      for await (const line of lines) {
        if (!line.includes('"token_count"') && !line.includes('"compacted"')) continue
        let entry: Record<string, unknown> | undefined
        try { entry = object(JSON.parse(line)) } catch { continue }
        if (entry?.type === 'compacted') {
          compacted = true
          context = undefined
          continue
        }
        const event = object(entry?.payload)
        if (entry?.type !== 'event_msg' || event?.type !== 'token_count') continue
        const info = object(event.info)
        const last = object(info?.last_token_usage)
        const next = contextUsage(last?.total_tokens, info?.model_context_window,
          last?.input_tokens, last?.cached_input_tokens, last?.output_tokens)
        if (!next) continue
        // The native estimate immediately after compaction has no input/output breakdown.
        if (compacted && next.inputTokens === 0 && next.outputTokens === 0) {
          context = { source: 'compaction', usedTokens: next.usedTokens, windowTokens: next.windowTokens }
        } else {
          compacted = false
          context = next
        }
      }
      return failed ? undefined : context
    } finally {
      lines.close()
      input.destroy()
    }
  } catch {
    return undefined
  }
}

function readModelMetadata(command: string, cwd: string, modelId: string, launch?: CodexRuntimeLaunch): Promise<Record<string, unknown> | undefined> {
  return new Promise(resolve => {
    const child = spawn(command, [...launchArgs(launch), 'debug', 'models'], { cwd, env: childEnvironment(launch), windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    const deadline = setTimeout(() => finish(true), 8_000)
    let output = ''
    let done = false

    function finish(terminate: boolean, model?: Record<string, unknown>) {
      if (done) return
      done = true
      clearTimeout(deadline)
      if (terminate) child.kill()
      resolve(model)
    }

    child.stdout?.setEncoding('utf8').on('data', chunk => {
      if (done) return
      output += chunk
      if (output.length > 16_000_000) finish(true)
    })
    child.on('error', () => finish(false))
    child.on('close', code => {
      if (done) return
      if (code !== 0) { finish(false); return }
      try {
        const models = object(JSON.parse(output))?.models
        finish(false, Array.isArray(models) ? object(models.find(model => object(model)?.slug === modelId)) : undefined)
      } catch {
        finish(false)
      }
    })
  })
}

export function resolveAutoCompactionLimit(config: Record<string, unknown>, model: Record<string, unknown>, reportedWindow: number): number | null {
  const maxWindow = tokenCount(model.max_context_window)
  const configuredWindow = tokenCount(config.model_context_window)
  const rawWindow = configuredWindow === undefined
    ? tokenCount(model.context_window) ?? maxWindow
    : Math.min(configuredWindow, maxWindow ?? configuredWindow)
  const usablePercent = tokenCount(model.effective_context_window_percent) ?? 95
  if (!rawWindow || Math.floor(rawWindow * usablePercent / 100) !== reportedWindow) return null

  const features = object(config.features)
  const modelBudget = object(object(model.model_messages)?.token_budget)
  const budgetOverride = object(features?.token_budget)
  const contextManagement = features?.context_management
  if (features?.async_compaction === true) return null
  // Experimental context management can activate a budget based on the account.
  if (model.supports_experimental_context === true &&
    (contextManagement === true || object(contextManagement)?.enabled === true)) return null

  const budgetEnabled = features?.token_budget === true ||
    (budgetOverride ? budgetOverride.enabled === true : features?.token_budget == null && modelBudget?.enabled === true)
  const budget = budgetEnabled
    ? (budgetOverride && Object.keys(budgetOverride).some(key => key !== 'enabled' && key !== 'use_history_notes_extension') ? budgetOverride : modelBudget)
    : undefined
  const buffer = typeof budget?.auto_compact_fallback_prompt === 'string' && budget.auto_compact_fallback_prompt.trim()
    ? tokenCount(budget.auto_compact_fallback_buffer_tokens) ?? 0
    : 0

  // Codex caps the regular model limit using the raw window and separately enforces the usable window.
  const cap = Math.floor(rawWindow * 9 / 10)
  const override = tokenCount(config.model_auto_compact_token_limit)
  const standardLimit = Math.min(override ?? tokenCount(model.auto_compact_token_limit) ?? cap, cap)
  const postTurnPercent = tokenCount(config.model_post_turn_compact_threshold_percent)
  const hardLimit = postTurnPercent && postTurnPercent <= 100
    ? Math.ceil(reportedWindow * postTurnPercent / 100)
    : reportedWindow

  if (config.model_auto_compact_token_limit_scope === 'body_after_prefix') {
    // The prefix length needed to apply this scope is absent from App Server notifications.
    return (override ?? standardLimit) + buffer >= hardLimit ? hardLimit : null
  }
  if (config.model_auto_compact_token_limit_scope != null && config.model_auto_compact_token_limit_scope !== 'total') return null
  return Math.min(standardLimit + buffer, hardLimit)
}

export async function readCodexAutoCompactionLimit(
  installation: AvailableInstallation, cwd: string, modelId: string | undefined, reportedWindow: number, launch?: CodexRuntimeLaunch,
): Promise<number | null> {
  if (installation.via !== 'executable') return null
  const config = await readConfig(installation, cwd, launch)
  const id = modelId ?? (typeof config.model === 'string' ? config.model : undefined)
  if (!id) return null
  const model = await readModelMetadata(installation.command, cwd, id, launch)
  return model ? resolveAutoCompactionLimit(config, model, reportedWindow) : null
}

function extractSettings(config: Record<string, unknown>): RuntimeSettings {
  const value = (key: string) => typeof config[key] === 'string' ? config[key] as string : undefined
  return {
    model: value('model'), effort: value('model_reasoning_effort'), serviceTier: value('service_tier'),
    sandbox: value('sandbox_mode'), approval: value('approval_policy'), permissionsProfile: value('default_permissions'),
  }
}

export async function catalogCodex(installation: AvailableInstallation, cwd: string, launch?: CodexRuntimeLaunch): Promise<RuntimeCatalog> {
  const catalog: RuntimeCatalog = { settings: {}, models: [] }
  try {
    await withAppServer(installation, cwd, launch, async request => {
      const [configReply, accountReply] = await Promise.allSettled([
        request('config/read', { cwd, includeLayers: false }),
        request('account/read', { refreshToken: false }),
      ])
      if (configReply.status === 'fulfilled') {
        const config = object(configReply.value.config)
        if (config) catalog.settings = extractSettings(config)
        else catalog.settingsError = 'Codex 未返回有效的配置。'
      } else {
        catalog.settingsError = errorText(configReply.reason)
      }
      try {
        if (accountReply.status === 'rejected') throw accountReply.reason
        const account = accountReply.value
        if (account.requiresOpenaiAuth === true && !account.account) throw new Error('请登录本机 Codex 后再读取模型列表。')
        let cursor: string | undefined
        const seen = new Set<string>()
        let pages = 0
        do {
          if (++pages > 15) throw new Error('Codex 模型分页超出限制。')
          const page = await request('model/list', cursor ? { cursor } : {})
          if (!Array.isArray(page.data)) throw new Error('Codex 未返回有效的模型列表。')
          catalog.models.push(...codexModelEntries(page.data))
          cursor = typeof page.nextCursor === 'string' ? page.nextCursor : undefined
          if (cursor && seen.has(cursor)) throw new Error('Codex 模型分页重复。')
          if (cursor) seen.add(cursor)
        } while (cursor)
        if (catalog.settings.model) {
          for (const model of catalog.models) model.default = model.id === catalog.settings.model
        }
      } catch (error) { catalog.modelError = errorText(error) }
    })
  } catch (error) {
    const message = errorText(error)
    if (!catalog.settingsError) catalog.settingsError = message
    if (!catalog.modelError) catalog.modelError = message
  }
  return catalog
}

const nativeSandbox = {
  'read-only': 'readOnly',
  'workspace-write': 'workspaceWrite',
  'danger-full-access': 'dangerFullAccess',
} as const

type SandboxMode = keyof typeof nativeSandbox
type PermissionOverride = ({ sandbox: SandboxMode } | { permissions: string }) & { approvalPolicy: unknown; approvalsReviewer?: string }

const explicitPermissions: Record<Exclude<AccessMode, 'runtime'>, PermissionOverride> = {
  'read-only': { sandbox: 'read-only', approvalPolicy: 'never', approvalsReviewer: 'user' },
  'workspace-write': { sandbox: 'workspace-write', approvalPolicy: 'never', approvalsReviewer: 'user' },
  'request-approval': { sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'user' },
  'auto-review': { sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'auto_review' },
  'full-access': { sandbox: 'danger-full-access', approvalPolicy: 'never', approvalsReviewer: 'user' },
}

const restrictedToolFeatures = [
  'shell_tool', 'view_image', 'apps', 'plugins', 'multi_agent', 'hooks', 'goals', 'memories', 'skill_mcp_dependency_install',
] as const
const restrictedToolParameters = [
  ...restrictedToolFeatures.map(feature => ({ key: `features.${feature}`, value: 'false' })),
  { key: 'web_search', value: '"disabled"' },
]

async function inheritedPermissions(request: AppServerRequester, cwd: string, connections: McpConnection[]): Promise<PermissionOverride> {
  const disabled = Object.fromEntries(connections.map(({ name }) => [name, { enabled: false }]))
  const native = await request('thread/start', { cwd, ephemeral: true, config: { mcp_servers: disabled } })
    .catch(() => { throw new Error('无法启动 Codex 以确认默认权限。') })
  const probeId = object(native.thread)?.id
  if (typeof probeId === 'string') await request('thread/unsubscribe', { threadId: probeId })
  const sandbox = object(native.sandbox)?.type
  const profile = object(native.activePermissionProfile)?.id
  const approval = native.approvalPolicy
  const reviewer = native.approvalsReviewer
  if (!(typeof approval === 'string' || object(approval))) throw new Error('无法确认本机 Codex 的审批策略。')
  if (approval !== 'never' && typeof reviewer !== 'string') throw new Error('无法确认本机 Codex 的审批审核方式。')
  const common = { approvalPolicy: approval, ...(typeof reviewer === 'string' ? { approvalsReviewer: reviewer } : {}) }
  if (typeof profile === 'string') return { permissions: profile, ...common }
  for (const mode of Object.keys(nativeSandbox) as SandboxMode[]) {
    if (nativeSandbox[mode] === sandbox) return { sandbox: mode, ...common }
  }
  throw new Error('无法确认本机 Codex 的默认权限。请在权限菜单选择权限。')
}

export type { CodexInteractions } from '../shared/codex-acp'

export type CodexOpenOptions = Pick<CodexAcpOptions, 'cwd' | 'resume' | 'model' | 'effort' | 'serviceTier' | 'appendSystemPrompt' | 'mcpServers' | 'collaborationMode' | 'onStartupStep'> &
  CodexInteractions & {
    name: string
    access: AccessMode
    signal: AbortSignal
    disableMcp?: boolean
    disabledMcpServers?: readonly string[]
    onRetentionConfig?: (config?: Record<string, unknown>) => Promise<void>
    restrictTools?: boolean
    ephemeral?: true
    launch?: CodexRuntimeLaunch
    env?: Record<string, string | null>
  }

export async function codexRetentionConfig(installation: AvailableInstallation, options: Pick<CodexOpenOptions, 'cwd' | 'launch'>) {
  const config = await readConfig(installation, options.cwd, options.launch)
  return retentionConfig(config)
}

function retentionConfig(config: Record<string, unknown>) {
  return Object.values(object(config.mcp_servers) ?? {}).some(server => object(server)?.enabled !== false) ? undefined : config
}

export function canRetainCodexSession(session: CodexSession): boolean {
  const { approval, sandbox } = session.effective
  return approval === 'never' && (sandbox === 'readOnly' || sandbox === 'workspaceWrite')
}

export async function openCodex(installation: AvailableInstallation, options: CodexOpenOptions): Promise<CodexSession> {
  const { access, signal, disableMcp, disabledMcpServers, restrictTools, ephemeral, launch, env, onRetentionConfig, ...session } = options
  signal.throwIfAborted()
  const parameters = [...(launch?.parameters ?? []), ...(restrictTools ? restrictedToolParameters : [])]
  const queryLaunch = { ...launch, parameters, environment: launch?.environment ?? {} }
  const needsConfig = access === 'runtime' || disableMcp || !!disabledMcpServers?.length || restrictTools || parameters.some(row => isAdvancedCodexParameter(row.key))
  let override!: PermissionOverride
  const opened = await openCodexAcp({
    ...session,
    signal, command: installation.command,
    env: childEnvironment(launch, { CREWMESH_TOKEN: null, ...env }),
    args: launchArgs(queryLaunch),
    mcpServers: disableMcp || restrictTools ? undefined : session.mcpServers,
    async open(request) {
      let config: Record<string, unknown> | undefined
      if (needsConfig || onRetentionConfig) {
        const reply = await request('config/read', { cwd: session.cwd, includeLayers: false }).catch(error => {
          if (needsConfig) throw error
          return undefined
        })
        config = object(reply?.config)
        if (!config && needsConfig) throw new Error('Codex 未返回有效的配置。')
      }
      if (onRetentionConfig) await onRetentionConfig(config && retentionConfig(config))
      signal.throwIfAborted()
      verifyCodexParameterReadback(config ?? {}, queryLaunch)
      const connections = configuredMcp(config ?? {})
      override = access === 'runtime' ? await inheritedPermissions(request, session.cwd, connections) : explicitPermissions[access]
      let disabledServers: Record<string, { enabled: false }> | undefined
      if (restrictTools) {
        const features = object(config?.features)
        if (access !== 'read-only' || config?.web_search !== 'disabled' || !restrictedToolFeatures.every(feature => features?.[feature] === false)) {
          throw new Error('本机 Codex 未确认本次运行的工具限制。')
        }
        disabledServers = Object.fromEntries(Object.keys(object(config.mcp_servers) ?? {}).map(name => [name, { enabled: false }]))
      } else if (disableMcp || disabledMcpServers?.length) {
        const selected = new Set(disabledMcpServers)
        disabledServers = Object.fromEntries(connections.filter(({ name }) => disableMcp || selected.has(name)).map(({ name }) => [name, { enabled: false }]))
      }
      signal.throwIfAborted()
      return { ...override, ...(ephemeral ? { ephemeral } : {}), ...(disabledServers && Object.keys(disabledServers).length ? { config: { mcp_servers: disabledServers } } : {}) }
    },
  }).catch(error => {
    if (error instanceof CodexExitUnconfirmedError || (signal.aborted && error === signal.reason)) throw error
    throw new Error(`无法启动 Codex 会话。${errorText(error)}`, { cause: error })
  })
  const effective = opened.effective
  const sandboxMatches = 'permissions' in override ? effective.profile === override.permissions : effective.sandbox === nativeSandbox[override.sandbox]
  const reviewerMatches = override.approvalPolicy === 'never' || effective.reviewer === override.approvalsReviewer ||
    (override.approvalsReviewer === 'auto_review' && effective.reviewer === 'guardian_subagent')
  if (sandboxMatches && reviewerMatches && isDeepStrictEqual(effective.approval, override.approvalPolicy)) {
    return opened
  }
  await opened.dispose()
  if ('sandbox' in override && override.sandbox === 'workspace-write' &&
    effective.sandbox === 'readOnly' && process.platform === 'win32') {
    throw new Error('Codex 将工作区写入降为只读。请检查本机 Codex 的 Windows 沙箱设置。')
  }
  throw new Error('Codex 未确认所选权限，本轮已停止。')
}

