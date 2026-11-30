import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import test from 'node:test'
import { connectCore } from '../out/team-server/core/client.js'
import { createTeamServer } from '../out/team-server/team/server.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { listenForTestHttp } from './fixtures/loopback-http.mjs'

const execute = promisify(execFile)

test('desktop and CLI share server login, tasks and documents across restarts, with a separate session per server', async t => {
  const root = await mkdtemp(join(tmpdir(), 'crewmesh-local-core-'))
  const profile = join(root, 'profile')
  const env = { ...process.env, CREWMESH_PROFILE_DIR: profile, CREWMESH_MACHINE_STATE_DIR: join(root, 'machine') }
  await mkdir(profile)
  if (process.platform === 'win32') {
    await writeFile(join(profile, 'machine-daemon.json'), JSON.stringify({ startup: 'manual', keepRunning: true }))
  }
  const team = new TeamStore(join(root, 'personal', 'state.json'))
  const secondTeam = new TeamStore(join(root, 'team', 'state.json'))
  const server = await listenForTestHttp(createTeamServer(team))
  const secondServer = await listenForTestHttp(createTeamServer(secondTeam))
  const address = 'http://127.0.0.1:' + server.address().port
  const secondAddress = 'http://127.0.0.1:' + secondServer.address().port
  env.CREWMESH_TEAM_URL = address
  for (const name of ['CREWMESH_SERVER', 'CREWMESH_TOKEN', 'CREWMESH_ORGANIZATION', 'CREWMESH_SPACE']) delete env[name]
  const connections = new Set()
  const stopDaemon = async () => {
    const { stdout } = await execute(process.execPath, ['out/team-server/cli/main.js', 'machine', 'daemon', 'stop'], { env })
    return JSON.parse(stdout)
  }
  t.after(async () => {
    for (const peer of connections) peer.close()
    try {
      if (process.platform === 'win32') await stopDaemon()
    } finally {
      for (const service of [server, secondServer]) {
        service.closeAllConnections()
        await new Promise(resolve => service.close(resolve))
      }
      team.close()
      secondTeam.close()
      await rm(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 100 })
    }
  })
  const cli = async (...args) => {
    const { stdout } = await execute(process.execPath, ['out/team-server/cli/main.js', ...args, '--output', 'json'], { env })
    return JSON.parse(stdout)
  }
  const appCli = async (...args) => {
    const { stdout } = await execute(process.execPath, ['out/team-server/cli/main.js', 'app', ...args], { env })
    return JSON.parse(stdout)
  }
  const authenticate = (action, ...args) => new Promise((resolve, reject) => {
    const child = execFile(process.execPath, ['out/team-server/cli/main.js', 'auth', action, ...args, '--password-stdin'], { env },
      (error, stdout) => error ? reject(error) : resolve(JSON.parse(stdout)))
    child.stdin.end('test-fixture-passphrase\n')
  })
  const workspaceCommand = (peer, command) => peer.call('app.invoke', 'workspaceCommand', [command])
  async function waitForDaemonOnline(peer) {
    for (let attempt = 0; attempt < 90; attempt++) {
      const state = await peer.call('app.invoke', 'machineDaemonStatus', [])
      if (state.status === 'online') return state
      await delay(100)
    }
    assert.fail('opening the desktop should bring the paired connection service online')
  }
  const fixtureFile = join(root, 'fixture.txt')
  const savedFile = join(root, 'downloaded.txt')
  await writeFile(fixtureFile, '附件跨进程 fixture', 'utf8')
  async function desktop(server, event) {
    const peer = await connectCore({ profile, executable: process.execPath, cliEntry: resolve('out/team-server/cli/main.js'), env, event,
      handle(method) {
        if (method === 'surface.openDialog') return { canceled: false, filePaths: [fixtureFile] }
        if (method === 'surface.saveDialog') return { canceled: false, filePath: savedFile }
        if (method === 'surface.resolveSystemProxy') return 'DIRECT'
        if (method === 'surface.cacheSize') return 0
        if (method === 'surface.restart') return
        throw new Error(`Unexpected surface request: ${method}`)
      } })
    connections.add(peer)
    const opening = await peer.call('attach', { mode: 'application', server, graphical: { notifications: false } })
    return { peer, snapshot: opening.snapshot }
  }

  const statuses = await Promise.all(Array.from({ length: 4 }, () => cli('core', 'status')))
  assert.equal(new Set(statuses.map(item => item.pid)).size, 1)
  assert.equal(statuses[0].organization, undefined)
  assert.equal(statuses[0].server, address)
  await assert.rejects(cli('task', 'list'), /请先登录/)
  const owner = await authenticate('register', '--server', address, '--email', 'owner@example.test', '--name', 'Personal')
  const loggedIn = await appCli('call', 'snapshot')
  assert.equal(loggedIn.account.current.instanceOwner, true)
  const org = loggedIn.workspace.organizationId
  const space = loggedIn.workspace.spaces[0].id
  assert.equal(loggedIn.workspace.organizations[0].role, 'owner')
  assert.ok(owner)
  assert.notEqual(statuses[0].pid, process.pid)
  const commands = await appCli('commands', 'document')
  assert.ok(commands.includes('workspace.document.create'))
  assert.ok((await appCli('help', 'workspace.document.create')).parameters.some(parameter => parameter.name === 'title' && !parameter.optional))
  assert.equal((await appCli('call', 'snapshot')).workspace.organizationId, org)
  await assert.rejects(execute(process.execPath, ['out/team-server/cli/main.js', 'app', 'call', 'snapshot'], {
    env: { ...env, CREWMESH_TOKEN: 'run_fixture' },
  }), /Agent task permission cannot access the application session/)
  const writtenDocument = await appCli('call', 'workspace.document.create', '--args', JSON.stringify({
    title: 'Created in the terminal', format: 'markdown', content: '# CLI document fixture',
  }))

  const first = await cli('task', 'create', '--title', 'Created before the desktop opened', '--request-id', 'first-local-task')
  const replay = await cli('task', 'create', '--title', 'Created before the desktop opened', '--request-id', 'first-local-task')
  assert.equal(replay.task.id, first.task.id)
  assert.equal(replay.replayed, true)

  await assert.rejects(cli('chat', 'send', '--prompt', 'Requires a target'), /配对|机器/)
  let push
  const { peer, snapshot } = await desktop(undefined, (event, value) => { if (event === 'snapshot') push = value })
  assert.equal(snapshot.localCore.version, statuses[0].version)
  assert.equal(snapshot.workspace.organizationId, org)
  assert.equal(snapshot.workspace.supportsMachineRegistration, true)
  assert.equal(snapshot.account.current.name, 'Personal')
  let firstMachineId
  if (process.platform === 'win32') {
    let registered
    for (let attempt = 0; attempt < 90 && !registered; attempt++) {
      registered = (await peer.call('app.invoke', 'snapshot', [])).workspace.machines?.[0]
      if (!registered) await delay(100)
    }
    assert.ok(registered, 'desktop should register this computer on its first backend')
    assert.equal(registered.visibility, 'private')
    assert.equal(registered.allowedOrganizationId, null)
    const state = await waitForDaemonOnline(peer)
    firstMachineId = registered.id
    assert.equal(state.machineId, firstMachineId)
    assert.equal(state.settings.startup, 'application')
    assert.equal(state.runnerEnabled, false)
    assert.equal('token' in state, false)
  }
  const firstMeasurement = await peer.call('app.invoke', 'localStorageInfo', [])
  await mkdir(join(profile, 'skills'), { recursive: true })
  await writeFile(join(profile, 'skills', 'storage-measurement-fixture'), Buffer.alloc(128))
  assert.deepEqual(await peer.call('app.invoke', 'localStorageInfo', [true]), firstMeasurement)
  const recalculated = await peer.call('app.invoke', 'localStorageInfo', [])
  assert.equal(recalculated.categories.skills, firstMeasurement.categories.skills + 128)
  assert.deepEqual(await peer.call('app.invoke', 'localStorageInfo', [true]), recalculated)
  assert.ok(snapshot.workspace.project.tasks.some(task => task.id === first.task.id))
  assert.equal((await workspaceCommand(peer, { type: 'document.open', id: writtenDocument.id })).document.content, '# CLI document fixture')
  assert.equal((await appCli('call', 'chooseTextAttachments', '--paths', JSON.stringify([fixtureFile])))[0].content, '附件跨进程 fixture')
  assert.deepEqual(await appCli('call', 'setNetworkProxySettings', '--args', JSON.stringify([{ mode: 'direct' }])), { mode: 'direct' })
  assert.deepEqual(await peer.call('app.invoke', 'networkProxySettings', []), { mode: 'direct' })
  if (process.platform === 'win32') {
    const { default: electron } = await import('electron')
    const program = `
      import { resolve } from 'node:path'
      import { connectCore } from './out/team-server/core/client.js'
      const peer = await connectCore({ profile: process.env.CREWMESH_PROFILE_DIR,
        executable: process.env.CREWMESH_TEST_NODE, entry: resolve('out/core/index.js') })
      try {
        await peer.call('attach', { mode: 'application' })
        console.log(JSON.stringify({
          ...await peer.call('cli.status'),
          organizationId: (await peer.call('app.invoke', 'snapshot', [])).workspace.organizationId,
        }))
      } finally { peer.close() }
    `
    const { stdout } = await execute(electron, ['--input-type=module', '-e', program], {
      env: { ...env, ELECTRON_RUN_AS_NODE: '1', CREWMESH_TEST_NODE: process.execPath },
    })
    assert.equal(JSON.parse(stdout).pid, (await cli('core', 'status')).pid)
    assert.equal(JSON.parse(stdout).organizationId, org)
  }
  const other = await cli('task', 'create', '--title', 'Created while the desktop was open')
  for (let attempt = 0; attempt < 20 && !push?.workspace.project.tasks.some(task => task.id === other.task.id); attempt++) await delay(50)
  assert.ok(push?.workspace.project.tasks.some(task => task.id === other.task.id))

  const created = await workspaceCommand(peer, { type: 'task.create', spaceId: space,
    input: { title: 'Created through the desktop connection', description: '' } })
  const picked = await peer.call('app.invoke', 'chooseTaskAttachments', [{ kind: 'task', taskId: created.id }, 1])
  assert.equal(picked.errors.length, 0)
  assert.equal(await peer.call('app.invoke', 'downloadTaskAttachment', [created.id, picked.attachments[0].id]), true)
  assert.deepEqual(await readFile(savedFile), await readFile(fixtureFile))
  const taskContext = await peer.call('assistant.context')
  const payload = Uint8Array.of(0, 7, 127, 200, 255)
  const file = await peer.call('assistant.inContext', taskContext, 'uploadTaskAttachment',
    { kind: 'task', taskId: created.id }, 'fixture.bin', payload)
  await peer.call('assistant.refreshWorkspace')
  const content = await peer.call('assistant.inContext', taskContext, 'downloadTaskAttachment', created.id, file.id)
  assert.deepEqual([...content], [...payload])
  const localTaskIds = [first.task.id, other.task.id, created.id]
  assert.deepEqual((await cli('task', 'list')).tasks.map(task => task.id), localTaskIds)
  peer.close()

  const remote = await desktop(secondAddress)
  assert.equal(remote.snapshot.account.mode, 'server')
  assert.equal(remote.snapshot.account.current, null)
  await appCli('call', 'account.register', '--workspace', secondAddress, '--args', JSON.stringify({
    type: 'register', name: 'Team fixture', email: 'local-core-test@example.test', password: 'test-fixture-passphrase',
  }))
  const remoteSnapshot = await remote.peer.call('app.invoke', 'snapshot', [])
  assert.equal(remoteSnapshot.account.current.name, 'Team fixture')
  assert.equal(remoteSnapshot.workspace.localMachineAccess, undefined)
  await assert.rejects(workspaceCommand(remote.peer, { type: 'machine.updateLocalAccess', visibility: 'private' }), /资源不存在或你没有访问权限/)
  if (process.platform === 'win32') {
    assert.deepEqual(remoteSnapshot.workspace.machines, [])
    const daemon = await remote.peer.call('app.invoke', 'machineDaemonStatus', [])
    assert.equal(daemon.machineId, firstMachineId)
  }
  assert.equal((await cli('core', 'status')).organization, 'Personal的组织')
  assert.deepEqual((await cli('task', 'list')).tasks.map(task => task.id), localTaskIds)
  remote.peer.close()

  await cli('auth', 'logout', '--server', address)
  assert.equal((await cli('core', 'status')).account, undefined)
  await authenticate('login', '--server', address, '--email', 'owner@example.test')
  if (process.platform === 'win32') assert.equal((await stopDaemon()).status, 'stopped')
  const reopened = await desktop()
  if (process.platform === 'win32') assert.equal((await waitForDaemonOnline(reopened.peer)).machineId, firstMachineId)
  assert.equal(reopened.snapshot.localMachineId, snapshot.localMachineId)
  assert.deepEqual(reopened.snapshot.workspace.project.tasks.map(task => task.id), localTaskIds)

  const destination = join(root, 'relocation')
  await mkdir(destination)
  const context = await reopened.peer.call('assistant.context')
  const migration = await reopened.peer.call('storage.previewMove', destination, context)
  await reopened.peer.call('app.invoke', 'moveStorageLocation', [migration.token])
  assert.deepEqual((await cli('task', 'list')).tasks.map(task => task.id), localTaskIds)
  const relocated = await desktop()
  assert.equal((await relocated.peer.call('storage.location')).path, migration.destination)
  assert.equal(relocated.snapshot.localMachineId, snapshot.localMachineId)
})
