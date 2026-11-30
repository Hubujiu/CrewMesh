import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { AgentApp, PROTOCOL_VERSION, RequestError } from '@agentclientprotocol/sdk/unstable'
import type { AgentContext, ContentBlock, McpServer, PromptResponse, RequestPermissionResponse, SessionUpdate, Stream, ToolKind, ToolCallStatus } from '@agentclientprotocol/sdk/unstable'
import { asObject, asString, CodexAppServer } from './codex-app-server.js'
import type { JsonObject } from './codex-app-server.js'
import { declinedNativeRequest, nativeApproval, userInput } from './codex-acp-requests.js'
import type { ApprovalAnswer, CodexAnswers } from './codex-acp-requests.js'
import type { CodexFileChange, CodexUserInputRequest } from './assistant.js'
import { codexItemChanges, codexTurnChanges } from './codex-file-changes.js'

export const codexAcpMethods = {
  question: '_crewmesh/session/question',
  compact: '_crewmesh/session/compact',
  lifecycle: '_crewmesh/session/lifecycle',
  steer: '_crewmesh/session/steer',
} as const

export interface CodexAgentOptions {
  command: string
  cwd: string
  env: NodeJS.ProcessEnv
  args: string[]
  open: JsonObject | ((request: (method: string, params: JsonObject) => Promise<JsonObject>) => Promise<JsonObject>)
  name?: string
  model?: string
  effort?: string
  serviceTier?: string
  collaborationMode?: 'plan' | 'default'
}

export interface CodexEffectiveSettings {
  model?: string
  sandbox?: string
  profile?: string
  approval?: unknown
  reviewer?: string
}

export type CodexLifecycle = { sessionId: string } & (
  { kind: 'turn_active'; turnId: string } | { kind: 'background'; active: boolean; subagent?: boolean } |
  { kind: 'plan'; text: string } | { kind: 'compacted' } |
  { kind: 'changed_files'; files: CodexFileChange[] } | { kind: 'async_question'; request: CodexUserInputRequest } |
  { kind: 'async_message'; id: string; text: string } |
  { kind: 'reasoning_state'; id: string; state: 'thinking' | 'completed'; summary?: string[] })

type NativeId = string | number
type NativeMessage = { method: string; params: JsonObject; id?: NativeId }
type NativeTurn = {
  id?: string
  kind: 'prompt' | 'compact'
  done: (turn: JsonObject) => void
  fail: (error: Error) => void
  messages: Set<string>
  asyncItems: Set<string>
  deliveredAsyncItems: Set<string>
  tools: Map<string, JsonObject>
  beforeStart: NativeMessage[]
  terminal?: boolean
  compactionId?: string
  compacted?: boolean
  cancelled?: boolean
  cancelSent?: boolean
  lastUsage?: { used: number; size: number; _meta: JsonObject }
}

const toolKinds: Readonly<Record<string, ToolKind>> = {
  commandExecution: 'execute', fileChange: 'edit', mcpToolCall: 'other', dynamicToolCall: 'other',
  collabAgentToolCall: 'other', subAgentActivity: 'other', webSearch: 'search', imageView: 'read', imageGeneration: 'other',
}
const permissionKinds = { command: 'execute', file: 'edit', network: 'fetch', permissions: 'other' } as const
const permissionOptions = { accept: 'allow_once', acceptForSession: 'allow_always', decline: 'reject_once', cancel: 'reject_once' } as const

function nativeMcp(servers: McpServer[]): JsonObject {
  return Object.fromEntries(servers.map(server => {
    if ('command' in server) return [server.name, { command: server.command, args: server.args, env: Object.fromEntries(server.env.map(({ name, value }) => [name, value])) }]
    if (server.type !== 'http') throw RequestError.invalidParams(undefined, 'Codex MCP 仅支持 stdio 和 HTTP。')
    return [server.name, { url: server.url, http_headers: Object.fromEntries(server.headers.map(({ name, value }) => [name, value])) }]
  }))
}

