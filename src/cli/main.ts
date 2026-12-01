#!/usr/bin/env node
import { localTeamServer, teamServiceOrigin } from '../shared/workspace-access.ts'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { homeMigrationCommand, needsWindowsHomeMigration, windowsCrewMeshHome } from '../core/profile.ts'
import type { CorePeer } from '../core/protocol.ts'
import type { PendingCodexApproval, PendingCodexUserInput } from '../shared/assistant.js'

type Choice = { id: string; name: string; key?: string }
type Space = Choice & { canCreate: boolean; types: Choice[]; statuses: Choice[] }
type Organization = Choice & { spaces: Space[] }
type Options = Record<string, string>

const help = `CrewMesh CLI

Usage: crewmesh [options] <command>

Commands:
  auth login       Sign in with --email EMAIL --password-stdin [--server URL]
  auth register    Create an account with --name NAME --email EMAIL --password-stdin
  auth logout      Sign out of the selected backend
  core status      Show the selected backend and account
  agent list       List agents in the selected organization
  chat list        List conversations on the selected backend
  chat send        Send a message using [--machine ID] [--runtime codex|copilot|pi]
  app shell        Open the full CrewMesh command shell
  app commands     Discover application operations
  app call         Run an application operation (see app --help)
  space list       List accessible spaces
  task list        List tasks in a space
  task create      Create a task
  machine connect  Connect this device to a team
  machine pair     Pair this device for persistent connection
  machine proxy    Configure how the persistent connection reaches the team
  machine daemon   Manage the persistent connection
  machine runner   Enable or disable remote runs

Options:
  --local            Use the backend at http://127.0.0.1:4718
  --server URL       Team server URL (or CREWMESH_SERVER)
  --organization ID  Organization ID or name
  --space ID         Space ID, key, or name
  --output FORMAT    text or json
  --after CURSOR     List tasks after cursor
  --help             Show help

Desktop and CLI share the selected backend and sign-in. The loopback default is http://127.0.0.1:4718.
Team tasks use CREWMESH_TOKEN with a personal or agent token.
Team machine connections use a pairing code through standard input or CREWMESH_MACHINE_CODE.
`
const machineHelp = `Usage: crewmesh machine connect [--server URL] [--name NAME] [--run] [--allow-workflows] [--save-pairing | --resume-pairing]\n\nRead a one-time pairing code from standard input or CREWMESH_MACHINE_CODE. The connection stays active in the foreground until stopped. --run accepts remote runs. --allow-workflows also permits automation and crew jobs. With --run on Linux, --save-pairing saves this pairing for the current user and --resume-pairing reconnects to the same team server without a new code.\n`
const pairHelp = `Usage: crewmesh machine pair [--server URL] [--name NAME]\n\nRead a one-time pairing code from standard input or CREWMESH_MACHINE_CODE and save credentials for the current Windows user. Prints JSON status.\n`
const daemonHelp = `Usage: crewmesh machine daemon <status|start|stop|restart|upgrade|logs>\n\nStatus and lifecycle commands print JSON. Logs prints bounded local log content as text. Upgrade switches an existing daemon to this bundle after its current job finishes.\n`
const runnerHelp = `Usage: crewmesh machine runner <enable|disable|status>\n\nAllow remote runs on this paired machine. Disabled by default. Prints JSON.\n`
const proxyHelp = `Usage: crewmesh machine proxy show\n       crewmesh machine proxy set <desktop|system|direct|manual> [--proxy-url URL]\n\nApplies to persistent pairing and heartbeats. Manual mode requires an HTTP, HTTPS or SOCKS5 URL with host and port. Proxy credentials are unsupported. Settings print as JSON.\n`
const createHelp = `Usage: crewmesh task create --title TITLE [--body BODY] [options]\n\nOptions:\n  --body BODY        Task description (default: empty)\n  --space ID         Space ID, key, or name\n  --type ID          Task type ID or name\n  --status ID        Status ID or name\n  --request-id ID    Idempotency key\n  --server URL       Server URL\n  --organization ID  Organization ID or name\n  --output FORMAT    text or json\n`
const chatHelp = 'Usage: crewmesh chat send --prompt TEXT [--agent ID | --conversation ID] [--machine ID] [--runtime codex|copilot|pi] [--confirm-full-access] [--output text|json]\n'
class CliError extends Error {}
function terminalText(value: unknown): string {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
}

