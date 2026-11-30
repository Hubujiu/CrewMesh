import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function writeMachineRuntimeCli(directory, name, wire, compatible = true) {
  const script = join(directory, `${name}.cjs`)
  const executable = join(directory, process.platform === 'win32' ? `${name}.cmd` : name)
  await writeFile(script, `
const { appendFileSync } = require('node:fs')
const { createInterface } = require('node:readline')
const args = process.argv.slice(2)
const runtime = ${JSON.stringify(name)}
const log = value => appendFileSync(${JSON.stringify(wire)}, JSON.stringify({ runtime, pid: process.pid, ...value }) + '\\n')
if (args.includes('--version')) { console.log('codex-cli 0.169.1'); process.exit(0) }
if (args.includes('--help')) { console.log('Usage: codex app-server --listen stdio://'); process.exit(0) }
if (args.includes('login') && args.includes('status')) { console.log('Logged in using ChatGPT'); process.exit(0) }
if (!${compatible} || !args.includes('app-server')) process.exit(1)

const send = value => console.log(JSON.stringify(value))
let id, count = 0
const turn = (status, items = []) => ({ id: runtime + '-turn-' + count, status, items })
createInterface({ input: process.stdin }).on('line', line => {
  const { id: requestId, method, params } = JSON.parse(line)
  const result = value => send({ id: requestId, result: value })
  log({ method, params })
  if (method === 'initialize') result({ userAgent: 'codex-cli/0.169.1' })
  else if (method === 'config/read') result({ config: { model: runtime, sandbox_mode: 'read-only' } })
  else if (method === 'model/list') result({ data: [{ model: runtime, displayName: runtime, isDefault: true }], nextCursor: null })
  else if (method === 'account/read') result({ account: { type: 'chatgpt' }, requiresOpenaiAuth: false })
  else if (method === 'thread/start' || method === 'thread/resume') {
    id = params.threadId || runtime + '-thread-' + process.pid
    result({ thread: { id }, model: runtime, sandbox: { type: 'readOnly' }, approvalPolicy: 'never' })
  } else if (method === 'turn/start') {
    count++
    result({ turn: turn('inProgress') })
    send({ method: 'turn/started', params: { threadId: id, turn: turn('inProgress') } })
    const item = { id: runtime + '-reply-' + count, type: 'agentMessage', text: 'Runtime 回执 ' + runtime }
    send({ method: 'item/completed', params: { threadId: id, turnId: turn('inProgress').id, item } })
    send({ method: 'turn/completed', params: { threadId: id, turn: turn('completed', [item]) } })
  } else if (requestId !== undefined) result({})
})
`)
  const shell = process.platform === 'win32' ? `@"${process.execPath}" "${script}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`
  await writeFile(executable, shell, { mode: 0o755 })
  return executable
}