function nativeInput(prompt: ContentBlock[]): JsonObject[] {
  return prompt.map(block => {
    if (block.type === 'text') return { type: 'text', text: block.text, text_elements: [] }
    if (block.type === 'image') return { type: 'image', url: `data:${block.mimeType};base64,${block.data}` }
    throw RequestError.invalidParams(undefined, 'Codex 仅支持文本和图片输入。')
  })
}

function toolOutput(item: JsonObject): string | undefined {
  const raw = item.aggregatedOutput ?? item.output ?? item.result ?? item.error ?? item.contentItems
  return (typeof raw === 'string' ? raw : raw == null ? undefined : JSON.stringify(raw))?.slice(0, 8000)
}

function toolInput(type: string, item: JsonObject): string | undefined {
  if (type === 'fileChange') return undefined
  const raw = item.command ?? item.arguments ?? item.query ?? item.path ?? item.changes
  if (raw == null) return undefined
  return (typeof raw === 'string' ? raw : JSON.stringify(raw))?.slice(0, 2000)
}

function hasExplicitReasoningSummaryArg(args: readonly string[]): boolean {
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '-c' && typeof args[index + 1] === 'string' && args[index + 1].startsWith('model_reasoning_summary=')) {
      return true
    }
  }
  return false
}

function reasoningSummaryParts(item: JsonObject): string[] | undefined {
  const raw = Array.isArray(item.summary)
    ? item.summary
    : Array.isArray(item.summaryText)
      ? item.summaryText
      : Array.isArray(item.summary_text)
        ? item.summary_text
        : undefined
  if (!raw) return undefined
  return raw.slice(0, 32).map(part => {
    const text = asString(part) ?? asString(asObject(part)?.text)
    return text?.slice(0, 8000) ?? ''
  })
}

function usage(params: JsonObject): NativeTurn['lastUsage'] {
  const statistics = asObject(params.tokenUsage)
  const last = asObject(statistics?.last)
  const used = last?.totalTokens
  const size = statistics?.modelContextWindow
  if (typeof used === 'number' && Number.isSafeInteger(used) && used >= 0) {
    return { used, size: typeof size === 'number' && Number.isSafeInteger(size) && size > 0 ? size : 0,
      _meta: { inputTokens: last?.inputTokens, cachedInputTokens: last?.cachedInputTokens, outputTokens: last?.outputTokens } }
  }
}

class CodexAcpAgent {
  private readonly server: CodexAppServer
  private sessionId?: string
  private client?: AgentContext
  private turn?: NativeTurn
  private model?: string
  private effort?: string | null
  private detailedSummary = false
  private readonly background = new Set<string>()
  private goalActive = false
  private readonly pending = new Map<NativeId, AbortController>()
  private readonly secrets = new Set<string>()
  private outgoing = Promise.resolve()
  private closing = false

  constructor(private readonly options: CodexAgentOptions) {
    this.rememberSecrets(Object.entries(options.env).filter(([key]) => /(?:api[_-]?key|token|password|secret|authorization)/i.test(key)).map(([, value]) => value))
    this.server = new CodexAppServer(options.command, options.cwd, options.env, options.args,
      (method, params, id) => this.receive(method, params, id), message => this.redact(message))
    void this.server.closed.then(() => {
      this.clearRequests()
      this.turn?.fail(new Error('Codex App Server 已退出。'))
    })
  }

  private rememberSecrets(values: (string | undefined)[]): void {
    for (const value of values) {
      if (value && value.length >= 8) {
        this.secrets.add(value)
        if (/^bearer /i.test(value)) this.secrets.add(value.slice(7))
      }
    }
  }

  private redact(message: string): string {
    for (const secret of this.secrets) if (secret.length >= 8) message = message.replaceAll(secret, '[redacted]')
    return message
  }

