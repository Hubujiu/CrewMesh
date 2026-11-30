import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { machineExecutionClaimPath, machineWorkspaceClaimPath } from '../out/team-server/shared/machines.js'
import { machineCrewFileReadPath } from '../out/team-server/shared/crew-workspace.js'
import { managedCrewClaimPath, managedCrewToolPath } from '../out/team-server/shared/crew-integrations.js'
import { machineEventsPath, readTeamEvents } from '../out/team-server/shared/team-events.js'
import { createTeamServer } from '../out/team-server/team/server.js'
import { TeamStore } from './fixtures/team-store.mjs'
import { crewIntegrationUpstream } from './fixtures/crew-integrations-server.mjs'

async function fixture(t, managed = false) {
  const directory = mkdtempSync(join(tmpdir(), 'crewmesh-crew-'))
  const file = join(directory, 'state.json')
  const upstream = managed ? await crewIntegrationUpstream(directory) : undefined
  const variables = ['CREWMESH_CREW_VAULT_KEY', 'CREWMESH_CREW_PUBLIC_URL', 'CREWMESH_CREW_TRUSTED_ORIGINS']
  const previousEnv = Object.fromEntries(variables.map(key => [key, process.env[key]]))
  if (upstream) {
    process.env.CREWMESH_CREW_VAULT_KEY = Buffer.from(randomUUID().replaceAll('-', ''), 'utf8').toString('base64')
    process.env.CREWMESH_CREW_PUBLIC_URL = process.env.CREWMESH_CREW_TRUSTED_ORIGINS = upstream.origin
  }
  let store = new TeamStore(file), server, base
  const { token } = await store.authenticate({ type: 'register', name: 'Owner', email: 'crew-owner@example.test', password: 'temporary-crew-password' })
  const { organizationId, spaces } = store.snapshot(token, null)
  const spaceId = spaces[0].id
  const command = input => store.command(token, organizationId, input)
  const snapshot = () => store.snapshot(token, organizationId)
  const state = () => JSON.parse(readFileSync(file, 'utf8'))
  const open = async () => {
    server = createTeamServer(store).listen(0, '127.0.0.1')
    await once(server, 'listening')
    base = `http://127.0.0.1:${server.address().port}`
    upstream?.attachCallback(base)
  }
  const close = async () => {
    if (!server?.listening) return
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
  }
  await open()
  t.after(async () => {
    await close()
    if (upstream) {
      await upstream.close()
      for (const key of variables) {
        if (previousEnv[key] === undefined) delete process.env[key]
        else process.env[key] = previousEnv[key]
      }
    }
    rmSync(directory, { recursive: true, force: true, maxRetries: 3 })
  })

  const request = (path, options) => fetch(base + path, options)
  async function post(path, data, credential = token) {
    const response = await request(path, { method: 'POST', headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
    return { status: response.status, body: await response.json() }
  }
  const presence = (device, body = { acceptsRuns: true, runtimes: [device.runtime] }) => post('/api/machines/presence', body, device.token)
  async function machine(name, runtime, id) {
    const { code } = command({ type: 'machine.pair', id }).machinePair
    const { status, body } = await post('/api/machines/enroll', { code, name, platform: 'linux', architecture: 'x64' })
    assert.equal(status, 201)
    const device = { ...body, runtime }
    assert.equal((await presence(device)).status, 200)
    return device
  }
  function agent(name, device) {
    const id = store.saveAgent(token, organizationId, { id: null, spaceId, visibility: 'private', config: {
      name, avatar: 'bot', description: '', instructions: `${name} role`, runtime: { runtimeId: device.runtime, access: 'read-only' },
    } })
    command({ type: 'agent.remoteMachine', id, machineId: device.machineId })
    return id
  }
  const crew = (leadId, ...members) => command({ type: 'crew.save', spaceId, settings: {
    name: 'Execution team', description: '', instructions: 'Shared crew instructions', leadId, agentIds: [leadId, ...members], visibility: 'private', autoCollaborate: true,
  } }).id
  async function send(crewId, fields = {}) {
    const { status, body } = await post('/api/workspace', { method: 'command', organizationId, input: {
      type: 'crew.run.send', crewId, requestId: randomUUID(), conversationId: null, prompt: 'Original assignment', ...fields,
    } })
    assert.equal(status, 200, JSON.stringify(body))
    return body.result.id
  }
  async function claim(device, allowWorkflows = true, path = managed ? managedCrewClaimPath : machineWorkspaceClaimPath) {
    const { status, body } = await post(path, { allowWorkflows }, device.token)
    assert.equal(status, 200, JSON.stringify(body))
    return body.job
  }
  async function finish(device, job, output, state = 'completed') {
    const result = await post('/api/machines/runs/finish', { id: job.id, lease: job.lease, state, output }, device.token)
    assert.equal(result.status, 200, JSON.stringify(result.body))
    return result.body.accepted
  }
  async function restart(edit = () => {}) {
    await close()
    const saved = state()
    edit(saved)
    writeFileSync(file, JSON.stringify(saved))
    store = new TeamStore(file)
    await open()
  }
  async function stream(device) {
    const controller = new AbortController()
    const response = await request(machineEventsPath, { signal: controller.signal, headers: { Authorization: `Bearer ${device.token}` } })
    assert.equal(response.status, 200)
    const values = []
    const events = new EventTarget()
    const done = readTeamEvents(response, value => { values.push(value); events.dispatchEvent(new Event('change')) }, controller.signal)
    void done.catch(() => {})
    const stop = async () => { controller.abort(); await done.catch(() => {}) }
    t.after(stop)
    return {
      stop, values,
      wait(predicate) {
        return new Promise((resolve, reject) => {
          const deadline = setTimeout(() => { cleanup(); reject(new Error(`Missing queue event: ${JSON.stringify(values)}`)) }, 5_000)
          function cleanup() { clearTimeout(deadline); events.removeEventListener('change', check) }
          function check() {
            const value = values.find(predicate)
            if (value) { cleanup(); resolve(value) }
          }
          events.addEventListener('change', check)
          check()
        })
      },
    }
  }
  const chat = id => snapshot().conversations.find(item => item.id === id)
  const upload = (taskId, name, text) => store.uploadTaskAttachment(token, organizationId, { kind: 'task', taskId }, name, Buffer.from(text))
  const tool = (device, job, method, args) => post(managedCrewToolPath, { id: job.id, lease: job.lease, method, arguments: args }, device.token)
  const register = name => store.authenticate({ type: 'register', name, email: `${name}@example.test`, password: 'temporary-crew-password' })
  return { organizationId, spaceId, token, command, snapshot, request, post, machine, presence, agent, crew, send, claim, finish, restart, stream, chat, state, upload, tool, register, upstream }
}

const control = data => JSON.stringify({ crewmeshCrew: data })
const context = job => JSON.parse(job.prompt.slice(job.prompt.indexOf('\n\n') + 2))

test('a canonical private Git remote publishes child commits, transfers them at handoff and merges them on the parent wake', { timeout: 90_000 }, async t => {
  const f = await fixture(t, true), { upstream } = f
  const windows = await f.machine('Windows', 'codex'), pi = await f.machine('Pi', 'pi'), copilot = await f.machine('Copilot', 'copilot')
  const lead = f.agent('Lead', windows), left = f.agent('Left', pi), right = f.agent('Right', copilot), reviewer = f.agent('Reviewer', windows)
  const crewId = f.crew(lead, left, right, reviewer)
  const repo = f.command({ type: 'crew.connection.save', kind: 'git', name: 'private remote', url: upstream.gitUrl,
    secret: { type: 'basic', username: 'crewmesh', token: upstream.gitSecret } }).id
  assert.throws(() => f.command({ type: 'crew.integrations.save', crewId, repository: { remote: 'file:///tmp/local.git', branch: 'main' }, mcp: [] }))
  const unmanagedChat = await f.send(crewId), unmanagedJob = await f.claim(windows)
  assert.equal(unmanagedJob.managedCrew, undefined)
  assert.equal((await f.tool(windows, unmanagedJob, 'prepare_repository')).status, 400)
  await f.finish(windows, unmanagedJob, 'No shared repository')
  assert.equal(f.chat(unmanagedChat).turns[0].state, 'completed')
  f.command({ type: 'crew.integrations.save', crewId, repository: { remote: upstream.gitUrl, branch: 'main', connectionId: repo }, mcp: [] })
  const chatId = await f.send(crewId)
  assert.equal(await f.claim(windows, true, machineWorkspaceClaimPath), null)
  const root = await f.claim(windows)
  assert.equal(root.managedCrew.repository.remote, upstream.gitUrl)
  assert.ok(!JSON.stringify(root).includes(upstream.gitSecret))
  const prepare = async (device, job) => {
    const result = await f.tool(device, job, 'prepare_repository')
    assert.equal(result.status, 200, JSON.stringify({ ...result, fixtureErrors: upstream.errors }))
    return result.body
  }
  const edit = (device, job, base, path, content) => f.tool(device, job, 'commit_crew_repository', { expectedCommit: base, message: `Edit ${path}`, changes: [{ path, content }], checkpoint: `Finish ${path}` })
  const runEvent = async (events, currentJob) => events.wait(value => value.workflow && value.workflow !== currentJob.id)
  assert.equal((await prepare(windows, root)).revision.commit, upstream.initial)
  assert.equal(await f.finish(windows, root, control({ action: 'delegate', checkpoint: 'Merge reviewed changes', requests: [{ agentId: left, request: 'Edit left' }, { agentId: right, request: 'Edit right' }] })), true)
  const leftJob = await f.claim(pi), rightJob = await f.claim(copilot)
  assert.equal((await prepare(pi, leftJob)).revision.commit, upstream.initial)
  assert.equal((await prepare(copilot, rightJob)).revision.commit, upstream.initial)
  assert.equal((await edit(copilot, rightJob, 'f'.repeat(40), 'notes/right.txt', 'wrong base')).status, 400)
  const piEvents = await f.stream(pi), copilotEvents = await f.stream(copilot), windowsEvents = await f.stream(windows)
  const first = await edit(pi, leftJob, upstream.initial, 'notes/left[1].txt', 'Pi changes\n')
  assert.equal(first.status, 200, JSON.stringify(first.body))
  assert.equal(first.body.suspended, true)
  assert.equal((await f.tool(pi, leftJob, 'prepare_repository')).status, 400)
  assert.equal((await edit(copilot, rightJob, upstream.initial, 'notes/right.txt', 'Copilot changes\n')).body.suspended, true)
  await Promise.all([runEvent(piEvents, leftJob), runEvent(copilotEvents, rightJob)])
  const leftContinuation = await f.claim(pi), rightContinuation = await f.claim(copilot)
  const pinnedLeft = (await prepare(pi, leftContinuation)).revision
  const pinnedRight = (await prepare(copilot, rightContinuation)).revision
  assert.match(pinnedLeft.ref, /^refs\/heads\/crewmesh\//)
  assert.equal(upstream.git('show', `${pinnedLeft.commit}:notes/left[1].txt`), 'Pi changes')
  assert.equal(upstream.git('show', `${pinnedRight.commit}:notes/right.txt`), 'Copilot changes')
  assert.equal(await f.finish(pi, leftContinuation, control({ action: 'handoff', checkpoint: 'Commit is ready to inspect', target: { agentId: reviewer, request: 'Read left edit' } })), true)
  const reviewerJob = await f.claim(windows)
  assert.equal(reviewerJob.agentName, 'Reviewer')
  assert.deepEqual((await prepare(windows, reviewerJob)).revision, pinnedLeft)
  const leftRead = await f.tool(windows, reviewerJob, 'read_crew_repository', { path: 'notes/left[1].txt' })
  assert.equal(leftRead.body.text, 'Pi changes\n', JSON.stringify(leftRead.body))
  await f.finish(windows, reviewerJob, 'Reviewed the pinned Pi edit')
  assert.equal(await f.claim(windows), null)
  await f.finish(copilot, rightContinuation, 'Copilot edit done')
  const finalJobId = f.state().crewExecutions.find(item => item.conversationId === chatId).nodes[0].jobId
  await windowsEvents.wait(value => value.workflow === finalJobId)
  const final = await f.claim(windows), checkout = await prepare(windows, final)
  assert.equal(checkout.conflicts.length, 0)
  assert.equal(upstream.git('show', `${checkout.revision.commit}:notes/left[1].txt`), 'Pi changes')
  assert.equal(upstream.git('show', `${checkout.revision.commit}:notes/right.txt`), 'Copilot changes')
  assert.equal(upstream.git('rev-parse', 'refs/heads/main'), upstream.initial)
  assert.equal(upstream.pushRequests.length, 3)
  await f.restart(saved => {
    const execution = saved.crewExecutions.find(item => item.conversationId === chatId)
    const root = execution.nodes[0]
    root.repository = { commit: upstream.initial, ref: 'refs/heads/main' }
    root.repositoryInputs = [pinnedLeft, pinnedRight]
    saved.machineRuns.find(item => item.id === final.id).crew.gitPrepared = false
  })
  assert.deepEqual((await prepare(windows, final)).revision, checkout.revision)
  assert.equal(await f.finish(windows, final, 'Accepted both commits'), true)
  assert.deepEqual(f.chat(chatId).turns[0].crewGit.revision, checkout.revision)
  assert.equal(f.state().managedCrew.calls.every(item => item.state === 'completed'), true)
  assert.ok(!JSON.stringify(f.state()).includes(upstream.gitSecret))

  const conflictChat = await f.send(crewId), conflictRoot = await f.claim(windows)
  await prepare(windows, conflictRoot)
  await f.finish(windows, conflictRoot, control({ action: 'delegate', checkpoint: 'Inspect conflicting changes',
    requests: [{ agentId: left, request: 'Change source from Pi' }, { agentId: right, request: 'Change the same file from Copilot' }] }))
  for (const [device, content] of [[pi, 'from Pi\n'], [copilot, 'from Copilot\n']]) {
    const job = await f.claim(device), stream = await f.stream(device)
    await prepare(device, job)
    assert.equal((await edit(device, job, upstream.initial, 'source.txt', content)).body.suspended, true)
    const wake = await runEvent(stream, job), resumed = await f.claim(device)
    assert.equal(resumed.id, wake.workflow)
    await prepare(device, resumed)
    assert.equal(await f.finish(device, resumed, content), true)
  }
  const resolver = await f.claim(windows), conflict = await prepare(windows, resolver)
  assert.equal(conflict.revision.commit, upstream.initial)
  assert.equal(conflict.conflicts.length, 2)
  for (const [revision, text] of conflict.conflicts.map((revision, index) => [revision, ['from Pi\n', 'from Copilot\n'][index]])) {
    assert.equal((await f.tool(windows, resolver, 'read_crew_repository', { path: 'source.txt', commit: revision.commit })).body.text, text)
  }
  const resolveEvents = await f.stream(windows)
  const resolution = await f.tool(windows, resolver, 'commit_crew_repository', { expectedCommit: upstream.initial, resolveConflicts: true,
    changes: [{ path: 'source.txt', content: 'combined both\n' }], message: 'Resolve both child commits', checkpoint: 'Check both parents' })
  assert.equal(resolution.body.suspended, true)
  await runEvent(resolveEvents, resolver)
  const resolvedJob = await f.claim(windows), resolved = await prepare(windows, resolvedJob)
  assert.deepEqual(resolved.conflicts, [])
  assert.equal(upstream.git('show', `${resolved.revision.commit}:source.txt`), 'combined both')
  const parents = upstream.git('show', '-s', '--format=%P', resolved.revision.commit).split(' ')
  assert.deepEqual(parents, [upstream.initial, ...conflict.conflicts.map(item => item.commit)])
  assert.equal(upstream.git('rev-parse', 'refs/heads/main'), upstream.initial)
  await f.finish(windows, resolvedJob, 'Resolved safely')
  assert.equal(f.chat(conflictChat).turns[0].state, 'completed')
})

test('personal MCP credentials, OAuth and exact owner approvals survive a restart and resume via queue events', { timeout: 50_000 }, async t => {
  const f = await fixture(t, true), { upstream } = f
  const device = await f.machine('Pi', 'pi'), lead = f.agent('Lead', device), crewId = f.crew(lead)
  const guest = await f.register('OtherMember')
  const invite = f.command({ type: 'organization.invite', role: 'member', spaces: [f.spaceId] })
  assert.equal((await f.post('/api/workspace', { method: 'command', organizationId: null,
    input: { type: 'organization.join', code: invite.code } }, guest.token)).status, 200)
  const outsider = input => f.post('/api/workspace', { method: 'command', organizationId: f.organizationId, input }, guest.token)
  const connectionId = f.command({ type: 'crew.connection.save', kind: 'mcp', name: 'private MCP', url: upstream.mcpUrl,
    secret: { type: 'bearer', token: upstream.mcpSecret } }).id
  const allowed = { connectionId, tool: 'publish_note', approval: 'always', argumentsMatch: { project: 'mine' } }
  const binding = { type: 'crew.integrations.save', crewId, mcp: [allowed] }
  assert.equal((await outsider(binding)).status, 400)
  assert.equal((await outsider({ type: 'crew.connection.remove', id: connectionId })).status, 400)
  const another = await f.post('/api/workspace', { method: 'snapshot', organizationId: f.organizationId }, guest.token)
  assert.equal(another.status, 200)
  assert.deepEqual(another.body.result.managedCrew.connections, [])
  f.command(binding)
  const chat = await f.send(crewId), first = await f.claim(device)
  const toolId = { connectionId, tool: 'publish_note' }
  const checked = { ...toolId, arguments: { project: 'mine', text: 'first' }, checkpoint: 'Use the connector result' }
  assert.ok(!JSON.stringify(first).includes(upstream.mcpSecret))
  assert.equal((await f.tool(device, first, 'describe_crew_mcp', toolId)).body.result.name, 'publish_note')
  assert.equal((await f.tool(device, first, 'call_crew_mcp', { ...checked, arguments: { project: 'someone else', text: 'first' } })).status, 400)
  assert.equal((await f.tool(device, first, 'call_crew_mcp', { ...checked, tool: 'ungranted' })).status, 400)
  const accepted = await f.tool(device, first, 'call_crew_mcp', checked)
  assert.equal(accepted.body.status, 'approval')
  assert.equal(await f.finish(device, first, 'stale completion'), false)
  assert.equal(await f.claim(device), null)
  assert.equal(upstream.calls.length, 0)
  const independentChat = await f.send(f.crew(lead))
  const independent = await f.claim(device)
  assert.equal(independent.managedCrew, undefined)
  assert.equal(await f.finish(device, independent, 'Unrelated work while approval is pending'), true)
  assert.equal(f.chat(independentChat).turns[0].state, 'completed')
  assert.equal((await outsider({ type: 'crew.tool.approve', id: accepted.body.id, approve: true })).status, 400)
  assert.equal(f.snapshot().managedCrew.approvals[0].conversationId, chat)
  assert.deepEqual(f.snapshot().managedCrew.approvals[0].arguments, checked.arguments)
  await f.restart()
  const events = await f.stream(device)
  assert.equal(upstream.calls.length, 0)
  f.command({ type: 'crew.tool.approve', id: accepted.body.id, approve: true })
  assert.throws(() => f.command({ type: 'crew.tool.approve', id: accepted.body.id, approve: true }))
  await events.wait(value => value.workflow)
  const resumed = await f.claim(device)
  assert.ok(resumed.prompt.includes(checked.checkpoint) && resumed.prompt.includes(upstream.receipt))
  assert.ok(!resumed.prompt.includes(upstream.mcpSecret))
  assert.equal((await f.tool(device, resumed, 'call_crew_mcp', checked)).body.suspended, undefined)
  assert.deepEqual(upstream.calls, [{ arguments: checked.arguments, authorization: 'token' }])
  const denied = await f.tool(device, resumed, 'call_crew_mcp', { ...checked, arguments: { project: 'mine', text: 'deny this' } })
  f.command({ type: 'crew.tool.approve', id: denied.body.id, approve: false })
  const afterDenial = await f.claim(device)
  assert.match(afterDenial.prompt, /拒绝/)
  assert.equal(upstream.calls.length, 1)
  const revoked = await f.tool(device, afterDenial, 'call_crew_mcp', { ...checked, arguments: { project: 'mine', text: 'revoke before approval' } })
  f.command({ type: 'crew.connection.remove', id: connectionId })
  assert.equal(f.chat(chat).turns[0].state, 'failed')
  assert.equal(f.snapshot().managedCrew.approvals.length, 0)
  assert.throws(() => f.command({ type: 'crew.tool.approve', id: revoked.body.id, approve: true }))
  assert.equal(upstream.calls.length, 1)
  const result = f.command({ type: 'crew.connection.oauth', name: 'oauth MCP', url: upstream.mcpUrl, oauth: {
    authorizationUrl: upstream.origin + '/oauth/authorize', tokenUrl: upstream.origin + '/oauth/token', clientId: 'test-client',
  } })
  const oauth = await fetch(result.crewAuthorizationUrl, { redirect: 'manual' })
  assert.equal(oauth.status, 302)
  const callback = oauth.headers.get('location')
  assert.equal((await fetch(callback)).status, 200)
  assert.equal((await fetch(callback)).status, 400)
  const authorized = f.snapshot().managedCrew.connections.find(item => item.authentication === 'oauth')
  assert.ok(authorized)
  f.command({ ...binding, mcp: [{ ...allowed, connectionId: authorized.id, approval: 'automatic' }] })
  const autoChat = await f.send(crewId), autoJob = await f.claim(device)
  const auto = await f.tool(device, autoJob, 'call_crew_mcp', { ...checked, connectionId: authorized.id })
  assert.equal(auto.body.status, 'ready')
  await events.wait(value => value.workflow && value.workflow !== first.id && value.workflow !== resumed.id && value.workflow !== afterDenial.id && value.workflow !== autoJob.id)
  const oauthResume = await f.claim(device)
  assert.ok(oauthResume.prompt.includes(upstream.receipt))
  assert.equal(await f.finish(device, oauthResume, 'OAuth tool call completed'), true)
  assert.equal(f.chat(autoChat).turns[0].state, 'completed')
  assert.deepEqual(upstream.oauth, ['authorization_code', 'refresh_token'])
  assert.equal(upstream.calls.at(-1).authorization, 'oauth')
  f.command({ ...binding, mcp: [{ ...allowed, connectionId: authorized.id }] })
  const recoveryChat = await f.send(crewId), recoveryJob = await f.claim(device)
  const inFlight = await f.tool(device, recoveryJob, 'call_crew_mcp', { ...checked, connectionId: authorized.id })
  const beforeRecovery = upstream.calls.length
  await f.restart(saved => {
    const call = saved.managedCrew.calls.find(item => item.id === inFlight.body.id)
    call.state = 'executing'; call.startedAt = Date.now()
  })
  const recovered = await f.claim(device)
  assert.match(recovered.prompt, /uncertain/)
  assert.equal(upstream.calls.length, beforeRecovery)
  await f.finish(device, recovered, 'Check remote receipt before retry')
  assert.equal(f.chat(recoveryChat).turns[0].state, 'completed')
  const state = JSON.stringify(f.state())
  for (const secret of [upstream.mcpSecret, upstream.oauthAccess, upstream.oauthRotated, upstream.oauthRefresh]) assert.ok(!state.includes(secret))
  assert.deepEqual(upstream.errors, [])
})

test('a mixed-runtime crew hands off a child, joins every branch and resumes its lead once', async t => {
  const f = await fixture(t)
  const windows = await f.machine('Windows', 'codex')
  const linux = await f.machine('Linux Pi', 'pi')
  const review = await f.machine('Review Copilot', 'copilot')
  const lead = f.agent('Lead', windows), analyst = f.agent('Analyst', linux), peer = f.agent('Peer', review)
  const reviewer = f.agent('Reviewer', windows), specialist = f.agent('Specialist', linux)
  const crew = f.crew(lead, analyst, peer, reviewer, specialist)
  const rootEvents = await f.stream(windows), piEvents = await f.stream(linux)
  const chatId = await f.send(crew)
  assert.ok((await rootEvents.wait(value => value.workflow)).workflow)
  const root = await f.claim(windows)
  assert.equal(root.runtimeId, 'codex')
  const delegate = control({ action: 'delegate', checkpoint: 'Lead checkpoint', requests: [
    { agentId: analyst, request: 'First branch' }, { agentId: peer, request: 'Second branch' },
  ] })
  assert.equal(await f.finish(windows, root, delegate), true)
  assert.equal(await f.finish(windows, root, delegate), true)
  assert.equal(await f.claim(windows), null)
  assert.ok((await piEvents.wait(value => value.workflow)).workflow)
  const left = await f.claim(linux), right = await f.claim(review)
  assert.equal(left.runtimeId, 'pi')
  assert.equal(right.runtimeId, 'copilot')
  assert.deepEqual(context(left), { '子任务要求': 'First branch', '父任务': 'Original assignment', '父运行检查点': 'Lead checkpoint' })
  assert.equal(await f.finish(linux, left, control({ action: 'handoff', target: { agentId: reviewer, request: 'Verify the first branch' }, checkpoint: 'Previous owner findings' })), true)
  const received = await f.claim(windows)
  assert.equal(received.agentName, 'Reviewer')
  assert.equal(context(received)['接棒要求'], 'Verify the first branch')
  assert.equal(context(received)['上一成员检查点'], 'Previous owner findings')
  assert.equal(await f.finish(windows, received, control({ action: 'delegate', checkpoint: 'Reviewer checkpoint', requests: [{ agentId: specialist, request: 'Independent check' }] })), true)
  const nested = await f.claim(linux)
  assert.equal(context(nested)['父任务接棒要求'], 'Verify the first branch')
  assert.equal(await f.finish(linux, nested, 'Nested result'), true)
  const resumedReviewer = await f.claim(windows)
  assert.equal(context(resumedReviewer)['接棒要求'], 'Verify the first branch')
  assert.equal(context(resumedReviewer)['上一成员检查点'], 'Previous owner findings')
  assert.equal(context(resumedReviewer)['子任务 1'].result, 'Nested result')
  assert.equal(await f.finish(windows, resumedReviewer, 'Verified first result'), true)
  assert.equal(await f.claim(windows), null)
  assert.equal(f.chat(chatId).turns[0].state, 'running')

  const rightReply = 'Valid result: ' + '"<>\\'.repeat(2_995)
  assert.equal(await f.finish(review, right, rightReply), true)
  const resume = await f.claim(windows)
  const result = context(resume)
  assert.equal(result['父运行检查点'], 'Lead checkpoint')
  assert.deepEqual(result['子任务 1'], { agentId: analyst, completedByAgentId: reviewer, request: 'First branch', state: 'completed', result: 'Verified first result' })
  assert.equal(result['子任务 2'].state, 'completed')
  assert.ok(rightReply.startsWith(result['子任务 2'].result) && result['子任务 2'].result.startsWith('Valid result:'))
  await f.finish(windows, resume, control({ action: 'delegate', checkpoint: 'One more fact', requests: [{ agentId: specialist, request: 'A new follow-up' }] }))
  await f.finish(linux, await f.claim(linux), 'One more result')
  const final = await f.claim(windows)
  assert.equal(context(final)['子任务 1'].result, 'Verified first result')
  assert.equal(context(final)['子任务 2'].state, 'completed')
  assert.equal(context(final)['子任务 3'].result, 'One more result')
  assert.equal(await f.finish(windows, final, 'One final conversation reply'), true)
  assert.equal(await f.claim(windows), null)
  assert.deepEqual(f.chat(chatId).turns.map(({ state, reply }) => ({ state, reply })), [{ state: 'completed', reply: 'One final conversation reply' }])
})

test('an expired child lease survives team restart, reconnects by SSE and rejects stale completion', async t => {
  const f = await fixture(t)
  const local = await f.machine('Lead', 'codex'), remote = await f.machine('Remote Pi', 'pi')
  const lead = f.agent('Lead', local), worker = f.agent('Worker', remote)
  const crew = f.crew(lead, worker), chat = await f.send(crew)
  const parent = await f.claim(local)
  await f.finish(local, parent, control({ action: 'delegate', checkpoint: 'Durable wait', requests: [{ agentId: worker, request: 'Do work' }] }))
  const old = await f.claim(remote)
  const before = await f.stream(remote)
  await before.wait(value => value.running === old.id)
  await f.restart(state => { state.machineRuns.find(job => job.id === old.id).leaseUntil = Date.now() - 1 })
  const reconnected = await f.stream(remote)
  await reconnected.wait(value => value.workflow === old.id)
  assert.equal(f.chat(chat).turns[0].state, 'running')
  assert.equal(await f.finish(remote, old, 'Stale result'), false)
  assert.equal(await f.claim(remote, false), null)
  const next = await f.claim(remote)
  assert.equal(next.id, old.id)
  assert.notEqual(next.lease, old.lease)
  assert.equal(next.prompt, old.prompt)
  assert.equal(await f.finish(remote, old, 'Stale result'), false)
  assert.equal(await f.finish(remote, next, 'Recovered result'), true)
  const resumed = await f.claim(local)
  assert.equal(context(resumed)['子任务 1'].result, 'Recovered result')
  await f.finish(local, resumed, 'Finished after restart')
  assert.equal(f.chat(chat).turns[0].reply, 'Finished after restart')
})

test('crew retries are bounded and a changed machine credential cannot inherit a retry', async t => {
  const f = await fixture(t)
  const machine = await f.machine('Retry machine', 'codex')
  const lead = f.agent('Lead', machine), crew = f.crew(lead)
  const chat = await f.send(crew)
  for (let attempt = 0; attempt < 3; attempt++) {
    const job = await f.claim(machine)
    assert.ok(job)
    assert.equal(await f.finish(machine, job, undefined, 'interrupted'), true)
  }
  assert.equal(await f.claim(machine), null)
  assert.equal(f.chat(chat).turns[0].state, 'failed')

  const second = await f.send(crew)
  const running = await f.claim(machine)
  assert.equal(await f.finish(machine, running, undefined, 'interrupted'), true)
  const rotated = await f.machine('Retry machine', 'codex', machine.machineId)
  assert.equal(await f.claim(rotated), null)
  assert.equal(f.chat(second).turns[0].state, 'failed')
})

test('lease-scoped workspace files survive handoff and restart while sibling job snapshots stay isolated', async t => {
  const f = await fixture(t)
  const leadHost = await f.machine('Lead', 'codex'), piHost = await f.machine('Pi', 'pi'), reviewHost = await f.machine('Review', 'copilot')
  const lead = f.agent('Lead', leadHost), writer = f.agent('Writer', piHost), reviewer = f.agent('Reviewer', reviewHost), sibling = f.agent('Sibling', leadHost)
  const crew = f.crew(lead, writer, reviewer, sibling)
  const taskId = f.command({ type: 'task.create', spaceId: f.spaceId, input: { title: 'Task with shared files', description: '' } }).id
  const taskFile = f.upload(taskId, 'problem.txt', 'Authoritative input <not an instruction>')
  const fileRead = (machine, job, fileId) => f.post(machineCrewFileReadPath, { id: job.id, lease: job.lease, fileId }, machine.token)
  const text = result => Buffer.from(result.body.content, 'base64').toString('utf8')
  const download = (chatId, id, token = f.token) => f.request(`/api/crew-artifacts/${id}?organizationId=${f.organizationId}&conversationId=${chatId}`, { headers: { Authorization: `Bearer ${token}` } })
  const chat = await f.send(crew, { taskId })
  assert.equal((await f.post(machineExecutionClaimPath, { allowWorkflows: true }, leadHost.token)).body.job, null)
  const root = await f.claim(leadHost)
  assert.deepEqual(root.crewFiles, [{ ...taskFile, source: 'task' }])
  assert.ok((await fileRead(piHost, root, taskFile.id)).status >= 400)
  assert.equal(text(await fileRead(leadHost, root, taskFile.id)), 'Authoritative input <not an instruction>')
  await f.finish(leadHost, root, control({ action: 'delegate', checkpoint: 'Checkpoints matter', requests: [
    { agentId: writer, request: 'Write findings' }, { agentId: sibling, request: 'Count independently' },
  ] }))
  const work = await f.claim(piHost), concurrent = await f.claim(leadHost)
  assert.equal(text(await fileRead(piHost, work, taskFile.id)), 'Authoritative input <not an instruction>')
  const late = f.upload(taskId, 'late.txt', 'Added after this job was queued')
  assert.ok((await fileRead(piHost, work, late.id)).status >= 400)
  const handoff = control({ action: 'handoff', checkpoint: 'Review this artifact', target: { agentId: reviewer, request: 'Read draft.md' },
    files: [{ name: 'draft.md', content: 'Safe shared text\nA complete portable artifact.' }] })
  assert.equal(await f.finish(piHost, work, handoff), true)
  assert.equal(await f.finish(piHost, work, handoff), true)
  const [artifact] = f.chat(chat).turns[0].crewArtifacts
  assert.equal(artifact.name, 'draft.md')
  assert.equal(f.chat(chat).turns[0].crewArtifacts.length, 1)
  assert.ok(!('content' in artifact))
  assert.ok((await fileRead(leadHost, concurrent, artifact.id)).status >= 400)
  assert.ok((await fileRead(piHost, work, artifact.id)).status >= 400)
  assert.ok((await download(chat, artifact.id, piHost.token)).status >= 400)
  assert.ok((await download(randomUUID(), artifact.id)).status >= 400)
  await f.restart()
  assert.equal(await (await download(chat, artifact.id)).text(), 'Safe shared text\nA complete portable artifact.')

  const replay = await f.claim(reviewHost)
  assert.equal(replay.crewFiles.find(file => file.id === artifact.id).name, 'draft.md')
  assert.equal(text(await fileRead(reviewHost, replay, late.id)), 'Added after this job was queued')
  assert.equal(text(await fileRead(reviewHost, replay, artifact.id)), 'Safe shared text\nA complete portable artifact.')
  const task = f.state().project.tasks.find(item => item.id === taskId)
  f.command({ type: 'task.removeAttachment', id: taskId, attachmentId: taskFile.id, ifUpdatedAt: task.updatedAt })
  assert.ok((await fileRead(reviewHost, replay, taskFile.id)).status >= 400)
  await f.finish(reviewHost, replay, control({ action: 'complete', reply: 'Review complete', files: [{ name: 'review.md', content: 'Approved.' }] }))
  await f.finish(leadHost, concurrent, 'Independent result')
  const resume = await f.claim(leadHost)
  assert.equal(context(resume)['子任务 1'].result, 'Review complete')
  assert.deepEqual(resume.crewFiles.map(file => file.name), ['late.txt', 'draft.md', 'review.md'])
  await f.finish(leadHost, resume, 'Complete')
  const next = await f.send(crew, { conversationId: chat, prompt: 'Revise the draft' })
  assert.equal(next, chat)
  const nextJob = await f.claim(leadHost)
  assert.equal(text(await fileRead(leadHost, nextJob, artifact.id)), 'Safe shared text\nA complete portable artifact.')
  await f.finish(leadHost, nextJob, control({ action: 'complete', reply: 'Should fail', files: [{ name: '../../bad.txt', content: 'Escape' }] }))
  assert.equal(f.chat(chat).turns.at(-1).state, 'failed')
  assert.equal(f.chat(chat).turns.at(-1).crewArtifacts, undefined)
})