function writeJson(value: unknown): void {
  const json = JSON.stringify(value).replace(/[\u007f-\u009f]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
  process.stdout.write(json + '\n')
}
function parse(args: string[]): { command: string[]; options: Options } {
  const command: string[] = [], options: Options = {}
  const allowed = new Set(['server', 'organization', 'space', 'output', 'title', 'body', 'type', 'status', 'request-id', 'after', 'name', 'proxy-url', 'prompt', 'agent', 'conversation', 'email', 'machine', 'runtime'])
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--help' || arg === '-h') { options.help = 'true'; continue }
    if (['--local', '--run', '--allow-workflows', '--save-pairing', '--resume-pairing', '--confirm-full-access', '--password-stdin'].includes(arg)) {
      const key = arg.slice(2)
      if (Object.hasOwn(options, key)) throw new CliError(`Option --${key} was specified more than once`)
      options[key] = 'true'
      continue
    }
    if (arg.startsWith('--')) {
      const [key, inline] = arg.slice(2).split(/=(.*)/s, 2)
      if (!allowed.has(key)) throw new CliError(`Unknown option: --${key}`)
      const value = inline ?? args[++i]
      if (value === undefined || (inline === undefined && value.startsWith('--'))) throw new CliError(`Option --${key} requires a value`)
      if (key in options) throw new CliError(`Option --${key} was specified more than once`)
      options[key] = value
    } else command.push(arg)
  }
  return { command, options }
}
function serverUrl(raw: string | undefined): URL {
  if (!raw) throw new CliError('Set CREWMESH_SERVER or pass --server')
  const origin = teamServiceOrigin(raw)
  if (!origin) throw new CliError('Server URL must use HTTPS, or HTTP on loopback, and be an origin without credentials, path, query, or fragment')
  return new URL(origin)
}
async function request(base: URL, token: string, path: string, init: RequestInit = {}): Promise<any> {
  const url = new URL(path.replace(/^\//, ''), base.href.endsWith('/') ? base : new URL(base.href + '/'))
  let response: Response
  try { response = await fetch(url, { ...init, redirect: 'manual', headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) }, signal: AbortSignal.timeout(15000) }) } catch { throw new CliError('Could not connect to the server') }
  if (response.status >= 300 && response.status < 400) throw new CliError('Server redirects are not allowed')
  if (response.status === 401 || response.status === 403) throw new CliError('Authentication failed or access was denied')
  const reader = response.body?.getReader()
  let size = 0
  const chunks: Uint8Array[] = []
  if (reader) while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > 2_000_000) { await reader.cancel(); throw new CliError('Server response is too large') }
    chunks.push(value)
  }
  if (!response.ok) throw new CliError(`Server request failed (HTTP ${response.status})`)
  let data: any
  try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new CliError('Server returned invalid JSON') }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new CliError('Server returned an invalid response')
  return data
}
function choose<T extends Choice>(items: T[], value: string | undefined, label: string): T {
  if (!Array.isArray(items)) throw new CliError('Server returned an invalid spaces response')
  const matches = value ? items.filter(item => [item.id, item.key, item.name].some(x => typeof x === 'string' && x.toLowerCase() === value.toLowerCase())) : items
  if (matches.length !== 1) throw new CliError(value ? `${label} was not found or is ambiguous` : `Choose a ${label.toLowerCase()} with --${label.toLowerCase()}`)
  return matches[0]
}
function resolveOptional(items: Choice[], value: string | undefined, label: string): string | undefined {
  if (value === undefined) return undefined
  return choose(items, value, label).id
}
type CallLocal = <T>(method: string, ...input: unknown[]) => Promise<T>

async function migrateHome(env: NodeJS.ProcessEnv): Promise<void> {
  try {
    const { migrateWindowsHome } = await import('../core/home-migration.js')
    await migrateWindowsHome(windowsCrewMeshHome(env))
  } catch (error) {
    throw new CliError(error instanceof Error ? error.message : String(error))
  }
}