  connect(stream: Stream) {
    const connection = new AgentApp()
      .onRequest('initialize', async ({ params }) => {
        if (params.protocolVersion !== PROTOCOL_VERSION) throw RequestError.invalidParams(undefined, '不支持此 ACP 协议版本。')
        const initStartedAt = Date.now()
        await this.server.initialize()
        const codexReadyDurationMs = Math.max(0, Date.now() - initStartedAt)
        return { protocolVersion: PROTOCOL_VERSION, agentInfo: { name: 'crewmesh-codex', version: '0.1.0' },
          agentCapabilities: { promptCapabilities: { image: true }, mcpCapabilities: { http: true }, sessionCapabilities: { resume: {}, close: {}, systemPrompt: {} } },
          _meta: { codexReadyDurationMs } }
      })
      .onRequest('session/new', async ({ params, client }) => {
        const effective = await this.open(params.cwd, params.mcpServers, params.systemPrompt?.content, client)
        return { sessionId: this.sessionId!, _meta: { effective } }
      })
      .onRequest('session/resume', async ({ params, client }) => ({
        _meta: { effective: await this.open(params.cwd, params.mcpServers ?? [], params.systemPrompt?.content, client, params.sessionId) },
      }))
      .onRequest('session/prompt', async ({ params }) => this.prompt(params.sessionId, params.prompt, asString(params._meta?.inputId)))
      .onNotification('session/cancel', ({ params }) => { if (params.sessionId === this.sessionId) this.cancel() })
      .onRequest('session/close', async ({ params }) => { this.checkSession(params.sessionId); await this.dispose() })
      .onRequest(codexAcpMethods.compact, params => asObject(params) ?? {}, ({ params }) => this.compact(params.sessionId))
      .onRequest(codexAcpMethods.steer, params => asObject(params) ?? {}, ({ params }) => this.steer(params))
      .connect(stream)
    void this.server.closed.then(() => { if (!this.closing) connection.close(new Error('Codex App Server 已退出。')) })
    return connection
  }

  dispose(): Promise<void> {
    this.closing = true
    this.clearRequests()
    return this.server.dispose()
  }

  private async open(cwd: string, servers: McpServer[], instructions: ContentBlock[] | undefined, client: AgentContext, resume?: string): Promise<CodexEffectiveSettings> {
    if (this.sessionId || cwd !== this.options.cwd) throw RequestError.invalidParams(undefined, 'Codex 会话工作目录无效。')
    const { name, model, effort, serviceTier, collaborationMode } = this.options
    const open = typeof this.options.open === 'function'
      ? await this.options.open((method, params) => this.server.request(method, params)) : this.options.open
    this.detailedSummary = !hasExplicitReasoningSummaryArg(this.options.args) && asObject(open.config)?.model_reasoning_summary === undefined
    const config: JsonObject = {
      ...asObject(open.config),
      ...(!resume && effort ? { model_reasoning_effort: effort } : {}),
      ...(this.detailedSummary ? { model_reasoning_summary: 'detailed' } : {}),
    }
    if (servers.length) {
      this.rememberSecrets(servers.flatMap(server => 'env' in server ? server.env.map(entry => entry.value)
        : 'headers' in server ? server.headers.map(entry => entry.value) : []))
      config.mcp_servers = { ...asObject(config.mcp_servers), ...nativeMcp(servers) }
    }
    const developerInstructions = instructions?.filter(block => block.type === 'text').map(block => block.text).join('\n\n')
    const [reply, modes] = await Promise.all([this.server.request(resume ? 'thread/resume' : 'thread/start', {
      ...open, cwd, model, serviceTier, developerInstructions,
      config: Object.keys(config).length ? config : undefined,
      ...(resume ? { threadId: resume, excludeTurns: true, deferGoalContinuation: true } : {}),
    }), collaborationMode ? this.server.request('collaborationMode/list', {}) : undefined])
    const thread = asObject(reply.thread)
    const id = asString(thread?.id)
    if (!id || (resume && id !== resume)) throw new Error('Codex 未确认会话 ID。')
    this.sessionId = id
    this.client = client
    this.model = asString(reply.model)
    this.effort = asString(reply.reasoningEffort) ?? null
    if (collaborationMode) {
      if (!this.model || !Array.isArray(modes?.data) || !modes.data.some(item => {
        const mode = asObject(item)?.mode
        return mode === collaborationMode || asObject(mode)?.mode === collaborationMode
      })) throw new Error('Codex 未公布所选协作模式。')
    }
    if (resume && effort && this.effort !== effort) {
      await this.server.request('thread/settings/update', { threadId: id, effort })
      this.effort = effort
    }
    if (name && !open.ephemeral && (!resume || !thread?.name)) {
      void this.server.request('thread/name/set', { threadId: id, name }).catch(() => undefined)
    }
    return { model: this.model, sandbox: asString(asObject(reply.sandbox)?.type), profile: asString(asObject(reply.activePermissionProfile)?.id),
      approval: reply.approvalPolicy, reviewer: asString(reply.approvalsReviewer) }
  }

