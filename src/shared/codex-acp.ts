import { open } from 'node:fs/promises'
import { ClientApp, ndJsonStream, PROTOCOL_VERSION, RequestError } from '@agentclientprotocol/sdk/unstable'
import type { ClientConnection, ContentBlock, McpServer as AcpMcpServer, NewSessionResponse, ResumeSessionResponse, SessionUpdate } from '@agentclientprotocol/sdk/unstable'
import { connectCodexAgent, codexAcpMethods } from './codex-acp-agent.js'
import type { CodexAgentOptions, CodexEffectiveSettings, CodexLifecycle } from './codex-acp-agent.js'
import type { ApprovalAnswer, CodexAnswers } from './codex-acp-requests.js'
import { asObject, asString, waitForCodexResponse } from './codex-app-server.js'
import type { CodexApprovalDecision, CodexApprovalRequest, CodexFileChange, CodexUserInputRequest, ConversationContext, TurnExecutionStep } from './assistant.js'

export type McpServer = { name: string } & (
  { command: string; args?: readonly string[]; env?: Readonly<Record<string, string>> } |
  { type: 'http'; url: string; headers?: Readonly<Record<string, string>> })

export interface InputImage { path: string }

export interface CodexInteractions {
  onUserInput?: (request: CodexUserInputRequest, respond: (answers: CodexAnswers) => void) => void
  onUserInputResolved?: (id: string) => void
  onApproval?: (request: CodexApprovalRequest, respond: (decision: CodexApprovalDecision, grantIds?: string[]) => void) => void
  onApprovalResolved?: (id: string) => void
}

export interface CodexAcpOptions extends CodexAgentOptions, CodexInteractions {
  signal: AbortSignal
  resume?: string
  appendSystemPrompt?: string
  mcpServers?: McpServer[]
  onStartupStep?: (step: TurnExecutionStep) => void
}

export interface AcpAvailableCommand {
  name: string
  description: string
  argumentHint?: string
}

export type CodexEvent =
  | { kind: 'turn_active'; turnId: string }
  | { kind: 'text_delta'; text: string; messageId?: string }
  | { kind: 'compacted' }
  | { kind: 'context'; context: ConversationContext }
  | { kind: 'plan'; text: string }
  | { kind: 'changed_files'; files: CodexFileChange[] }
  | { kind: 'async_question'; request: CodexUserInputRequest }
  | { kind: 'async_message'; id: string; text: string }
  | { kind: 'reasoning_state'; id: string; state: 'thinking' | 'completed'; summary?: string[] }
  | { kind: 'reasoning_delta'; id: string; section: number; text: string }
  | { kind: 'tool_call_started'; callId: string; tool: string; input?: string; files?: CodexFileChange[] }
  | { kind: 'tool_output'; callId: string; delta: string }
  | { kind: 'tool_call_ended'; callId: string; failed: boolean; tool?: string; input?: string; output: string; exitCode?: number; files?: CodexFileChange[] }
  | { kind: 'available_commands'; commands: readonly AcpAvailableCommand[] }

export type CodexPromptResult = { kind: 'completed'; text: string; finalText: string } | { kind: 'stopped' | 'timeout'; text: string }

interface PromptOptions { signal: AbortSignal; timeoutMs?: number; inputId?: string; images?: InputImage[] }

function codexRequestError(error: unknown): unknown {
  const detail = error instanceof RequestError ? asString(asObject(error.data)?.details) : undefined
  return detail ? new Error(detail, { cause: error }) : error
}

function acpMcp(servers: McpServer[] = []): AcpMcpServer[] {
  const entries = (fields: Readonly<Record<string, string>> = {}) => Object.entries(fields).map(([name, value]) => ({ name, value }))
  return servers.map(server => 'url' in server ? { type: 'http', name: server.name, url: server.url, headers: entries(server.headers) }
    : { name: server.name, command: server.command, args: [...(server.args ?? [])], env: entries(server.env) })
}

