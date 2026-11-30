import { realpath, stat } from 'node:fs/promises'
import { basename, delimiter, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import spawn from 'cross-spawn'
import type { AccessMode, CodexApprovalDecision, CodexApprovalRequest, CodexStatus, CodexUserInputRequest, RuntimeCatalog } from '../shared/assistant.js'
import type { CodexRuntimeLaunch } from '../shared/codex-launch.js'
import { validateCopilotParameters } from '../shared/copilot-launch.js'
import { CopilotRpc, CopilotRpcError, rpcObject } from './copilot-rpc.js'
import { crewFileTool } from './crew-file-tool.js'
import type { McpServer } from '../shared/codex-acp.js'

const idPattern = /^[a-z0-9_-]{1,128}$/i
const systemArgs = ['--headless', '--stdio', '--no-auto-update', '--disable-builtin-mcps']
const supportedProtocols = [3, 4]

export interface CopilotInstallation { executable: string; version: string }
type NativeAnswers = Record<string, { answers: string[] }>
export interface CopilotHandlers {
  onApproval?: (request: CodexApprovalRequest, respond: (decision: CodexApprovalDecision) => void) => void
  onApprovalResolved?: (id: string) => void
  onUserInput?: (request: CodexUserInputRequest, respond: (answers: NativeAnswers) => void) => void
  onUserInputResolved?: (id: string) => void
}

export type CopilotEvent =
  | { kind: 'text'; text: string; id?: string }
  | { kind: 'started' }
  | { kind: 'toolStart'; id: string; tool: string; input?: string }
  | { kind: 'toolEnd'; id: string; success: boolean; output?: string }

export function copilotEnvironment(launch?: CodexRuntimeLaunch, additional?: Record<string, string>) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:ELECTRON_|CREWMESH_|COPILOT_ALLOW_ALL$|COPILOT_ASSISTED_APPROVAL$)/i.test(key)))
  for (const [key, value] of Object.entries({ ...launch?.environment, ...additional })) {
    if (process.platform === 'win32') for (const existing of Object.keys(env)) if (existing.toUpperCase() === key.toUpperCase()) delete env[existing]
    if (!/^(?:CREWMESH_MACHINE_CODE$|COPILOT_ALLOW_ALL$|COPILOT_ASSISTED_APPROVAL$)/i.test(key)) env[key] = value
  }
  return env
}

function args(launch?: CodexRuntimeLaunch) {
  const values = validateCopilotParameters(launch?.parameters ?? [])
  return [...systemArgs, ...values.flatMap(({ key, value }) => key === 'no-color' ? value === 'true' ? ['--no-color'] : [] : [`--${key}`, value])]
}