  private checkSession(sessionId: unknown): void {
    if (!this.sessionId || sessionId !== this.sessionId) throw RequestError.resourceNotFound(asString(sessionId))
  }

  private run(kind: NativeTurn['kind'], start: (turn: NativeTurn) => Promise<unknown>): Promise<JsonObject> {
    if (this.turn || this.background.size || this.goalActive) throw new Error('Codex 会话仍在运行。')
    let turn!: NativeTurn
    const completed = new Promise<JsonObject>((done, fail) => {
      turn = { kind, done, fail, tools: new Map(), messages: new Set(), asyncItems: new Set(), deliveredAsyncItems: new Set(), beforeStart: [] }
      this.turn = turn
    })
    return Promise.all([completed, start(turn)]).then(async ([result]) => {
      if (turn.kind === 'compact' && turn.compacted && result.status === 'completed' && !turn.lastUsage) await delay(750)
      return result
    }).finally(async () => {
      this.clearRequests()
      if (this.turn === turn) this.turn = undefined
      await this.outgoing
    })
  }

  private async prompt(sessionId: string, blocks: ContentBlock[], inputId?: string): Promise<PromptResponse> {
    this.checkSession(sessionId)
    const input = nativeInput(blocks)
    const mode = this.options.collaborationMode
    const summary = this.detailedSummary ? 'detailed' : undefined
    const turn = await this.run('prompt', active => this.server.request('turn/start', {
      threadId: sessionId, input, clientUserMessageId: inputId,
      ...(summary ? { summary } : {}),
      collaborationMode: mode ? { mode, settings: { model: this.model, reasoning_effort: this.effort, developer_instructions: null } } : undefined,
    }, reply => {
      const id = asString(asObject(reply.turn)?.id)
      if (!id) throw new Error('Codex 未确认当前运行。')
      this.startTurn(active, id)
      for (const message of active.beforeStart) this.receive(message.method, message.params, message.id)
      active.beforeStart.length = 0
    }))
    if (turn.status === 'interrupted') return { stopReason: 'cancelled' }
    if (turn.status === 'completed') return { stopReason: 'end_turn' }
    const error = asObject(turn.error)
    const code = error?.codexErrorInfo
    const hint = code === 'unauthorized' ? 'Codex 登录已失效，请重新登录。' : code === 'usageLimitExceeded' ? 'Codex 用量受限。' : ''
    throw RequestError.internalError(undefined, `${hint}${this.redact(asString(error?.message) || 'Codex 运行失败。')}`)
  }

  private async compact(sessionId: unknown): Promise<JsonObject> {
    this.checkSession(sessionId)
    let active!: NativeTurn
    const turn = await this.run('compact', turn => {
      active = turn
      return this.server.request('thread/compact/start', { threadId: sessionId })
    })
    if (turn.status === 'interrupted') throw new Error('Codex 已中断上下文压缩。')
    if (turn.status !== 'completed' || !active.compacted) throw RequestError.internalError(undefined,
      this.redact(asString(asObject(turn.error)?.message) || 'Codex 未确认上下文压缩完成。'))
    return { usage: active.lastUsage }
  }

  private cancel(): void {
    if (!this.turn || this.turn.terminal) return
    this.turn.cancelled = true
    this.clearRequests()
    this.interrupt(this.turn)
  }

