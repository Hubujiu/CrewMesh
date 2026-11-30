import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { createServer } from 'node:http'
import { execFile, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'
import { writeMachineRuntimeCli } from './fixtures/machine-runtime-cli.mjs'
import { DesktopMachineDaemon } from '../src/main/machine-daemon.ts'

import { TeamStore } from './fixtures/team-store.mjs'
import { createTeamServer } from '../out/team-server/team/server.js'


const portable = process.env.CREWMESH_TEST_PORTABLE_DIR
const executable = portable ? join(portable, 'CrewMesh.exe') : process.execPath
const cli = portable ? join(portable, 'resources/app/out/team-server/cli/main.js') : join(process.cwd(), 'out/team-server/cli/main.js')
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(probe, label, timeout = 15000) {
  const deadline = Date.now() + timeout
  let last
  while (Date.now() < deadline) {
    try { last = await probe(); if (last) return last } catch (error) { last = error }
    await pause(100)
  }
  assert.fail(`${label}: ${last instanceof Error ? last.message : JSON.stringify(last)}`)
}
function files(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name)
    return entry.isDirectory() ? files(path) : entry.isFile() ? [path] : []
  })
}

test('Windows daemon persists pairing, starts once, restarts, stops and detects revocation', { skip: process.platform !== 'win32', timeout: 90000 }, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-daemon-'))
  const env = { ...process.env, LOCALAPPDATA: join(directory, 'local'), APPDATA: join(directory, 'roaming'), USERPROFILE: join(directory, 'home') }
  const daemonDir = join(env.USERPROFILE, '.crewmesh', 'data', 'machine-daemon')
  delete env.CREWMESH_MACHINE_CODE
  delete env.CREWMESH_TOKEN
  if (portable) env.ELECTRON_RUN_AS_NODE = '1'
  else delete env.ELECTRON_RUN_AS_NODE
  const store = new TeamStore(join(directory, 'team.json'))
  const owner = await store.authenticate({ type: 'register', name: 'Owner', email: 'daemon@example.test', password: 'temporary-test-password' })
  const org = store.snapshot(owner.token, null).organizationId
  const command = body => store.command(owner.token, org, body)
  const view = () => store.snapshot(owner.token, org)
  const team = await listenForTestHttp(createTeamServer(store))
  let machineToken, delayEnrollment = false, enrollmentStarted
  const proxy = createServer(async (request, response) => {
    try {
      if (delayEnrollment && request.url === '/api/machines/enroll') { enrollmentStarted?.(); await pause(600) }
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const upstream = await fetch(`http://127.0.0.1:${team.address().port}${request.url}`, {
        method: request.method, headers: request.headers, body: Buffer.concat(chunks),
      })
      const text = await upstream.text()
      let body = text
      if (upstream.ok && (request.url === '/api/machines/enroll' || request.url === '/api/machines/presence')) {
        const value = JSON.parse(text)
        if (value.token) machineToken = value.token
        value.heartbeatMs = 1000
        body = JSON.stringify(value)
      }
      response.writeHead(upstream.status, { 'content-type': 'application/json' })
      response.end(body)
    } catch { response.writeHead(502); response.end('{}') }
  })
  await listenForTestHttp(proxy)
  const base = `http://127.0.0.1:${proxy.address().port}`
  const outputs = []
  async function run(args, input) {
    // execFile has no input option, so write to its stdin explicitly.
    const child = execFile(executable, [cli, ...args], { env, timeout: 17000, windowsHide: true })
    if (input !== undefined) child.stdin.end(`${input}\n`); else child.stdin.end()
    let stdout = '', stderr = ''
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    await new Promise((resolve, reject) => child.once('error', reject).once('close', code => code === 0 ? resolve() : reject(new Error(`CLI ${args.join(' ')} exited ${code}: ${stderr}`))))
    outputs.push(stdout, stderr)
    return stdout
  }
  const status = async () => JSON.parse(await run(['machine', 'daemon', 'status']))
  t.after(async () => {
    try { await run(['machine', 'daemon', 'stop']) } catch {}
    await new Promise(resolve => proxy.close(resolve))
    await new Promise(resolve => team.close(resolve))
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  assert.equal((await status()).status, 'unpaired')
  const pair = command({ type: 'machine.pair' }).machinePair
  await run(['machine', 'pair', '--server', base, '--name', 'Daemon test'], pair.code)
  const paired = await status()
  assert.equal(paired.status, 'stopped')
  assert.ok(paired.machineId)
  assert.ok(machineToken)
  assert.equal(view().machines[0]?.status, 'offline')
  assert.equal(paired.logPath, join(daemonDir, 'daemon.log'))
  const starts = await Promise.all([run(['machine', 'daemon', 'start']), run(['machine', 'daemon', 'start'])])
  assert.equal(JSON.parse(starts[0]).startedAt, JSON.parse(starts[1]).startedAt)
  const online = await until(async () => { const value = await status(); return value.status === 'online' && value }, 'daemon did not come online')
  assert.equal(online.machineId, paired.machineId)
  assert.equal(typeof online.startedAt, 'number')
  await run(['machine', 'daemon', 'start'])
  assert.equal((await status()).startedAt, online.startedAt)
  assert.equal(view().machines.length, 1)
  await run(['machine', 'daemon', 'stop'])
  await until(async () => (await status()).status === 'stopped', 'daemon did not stop')
  await until(() => view().machines[0]?.status === 'offline', 'server did not receive offline heartbeat')
  await run(['machine', 'daemon', 'restart'])
  await until(async () => (await status()).status === 'online', 'daemon did not restart')
  assert.equal((await status()).machineId, paired.machineId)
  command({ type: 'machine.disconnect', id: paired.machineId })
  await until(async () => (await status()).status === 'revoked', 'daemon did not detect revocation')
  await run(['machine', 'daemon', 'logs'])
  const secondPair = command({ type: 'machine.pair' }).machinePair
  delayEnrollment = true
  const enrollment = new Promise(resolve => { enrollmentStarted = resolve })
  const pairing = run(['machine', 'pair', '--server', base, '--name', 'Replacement'], secondPair.code)
  await enrollment
  const starting = run(['machine', 'daemon', 'start'])
  const replacement = JSON.parse(await pairing)
  await starting
  await until(async () => { const value = await status(); return value.status === 'online' && value.machineId === replacement.machineId }, 'concurrent start used old pairing')
  await run(['machine', 'daemon', 'stop'])
  writeFileSync(join(daemonDir, 'credential.bin'), 'invalid')
  writeFileSync(join(daemonDir, 'status.json'), JSON.stringify({ status: 'stopped', machineId: replacement.machineId }))
  await run(['machine', 'daemon', 'start'])
  const failed = await until(async () => { const value = await status(); return value.status === 'stopped' && value.lastError && value }, 'credential failure was not reported')
  assert.equal(failed.lastError, 'Unable to access the Windows credential store.')
  const disk = files(daemonDir).map(path => readFileSync(path))
  for (const secret of [pair.code, secondPair.code, machineToken]) {
    assert.ok(outputs.every(value => !value.includes(secret)), 'CLI output exposed a secret')
    assert.ok(disk.every(value => !value.includes(secret)), 'daemon storage exposed a secret')
  }
})

test('Windows upgrades two actual daemon processes after the active job and hands over the queued job', { skip: process.platform !== 'win32', timeout: 90_000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'crewmesh-daemon-upgrade-'))
  const env = { ...process.env, LOCALAPPDATA: join(root, 'local'), APPDATA: join(root, 'roaming'), USERPROFILE: join(root, 'home') }
  for (const key of Object.keys(env)) if (/^(CREWMESH_TOKEN|CREWMESH_MACHINE_CODE|ELECTRON_RUN_AS_NODE)$/i.test(key)) delete env[key]
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') ?? 'Path'
  env[pathKey] = root + delimiter + env[pathKey]
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
  const repository = join(root, 'checkout')
  const origin = 'https://git.example.test/upgrade/fixture'
  const git = (...args) => execFileSync('git', ['-C', repository, ...args], { encoding: 'utf8', windowsHide: true }).trim()
  mkdirSync(repository)
  git('init', '--quiet')
  git('remote', 'add', 'origin', origin)
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '--quiet', '--allow-empty', '-m', 'Handoff')
  const revision = git('rev-parse', 'HEAD')
  env.CREWMESH_RUNNER_REPOSITORIES = JSON.stringify({ [origin]: repository })
  const olderVersion = '0.0.1'
  function anotherBundle(version) {
    const bundle = join(root, 'bundle-' + version)
    mkdirSync(bundle)
    cpSync('out/team-server', join(bundle, 'out/team-server'), { recursive: true })
    symlinkSync(join(process.cwd(), 'node_modules'), join(bundle, 'node_modules'), 'junction')
    writeFileSync(join(bundle, 'package.json'), JSON.stringify({ ...manifest, version }))
    return join(bundle, 'out/team-server/cli/main.js')
  }
  const older = anotherBundle(olderVersion)
  const laterVersion = '900.0.1'
  const later = anotherBundle(laterVersion)
  const store = new TeamStore(join(root, 'team.json'))
  const owner = await store.authenticate({ type: 'register', name: 'Upgrade Fixture', email: 'upgrade@example.test', password: 'temporary-upgrade-password' })
  const home = store.snapshot(owner.token, null), org = home.organizationId, spaceId = home.spaces[0].id
  const command = body => store.command(owner.token, org, body)
  const view = () => store.snapshot(owner.token, org)
  const agentId = store.saveAgent(owner.token, org, { id: null, spaceId, config: { name: 'Handoff fixture', description: '', avatar: 'bot',
    instructions: 'Return the local receipt.', runtime: { runtimeId: 'codex', access: 'read-only' } } })
  const wire = join(root, 'wire.jsonl'), gate = join(root, 'release-task.flag')
  await writeMachineRuntimeCli(root, 'codex', wire)
  const runtime = join(root, 'codex.cjs')
  const original = readFileSync(runtime, 'utf8')
  writeFileSync(runtime, original.replace(
    "    send({ method: 'turn/completed', params: { threadId: id, turn: turn('completed', [item]) } })",
    `    const waiting = params.input[0].text.includes('hold current')
    function done() {
      if (waiting && !require('node:fs').existsSync(${JSON.stringify(gate)})) setTimeout(done, 50)
      else send({ method: 'turn/completed', params: { threadId: id, turn: turn('completed', [item]) } })
    }
    done()
  } else if (method === 'turn/interrupt') {
    result({})
    send({ method: 'turn/completed', params: { threadId: id, turn: turn('interrupted') } })`))
  const server = await listenForTestHttp(createTeamServer(store))
  const run = (entry, args, input) => new Promise((resolve, reject) => {
    const packaged = portable && entry === cli
    const child = execFile(packaged ? executable : process.execPath, [entry, ...args], {
      env: { ...env, ...(packaged ? { ELECTRON_RUN_AS_NODE: '1' } : {}) }, windowsHide: true, timeout: 17_000,
    }, (error, output, stderr) => error ? reject(new Error(stderr.trim() || error.message)) : resolve(output))
    child.stdin.end(input ? input + '\n' : undefined)
  })
  const daemon = (entry, action) => run(entry, ['machine', 'daemon', action]).then(JSON.parse)
  t.after(async () => {
    await daemon(cli, 'stop').catch(() => undefined)
    await new Promise(resolve => server.close(resolve))
    rmSync(root, { recursive: true, force: true, maxRetries: 12, retryDelay: 150 })
  })
  const pair = command({ type: 'machine.pair' }).machinePair
  const pairing = JSON.parse(await run(older, ['machine', 'pair', '--server', `http://127.0.0.1:${server.address().port}`], pair.code))
  const machineId = pairing.machineId
  await run(older, ['machine', 'runner', 'enable'])
  await daemon(older, 'start')
  const stateFile = join(env.USERPROFILE, '.crewmesh', 'data', 'machine-daemon', 'status.json')
  const processState = () => JSON.parse(readFileSync(stateFile, 'utf8'))
  const status = id => view().machineRuns.find(item => item.id === id)?.status
  const enqueue = prompt => command({ type: 'machine.run.create', machineId, agentId, prompt }).id
  await until(() => view().machines.some(item => item.id === machineId && item.status === 'online' && item.acceptsRuns), 'old machine online')
  const first = enqueue('hold current job')
  const pending = enqueue('queued job goes to the new bundle')
  await until(() => view().machines.find(item => item.id === machineId)?.runtimes?.includes('codex'), 'Codex is advertised')
  const chat = command({ type: 'chat.runOnMachine', conversationId: null, machineId, agentId, runtimeId: 'codex',
    requestId: randomUUID(), prompt: 'continue with the paired checkout', git: { origin, revision } }).id
  const conversationRun = view().conversations.find(item => item.id === chat).turns[0].runSource.runId
  await until(() => status(first) === 'running', 'first job running')
  const observed = await daemon(cli, 'status')
  assert.equal(observed.runningVersion, olderVersion)
  assert.equal(observed.machineId, machineId)
  const priorInstance = processState().instance

  const desktop = new DesktopMachineDaemon(join(root, 'desktop-settings.json'), manifest.version, action => run(cli, ['machine', 'daemon', action]))
  await desktop.startFor('application')
  const pendingUpgrade = await desktop.status()
  assert.equal(pendingUpgrade.runningVersion, olderVersion)
  assert.equal(pendingUpgrade.upgradeVersion, manifest.version)
  await pause(4_500)
  assert.equal(status(first), 'running')
  assert.equal(status(pending), 'queued')
  assert.equal(processState().instance, priorInstance)
  writeFileSync(gate, '')
  await until(() => status(first) === 'completed', 'first job completes without interrupt')
  await until(() => processState().status === 'online' && processState().runningVersion === manifest.version, 'bundled version online')
  const after = await daemon(cli, 'status')
  assert.equal(after.machineId, machineId)
  assert.equal(after.runnerEnabled, true)
  assert.equal(after.upgradeVersion, undefined)
  assert.notEqual(processState().instance, priorInstance)
  for (const id of [pending, conversationRun]) {
    const settled = await until(() => {
      const current = status(id)
      return current !== 'queued' && current !== 'running' && current
    }, 'queued run settles on the new bundle')
    assert.equal(settled, 'completed')
  }
  const turns = readFileSync(wire, 'utf8').trim().split('\n').map(JSON.parse)
  const prompts = turns.filter(item => item.method === 'turn/start').map(item => item.params.input[0].text)
  assert.deepEqual(prompts.slice(0, 2), ['hold current job', 'queued job goes to the new bundle'])
  assert.equal(prompts.length, 3)
  assert.match(prompts[2], /continue with the paired checkout/)
  assert.ok(prompts[2].includes(JSON.stringify({ repository, revision })), 'upgraded worker verified the configured local checkout')
  assert.ok(turns.every(item => item.method !== 'turn/interrupt'))
  assert.equal((await daemon(older, 'upgrade')).runningVersion, manifest.version)

  rmSync(gate)
  const cancelling = enqueue('hold current job, then stop explicitly')
  await until(() => status(cancelling) === 'running', 'second upgrade begins with a live job')
  assert.equal((await daemon(later, 'upgrade')).upgradeVersion, laterVersion)
  await daemon(cli, 'stop')
  await pause(1_800)
  assert.equal((await daemon(later, 'status')).status, 'stopped')
  assert.equal((await daemon(later, 'status')).upgradeVersion, undefined)
})
