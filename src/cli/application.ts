import { teamServiceOrigin } from '../shared/workspace-access'
import { open } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { applicationMethods } from './application-api'
import { surfaceMethods } from './presentation'
import type { openLocalCli } from './local'
import type { ApplicationOpen, ApplicationSurface, SurfaceCall } from './presentation'
import { terminalSurface } from './terminal-surface'
import { commandHelp } from 'virtual:crewmesh-command-help'

const help = `crewmesh app commands [filter]
crewmesh app help <operation>
crewmesh app schema
crewmesh app call <operation> [--args JSON | --args-file PATH] [--paths JSON] [--workspace local|URL]
crewmesh app shell [--workspace local|URL]

Application operations use the same names and arguments as the desktop.
Use workspace.<type> or account.<type> to invoke a typed command.
Use {"$file":"path"} for bytes or add "as":"arrayBuffer" for an ArrayBuffer.
Use {"$undefined":true} to skip an optional positional argument.
Use --args-file - to read arguments from stdin.
`

const operationNames = [...applicationMethods.map(([name]) => name), ...Object.keys(commandHelp.variants)].sort()
const owns = (object: object, key: string) => Object.hasOwn(object, key)
const validOptions = new Set(['workspace', 'args', 'args-file', 'paths'])
const fileLimit = 32 * 1024 * 1024

async function readInput(path: string) {
  const file = await open(path, 'r')
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size > fileLimit) throw new Error('Expected a file no larger than 32 MiB.')
    const bytes = await file.readFile()
    if (bytes.length > fileLimit) throw new Error('Input file exceeds 32 MiB.')
    return bytes
  } finally { await file.close() }
}

async function expandFiles(value: unknown): Promise<unknown> {
  if (Array.isArray(value)) return Promise.all(value.map(expandFiles))
  if (!value || typeof value !== 'object') return value
  const object = value as Record<string, unknown>
  if (object.$undefined === true && Object.keys(object).length === 1) return undefined
  if (typeof object.$file === 'string' && Object.keys(object).every(key => key === '$file' || key === 'as')) {
    const bytes = await readInput(object.$file)
    return object.as === 'arrayBuffer' ? Uint8Array.from(bytes).buffer : bytes
  }
  return Object.fromEntries(await Promise.all(Object.entries(object).map(async ([key, item]) => [key, await expandFiles(item)])))
}