  private async steer(params: JsonObject): Promise<JsonObject> {
    this.checkSession(params.sessionId)
    const turn = this.turn
    const text = asString(params.text)
    if (!turn?.id || turn.kind !== 'prompt' || turn.terminal || turn.cancelled || turn.id !== params.turnId || !text?.trim()) {
      throw RequestError.invalidParams(undefined, '当前 Codex 回复已结束或暂不能引导。')
    }
    const reply = await this.server.request('turn/steer', { threadId: this.sessionId, expectedTurnId: turn.id,
      clientUserMessageId: asString(params.inputId), input: nativeInput([{ type: 'text', text }]) })
    if (reply.turnId !== turn.id) throw new Error('Codex 未确认引导消息。')
    return { turnId: turn.id }
  }

  private interrupt(turn: NativeTurn): void {
    if (!turn.id || !turn.cancelled || turn.cancelSent) return
    turn.cancelSent = true
    void this.server.request('turn/interrupt', { threadId: this.sessionId, turnId: turn.id }).catch(() => undefined)
  }

  private startTurn(turn: NativeTurn, id: string): void {
    if (turn.id) return
    turn.id = id
    if (turn.kind === 'prompt') this.lifecycle({ kind: 'turn_active', turnId: id, sessionId: this.sessionId! })
    this.interrupt(turn)
  }

  private enqueue(send: (client: AgentContext) => Promise<void>): void {
    const client = this.client
    if (client) this.outgoing = this.outgoing.then(() => send(client)).catch(() => undefined)
  }

  private update(update: SessionUpdate): void {
    this.enqueue(client => client.notify('session/update', { sessionId: this.sessionId!, update }))
  }

  private lifecycle(event: CodexLifecycle): void {
    this.enqueue(client => client.notify(codexAcpMethods.lifecycle, event))
  }

  private clearRequests(): void {
    for (const controller of this.pending.values()) controller.abort()
    this.pending.clear()
  }

