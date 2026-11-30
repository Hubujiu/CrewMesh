import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import spawn from 'cross-spawn'
import type { RuntimeCatalogModel } from './assistant.js'

export type JsonObject = Record<string, unknown>
type RequestId = string | number

export function asObject(value: unknown): JsonObject | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export function codexModelEntries(items: unknown[]): RuntimeCatalogModel[] {
  return items.flatMap(item => {
    const model = asObject(item)
    if (typeof model?.model !== 'string' || model.hidden === true) return []
    const efforts = Array.isArray(model.supportedReasoningEfforts)
      ? model.supportedReasoningEfforts
        .map(entry => typeof entry === 'string' ? entry : asObject(entry)?.reasoningEffort)
        .filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
      : undefined
    const defaultEffort = typeof model.defaultReasoningEffort === 'string' ? model.defaultReasoningEffort : undefined
    const serviceTierId = Array.isArray(model.serviceTiers)
      ? model.serviceTiers.map(entry => typeof entry === 'string' ? entry : asObject(entry)?.id)
        .find((entry): entry is string => typeof entry === 'string' && entry.length > 0 && entry !== 'default')
      : undefined
    const speedTierId = Array.isArray(model.additionalSpeedTiers)
      ? model.additionalSpeedTiers.find((entry): entry is string => typeof entry === 'string' && entry.length > 0)
      : undefined
    const fastTier = serviceTierId ?? speedTierId
    return [{
      id: model.model,
      label: typeof model.displayName === 'string' ? model.displayName : model.model,
      default: model.isDefault === true,
      ...(efforts?.length ? { efforts } : {}),
      ...(defaultEffort ? { defaultEffort } : {}),
      ...(fastTier ? { fastTier } : {}),
    }]
  })
}

export interface CodexInstallation {
  kind: 'available'
  via: 'executable'
  command: string
  version?: string
}

export class CodexExitUnconfirmedError extends Error {
  constructor(cause: unknown) { super('无法确认 Codex 进程已关闭。', { cause }) }
}

function envValue(env: NodeJS.ProcessEnv, key: string): string | undefined {
  return process.platform === 'win32' ? Object.entries(env).find(([name]) => name.toUpperCase() === key)?.[1] : env[key]
}

async function pathExecutables(env: NodeJS.ProcessEnv): Promise<string[]> {
  const folders = (envValue(env, 'PATH') ?? '').split(delimiter).map(folder => folder.replace(/^"|"$/g, '')).filter(isAbsolute)
  const extensions = process.platform === 'win32' ? (envValue(env, 'PATHEXT') || '.EXE;.CMD;.BAT;.COM').split(';') : ['']
  const files = folders.flatMap(folder => extensions.map(extension => join(folder, `codex${extension}`)))
  const available = await Promise.all(files.map(async path => (await stat(path).catch(() => undefined))?.isFile()))
  return files.filter((_, index) => available[index])
}

async function desktopExecutables(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const builds = await Promise.all(entries.filter(entry => entry.isDirectory() && !entry.name.startsWith('.')).map(async entry => {
    const path = join(root, entry.name, 'codex.exe')
    const info = await stat(path).catch(() => undefined)
    return info?.isFile() ? [{ path, modified: info.mtimeMs }] : []
  }))
  return [join(root, 'codex.exe'), ...builds.flat().sort((a, b) => b.modified - a.modified).slice(0, 3).map(build => build.path)]
}

async function installationCandidates(env: NodeJS.ProcessEnv): Promise<string[]> {
  const home = envValue(env, 'USERPROFILE') || envValue(env, 'HOME') || homedir()
  const path = await pathExecutables(env)
  if (process.platform !== 'win32') {
    const desktop = process.platform === 'darwin' ? ['/Applications', join(home, 'Applications')].flatMap(root =>
      ['ChatGPT', 'Codex'].map(app => join(root, `${app}.app`, 'Contents', 'Resources', 'codex'))) : []
    return [...path, ...desktop, ...(env.CODEX_INSTALL_DIR ? [join(env.CODEX_INSTALL_DIR, 'codex')] : []), join(home, '.local', 'bin', 'codex')]
  }
  const local = new Set([envValue(env, 'LOCALAPPDATA'), join(home, 'AppData', 'Local')].filter((root): root is string => !!root))
  const desktop = await Promise.all([...local].flatMap(root => ['', 'Programs'].map(folder => desktopExecutables(join(root, folder, 'OpenAI', 'Codex', 'bin')))))
  return [...path, join(envValue(env, 'APPDATA') || join(home, 'AppData', 'Roaming'), 'npm', 'codex.cmd'), ...desktop.flat()]
}