function print(value: unknown) {
  process.stdout.write(JSON.stringify(value ?? null, null, 2).replace(/[\u007f-\u009f]/g,
    char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`) + '\n')
}

function describe(name: string) {
  const signature = owns(commandHelp.methods, name) ? commandHelp.methods[name] : commandHelp.variants[name]
  if (!signature) throw new Error('Unknown application operation. Use app commands.')
  print(signature)
}

function parseOptions(args: string[]) {
  const options = new Map<string, string>()
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index].startsWith('--') ? args[index].slice(2) : ''
    const value = args[index + 1]
    if (!validOptions.has(key) || options.has(key) || value === undefined) throw new Error('Invalid command options. Use app --help.')
    options.set(key, value)
  }
  if (options.has('args') && options.has('args-file')) throw new Error('Use --args or --args-file.')
  return options
}

async function argumentsFor(options: Map<string, string>): Promise<unknown> {
  const path = options.get('args-file')
  if (path === '-') {
    let text = ''
    process.stdin.setEncoding('utf8')
    for await (const chunk of process.stdin) {
      text += chunk
      if (text.length > fileLimit) throw new Error('Input exceeds 32 MiB.')
    }
    return JSON.parse(text)
  }
  return JSON.parse(path ? (await readInput(path)).toString('utf8') : options.get('args') ?? '[]')
}

async function openApplication(env: NodeJS.ProcessEnv, connect: typeof openLocalCli, options: ApplicationOpen,
  surface: SurfaceCall) {
  const peer = await connect(env, {
    handle(method, args) {
      if (method.startsWith('surface.')) {
        const name = method.slice('surface.'.length)
        if (!surfaceMethods.has(name)) throw new Error('系统操作无效。')
        return (surface as (method: string, ...args: unknown[]) => Promise<unknown>)(name, ...args)
      }
      throw new Error('系统操作无效。')
    },
  })
  try {
    await peer.call('attach', { ...options, mode: 'application' })
    function invoke(name: string, args: unknown[]) {
      return peer.call('app.invoke', name, args)
    }
    return { peer, invoke }
  } catch (error) { peer.close(); throw error }
}

type Application = Awaited<ReturnType<typeof openApplication>>

async function runOperation(application: Application, name: string, supplied: unknown) {
  if (owns(commandHelp.variants, name)) {
    const parts = name.split('.')
    const data = Array.isArray(supplied) && supplied.length === 0 ? {} : supplied
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('This command takes a JSON object.')
    return application.invoke(parts[0] + 'Command', [{ ...await expandFiles(data) as object, type: parts.slice(1).join('.') }])
  }
  if (!Array.isArray(supplied)) throw new Error('Use a JSON array of positional arguments.')
  return application.invoke(name, await expandFiles(supplied) as unknown[])
}

export async function runApplication(args: string[], env: NodeJS.ProcessEnv, connect: typeof openLocalCli) {
  const [verb, ...rest] = args
  if (!verb || verb === '--help' || verb === '-h') { process.stdout.write(help); return }
  if (verb === 'daemon-login' && !rest.length) {
    const peer = await connect(env)
    try { await peer.call('machine.login') } finally { peer.close() }
    return
  }
  if (verb === 'commands' && rest.length <= 1) {
    print(operationNames.filter(name => name.toLowerCase().includes((rest[0] ?? '').toLowerCase())))
    return
  }
  if (verb === 'help' && rest.length === 1) { describe(rest[0]); return }
  if (verb === 'schema' && !rest.length) { print(commandHelp); return }
  if (verb !== 'call' && verb !== 'shell') throw new Error('Unknown application command. Use app --help.')
  const name = verb === 'call' ? rest.shift() : undefined
  if (verb === 'call' && (!name || !operationNames.includes(name))) throw new Error('Unknown application operation. Use app commands.')
  const options = parseOptions(rest)
  if (verb === 'shell' && [...options.keys()].some(key => key !== 'workspace')) throw new Error('app shell accepts only --workspace.')
  const target = options.get('workspace')
  let server = target === 'local' ? null : target && teamServiceOrigin(target)
  if (target && target !== 'local' && !server) throw new Error('Expected an HTTPS team server origin or local.')
  const paths = options.has('paths') ? JSON.parse(options.get('paths')!) : undefined
  if (paths !== undefined && (!Array.isArray(paths) || paths.some(path => typeof path !== 'string' || !path))) throw new Error('Expected a JSON array of paths.')
  const reader = verb === 'shell' ? createInterface({ input: process.stdin, output: process.stderr, terminal: process.stdin.isTTY }) : undefined
  const terminal = terminalSurface(reader, paths)
  const surface: SurfaceCall = <K extends keyof ApplicationSurface>(method: K, ...values: Parameters<ApplicationSurface[K]>) => {
    const action = terminal.surface[method] as (...args: Parameters<ApplicationSurface[K]>) => ReturnType<ApplicationSurface[K]>
    return action(...values)
  }
  let application: Application | undefined
  try {
    if (name) {
      const input = await argumentsFor(options)
      application = await openApplication(env, connect, { server }, surface)
      print(await runOperation(application, name, input))
      return
    }
    if (!reader) return
    process.stderr.write('CrewMesh CLI. Enter an operation with JSON arguments, commands, help <operation>, or exit.\n')
    reader.setPrompt('crewmesh> ')
    if (process.stdin.isTTY) reader.prompt()
    for await (const raw of reader) {
      const line = raw.trim()
      if (line === 'exit' || line === 'quit') break
      if (!line) { if (process.stdin.isTTY) reader.prompt(); continue }
      const [operation] = line.split(/\s+/, 1)
      const argument = line.slice(operation.length).trim()
      try {
        if (operation === 'commands') { print(operationNames.filter(item => item.toLowerCase().includes(argument.toLowerCase()))); continue }
        if (operation === 'help') { describe(argument); continue }
        application ??= await openApplication(env, connect, { server }, surface)
        print(await runOperation(application, operation, argument ? JSON.parse(argument) : []))
        if (terminal.takeRestart()) {
          application.peer.close()
          application = undefined
          server = undefined
        }
      } catch (error) { process.stderr.write(`Error: ${String(error instanceof Error ? error.message : error).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')}\n`) }
      finally { if (process.stdin.isTTY) reader.prompt() }
    }
  } finally { reader?.close(); application?.peer.close() }
}