async function prepareMachineHome(env: NodeJS.ProcessEnv): Promise<void> {
  if (!env.CREWMESH_MACHINE_STATE_DIR && needsWindowsHomeMigration(env)) await migrateHome(env)
}

async function localCommand(call: CallLocal, command: string, options: Options, format: string) {
  if (command === 'core status') {
    const result = await call<{ version: string; organization?: string }>('cli.status')
    if (format === 'json') writeJson(result)
    else process.stdout.write(`CrewMesh ${terminalText(result.version)}\t${terminalText(result.organization ?? 'No organization selected')}\n`)
    return
  }
  if (command === 'chat send') {
    const confirm = options['confirm-full-access'] === 'true' ? true : undefined
    const run = await call<{ conversationId: string; turnId: string }>('cli.send', options.prompt, options.conversation, options.agent,
      confirm, options.machine, options.runtime)
    while (true) {
      const turn = await call<{ state: string; reply: string; error?: string; question?: PendingCodexUserInput; approval?: PendingCodexApproval }>('cli.turn', run.conversationId, run.turnId)
      if (turn.question || turn.approval) {
        const { answerChatInput } = await import('./chat-input.js')
        try { await answerChatInput(call, turn, confirm) }
        catch (error) { throw new CliError(`Conversation ${run.conversationId}: ${error instanceof Error ? error.message : String(error)}`) }
      }
      if (turn.state === 'failed' || turn.state === 'stopped') throw new CliError(turn.error || `Conversation ${run.conversationId}: ${turn.state}`)
      if (turn.state === 'completed') {
        if (format === 'json') writeJson({ ...run, reply: turn.reply })
        else process.stdout.write(turn.reply.split('\n').map(terminalText).join('\n') + '\n')
        return
      }
      await delay(300)
    }
  }
  const agents = command === 'agent list'
  const items = await call<{ id: string; name?: string; title?: string; runtime?: string }[]>(agents ? 'cli.agents' : 'cli.chats')
  if (format === 'json') writeJson(agents ? { agents: items } : { conversations: items })
  else for (const item of items) {
    const name = terminalText(item.name ?? item.title ?? '')
    const runtime = item.runtime ? '\t' + terminalText(item.runtime) : ''
    process.stdout.write(`${terminalText(item.id)}\t${name}${runtime}\n`)
  }
}