  private receive(method: string, params: JsonObject, id?: NativeId): void {
    const active = this.turn
    const threadId = asString(params.threadId)
    const turn = asObject(params.turn)
    const turnId = asString(params.turnId ?? turn?.id)
    if (active?.kind === 'prompt' && !active.id && threadId === this.sessionId && turnId) {
      if (active.beforeStart.length < 256) active.beforeStart.push({ method, params, id })
      else active.fail(new Error('Codex 在确认运行前返回了过多事件。'))
      return
    }
    if (id !== undefined) { void this.handleRequest(id, method, params); return }
    if (method === 'serverRequest/resolved') {
      const requestId = params.requestId
      if (typeof requestId === 'string' || typeof requestId === 'number') {
        this.pending.get(requestId)?.abort()
        this.pending.delete(requestId)
      }
      return
    }
    if (!this.sessionId) return
    if (threadId !== this.sessionId) {
      if (threadId && (method === 'turn/started' || method === 'item/started')) {
        this.lifecycle({ kind: 'background', sessionId: this.sessionId, active: true, subagent: true })
      }
      return
    }
    if (method === 'thread/settings/updated') {
      const settings = asObject(params.threadSettings)
      this.model = asString(settings?.model) ?? this.model
      if (settings && 'effort' in settings) this.effort = asString(settings.effort) ?? null
    }
    if (method === 'thread/goal/updated' || method === 'thread/goal/cleared') {
      this.goalActive = method === 'thread/goal/updated' && asObject(params.goal)?.status === 'active'
      this.lifecycle({ kind: 'background', sessionId: this.sessionId, active: this.goalActive || this.background.size > 0 })
    }
    const item = asObject(params.item)
    if (active?.kind === 'compact' && method === 'item/started' && item?.type === 'contextCompaction' && turnId && !active.id) {
      this.startTurn(active, turnId)
      active.compactionId = asString(item.id)
    }
    if (method === 'turn/started' && turnId && turnId !== active?.id) this.background.add(turnId)
    if (method === 'turn/completed' && turnId) this.background.delete(turnId)
    if (!active || !turnId || turnId !== active.id) {
      if (method === 'turn/started' || method === 'turn/completed') {
        this.lifecycle({ kind: 'background', sessionId: this.sessionId, active: this.goalActive || this.background.size > 0 })
      }
      return
    }
    if (method === 'turn/completed' && turn) {
      active.terminal = true
      this.clearRequests()
      if (active.kind === 'prompt' && Array.isArray(turn.items)) {
        for (const value of turn.items) {
          const item = asObject(value)
          const itemType = asString(item?.type)
          if (item && itemType && (itemType === 'agentMessage' || itemType === 'reasoning' || Object.hasOwn(toolKinds, itemType))) {
            this.item(active, 'item/completed', item)
          }
        }
      }
      active.done(turn)
      return
    }
    if (method === 'thread/tokenUsage/updated') {
      const current = usage(params)
      if (current) {
        active.lastUsage = current
        if (active.kind === 'prompt') this.update({ sessionUpdate: 'usage_update', ...current })
      }
    }
    if (active.kind === 'compact') {
      if (method === 'item/completed' && item?.type === 'contextCompaction' && item.id === active.compactionId) active.compacted = true
      return
    }
    if (method === 'turn/diff/updated' && typeof params.diff === 'string') {
      this.lifecycle({ kind: 'changed_files', files: codexTurnChanges(params.diff), sessionId: this.sessionId })
    }
    if (method === 'item/reasoning/summaryTextDelta' && typeof params.itemId === 'string' && typeof params.delta === 'string') {
      const section = params.summaryIndex === undefined ? 0 : params.summaryIndex
      if (typeof section === 'number' && Number.isInteger(section) && section >= 0 && section < 32) {
        this.update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: params.delta.slice(0, 4000) },
          _meta: { summaryId: params.itemId, section } })
      }
    }
    if ((method === 'item/commandExecution/outputDelta' || method === 'item/fileChange/outputDelta') &&
        typeof params.itemId === 'string' && typeof params.delta === 'string') {
      this.update({ sessionUpdate: 'tool_call_update', toolCallId: params.itemId, _meta: { outputDelta: params.delta.slice(-8000) } })
    }
    if (method === 'item/agentMessage/delta' && typeof params.delta === 'string' && typeof params.itemId === 'string' && !active.asyncItems.has(params.itemId)) {
      active.messages.add(params.itemId)
      this.update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: params.delta }, _meta: { messageId: params.itemId } })
    }
    if (method === 'item/completed' && item?.type === 'plan' && typeof item.text === 'string') {
      this.lifecycle({ kind: 'plan', text: item.text.slice(0, 500_000), sessionId: this.sessionId })
    }
    if (item?.type === 'contextCompaction' && method === 'item/completed') this.lifecycle({ kind: 'compacted', sessionId: this.sessionId })
    if (item && (item.type === 'collabAgentToolCall' || item.type === 'subAgentActivity')) {
      this.lifecycle({ kind: 'background', sessionId: this.sessionId, active: true, subagent: true })
    }
    if (item && (method === 'item/started' || method === 'item/completed')) this.item(active, method, item)
  }

  private item(turn: NativeTurn, method: string, item: JsonObject): void {
    const id = asString(item.id)
    const type = asString(item.type)
    if (!id || !type) return
    const started = method === 'item/started'
    if (type === 'reasoning') {
      // Only Codex's display summaries cross the ACP connection.
      const summary = !started ? reasoningSummaryParts(item) : undefined
      this.lifecycle({ kind: 'reasoning_state', id, state: started ? 'thinking' : 'completed', summary, sessionId: this.sessionId! })
      return
    }
    if (type === 'agentMessage' && item.delivery === 'async') {
      turn.asyncItems.add(id)
      if (!started && !turn.deliveredAsyncItems.has(id)) {
        turn.deliveredAsyncItems.add(id)
        const raw = Array.isArray(item.questions) ? item.questions : []
        const questions = raw.slice(0, 20).flatMap((value, index) => {
          const question = asObject(value)
          const title = asString(question?.title)?.trim().slice(0, 8192)
          if (!title) return []
          const options = Array.isArray(question?.options) ? [...new Set(question.options.filter((option): option is string => typeof option === 'string' && !!option.trim()).slice(0, 20).map(label => label.slice(0, 8192)))] : []
          return [{ id: String(index), header: '', question: title, isOther: true,
            options: options.length ? options.map(label => ({ label, description: '' })) : undefined }]
        })
        if (questions.length) this.lifecycle({ kind: 'async_question', sessionId: this.sessionId!, request: { id, questions, delivery: 'async' } })
        else if (typeof item.text === 'string' && item.text.trim()) {
          this.lifecycle({ kind: 'async_message', id, text: item.text.slice(0, 16_000), sessionId: this.sessionId! })
        }
      }
      return
    }
    if (!started && type === 'agentMessage' && typeof item.text === 'string' && !turn.messages.has(id)) {
      turn.messages.add(id)
      this.update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: item.text }, _meta: { messageId: id } })
    }
    const kind = Object.hasOwn(toolKinds, type) ? toolKinds[type] : undefined
    if (!kind) return
    if (started) {
      if (turn.tools.size < 100) turn.tools.set(id, item)
      this.update({ sessionUpdate: 'tool_call', toolCallId: id, kind, status: 'in_progress',
        title: asString(item.tool) || type, rawInput: toolInput(type, item),
        _meta: { files: type === 'fileChange' ? codexItemChanges(item.changes) : undefined } })
    } else {
      turn.tools.delete(id)
      const output = toolOutput(item)
      const status: ToolCallStatus = item.status === 'failed' || (typeof item.exitCode === 'number' && item.exitCode !== 0) ? 'failed' : 'completed'
      this.update({ sessionUpdate: 'tool_call_update', toolCallId: id, status,
        content: output ? [{ type: 'content', content: { type: 'text', text: output } }] : [],
        _meta: { tool: asString(item.tool) || type, exitCode: item.exitCode, input: toolInput(type, item), files: type === 'fileChange' ? codexItemChanges(item.changes) : undefined } })
    }
  }

  private async handleRequest(nativeId: NativeId, method: string, params: JsonObject): Promise<void> {
    if (this.pending.has(nativeId)) return
    const client = this.client
    const turn = this.turn
    if (!client || !turn?.id || turn.kind !== 'prompt' || turn.cancelled || turn.terminal || this.pending.size >= 100 ||
      params.threadId !== this.sessionId || params.turnId !== turn.id) {
      this.server.respond(nativeId, declinedNativeRequest(method))
      return
    }
    const id = randomUUID()
    const approval = nativeApproval(id, method, params, turn.tools.get(asString(params.itemId) ?? ''))
    const question = method === 'item/tool/requestUserInput' ? userInput(id, params) : undefined
    const controller = new AbortController()
    this.pending.set(nativeId, controller)
    let response = declinedNativeRequest(method)
    try {
      // The client needs the turn-start notification before it displays a request for that turn.
      await this.outgoing
      if (approval) {
        const { request } = approval
        const result = await client.request<RequestPermissionResponse>('session/request_permission', { sessionId: this.sessionId!,
          toolCall: { toolCallId: asString(params.itemId) ?? id, kind: permissionKinds[request.kind], title: request.command ?? request.kind },
          options: request.choices.map(choice => ({ optionId: choice, name: choice, kind: permissionOptions[choice] })),
          _meta: { request },
        }, { cancellationSignal: controller.signal })
        const { outcome } = result
        const answer: ApprovalAnswer = outcome.outcome === 'selected'
          ? { decision: request.choices.find(choice => choice === outcome.optionId), grantIds: result._meta?.grantIds as string[] | undefined }
          : {}
        response = approval.reply(answer)
      } else if (question) {
        const result = await client.request<{ answers: CodexAnswers }>(codexAcpMethods.question, { sessionId: this.sessionId, request: question }, { cancellationSignal: controller.signal })
        response = { result: { answers: result.answers } }
      }
    } catch { /* A closed or cancelled ACP request has no approval. */ }
    if (this.pending.get(nativeId) !== controller) return
    this.pending.delete(nativeId)
    this.server.respond(nativeId, response)
  }
}

export function connectCodexAgent(options: CodexAgentOptions, stream: Stream) {
  const agent = new CodexAcpAgent(options)
  const connection = agent.connect(stream)
  return { connection, dispose: () => agent.dispose() }
}