async function acpImage({ path }: InputImage): Promise<ContentBlock> {
  const extension = path.split('.').at(-1)?.toLowerCase()
  const image = await open(path, 'r')
  try {
    const info = await image.stat()
    if (!info.isFile() || info.size === 0 || info.size > 5 * 1024 * 1024 || !['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(extension ?? '')) {
      throw new Error('请选择 5 MB 以内的 PNG、JPEG、WebP 或 GIF 图片。')
    }
    const data = Buffer.alloc(info.size)
    const { bytesRead } = await image.read(data)
    if (bytesRead !== info.size) throw new Error('图片内容已更改，请重新添加。')
    return { type: 'image', mimeType: `image/${extension === 'jpg' ? 'jpeg' : extension}`, data: data.toString('base64') }
  } finally { await image.close() }
}

function interaction<T>(id: string, signal: AbortSignal, empty: T, show: (respond: (result: T) => void) => void, resolved?: (id: string) => void): Promise<T> {
  return new Promise(resolve => {
    let pending = true
    function finish(result: T): void {
      if (!pending) return
      pending = false
      signal.removeEventListener('abort', abort)
      resolve(result)
      try { resolved?.(id) } catch { /* UI state does not affect the reply. */ }
    }
    const abort = () => finish(empty)
    if (signal.aborted) { abort(); return }
    signal.addEventListener('abort', abort, { once: true })
    try { show(finish) } catch { finish(empty) }
  })
}

function contextUsage(value: unknown): ConversationContext | undefined {
  const usage = asObject(value)
  const meta = asObject(usage?._meta)
  const tokens = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
  const usedTokens = tokens(usage?.used)
  if (usedTokens === undefined) return
  const inputTokens = tokens(meta?.inputTokens)
  const cached = tokens(meta?.cachedInputTokens)
  return { usedTokens, windowTokens: tokens(usage?.size) || undefined, inputTokens,
    cachedInputTokens: cached !== undefined && inputTokens !== undefined && cached <= inputTokens ? cached : undefined,
    outputTokens: tokens(meta?.outputTokens) }
}

export class CodexSession {
  private readonly listeners = new Set<(event: CodexEvent) => void>()
  private readonly stateListeners = new Set<() => void>()
  private running = false
  private activeTurnId?: string
  private background = false
  private subagents = false
  private retired = false
  private closing?: Promise<void>

  constructor(readonly id: string, readonly effective: CodexEffectiveSettings,
    private readonly client: ClientConnection, private readonly disposeAgent: () => Promise<void>) {
    void client.closed.then(() => { this.retired = true; this.notifyState() })
  }

  get idle(): boolean { return !this.retired && !this.running && !this.background && !this.subagents }
  get canSteer(): boolean { return this.running && !this.retired && !!this.activeTurnId }

  events(listener: (event: CodexEvent) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  onStateChange(listener: () => void): () => void {
    this.stateListeners.add(listener)
    return () => { this.stateListeners.delete(listener) }
  }

  private emit(event: CodexEvent): void {
    for (const listener of this.listeners) listener(event)
  }

  private notifyState(): void {
    for (const listener of this.stateListeners) listener()
  }

  lifecycle(event: CodexLifecycle): void {
    if (event.sessionId !== this.id) return
    if (event.kind === 'background') {
      if (event.subagent) this.subagents = true
      else this.background = event.active
      this.notifyState()
    } else if (event.kind === 'turn_active') {
      this.activeTurnId = event.turnId
      this.emit({ kind: event.kind, turnId: event.turnId })
    }
    else if (event.kind === 'plan') this.emit({ kind: event.kind, text: event.text })
    else if (event.kind === 'changed_files') this.emit({ kind: event.kind, files: event.files })
    else if (event.kind === 'async_question') this.emit({ kind: event.kind, request: event.request })
    else if (event.kind === 'async_message') this.emit({ kind: event.kind, id: event.id, text: event.text })
    else if (event.kind === 'reasoning_state') this.emit({ kind: event.kind, id: event.id, state: event.state, summary: event.summary })
    else this.emit({ kind: event.kind })
  }

  update(sessionId: string, update: SessionUpdate): void {
    if (sessionId !== this.id) return
    if (update.sessionUpdate === 'available_commands_update') {
      const commands = (update.availableCommands ?? [])
        .map(item => {
          const name = asString(item?.name)?.trim().replace(/^\/+/, '')
          if (!name || /\s/.test(name)) return undefined
          const description = asString(item?.description)?.trim() ?? ''
          const input = asObject(item?.input)
          const hint = asString(input?.hint)?.trim()
          return { name, description, ...(hint ? { argumentHint: hint } : {}) }
        })
        .filter((item): item is AcpAvailableCommand => Boolean(item))
      this.emit({ kind: 'available_commands', commands })
      return
    }
    if (!this.running) return
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
        if (update.content.type === 'text') this.emit({ kind: 'text_delta', text: update.content.text, messageId: asString(update._meta?.messageId) })
        break
      case 'agent_thought_chunk': {
        const id = asString(update._meta?.summaryId)
        const section = update._meta?.section
        if (id && typeof section === 'number' && update.content.type === 'text') {
          this.emit({ kind: 'reasoning_delta', id, section, text: update.content.text })
        }
        break
      }
      case 'usage_update': {
        const context = contextUsage(update)
        if (context) this.emit({ kind: 'context', context })
        break
      }
      case 'tool_call':
        this.emit({ kind: 'tool_call_started', callId: update.toolCallId, tool: update.title, input: asString(update.rawInput), files: update._meta?.files as CodexFileChange[] | undefined })
        break
      case 'tool_call_update': {
        const delta = asString(update._meta?.outputDelta)
        if (delta) this.emit({ kind: 'tool_output', callId: update.toolCallId, delta })
        if (update.status === 'completed' || update.status === 'failed') {
          const output = update.content?.flatMap(part => part.type === 'content' && part.content.type === 'text' ? [part.content.text] : []).join('\n') ?? ''
          const exitCode = update._meta?.exitCode
          this.emit({ kind: 'tool_call_ended', callId: update.toolCallId, failed: update.status === 'failed', output,
            tool: asString(update._meta?.tool), input: asString(update._meta?.input), exitCode: typeof exitCode === 'number' ? exitCode : undefined,
            files: update._meta?.files as CodexFileChange[] | undefined })
        }
        break
      }
    }
  }

  async steer(text: string, inputId: string): Promise<void> {
    const turnId = this.activeTurnId
    if (!this.canSteer || !turnId) throw new Error('当前 Codex 回复已结束或暂不能引导。')
    try {
      await waitForCodexResponse(this.client.agent.request(codexAcpMethods.steer, { sessionId: this.id, turnId, text, inputId }), AbortSignal.timeout(8000))
    } catch (error) { throw codexRequestError(error) }
  }

  async prompt(text: string, options: PromptOptions): Promise<CodexPromptResult> {
    if (options.signal.aborted) return { kind: 'stopped', text: '' }
    const prompt: ContentBlock[] = [{ type: 'text', text }, ...await Promise.all((options.images ?? []).map(acpImage))]
    let reply = '', finalText = ''
    let messageId: string | undefined
    const unsubscribe = this.events(event => {
      if (event.kind !== 'text_delta') return
      if (reply && messageId && event.messageId && event.messageId !== messageId) {
        reply += '\n\n'
        finalText = ''
      }
      reply += event.text
      finalText += event.text
      messageId = event.messageId
    })
    try {
      const result = await this.run(options.signal, options.timeoutMs, () => this.client.agent.request('session/prompt', {
        sessionId: this.id, prompt, _meta: { inputId: options.inputId },
      }))
      if (result.kind !== 'completed') return { kind: result.kind, text: reply }
      if (result.response.stopReason === 'cancelled') return { kind: 'stopped', text: reply }
      if (result.response.stopReason !== 'end_turn') throw new Error(`Codex 提前结束了这一轮（${result.response.stopReason}）。`)
      return { kind: 'completed', text: reply, finalText }
    } finally { unsubscribe() }
  }

  async compact(signal: AbortSignal): Promise<ConversationContext> {
    const result = await this.run(signal, 5 * 60_000, () => this.client.agent.request<{ usage?: unknown }>(codexAcpMethods.compact, { sessionId: this.id }))
    if (result.kind === 'timeout') throw new Error('等待 Codex 确认压缩结果超时。')
    if (result.kind === 'stopped') throw new Error('Codex 已中断上下文压缩。')
    const context = contextUsage(result.response.usage)
    return { source: 'compaction', usedTokens: context?.usedTokens, windowTokens: context?.windowTokens }
  }

  private async run<T>(signal: AbortSignal, timeoutMs: number | undefined, request: () => Promise<T>): Promise<
    { kind: 'completed'; response: T } | { kind: 'stopped' } | { kind: 'timeout' }> {
    if (signal.aborted) return { kind: 'stopped' }
    if (this.retired || this.running || this.background) throw new Error('Codex 会话当前不可用。')
    this.running = true
    this.notifyState()
    const timeout = timeoutMs === undefined ? undefined : AbortSignal.timeout(timeoutMs)
    const deadline = timeout ? AbortSignal.any([signal, timeout]) : signal
    try {
      const running = request()
      try {
        const response = await waitForCodexResponse(running, deadline)
        return { kind: 'completed', response }
      } catch (error) {
        if (!deadline.aborted || error !== deadline.reason) throw codexRequestError(error)
        this.retired = true
        const grace = AbortSignal.timeout(1500)
        await waitForCodexResponse(this.client.agent.notify('session/cancel', { sessionId: this.id }), grace).catch(() => undefined)
        await waitForCodexResponse(running, grace).catch(() => undefined)
        return { kind: signal.aborted ? 'stopped' : 'timeout' }
      }
    } finally { this.activeTurnId = undefined; this.running = false; this.notifyState() }
  }

  dispose(): Promise<void> {
    this.retired = true
    return this.closing ??= this.close().catch(error => { this.closing = undefined; throw error })
  }

  private async close(): Promise<void> {
    try {
      if (!this.client.signal.aborted) await waitForCodexResponse(this.client.agent.request('session/close', { sessionId: this.id }), AbortSignal.timeout(6000)).catch(() => undefined)
      await this.disposeAgent()
    } finally { this.client.close() }
  }
}

export async function openCodexAcp(options: CodexAcpOptions): Promise<CodexSession> {
  const { signal, resume, cwd, appendSystemPrompt, mcpServers } = options
  signal.throwIfAborted()
  // Each side sees a standard ACP byte stream. Codex itself remains a separate native child process.
  const toAgent = new TransformStream<Uint8Array, Uint8Array>()
  const toClient = new TransformStream<Uint8Array, Uint8Array>()
  let session: CodexSession | undefined
  const client = new ClientApp()
    .onNotification('session/update', ({ params }) => { session?.update(params.sessionId, params.update) })
    .onNotification(codexAcpMethods.lifecycle, value => asObject(value) as CodexLifecycle, ({ params }) => { if (params) session?.lifecycle(params) })
    .onRequest('session/request_permission', async ({ params, signal }) => {
      const request = params._meta?.request as CodexApprovalRequest | undefined
      if (!session || params.sessionId !== session.id || !request || !options.onApproval) return { outcome: { outcome: 'cancelled' } }
      const answer = await interaction<ApprovalAnswer>(request.id, signal, {}, done => {
        options.onApproval!(request, (decision, grantIds) => done({ decision, grantIds }))
      }, options.onApprovalResolved)
      const selected = params.options.find(option => option.optionId === answer.decision)
      return selected ? { outcome: { outcome: 'selected', optionId: selected.optionId }, _meta: { grantIds: answer.grantIds } } : { outcome: { outcome: 'cancelled' } }
    })
    .onRequest(codexAcpMethods.question, value => asObject(value) ?? {}, async ({ params, signal }) => {
      const request = params.request as CodexUserInputRequest | undefined
      if (!session || params.sessionId !== session.id || !request || !options.onUserInput) return { answers: {} }
      const answers = await interaction<CodexAnswers>(request.id, signal, {}, done => options.onUserInput!(request, done), options.onUserInputResolved)
      return { answers }
    })
    .connect(ndJsonStream(toAgent.writable, toClient.readable))
  const acpStartAt = Date.now()
  const agent = connectCodexAgent(options, ndJsonStream(toClient.writable, toAgent.readable))
  const acpStartedAt = Date.now()
  options.onStartupStep?.({ id: 'acp_started', label: 'ACP 已启动', durationMs: Math.max(0, acpStartedAt - acpStartAt), at: acpStartedAt })
  const startup = AbortSignal.any([signal, AbortSignal.timeout(20_000)])
  try {
    const handshakeStartAt = Date.now()
    const info = await waitForCodexResponse(client.agent.request('initialize', { protocolVersion: PROTOCOL_VERSION,
      clientInfo: { name: 'crewmesh', version: '0.1.0' } }), startup)
    const handshakeDoneAt = Date.now()
    const rawCodexReady = info._meta?.codexReadyDurationMs
    const codexReadyMs = typeof rawCodexReady === 'number' && Number.isFinite(rawCodexReady) && rawCodexReady >= 0 ? Math.round(rawCodexReady) : undefined
    const totalInitMs = Math.max(0, handshakeDoneAt - handshakeStartAt)
    const handshakeMs = codexReadyMs !== undefined ? Math.max(0, totalInitMs - codexReadyMs) : totalInitMs
    options.onStartupStep?.({ id: 'acp_handshake', label: 'ACP 握手完成', durationMs: handshakeMs, at: handshakeDoneAt })
    if (codexReadyMs !== undefined) {
      options.onStartupStep?.({ id: 'codex_ready', label: 'Codex 已就绪', durationMs: codexReadyMs, at: handshakeDoneAt })
    }
    if (info.protocolVersion !== PROTOCOL_VERSION) throw new Error('Codex ACP 协议版本不匹配。')
    if (resume && !info.agentCapabilities?.sessionCapabilities?.resume) throw new Error('Codex ACP 不支持恢复会话。')
    const sessionStartAt = Date.now()
    const request = { cwd, mcpServers: acpMcp(mcpServers), systemPrompt: appendSystemPrompt ? {
      mode: 'append' as const, content: [{ type: 'text' as const, text: appendSystemPrompt }],
    } : undefined }
    const opened = resume ? await waitForCodexResponse(client.agent.request<ResumeSessionResponse>('session/resume', { ...request, sessionId: resume }), startup)
      : await waitForCodexResponse(client.agent.request<NewSessionResponse>('session/new', request), startup)
    const sessionReadyAt = Date.now()
    options.onStartupStep?.({ id: 'acp_session_ready', label: 'ACP 会话已就绪', durationMs: Math.max(0, sessionReadyAt - sessionStartAt), at: sessionReadyAt })
    const id = resume ?? ('sessionId' in opened ? asString(opened.sessionId) : undefined)
    const effective = asObject(opened._meta?.effective) as CodexEffectiveSettings | undefined
    if (!id || !effective) throw new Error('Codex ACP 未确认会话配置。')
    startup.throwIfAborted()
    session = new CodexSession(id, effective, client, agent.dispose)
    return session
  } catch (error) {
    client.close()
    agent.connection.close()
    await agent.dispose()
    throw codexRequestError(error)
  }
}