function cliVersion(executable: string): Promise<string | undefined> {
  return new Promise(resolve => {
    const cli = spawn(executable, ['--version'], { env: copilotEnvironment(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = '', done = false
    const finish = (value?: string) => { if (done) return; done = true; clearTimeout(timer); resolve(value) }
    const timer = setTimeout(() => { cli.kill(); finish() }, 3500)
    const collect = (chunk: Buffer) => {
      output += chunk.toString('utf8')
      if (output.length > 4096) { cli.kill(); finish() }
    }
    cli.stdout?.on('data', collect)
    cli.stderr?.on('data', collect)
    cli.once('error', () => finish())
    cli.once('close', code => finish(code === 0 ? /\bGitHub Copilot CLI\s+(v?\d+\.\d+\.\d+(?:[-+][a-z0-9.-]+)?)/i.exec(output)?.[1] : undefined))
  })
}

export async function validateCopilotExecutable(path: string): Promise<CopilotInstallation> {
  if (!isAbsolute(path) || path.length > 32_767 || path !== path.trim() || /[\0\r\n"]/.test(path) ||
      (process.platform === 'win32' && !/\.(?:exe|cmd|bat)$/i.test(path)) || !(await stat(path).catch(() => null))?.isFile()) {
    throw new Error('请选择 GitHub Copilot CLI 程序的绝对路径。')
  }
  const version = await cliVersion(path)
  if (!version) throw new Error('所选程序未返回 GitHub Copilot CLI 版本。')
  return { executable: path, version }
}

async function findCopilot(path?: string): Promise<CopilotInstallation | undefined> {
  if (path) return validateCopilotExecutable(path)
  const files = process.platform === 'win32' ? ['copilot.exe', 'copilot.cmd', 'copilot.bat'] : ['copilot']
  const paths = [...new Set((process.env.PATH ?? '').split(delimiter).filter(item => isAbsolute(item)))].slice(0, 100)
  const candidates = [...new Set([...(process.env.COPILOT_CLI_PATH ? [process.env.COPILOT_CLI_PATH] : []), ...paths.flatMap(folder => files.map(file => join(folder, file)))])]
  for (const candidate of candidates) {
    if (!(await stat(candidate).catch(() => null))?.isFile()) continue
    const installation = await validateCopilotExecutable(candidate).catch(() => undefined)
    if (installation) return installation
  }
}

async function openRpc(installation: CopilotInstallation, cwd: string, launch?: CodexRuntimeLaunch, env?: Record<string, string>, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const rpc = new CopilotRpc(installation.executable, args(launch), cwd, copilotEnvironment(launch, env))
  try {
    const handshake = await rpc.request('connect', { supportedTaskKinds: ['agent'] }, signal).catch(error => {
      if (error instanceof CopilotRpcError && error.code === -32601) return rpc.request('ping', { message: 'CrewMesh' }, signal)
      throw error
    })
    const protocol = rpcObject(handshake)?.protocolVersion
    if (typeof protocol !== 'number' || !supportedProtocols.includes(protocol)) throw new Error('Copilot CLI 协议版本暂不可用，请更新 CrewMesh 或 Copilot CLI。')
    return Object.assign(rpc, { protocol })
  } catch (error) { await rpc.close(); throw error }
}

export async function detectCopilot(cwd: string, executable?: string, launch?: CodexRuntimeLaunch): Promise<{ status: CodexStatus; installation?: CopilotInstallation }> {
  let installation: CopilotInstallation | undefined
  let rpc: CopilotRpc | undefined
  try {
    installation = await findCopilot(executable)
    if (!installation) return { status: { state: 'unavailable', detail: '未检测到 GitHub Copilot CLI。安装后重新检测。' } }
    rpc = await openRpc(installation, cwd, launch)
    const auth = rpcObject(await rpc.request('auth.getStatus', {}))
    if (auth?.isAuthenticated === true) return { installation, status: { ...installation, state: 'ready' } }
    if (auth?.isAuthenticated === false) return { installation, status: { ...installation, state: 'signed-out', detail: '在终端运行 copilot，并按提示登录 GitHub Copilot。' } }
    return { installation, status: { ...installation, state: 'unknown', detail: '无法确认 GitHub Copilot 登录状态。' } }
  } catch (error) { return { status: { ...installation, state: 'unknown', detail: error instanceof Error ? error.message.slice(0, 320) : 'Copilot CLI 检测失败。' } } }
  finally { await rpc?.close() }
}

export async function catalogCopilot(installation: CopilotInstallation, cwd: string, launch: CodexRuntimeLaunch, model?: string): Promise<RuntimeCatalog> {
  const settings = { model: launch.environment.COPILOT_MODEL || process.env.COPILOT_MODEL || model, approval: 'manual' }
  let rpc: CopilotRpc | undefined
  try {
    rpc = await openRpc(installation, cwd, launch)
    const auth = rpcObject(await rpc.request('auth.getStatus', {}))
    if (auth?.isAuthenticated !== true) return { settings, models: [], modelError: '登录 GitHub Copilot 后可读取可用模型。' }
    const response = rpcObject(await rpc.request('models.list', {}))
    if (!Array.isArray(response?.models)) throw new Error('Copilot CLI 未返回模型列表。')
    const names = new Set<string>()
    const models = response.models.slice(0, 500).flatMap(value => {
      const model = rpcObject(value)
      const id = model?.id
      if (typeof id !== 'string' || !id || id.length > 128 || /[\0\r\n]/.test(id) || names.has(id)) return []
      names.add(id)
      const label = typeof model?.name === 'string' ? model.name.slice(0, 160) : id
      return [{ id, label, default: id === settings.model }]
    })
    return { settings, models }
  } catch { return { settings, models: [], modelError: '暂时无法读取 Copilot 模型列表。' } }
  finally { await rpc?.close() }
}

const clean = (value: unknown, size = 2000) => typeof value === 'string' ? value.replaceAll('\0', '').slice(0, size) : undefined

async function insideWorkspace(path: string, cwd: string) {
  const entry = await realpath(resolve(cwd, path)).catch(() => undefined)
  const root = await realpath(cwd).catch(() => undefined)
  if (!entry || !root) return false
  const child = relative(root, entry)
  return child === '' || (!isAbsolute(child) && child !== '..' && !child.startsWith(`..${sep}`))
}

function interruptedChoice<T>(signal: AbortSignal, fallback: T, ask: (respond: (value: T) => void) => void) {
  if (signal.aborted) return Promise.resolve(fallback)
  return new Promise<T>(resolve => {
    const done = (value: T) => { signal.removeEventListener('abort', cancel); resolve(value) }
    const cancel = () => done(fallback)
    signal.addEventListener('abort', cancel, { once: true })
    ask(done)
  })
}

async function approve(request: Record<string, unknown>, id: string, cwd: string, access: AccessMode, signal: AbortSignal, handlers: CopilotHandlers) {
  const file = clean(request.path ?? request.fileName, 3000)
  if (request.kind === 'read' && file && request.managedApprovalRequired !== true && await insideWorkspace(file, cwd)) return true
  const safeKind = request.kind === 'shell' ? 'command' : request.kind === 'read' || request.kind === 'write' ? 'file' : request.kind === 'url' ? 'network' : undefined
  if (!safeKind || access === 'read-only' || !handlers.onApproval || signal.aborted) return false
  const command = clean(request.fullCommandText, 8000)
  const address = clean(request.url, 3000)
  if (safeKind === 'command' && (!command || command.length >= 8000) || safeKind === 'file' && !file || safeKind === 'network' && !address) return false
  try {
    const fileOperation = request.kind === 'read' || request.kind === 'write' ? request.kind : undefined
    const response = await interruptedChoice<CodexApprovalDecision>(signal, 'cancel', respond => handlers.onApproval!({ id, kind: safeKind, fileOperation, cwd, command,
      paths: file ? [file] : undefined, host: address, reason: clean(request.intention), choices: ['accept', 'decline', 'cancel'] }, respond))
    return response === 'accept' && !signal.aborted
  } finally { handlers.onApprovalResolved?.(id) }
}

interface OpenCopilotOptions extends CopilotHandlers {
  cwd: string
  access: AccessMode
  resume?: string
  model?: string
  instructions?: string
  name: string
  launch: CodexRuntimeLaunch
  signal: AbortSignal
  environment?: Record<string, string>
  crewMcp?: Extract<McpServer, { type: 'http' }>
  crewMcpTools?: string[]
  sessionMcp?: { mcp: Extract<McpServer, { type: 'http' }>; toolNames: string[] }
}

export async function openCopilot(installation: CopilotInstallation, options: OpenCopilotOptions) {
  const { signal, cwd, launch, model, resume, access } = options
  const managedMcp = options.sessionMcp?.mcp ?? options.crewMcp
  const managedTools = options.sessionMcp?.toolNames ?? (managedMcp ? options.crewMcpTools ?? [crewFileTool.name] : [])
  const env = copilotEnvironment(launch, options.environment)
  const provider = env.COPILOT_PROVIDER_BASE_URL ? { baseUrl: env.COPILOT_PROVIDER_BASE_URL,
    type: env.COPILOT_PROVIDER_TYPE ?? 'openai', wireApi: env.COPILOT_PROVIDER_WIRE_API,
    apiKey: env.COPILOT_PROVIDER_API_KEY, bearerToken: env.COPILOT_PROVIDER_BEARER_TOKEN } : undefined
  const rpc = await openRpc(installation, cwd, launch, options.environment, signal)
  const inference = provider && rpc.protocol >= 4
    ? { github: { capi: { enabled: false } }, inference: { defaultProvider: 'byok', providers: [{ ...provider, name: 'byok' }] } }
    : { provider }
  const id = resume ?? randomUUID()
  const listeners = new Set<(event: CopilotEvent) => void>()
  const permissionRequests = new Set<string>()
  let final = '', sending = false, started = false
  let completeLegacy: ((error?: Error) => void) | undefined
  const emit = (event: CopilotEvent) => { for (const listener of listeners) listener(event) }
  const unsubscribe = rpc.onMessage(packet => {
    const params = rpcObject(packet.params)
    if (packet.method === 'userInput.request' && packet.id !== undefined && params?.sessionId === id && options.onUserInput) {
      const question = clean(params.question, 3000)
      if (!question) { rpc.rejectRequest(packet.id); return }
      const questionId = randomUUID()
      const choices = Array.isArray(params.choices) ? params.choices.slice(0, 20).flatMap(item => typeof item === 'string' ? [{ label: item.slice(0, 200), description: '' }] : []) : undefined
      void interruptedChoice<NativeAnswers>(signal, {}, respond => options.onUserInput!({ id: questionId, questions: [{ id: questionId, header: 'Copilot', question,
        options: choices, isOther: params.allowFreeform !== false }] }, respond)).then(result => {
        const answer = result[questionId]?.answers?.[0]
        if (answer !== undefined) rpc.respond(packet.id, { answer, wasFreeform: !choices?.some(item => item.label === answer) })
        else rpc.rejectRequest(packet.id)
      }).catch(() => rpc.rejectRequest(packet.id)).finally(() => options.onUserInputResolved?.(questionId))
      return
    }
    if (packet.id !== undefined) { rpc.rejectRequest(packet.id); return }
    if (packet.method !== 'session.event' || params?.sessionId !== id) return
    const event = rpcObject(params.event)
    const data = rpcObject(event?.data)
    if (!event || !data) return
    if (event.type === 'permission.requested') {
      const requestId = data.requestId
      const request = rpcObject(data.permissionRequest)
      if (data.resolvedByHook === true || typeof requestId !== 'string' || !idPattern.test(requestId) || permissionRequests.has(requestId)) return
      permissionRequests.add(requestId)
      const managedTool = managedMcp && request?.kind === 'mcp' && request.serverName === managedMcp.name && !signal.aborted &&
        request.managedApprovalRequired !== true && data.managedApprovalRequired !== true &&
        managedTools.some(tool => (request.toolName === tool || request.toolName === `${managedMcp.name}-${tool}`) &&
          (tool !== crewFileTool.name || request.readOnly !== false))
      // The native MCP flow expects a one-request decision for tools that can write.
      const approvalKind = managedTool && request?.readOnly !== true ? 'approve-once' : 'approved'
      void (managedTool ? Promise.resolve(true) : request ? approve(request, requestId, cwd, access, signal, options) : Promise.resolve(false)).catch(() => false).then(approved => rpc.request('session.permissions.handlePendingPermissionRequest', {
        sessionId: id, requestId, result: { kind: approved ? approvalKind : 'denied-interactively-by-user' },
      })).catch(() => {}).finally(() => permissionRequests.delete(requestId))
      return
    }
    if (event.agentId || !sending) return
    const messageId = clean(data.messageId, 128)
    if (event.type === 'assistant.turn_start' || event.type === 'user.message') {
      if (!started) { started = true; emit({ kind: 'started' }) }
    }
    else if (event.type === 'assistant.message_delta' && typeof data.deltaContent === 'string') emit({ kind: 'text', text: data.deltaContent, id: messageId })
    else if (event.type === 'assistant.message' && typeof data.content === 'string') final = data.content
    else if (event.type === 'session.error') completeLegacy?.(new Error('Copilot 无法完成当前会话。'))
    else if (event.type === 'session.idle') completeLegacy?.()
    else if (event.type === 'tool.execution_start' && typeof data.toolCallId === 'string' && typeof data.toolName === 'string') emit({ kind: 'toolStart', id: data.toolCallId,
      tool: data.toolName, input: JSON.stringify(data.arguments ?? {}).slice(0, 2000) })
    else if (event.type === 'tool.execution_complete' && typeof data.toolCallId === 'string') emit({ kind: 'toolEnd', id: data.toolCallId,
      success: data.success === true, output: clean(rpcObject(data.result)?.content ?? rpcObject(data.error)?.message, 8000) })
  })
  try {
    const response = rpcObject(await rpc.request(resume ? 'session.resume' : 'session.create', {
      sessionId: id, model: model ?? (provider ? env.COPILOT_MODEL : undefined), ...inference,
      name: options.name, clientName: 'CrewMesh', workingDirectory: cwd,
      streaming: true, includeSubAgentStreamingEvents: false, requestPermission: true, requestUserInput: !!options.onUserInput,
      permissionMode: 'manual', enableConfigDiscovery: false, enableFileHooks: false,
      ...(access === 'read-only' ? { availableTools: ['view', 'glob', 'grep', ...managedTools.map(tool => `mcp:${managedMcp?.name}-${tool}`)] } : {}),
      ...(managedMcp ? { mcpServers: { [managedMcp.name]: { type: 'http', url: managedMcp.url, headers: managedMcp.headers, tools: managedTools } } } : {}),
      ...(options.instructions ? { systemMessage: { mode: 'append', content: options.instructions } } : {}),
    }, signal))
    if (response?.sessionId !== id) throw new Error('Copilot CLI 无法确认会话。')
  } catch (error) { unsubscribe(); await rpc.close(); throw error }
  async function sendLegacy(message: object, timeoutMs: number) {
    const waitSignal = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
    waitSignal.throwIfAborted()
    let cancel = () => {}
    const completion = new Promise<void>((resolve, reject) => {
      completeLegacy = error => error ? reject(error) : resolve()
      cancel = () => reject(signal.aborted ? signal.reason : new Error('等待 Copilot 会话完成超时。'))
      waitSignal.addEventListener('abort', cancel, { once: true })
    })
    try {
      await Promise.all([rpc.request('session.send', message, waitSignal), completion])
      return final
    } finally {
      waitSignal.removeEventListener('abort', cancel)
      completeLegacy = undefined
    }
  }
  let disposed = false
  return {
    id,
    events(listener: (event: CopilotEvent) => void) { listeners.add(listener); return () => listeners.delete(listener) },
    async send(prompt: string, images: { path: string }[], timeoutMs: number) {
      sending = true
      started = false
      final = ''
      const deadline = Date.now() + timeoutMs
      const message = { sessionId: id, prompt, attachments: images.map(({ path }) => ({ type: 'file', path, displayName: basename(path) })) }
      try {
        const response = await rpc.request('session.sendAndWait', message, signal, timeoutMs).catch(error => {
          if (error instanceof CopilotRpcError && error.code === -32601) return sendLegacy(message, Math.max(0, deadline - Date.now()))
          throw error
        })
        if (typeof response === 'string') return response
        const result = rpcObject(response)
        if (result?.aborted === true) return undefined
        return clean(rpcObject(rpcObject(result?.response)?.data)?.content, 1_000_000) ?? final
      } catch (error) {
        await rpc.request('session.abort', { sessionId: id }, undefined, 1000).catch(() => {})
        throw error
      } finally { sending = false }
    },
    async dispose() {
      if (disposed) return
      disposed = true
      unsubscribe()
      listeners.clear()
      try { await rpc.request('session.detach', { sessionId: id }, undefined, 1400) } catch { /* Closing the stdio process releases the session. */ }
      await rpc.close()
    },
  }
}