export async function findCodex(env: NodeJS.ProcessEnv, executable?: string, signal?: AbortSignal): Promise<CodexInstallation | undefined> {
  if (executable && !isAbsolute(executable)) return
  for (const command of executable ? [executable] : new Set(await installationCandidates(env))) {
    signal?.throwIfAborted()
    const version = await new Promise<string | undefined>(resolve => {
      const child = spawn(command, ['--version'], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      let output = ''
      const collect = (chunk: Buffer) => { if (output.length < 4096) output += chunk.toString() }
      const timer = setTimeout(() => { child.kill(); resolve(undefined) }, 4000)
      child.stdout?.on('data', collect)
      child.stderr?.on('data', collect)
      child.on('error', () => { clearTimeout(timer); resolve(undefined) })
      child.on('close', code => {
        clearTimeout(timer)
        resolve(code === 0 ? /\bcodex(?:-cli)?\s+(\S+)/i.exec(output)?.[1] : undefined)
      })
    })
    if (version) return { kind: 'available', via: 'executable', command, version }
  }
}

export class CodexAppServer {
  private readonly child
  private readonly lines
  private readonly pending = new Map<number, { resolve: (result: JsonObject) => void; reject: (error: Error) => void; onResult?: (result: JsonObject) => void }>()
  private nextId = 0
  private failure?: Error
  private exited = false
  private stopping?: Promise<void>
  readonly closed: Promise<void>

  constructor(command: string, cwd: string, env: NodeJS.ProcessEnv, args: string[],
    private readonly onMessage: (method: string, params: JsonObject, id?: RequestId) => void,
    private readonly redact = (message: string) => message) {
    const windows = process.platform === 'win32'
    this.child = spawn(command, [...args, 'app-server', '--listen', 'stdio://'], {
      cwd, env, windowsHide: true, detached: !windows, stdio: ['pipe', 'pipe', 'ignore'],
    })
    this.lines = createInterface({ input: this.child.stdout!, crlfDelay: Infinity })
    this.lines.on('line', line => this.receive(line))
    this.child.on('error', () => this.fail(new Error('无法启动 Codex App Server。')))
    this.child.stdin?.on('error', () => this.fail(new Error('Codex App Server 连接已关闭。')))
    this.closed = new Promise(resolve => this.child.once('close', () => {
      this.exited = true
      this.lines.close()
      this.fail(new Error('Codex App Server 已退出。'))
      resolve()
    }))
  }

  private fail(error: Error): void {
    this.failure ??= error
    for (const request of this.pending.values()) request.reject(this.failure)
    this.pending.clear()
  }

  private receive(line: string): void {
    if (this.failure) return
    if (line.length > 16_000_000) { this.fail(new Error('Codex App Server 响应过大。')); return }
    let message: JsonObject | undefined
    try { message = asObject(JSON.parse(line)) } catch { return }
    if (!message) return
    const { id, method } = message
    if (typeof method === 'string') {
      this.onMessage(method, asObject(message.params) ?? {}, typeof id === 'number' || typeof id === 'string' ? id : undefined)
      return
    }
    if (typeof id !== 'number') return
    const pending = this.pending.get(id)
    if (!pending) return
    this.pending.delete(id)
    const result = asObject(message.result)
    if (message.error || !result) {
      const error = asObject(message.error)
      const errorMessage = asString(error?.message)
      const detail = errorMessage && this.redact(errorMessage).slice(0, 1000)
      pending.reject(new Error(detail || 'Codex 未返回有效的结果。'))
    } else {
      try { pending.onResult?.(result); pending.resolve(result) }
      catch (error) { pending.reject(error instanceof Error ? error : new Error(String(error))) }
    }
  }

  private write(message: JsonObject): void {
    if (this.failure) throw this.failure
    this.child.stdin!.write(`${JSON.stringify(message)}\n`)
  }

  request(method: string, params: JsonObject, onResult?: (result: JsonObject) => void): Promise<JsonObject> {
    return new Promise((resolve, reject) => {
      const id = ++this.nextId
      this.pending.set(id, { resolve, reject, onResult })
      try { this.write({ id, method, params }) }
      catch (error) { this.pending.delete(id); reject(error) }
    })
  }

  async initialize(): Promise<void> {
    await this.request('initialize', { clientInfo: { name: 'crewmesh', version: '0.1.0' }, capabilities: { experimentalApi: true } })
    this.write({ method: 'initialized', params: {} })
  }

  respond(id: RequestId, response: JsonObject): void {
    if (!this.failure) this.write({ id, ...response })
  }

  dispose(): Promise<void> {
    return this.stopping ??= this.stop().catch(error => { this.stopping = undefined; throw new CodexExitUnconfirmedError(error) })
  }

  private async stop(): Promise<void> {
    if (this.exited) return
    const pid = this.child.pid
    this.fail(new Error('Codex App Server 正在关闭。'))
    if (pid && process.platform === 'win32') {
      const killedTree = await new Promise<boolean>(resolve => {
        const killer = spawn(join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/pid', String(pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' })
        const timer = setTimeout(() => { killer.kill(); resolve(false) }, 4000)
        killer.once('error', () => { clearTimeout(timer); resolve(false) })
        killer.once('close', code => { clearTimeout(timer); resolve(code === 0) })
      })
      if (!killedTree && !this.exited) throw new Error('Windows 未确认 Codex 进程树已结束。')
    } else if (pid) {
      try { process.kill(-pid, 'SIGKILL') } catch { /* The group may already have exited. */ }
    }
    if (!this.exited) this.child.kill()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([this.closed, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('等待 Codex 进程退出超时。')), 5000)
      })])
    } finally { clearTimeout(timer) }
  }
}

export function waitForCodexResponse<T>(request: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    request.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort)).catch(() => undefined)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
  })
}

export async function queryCodex<T>(command: string, cwd: string, env: NodeJS.ProcessEnv, args: string[], signal: AbortSignal,
  read: (request: (method: string, params: JsonObject) => Promise<JsonObject>) => Promise<T>): Promise<T> {
  signal.throwIfAborted()
  const server = new CodexAppServer(command, cwd, env, args, (_method, _params, id) => {
    if (id !== undefined) server.respond(id, { error: { code: -32601, message: 'Unsupported client request during Codex discovery' } })
  })
  try {
    await waitForCodexResponse(server.initialize(), signal)
    return await waitForCodexResponse(read((method, params) => server.request(method, params)), signal)
  } finally { await server.dispose() }
}