export async function main(args = process.argv.slice(2), env = process.env): Promise<number> {
  let core: CorePeer | undefined
  const runAuthorization = env.CREWMESH_RUN_AUTH
  if (runAuthorization !== undefined) env = { ...env, CREWMESH_TOKEN: runAuthorization }
  const callLocal = async <T,>(method: string, ...input: unknown[]): Promise<T> => {
    try { return await core!.call<T>(method, ...input) }
    catch (error) { throw new CliError(error instanceof Error ? error.message : String(error)) }
  }
  try {
    if (runAuthorization !== undefined && !/^run_[A-Za-z0-9_-]{43}$/.test(runAuthorization)) {
      throw new CliError('Invalid agent task authorization')
    }
    if (args[0] === 'app') {
      if (env.CREWMESH_TOKEN?.startsWith('run_')) throw new CliError('Agent task permission cannot access the application session')
      if (args[1] === homeMigrationCommand && args.length === 2 && process.platform === 'win32') {
        await migrateHome(env)
        return 0
      }
      if (args[1] === 'daemon-service' && args.length === 4) {
        const entry = new URL('../../core/index.js', import.meta.url).href
        const { runLocalCore } = await import(entry) as { runLocalCore(profile: string, cli: string): Promise<void> }
        await runLocalCore(args[2], args[3])
        return 0
      }
      const { openLocalCli } = await import('./local.js')
      const entry = new URL('../../core/application.js', import.meta.url).href
      const { runApplication } = await import(entry) as {
        runApplication(args: string[], environment: NodeJS.ProcessEnv, connect: typeof openLocalCli): Promise<void>
      }
      try { await runApplication(args.slice(1), env, openLocalCli) }
      catch (error) { throw new CliError(error instanceof Error ? error.message : String(error)) }
      return 0
    }
    const { command, options } = parse(args)
    const cmd = command.join(' ')
    const group = command.slice(0, 2).join(' ')
    if (options.help || !cmd) {
      const commandHelp: Record<string, string> = { 'task create': createHelp, 'chat send': chatHelp, 'machine connect': machineHelp, 'machine pair': pairHelp, 'machine daemon': daemonHelp, 'machine proxy': proxyHelp, 'machine runner': runnerHelp }
      process.stdout.write(Object.hasOwn(commandHelp, group) ? commandHelp[group] : help)
      return 0
    }
    if (cmd !== 'machine connect' && (options.run || options['allow-workflows'] || options['save-pairing'] || options['resume-pairing'])) throw new CliError('Use machine connect --help for foreground runner options')
    if (cmd !== 'chat send' && options['confirm-full-access']) throw new CliError('--confirm-full-access requires chat send')
    if (group === 'machine proxy') {
      if (env.CREWMESH_TOKEN?.startsWith('run_')) throw new CliError('Agent task permission does not allow machine proxy configuration')
      await prepareMachineHome(env)
      const { readMachineProxy, setMachineProxy } = await import('../core/machine-proxy-storage.js')
      const action = command[2]
      try {
        if (action === 'show' && command.length === 3 && !Object.keys(options).length) writeJson(readMachineProxy())
        else if (action === 'set' && command.length === 4 && Object.keys(options).every(key => key === 'proxy-url')) {
          writeJson(setMachineProxy({ mode: command[3], proxyUrl: options['proxy-url'] }))
        } else throw new CliError('Use machine proxy --help for usage')
      } catch (error) {
        if (error instanceof SyntaxError) throw new CliError('Machine proxy settings are unreadable')
        if (error instanceof Error) throw new CliError(error.message)
        throw error
      }
      return 0
    }
    if (options['proxy-url'] !== undefined) throw new CliError('--proxy-url requires machine proxy set')
    if (cmd === 'machine pair' || group === 'machine daemon' || group === 'machine runner') {
      if (env.CREWMESH_TOKEN?.startsWith('run_')) throw new CliError('Agent task permission does not allow machine pairing')
      await prepareMachineHome(env)
      const { pair, daemon, worker, runner, upgradeDaemon } = await import('./daemon.js')
      const { MachineConnectionError } = await import('./machine.js')
      try {
        if (cmd === 'machine pair') {
          if (Object.keys(options).some(option => option !== 'server' && option !== 'name')) throw new CliError('Use machine pair --help for options')
          writeJson(await pair(serverUrl(options.server ?? env.CREWMESH_SERVER), options.name, env))
        } else if (group === 'machine runner') {
          if (command.length !== 3 || Object.keys(options).length) throw new CliError('Use machine runner enable|disable|status')
          writeJson(await runner(command[2]))
        } else if (command.length === 4 && command[2] === '_worker' && /^[0-9a-f-]{36}$/i.test(command[3])) {
          await worker(command[3])
        } else if (command.length === 4 && command[2] === '_upgrade' && /^[0-9a-f-]{36}$/i.test(command[3])) {
          await upgradeDaemon(command[3])
        } else {
          if (command.length !== 3 || Object.keys(options).length) throw new CliError('Use machine daemon status|start|stop|restart|upgrade|logs')
          const result = await daemon(command[2])
          if (typeof result === 'string') process.stdout.write(result)
          else writeJson(result)
        }
      } catch (error) { if (error instanceof MachineConnectionError) throw new CliError(error.message); throw error }
      return 0
    }
    if (cmd === 'machine connect') {
      if (env.CREWMESH_TOKEN?.startsWith('run_')) throw new CliError('Agent task permission does not allow machine pairing')
      if (Object.keys(options).some(option => !['server', 'name', 'run', 'allow-workflows', 'save-pairing', 'resume-pairing'].includes(option))) throw new CliError('Use machine connect --help for options')
      if (options['allow-workflows'] && !options.run) throw new CliError('--allow-workflows requires --run')
      if ((options['save-pairing'] || options['resume-pairing']) && !options.run) throw new CliError('Saved pairing requires --run')
      if (options['save-pairing'] && options['resume-pairing']) throw new CliError('Choose --save-pairing or --resume-pairing')
      await prepareMachineHome(env)
      const { connectMachine, MachineConnectionError } = await import('./machine.js')
      const server = serverUrl(options.server ?? env.CREWMESH_SERVER)
      try {
        if (options.run) {
          const { connectRunner } = await import('./daemon.js')
          await connectRunner(server, options.name, env, options['allow-workflows'] === 'true', options['save-pairing'] ? 'save' : options['resume-pairing'] ? 'resume' : undefined)
        } else await connectMachine(server, options.name, env)
      }
      catch (error) { if (error instanceof MachineConnectionError) throw new CliError(error.message); throw error }
      return 0
    }
    if (['auth register', 'auth login', 'auth logout'].includes(cmd)) {
      if (env.CREWMESH_TOKEN) throw new CliError('User login requires a user session')
      const { openLocalCli } = await import('./local.js')
      const address = options.server ?? env.CREWMESH_SERVER
      const server = address ? serverUrl(address).origin : undefined
      const registering = cmd === 'auth register'
      const allowed = new Set(['server', 'output', ...(cmd !== 'auth logout' ? ['email', 'password-stdin'] : []),
        ...(registering ? ['name'] : [])])
      if (Object.keys(options).some(key => !allowed.has(key))) throw new CliError('Invalid auth option')
      let credentials: Extract<import('../shared/workspace.js').AccountCommand, { type: 'login' | 'register' | 'logout' }>
      if (cmd === 'auth logout') credentials = { type: 'logout' }
      else {
        if (!options.email || !options['password-stdin'] || (registering && !options.name)) throw new CliError('Use --email EMAIL --password-stdin and --name NAME for registration')
        if (process.stdin.isTTY) throw new CliError('Pipe the password to stdin without adding it to command arguments')
        let password = ''
        process.stdin.setEncoding('utf8')
        for await (const chunk of process.stdin) {
          password += chunk
          if (password.length > 1024) throw new CliError('Password input is too long')
        }
        password = password.replace(/\r?\n$/, '')
        credentials = registering ? { type: 'register', email: options.email, password, name: options.name }
          : { type: 'login', email: options.email, password }
      }
      core = await openLocalCli(env)
      await callLocal('attach', { mode: 'cli', server })
      writeJson(await callLocal('cli.auth', credentials))
      return 0
    }
    const localOnly = ['core status', 'agent list', 'chat list', 'chat send'].includes(cmd)
    if (!localOnly && !['space list', 'task list', 'task create'].includes(cmd)) throw new CliError('Unknown command; use --help for usage')
    const format = options.output ?? 'text'
    if (!['json', 'text'].includes(format)) throw new CliError('--output must be json or text')
    const address = options.server ?? env.CREWMESH_SERVER
    const token = env.CREWMESH_TOKEN
    if (options.local && (options.server !== undefined || token)) throw new CliError('--local cannot be combined with a server or token')
    const local = !token
    if (localOnly && !local) throw new CliError('This command requires a signed-in user session')
    if (cmd === 'task create' && !options.title?.trim()) throw new CliError('task create requires --title')
    if (localOnly && Object.keys(options).some(key => !['local', 'server', 'output', ...(cmd === 'chat send' ? ['prompt', 'agent', 'conversation', 'confirm-full-access', 'machine', 'runtime'] : [])].includes(key))) {
      throw new CliError('Use --help for this command’s options')
    }
    if (cmd === 'chat send' && (!options.prompt?.trim() || (options.agent && options.conversation))) {
      throw new CliError('chat send requires --prompt and accepts either --agent or --conversation')
    }
    let remote: ((path: string, init?: RequestInit) => Promise<any>) | undefined
    if (local) {
      const { openLocalCli } = await import('./local.js')
      try {
        core = await openLocalCli(env)
        await callLocal('attach', { mode: 'cli', server: options.local ? localTeamServer : address ? serverUrl(address).origin : undefined })
      } catch (error) { throw new CliError(error instanceof Error ? error.message : String(error)) }
    } else {
      const base = serverUrl(address)
      if (!token || !/^(?:pat_[A-Za-z0-9_-]{32}|run_[A-Za-z0-9_-]{43})$/.test(token)) throw new CliError('Set CREWMESH_TOKEN to a valid personal or agent token')
      if (token.startsWith('run_') && (options.server !== undefined || base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || !base.port)) throw new CliError('Agent tokens require the configured local broker')
      remote = (path, init) => request(base, token, path, init)
    }
    if (localOnly) {
      await localCommand(callLocal, cmd, options, format)
      return 0
    }
    const directory = remote ? await remote('/api/cli/spaces')
      : await callLocal<{ organizations: Organization[]; currentOrganizationId?: string; context: string }>('cli.spaces')
    if (!Array.isArray(directory.organizations)) throw new CliError('Server returned an invalid spaces response')
    const organizations: Organization[] = directory.organizations
    if (cmd === 'space list') {
      if (format === 'json') writeJson({ organizations })
      else for (const org of organizations) for (const space of org.spaces ?? []) process.stdout.write(`${terminalText(org.name)}\t${terminalText(space.key ?? space.id)}\t${terminalText(space.name)}\n`)
      return 0
    }
    const orgValue = options.organization ?? env.CREWMESH_ORGANIZATION ?? (!remote ? directory.currentOrganizationId : undefined)
    const spaceValue = options.space ?? env.CREWMESH_SPACE
    let candidates = organizations
    if (orgValue) candidates = [choose(organizations, orgValue, 'Organization')]
    const pairs = candidates.flatMap(org => Array.isArray(org.spaces) ? org.spaces.map(space => ({ org, space })) : [])
    const matching = spaceValue ? pairs.filter(({ space }) => [space.id, space.key, space.name].some(x => typeof x === 'string' && x.toLowerCase() === spaceValue.toLowerCase())) : pairs
    if (matching.length !== 1) throw new CliError(spaceValue ? 'Space was not found or is ambiguous' : 'Choose a space with --space')
    const { org, space } = matching[0]
    let result: any
    if (cmd === 'task list') {
      const query = new URLSearchParams({ organizationId: org.id, spaceId: space.id })
      if (options.after) query.set('after', options.after)
      if (!remote && options.after !== undefined && !/^\d+$/.test(options.after)) throw new CliError('Invalid task cursor')
      result = remote ? await remote(`/api/tasks?${query}`) : await callLocal('cli.tasks', directory.context,
        org.id, space.id, options.after === undefined ? undefined : Number(options.after))
      if (!Array.isArray(result.tasks) || !('nextCursor' in result) || typeof result.truncated !== 'boolean') throw new CliError('Server returned an invalid tasks response')
      if (format === 'text') {
        for (const task of result.tasks) process.stdout.write(`${terminalText(task.key ?? task.id)}\t${terminalText(task.title)}\n`)
        if (result.nextCursor) process.stdout.write(`Next cursor: ${terminalText(result.nextCursor)}\n`)
      }
    } else {
      if (!space.canCreate) throw new CliError('You cannot create tasks in this space')
      const type = resolveOptional(space.types, options.type, 'Type')
      const status = resolveOptional(space.statuses, options.status, 'Status')
      const input = { organizationId: org.id, spaceId: space.id, title: options.title, description: options.body ?? '',
        ...(type ? { type } : {}), ...(status ? { status } : {}), ...(options['request-id'] ? { requestId: options['request-id'] } : {}) }
      result = remote ? await remote('/api/tasks', { method: 'POST', body: JSON.stringify(input) }) : await callLocal('cli.createTask', directory.context, input)
      if (!result.task || typeof result.task !== 'object' || typeof result.task.id !== 'string' || !result.task.id.trim() || typeof result.task.title !== 'string') throw new CliError('Server returned an invalid task response')
      if (format === 'text') {
        process.stdout.write(`${terminalText(result.task.key ?? result.task.id)}\t${terminalText(result.task.title)}\n`)
        if (result.task.link) process.stdout.write(terminalText(result.task.link) + '\n')
      }
    }
    if (format === 'json') writeJson(result)
    return 0
  } catch (error) {
    process.stderr.write(`Error: ${error instanceof CliError ? terminalText(error.message) : 'Unexpected error'}\n`)
    return 1
  } finally { core?.close() }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main()

