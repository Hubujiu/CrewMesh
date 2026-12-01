import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { arch, hostname, platform } from 'node:os'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import spawn from 'cross-spawn'
import { readMachineWorkflowPolicy } from '../core/machine-workflow-storage.js'
import { machineDataDirectory } from '../core/machine-proxy-storage.js'
import { MachineDirectoryBusy, withMachineDirectoryLock } from '../shared/machine-lock.js'
import { machineSkillClaimPath, machineSkillReadPath } from '../shared/space-skills.js'
import { maxAgentSkills } from '../shared/assistant.js'
import { daemonIsRunning, inheritMachineVariable } from '../shared/machine-daemon.js'
import type { MachineDaemonProcessStatus } from '../shared/machine-daemon.js'
import { isNewerRelease, releaseVersionParts } from '../shared/release-version.js'
import { executeRun, MachineConversationError, machineConversationCatalogs, machineRuntimeCapabilities } from './runner.js'
import { preparePairedConversationJob } from './paired-workspace.js'
import { machineConversationTaskCliPath } from '../shared/cli-tasks.js'
import { publishPairedRunProgress } from './paired-run-progress.js'
import { pairedRunProgressPath } from '../shared/paired-run-progress.js'
import { crewWorkspaceMaxFiles, machineCrewFileReadPath, validCrewWorkspaceFile } from '../shared/crew-workspace.js'
import { managedCrewClaimPath, managedCrewToolPath } from '../shared/crew-integrations.js'
import type { CodexApprovalRequest, CodexApprovalSubmission, RuntimeId } from '../shared/assistant.js'
import type { MachineCredential, MachineRegistration, MachineRunJob, TeamMachine } from '../shared/machines.js'
import { machineExecutionClaimPath, machineRunLeaseMs, machineWorkspaceClaimPath } from '../shared/machines.js'
import { machineConfiguredConversationClaimPath, machineConversationApprovalPath, machineConversationAttachmentPath, machineConversationClaimPath, machineConversationPresencePath, maxConversationAttachmentBytes, validMachineApprovalAnswer, validPairedOptions } from '../shared/conversation-execution.js'
import type { PairedRuntimeCatalogs } from '../shared/conversation-execution.js'
import { validConversationAttachment } from '../runtime/conversation-run-files.js'
import { enrollMachine, interval, MachineConnectionError, MachineHttpError, MachineRevoked, post, readCode, streamMachineQueue } from './machine.js'
import type { MachineQueueEvent } from '../shared/team-events.js'
import { withLinuxPairing } from './linux-pairing.js'
import type { MachineCredentials } from './linux-pairing.js'
import { protectWindowsData } from '../shared/windows-credentials.js'

type State = MachineDaemonProcessStatus & { instance?: string; updatedAt?: number; upgradeProtocol?: 1; retiredForUpgrade?: string }
type Credentials = MachineCredentials & { accountId?: string }
type ForegroundRun = { signal: AbortSignal; allowWorkflows: boolean }
type Upgrade = {
  id: string
  instance: string
  machineId: string
  version: string
  mode: 'drain' | 'legacy-idle'
  expiresAt: number
  leaseUntil?: number
}
const dir = machineDataDirectory
const file = (name: string) => join(dir(), name)
const upgradeFile = 'upgrade.json'
const maxUpgradeWait = 17 * 60_000
const liveUpgradeLease = 8_000
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i
async function read<T>(name: string): Promise<T | undefined> { try { return JSON.parse(await readFile(file(name), 'utf8')) as T } catch { return undefined } }
async function atomicWrite(name: string, value: string): Promise<void> {
  await mkdir(dir(), { recursive: true })
  const temp = file(`${name}.${randomUUID()}.tmp`)
  try {
    await writeFile(temp, value, { mode: 0o600 })
    await rename(temp, file(name))
  } finally { await rm(temp, { force: true }).catch(() => undefined) }
}
async function save(name: string, value: unknown): Promise<void> { await atomicWrite(name, JSON.stringify(value)) }
async function bundledVersion(): Promise<string> {
  const { version } = JSON.parse(await readFile(new URL('../../../package.json', import.meta.url), 'utf8'))
  if (!releaseVersionParts(version)) throw new MachineConnectionError('Invalid bundled CLI version.')
  return version
}

async function upgradeRequest(state: State): Promise<Upgrade | undefined> {
  const request = await read<Upgrade>(upgradeFile)
  if (!request || !uuid.test(request.id) || request.instance !== state.instance || request.machineId !== state.machineId ||
      !releaseVersionParts(request.version) || !Number.isSafeInteger(request.expiresAt) ||
      (request.mode !== 'drain' && request.mode !== 'legacy-idle')) return
  return request
}

function activeUpgrade(request: Upgrade, now: number): boolean {
  return !!request && request.expiresAt > now && request.expiresAt - now <= maxUpgradeWait &&
    typeof request.leaseUntil === 'number' && request.leaseUntil > now && request.leaseUntil - now <= liveUpgradeLease
}
function startingUpgrade(request: Upgrade, now: number): boolean {
  return request.leaseUntil === undefined && request.expiresAt > now && request.expiresAt - now <= maxUpgradeWait &&
    request.expiresAt - now > maxUpgradeWait - 2_500
}
function childEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => inheritMachineVariable(key)))
}
function protect(value: string, decrypt = false): string {
  if (process.platform !== 'win32') throw new MachineConnectionError('Persistent machine pairing requires Windows.')
  try { return protectWindowsData(Buffer.from(value, 'base64'), decrypt).toString('base64') }
  catch { throw new MachineConnectionError('Unable to access the Windows credential store.') }
}
async function credentials(): Promise<Credentials | undefined> {
  let encrypted: string
  try { encrypted = await readFile(file('credential.bin'), 'utf8') } catch { return undefined }
  try { return JSON.parse(Buffer.from(protect(encrypted, true), 'base64').toString('utf8')) as Credentials }
  catch { throw new MachineConnectionError('Unable to access the Windows credential store.') }
}
async function log(message: string): Promise<void> {
  let old = ''
  try { old = await readFile(file('daemon.log'), 'utf8') } catch { /* first entry */ }
  await atomicWrite('daemon.log', (old + `${new Date().toISOString()} ${message}\n`).slice(-32768)).catch(() => undefined)
}
async function current(): Promise<State> {
  try { await readFile(file('credential.bin')) } catch { return { status: 'unpaired', logPath: file('daemon.log') } }
  const state = await read<State>('status.json')
  if (!state || (!daemonIsRunning(state.status) && state.status !== 'revoked')) {
    const upgrade = state && await upgradeRequest(state)
    return { status: 'stopped', logPath: file('daemon.log'), machineId: state?.machineId,
      ...(state?.lastError ? { lastError: state.lastError } : {}),
      ...(upgrade && state?.retiredForUpgrade === upgrade.id ? { upgradeVersion: upgrade.version } : {}) }
  }
  if (state.status !== 'revoked' && (!state.updatedAt || Date.now() - state.updatedAt > 15000)) return { status: 'stopped', logPath: file('daemon.log'), machineId: state?.machineId }
  const { status, machineId, startedAt, lastError } = state
  const upgrade = await upgradeRequest(state)
  return { status, machineId, startedAt, logPath: file('daemon.log'), ...(lastError ? { lastError } : {}),
    ...(releaseVersionParts(state.runningVersion) ? { runningVersion: state.runningVersion } : {}),
    ...(upgrade && (activeUpgrade(upgrade, Date.now()) || startingUpgrade(upgrade, Date.now())) ? { upgradeVersion: upgrade.version } : {}),
  }
}
async function locked<T>(action: string, operation: () => Promise<T>): Promise<T> {
  if (process.platform !== 'win32') throw new MachineConnectionError('Persistent machine pairing requires Windows.')
  const waitForLock = action === 'start' || action === 'upgrade' || action === 'register'
  try { return await withMachineDirectoryLock(dir(), waitForLock ? 2000 : 0, operation) }
  catch (error) {
    if (error instanceof MachineDirectoryBusy) throw new MachineConnectionError(error.message)
    throw error
  }
}

async function registrationKey(): Promise<string> {
  try {
    const protectedKey = await readFile(file('device-key.bin'), 'utf8')
    const key = Buffer.from(protect(protectedKey, true), 'base64').toString('utf8')
    if (!/^[A-Za-z0-9_-]{43}$/.test(key)) throw new MachineConnectionError('无法读取本机登记凭据。')
    return key
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error
    const key = randomBytes(32).toString('base64url')
    await atomicWrite('device-key.bin', protect(Buffer.from(key).toString('base64')))
    return key
  }
}

export async function registerLocalMachine(server: URL, accountId: string, machines: readonly TeamMachine[], explicit: boolean,
  register: (input: MachineRegistration) => Promise<MachineCredential>): Promise<boolean> {
  return locked('register', async () => {
    const status = await current()
    const saved = await credentials()
    const owned = saved && saved.server === server.href && machines.find(machine => machine.id === saved.machineId && machine.ownerId === accountId)
    const previous = saved && saved.server === server.href && (saved.accountId === accountId || !saved.accountId && owned) ? saved : undefined
    if (!explicit && (saved && !previous || status.status === 'revoked' || owned && owned.status === 'disconnected')) return false
    if (daemonIsRunning(status.status) && (!previous || owned && owned.status === 'disconnected')) {
      throw new MachineConnectionError('请先停止当前连接服务，再连接本机。')
    }
    if (previous?.accountId === accountId && owned && owned.status !== 'disconnected' && status.status !== 'revoked' && status.machineId === owned.id) return true
    const deviceKey = createHmac('sha256', await registrationKey()).update(JSON.stringify([server.origin, accountId])).digest('base64url')
    const result = await register({
      deviceKey, previousToken: previous?.token, reconnect: explicit,
      name: hostname(), platform: platform(), architecture: arch(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
    if (!result || typeof result.machineId !== 'string' || !uuid.test(result.machineId) ||
        typeof result.token !== 'string' || !/^mach_[A-Za-z0-9_-]{43}$/.test(result.token)) {
      throw new MachineConnectionError('团队服务返回了无效的本机凭据。')
    }
    const enrolled = { server: server.href, accountId, machineId: result.machineId, token: result.token, heartbeatMs: interval(result.heartbeatMs) }
    if (previous?.token !== enrolled.token) {
      await rm(file('runner.json'), { force: true })
      await rm(file(upgradeFile), { force: true })
    }
    await atomicWrite('credential.bin', protect(Buffer.from(JSON.stringify(enrolled)).toString('base64')))
    if (previous?.machineId !== enrolled.machineId || previous?.token !== enrolled.token || status.status === 'revoked' || !status.machineId) {
      await save('status.json', { status: 'stopped', machineId: enrolled.machineId })
    }
    return true
  })
}

export async function pair(server: URL, name: string | undefined, env: NodeJS.ProcessEnv): Promise<State> {
  if (process.platform !== 'win32') throw new MachineConnectionError('Persistent machine pairing requires Windows.')
  const code = await readCode(env)
  return locked('pair', () => pairLocked(server, name, env, code))
}
async function pairLocked(server: URL, name: string | undefined, env: NodeJS.ProcessEnv, code: string): Promise<State> {
  if (daemonIsRunning((await current()).status)) throw new MachineConnectionError('Stop the machine daemon before pairing again.')
  const enrolled = await enrollMachine(server, name, env, code, true)
  const encrypted = protect(Buffer.from(JSON.stringify({ server: server.href, ...enrolled })).toString('base64'))
  await rm(file('runner.json'), { force: true })
  await rm(file(upgradeFile), { force: true })
  await atomicWrite('credential.bin', encrypted)
  let lastError: string | undefined
  try { await post(server, '/api/machines/presence', { offline: true }, enrolled.token, true) }
  catch (error) {
    if (error instanceof MachineRevoked) { await save('status.json', { status: 'revoked', machineId: enrolled.machineId, lastError: error.message }); return current() }
    lastError = error instanceof MachineConnectionError ? error.message : 'Unable to report the paired machine offline.'; await log(lastError)
  }
  await save('status.json', { status: 'stopped', machineId: enrolled.machineId, ...(lastError ? { lastError } : {}) })
  return current()
}
export async function daemon(action: string): Promise<State | string> {
  if (action === 'logs') { try { return (await readFile(file('daemon.log'), 'utf8')).slice(-32768) } catch { return '' } }
  if (action === 'status') { const state = await current(); if (state.status === 'unpaired') return state; let cred: Credentials | undefined; try { cred = await credentials() } catch { /* Preserve the daemon's reported status. */ } return { ...state, runnerEnabled: cred ? await runnerEnabled(cred) : false } }
  if (!['start', 'stop', 'restart', 'upgrade'].includes(action)) throw new MachineConnectionError('Unknown daemon command.')
  return locked(action, () => action === 'upgrade' ? requestUpgrade() : daemonLocked(action))
}
async function daemonLocked(action: string, handoff = false): Promise<State> {
  let state = await current()
  if (action === 'start' && state.upgradeVersion && !handoff) return requestUpgrade()
  if (action !== 'start') await rm(file(upgradeFile), { force: true })
  if (action !== 'start' && daemonIsRunning(state.status)) {
    const active = await read<State>('status.json')
    await save('stop.json', { instance: active?.instance })
    for (let i = 0; i < 135; i++) { await delay(100); state = await current(); if (!daemonIsRunning(state.status)) break }
    if (daemonIsRunning(state.status)) throw new MachineConnectionError('Machine daemon did not stop in time.')
  }
  if (action === 'stop') return current()
  if (state.status === 'unpaired') throw new MachineConnectionError('Pair this machine first.')
  if (state.status === 'revoked') throw new MachineConnectionError('Machine connection was revoked; pair again.')
  if (daemonIsRunning(state.status)) return state
  const version = await bundledVersion()
  const instance = randomUUID(), startedAt = Date.now()
  await rm(file('stop.json'), { force: true })
  await save('status.json', { status: 'starting', machineId: state.machineId, instance, startedAt,
    runningVersion: version, upgradeProtocol: 1, updatedAt: Date.now() })
  try {
    await launchDetached('_worker', instance)
  } catch {
    const lastError = 'Unable to start the machine daemon.'
    await save('status.json', { status: 'stopped', machineId: state.machineId, lastError })
    await log(lastError)
    throw new MachineConnectionError(lastError)
  }
  return current()
}

async function launchDetached(command: '_worker' | '_upgrade', id: string): Promise<void> {
  const child = spawn(process.execPath, [process.argv[1], 'machine', 'daemon', command, id], {
    detached: true, stdio: 'ignore', windowsHide: true, env: childEnv(),
  })
  await new Promise<void>((ready, reject) => { child.once('spawn', ready); child.once('error', reject) })
  child.unref()
}

async function requestUpgrade(): Promise<State> {
  const state = await current()
  const active = await read<State>('status.json')
  if (!active?.instance || !uuid.test(active.instance) || !active.machineId) return state
  const prior = await upgradeRequest(active)
  const recovering = active.status === 'stopped' && !!prior && prior.id === active.retiredForUpgrade
  if (!daemonIsRunning(state.status) && !recovering) return state
  const version = await bundledVersion()
  if (active.runningVersion !== undefined && !isNewerRelease(version, active.runningVersion)) return state
  if (prior && (isNewerRelease(prior.version, version) || activeUpgrade(prior, Date.now()) || startingUpgrade(prior, Date.now()))) return state
  const cred = await credentials()
  if (!cred || cred.machineId !== active.machineId) return state
  const mode = active.upgradeProtocol === 1 || recovering ? 'drain' : 'legacy-idle'
  if (mode === 'legacy-idle' && await runnerEnabled(cred)) {
    throw new MachineConnectionError('This legacy daemon cannot drain runs. Restart it when its current tasks have finished.')
  }
  const id = prior?.id ?? randomUUID()
  await save(upgradeFile, { id, instance: active.instance, machineId: active.machineId, version, mode, expiresAt: Date.now() + maxUpgradeWait })
  try { await launchDetached('_upgrade', id) }
  catch {
    await rm(file(upgradeFile), { force: true })
    throw new MachineConnectionError('Unable to prepare the bundled daemon upgrade.')
  }
  return current()
}

export async function upgradeDaemon(id: string): Promise<void> {
  const version = await bundledVersion()
  let legacyStopSent = false
  try {
    while (await locked('upgrade', async () => {
      const active = await read<State>('status.json')
      const request = active && await upgradeRequest(active)
      if (!active || !request || request.id !== id || request.version !== version) return false
      if (request.expiresAt <= Date.now() || active.status === 'revoked') {
        await rm(file(upgradeFile), { force: true })
        return false
      }
      if (active.status === 'stopped') {
        if (active.retiredForUpgrade === id || (request.mode === 'legacy-idle' && legacyStopSent)) {
          await daemonLocked('start', true)
          await log(`Daemon switched to the bundled version ${version}.`)
        }
        await rm(file(upgradeFile), { force: true })
        return false
      }
      if (request.mode === 'legacy-idle' && !legacyStopSent) {
        const cred = await credentials()
        if (!cred || cred.machineId !== request.machineId || await runnerEnabled(cred)) {
          await rm(file(upgradeFile), { force: true })
          return false
        }
        await save('stop.json', { instance: request.instance })
        legacyStopSent = true
      }
      await save(upgradeFile, { ...request, leaseUntil: Date.now() + liveUpgradeLease })
      return true
    })) await delay(750)
  } catch {
    // The request lease expires if this helper exits. A waiting worker can accept jobs again.
    await log('Unable to switch to the bundled daemon version.')
  }
}
type RunnerSetting = { server: string; machineId: string; enabled: boolean }
async function runnerEnabled(cred: Credentials): Promise<boolean> {
  const setting = await read<RunnerSetting>('runner.json')
  return setting?.enabled === true && setting.server === cred.server && setting.machineId === cred.machineId
}
export async function runner(action: string): Promise<{ enabled: boolean }> {
  if (!['enable', 'disable', 'status'].includes(action)) throw new MachineConnectionError('Use machine runner enable|disable|status.')
  if (action === 'status') return runnerSetting(action)
  return locked('runner', () => runnerSetting(action))
}

async function runnerSetting(action: string): Promise<{ enabled: boolean }> {
  const cred = await credentials()
  if (!cred) throw new MachineConnectionError('Pair this machine first.')
  if (action === 'enable') {
    const state = await read<State>('status.json')
    const upgrade = state && await upgradeRequest(state)
    if (upgrade?.mode === 'legacy-idle' && (activeUpgrade(upgrade, Date.now()) || startingUpgrade(upgrade, Date.now()))) {
      throw new MachineConnectionError('Wait for the daemon upgrade before enabling remote runs.')
    }
  }
  if (action !== 'status') await save('runner.json', { server: cred.server, machineId: cred.machineId, enabled: action === 'enable' })
  return { enabled: await runnerEnabled(cred) }
}
function parseJob(value: unknown): MachineRunJob | null {
  if (value === null) return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new MachineConnectionError('Invalid run job.')
  const job = value as Record<string, unknown>
  const bounded = (v: unknown, max: number) => typeof v === 'string' && v.length > 0 && v.length <= max
  if (!bounded(job.id, 128) || !bounded(job.lease, 256) || !bounded(job.agentName, 256) || typeof job.instructions !== 'string' || job.instructions.length > 100_000 || !bounded(job.prompt, 100_000) || (job.modelId !== undefined && !bounded(job.modelId, 256)) || typeof job.workflow !== 'boolean') throw new MachineConnectionError('Invalid run job.')
  if (job.sharedSkillPackages !== undefined && (!Array.isArray(job.sharedSkillPackages) || job.sharedSkillPackages.length > maxAgentSkills ||
    job.sharedSkillPackages.some(item => !item || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(item.id) ||
      !Number.isSafeInteger(item.revision) || item.revision < 1))) throw new MachineConnectionError('Invalid run skill packages.')
  if (job.runtimeId !== undefined && job.runtimeId !== 'codex' && job.runtimeId !== 'copilot' && job.runtimeId !== 'pi') throw new MachineConnectionError('Invalid run runtime.')
  if (job.conversationOptions !== undefined && (job.workflow || job.conversationFiles === undefined || !job.runtimeId ||
    !validPairedOptions(job.conversationOptions, job.runtimeId))) throw new MachineConnectionError('Invalid conversation options.')
  if (job.conversationWorkspace !== undefined) {
    const scope = job.conversationWorkspace as MachineRunJob['conversationWorkspace']
    if (job.workflow || !job.conversationFiles || !scope || typeof scope !== 'object' || !bounded(scope.accountId, 128) ||
      !bounded(scope.organizationId, 128) || [scope.agentId, scope.parentAgentId, scope.assistantSpaceId].some(id => id !== undefined && !bounded(id, 128))) {
      throw new MachineConnectionError('Invalid conversation workspace scope.')
    }
  }
  if (job.taskCli !== undefined) {
    const scope = job.taskCli as MachineRunJob['taskCli']
    if (job.workflow || !job.conversationFiles || job.runtimeId === 'pi' ||
      !scope || !bounded(scope.organizationId, 80) || !bounded(scope.spaceId, 80)) throw new MachineConnectionError('Invalid task CLI scope.')
  }
  if (job.crew !== undefined && (job.crew !== true || !job.workflow)) throw new MachineConnectionError('Invalid crew run flag.')
  if (job.crewFiles !== undefined && (job.crew !== true || !Array.isArray(job.crewFiles) || job.crewFiles.length > crewWorkspaceMaxFiles ||
    !job.crewFiles.every(validCrewWorkspaceFile) || new Set(job.crewFiles.map(item => item.id)).size !== job.crewFiles.length)) {
    throw new MachineConnectionError('Invalid crew workspace files.')
  }
  if (job.conversationFiles !== undefined && (!Array.isArray(job.conversationFiles) || job.conversationFiles.length > 12 ||
    !job.conversationFiles.every(file => validConversationAttachment(file, maxConversationAttachmentBytes)) ||
    new Set(job.conversationFiles.map(item => item.id)).size !== job.conversationFiles.length ||
    job.conversationFiles.reduce((size, item) => size + item.size, 0) > 4 * maxConversationAttachmentBytes)) {
    throw new MachineConnectionError('Invalid conversation attachments.')
  }
  if (job.managedCrew !== undefined) {
    const managed = job.managedCrew as MachineRunJob['managedCrew']
    if (job.crew !== true || !managed || typeof managed !== 'object' || Array.isArray(managed) ||
        managed.repository !== undefined && (!managed.repository || !bounded(managed.repository.remote, 2048) || !bounded(managed.repository.branch, 128)) ||
        managed.mcp !== undefined && (!Array.isArray(managed.mcp) || managed.mcp.length > 24 || !managed.mcp.every(item => item &&
          /^[a-f0-9-]{36}$/.test(item.connectionId) && bounded(item.connection, 128) && bounded(item.tool, 128) && ['always', 'automatic'].includes(item.approval))) ||
        (!managed.repository && !managed.mcp?.length)) throw new MachineConnectionError('Invalid managed crew integrations.')
  }
  return job as unknown as MachineRunJob
}

function transientMachineError(error: unknown) {
  if (error instanceof MachineHttpError) return error.status === 429 || error.status >= 500
  return error instanceof MachineConnectionError && !(error instanceof MachineRevoked)
}
// Never fall back to the unfiltered endpoint: old jobs do not identify workflow origin.
export async function claimWithWorkflowPolicy(server: URL, token: string, policy: () => boolean | undefined = readMachineWorkflowPolicy,
  request: typeof post = post, supportsSkillPackages = false, supportsCrew = false, supportsCrewWorkspace = false, supportsManagedCrew = false, supportsConversations = false, supportsConversationOptions = false): Promise<MachineRunJob | null> {
  const allowed = policy() === true
  let result: Record<string, unknown>
  const claim = (path: string) => request(server, path, { allowWorkflows: allowed }, token, true)
  const previous = () => supportsCrewWorkspace ? claim(machineWorkspaceClaimPath).catch(error => {
      if (!(error instanceof MachineHttpError) || (error.status !== 404 && error.status !== 405)) throw error
      return claim(machineExecutionClaimPath)
    }) : supportsCrew ? claim(machineExecutionClaimPath) : supportsSkillPackages ? claim(machineSkillClaimPath).catch(error => {
      if (!(error instanceof MachineHttpError) || (error.status !== 404 && error.status !== 405)) throw error
      return claim('/api/machines/runs/claim-with-policy')
    }) : claim('/api/machines/runs/claim-with-policy')
  const managed = () => supportsManagedCrew ? claim(managedCrewClaimPath).catch(error => {
    if (!(error instanceof MachineHttpError) || (error.status !== 404 && error.status !== 405)) throw error
    return previous()
  }) : previous()
  const conversations = () => supportsConversations ? claim(machineConversationClaimPath).catch(error => {
      if (!(error instanceof MachineHttpError) || (error.status !== 404 && error.status !== 405)) throw error
      return managed()
    }) : managed()
  try {
    result = supportsConversationOptions ? await claim(machineConfiguredConversationClaimPath).catch(error => {
      if (!(error instanceof MachineHttpError) || (error.status !== 404 && error.status !== 405)) throw error
      return conversations()
    }) : await conversations()
  }
  catch (error) {
    if (error instanceof MachineHttpError && (error.status === 404 || error.status === 405)) throw new MachineConnectionError('团队服务版本过旧，无法安全领取机器任务；请升级团队服务。')
    throw error
  }
  const claimed = parseJob(result.job)
  if (claimed?.workflow && policy() !== true) {
    await request(server, '/api/machines/runs/defer', { id: claimed.id, lease: claimed.lease }, token, true)
    return null
  }
  return claimed
}

async function waitForApproval(send: (path: string, fields: object) => Promise<Record<string, unknown>>, request: CodexApprovalRequest, signal: AbortSignal) {
  while (!signal.aborted) {
    try {
      const { answer } = await send(machineConversationApprovalPath, { request })
      if (answer && typeof answer === 'object' && validMachineApprovalAnswer(request, answer as CodexApprovalSubmission)) {
        return answer as Pick<CodexApprovalSubmission, 'decision' | 'grantIds'>
      }
    } catch (error) {
      if (!transientMachineError(error)) break
    }
    await delay(1000, undefined, { signal }).catch(() => undefined)
  }
  return { decision: 'decline' as const, grantIds: undefined }
}

export async function worker(instance: string): Promise<void> {
  const state = await read<State>('status.json')
  if (state?.instance !== instance) return
  const runningVersion = await bundledVersion()
  if (state.runningVersion !== runningVersion) return
  let cred: Credentials | undefined
  try { cred = await credentials() } catch { /* Report a curated error below. */ }
  if (!cred) {
    const active = await read<State>('status.json')
    if (active?.instance === instance) {
      const lastError = 'Unable to access the Windows credential store.'
      await save('status.json', { status: 'stopped', machineId: active.machineId, startedAt: active.startedAt, lastError })
      await log(lastError)
    }
    return
  }
  await runWorker(instance, runningVersion, cred, state)
}

export async function connectRunner(server: URL, name: string | undefined, env: NodeJS.ProcessEnv, allowWorkflows: boolean, pairingMode?: 'save' | 'resume') {
  const controller = new AbortController()
  const stop = () => controller.abort()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    const instance = randomUUID(), version = await bundledVersion()
    const connect = (credentials: Credentials) => runWorker(instance, version, credentials, { status: 'starting', instance }, { signal: controller.signal, allowWorkflows })
    const enroll = async () => ({ server: server.href, ...await enrollMachine(server, name, env, undefined, true) })
    if (!pairingMode) await connect(await enroll())
    else await withLinuxPairing(async pairing => {
      const credentials = pairingMode === 'resume' ? await pairing.load(server) : await enroll()
      if (pairingMode === 'save') await pairing.save(credentials)
      await connect(credentials)
    })
  } finally {
    process.removeListener('SIGINT', stop)
    process.removeListener('SIGTERM', stop)
  }
}

async function runWorker(instance: string, runningVersion: string, cred: Credentials, state: State, foreground?: ForegroundRun) {
  const startedAt = state.startedAt ?? Date.now()
  let revoked = false, run: { controller: AbortController; done: Promise<void> } | undefined, nextRenew = 0, leaseDeadline = 0
  let nextPresence = 0, presenceBackoff = 1000, claimRetryAt = 0
  let job: MachineRunJob | undefined, lastObservedEnabled: boolean | undefined, claimError: string | undefined
  let queue: MachineQueueEvent = {}, queueRevision = 0, claimedRevision = -1
  let lastWorkflowPolicy: boolean | undefined, queueError: string | undefined, queueRevoked = false
  let runtimes: RuntimeId[] | undefined, advertisedRuntimes: RuntimeId[] | undefined
  let discovery: AbortController | undefined
  let conversationCatalogs: PairedRuntimeCatalogs | undefined
  let refreshingCatalogs = false, nextCatalogRefresh = 0
  let wake: AbortController | undefined
  const queueConnection = new AbortController()
  const stopForeground = () => { run?.controller.abort(); wake?.abort() }
  foreground?.signal.addEventListener('abort', stopForeground, { once: true })
  const getPolicy = () => foreground ? foreground.allowWorkflows : readMachineWorkflowPolicy()
  const getEnabled = () => foreground ? Promise.resolve(!foreground.signal.aborted) : runnerEnabled(cred)
  const writeLog = async (message: string) => {
    if (foreground) process.stderr.write(message + '\n')
    else await log(message)
  }
  let retiredForUpgrade: string | undefined
  const update = async (status: State['status'], lastError?: string) => {
    state = { status, machineId: cred.machineId, startedAt, instance, runningVersion, upgradeProtocol: 1,
      updatedAt: Date.now(), ...(status === 'stopped' && retiredForUpgrade ? { retiredForUpgrade } : {}), ...(lastError ? { lastError } : {}) }
    if (!foreground) await save('status.json', state)
  }
  await writeLog('Daemon started.')
  const watchQueue = (async () => {
    const { signal } = queueConnection
    let retryMs = 1000
    while (!signal.aborted) {
      try {
        await streamMachineQueue(new URL(cred.server), cred.token, value => {
          queue = value
          queueRevision++
          queueError = undefined
          retryMs = 1000
          if (job && queue.running !== job.id) nextRenew = 0
          wake?.abort()
        }, signal)
        if (!signal.aborted) queueError = '机器运行事件连接已断开。'
      } catch (error) {
        if (error instanceof MachineRevoked) { queueRevoked = true; wake?.abort(); return }
        if (!signal.aborted) queueError = error instanceof Error ? error.message : '无法连接机器运行事件。'
      }
      if (signal.aborted) break
      queue = {}
      wake?.abort()
      await delay(retryMs, undefined, { signal }).catch(() => undefined)
      retryMs = Math.min(retryMs * 2, 60_000)
    }
  })()
  try {
    while (true) {
      if (foreground?.signal.aborted) break
      if (queueRevoked) { revoked = true; await update('revoked', '机器连接已撤销。'); break }
      const observedQueueRevision = queueRevision
      const active = foreground ? state : await read<State>('status.json')
      const stop = foreground ? undefined : await read<{ instance: string }>('stop.json')
      if (active?.instance !== instance || stop?.instance === instance) { run?.controller.abort(); break }
      const request = foreground ? undefined : await upgradeRequest(active)
      const draining = request?.mode === 'drain' && isNewerRelease(request.version, runningVersion) && activeUpgrade(request, Date.now())
      if (draining && !run) { retiredForUpgrade = request.id; break }
      const enabled = await getEnabled()
      if (enabled !== lastObservedEnabled) {
        nextPresence = 0
        claimedRevision = -1
        discovery?.abort()
        discovery = undefined
        conversationCatalogs = undefined
        refreshingCatalogs = false
        nextCatalogRefresh = 0
        if (enabled) {
          runtimes = undefined
          const probe = new AbortController()
          discovery = probe
          void machineRuntimeCapabilities(AbortSignal.any([probe.signal, queueConnection.signal])).then(available => {
            if (discovery !== probe || probe.signal.aborted || queueConnection.signal.aborted) return
            runtimes = available
            nextPresence = 0
            claimedRevision = -1
            wake?.abort()
          }).catch(() => undefined)
        } else runtimes = []
      }
      lastObservedEnabled = enabled
      if (enabled && runtimes?.length && discovery && !refreshingCatalogs && Date.now() >= nextCatalogRefresh) {
        const probe = discovery
        refreshingCatalogs = true
        void machineConversationCatalogs(runtimes, AbortSignal.any([probe.signal, queueConnection.signal])).then(catalogs => {
          if (probe.signal.aborted || queueConnection.signal.aborted) return
          conversationCatalogs = catalogs
          nextPresence = 0
          wake?.abort()
        }).finally(() => {
          if (discovery === probe) { refreshingCatalogs = false; nextCatalogRefresh = Date.now() + 5 * 60_000 }
        })
      }
      const workflows = getPolicy() === true
      if (workflows !== lastWorkflowPolicy) { lastWorkflowPolicy = workflows; claimedRevision = -1 }
      if (!enabled || job?.workflow && !workflows || Date.now() >= leaseDeadline) run?.controller.abort()
      if (run && job && !run.controller.signal.aborted && Date.now() >= nextRenew) {
        const { controller } = run
        const renewingJob = job
        const sentAt = Date.now()
        nextRenew = sentAt + 4000
        try {
          const result = await post(new URL(cred.server), '/api/machines/runs/renew', { id: renewingJob.id, lease: renewingJob.lease }, cred.token, true)
          if (result.proceed !== true) controller.abort()
          else if (job === renewingJob) leaseDeadline = sentAt + machineRunLeaseMs
        } catch (error) {
          if (error instanceof MachineRevoked) { controller.abort(); revoked = true; await update('revoked', error.message); break }
          if (!transientMachineError(error) || Date.now() >= leaseDeadline) controller.abort()
          else if (job === renewingJob) nextRenew = Date.now() + 1000
        }
      }
      if (enabled && runtimes?.length && runtimes === advertisedRuntimes && !draining && !run && (queue.ordinary || workflows && queue.workflow) &&
        claimedRevision !== queueRevision && Date.now() >= claimRetryAt) {
        claimedRevision = queueRevision
        try {
          const sentAt = Date.now()
          const claimed = await claimWithWorkflowPolicy(new URL(cred.server), cred.token, getPolicy, post, true, true, true, true, true, true)
          claimError = undefined
          if (claimed) {
            if (!await getEnabled()) { await post(new URL(cred.server), '/api/machines/runs/finish', { id: claimed.id, lease: claimed.lease, state: 'interrupted' }, cred.token, true).catch(() => undefined); continue }
            if (claimed.workflow && getPolicy() !== true) { await post(new URL(cred.server), '/api/machines/runs/defer', { id: claimed.id, lease: claimed.lease }, cred.token, true); continue }
            job = claimed; const controller = new AbortController(); nextRenew = Date.now() + 4000
            leaseDeadline = sentAt + machineRunLeaseMs
            let timedOut = false
            const timeout = setTimeout(() => { timedOut = true; controller.abort() }, 15 * 60_000)
            const done = (async () => {
              let resultState: 'completed' | 'failed' | 'interrupted' = 'failed', output: string | undefined
              let suspended = false
              const send = (path: string, fields: object) => post(new URL(cred.server), path,
                { id: claimed.id, lease: claimed.lease, ...fields }, cred.token, true, controller.signal)
              const progress = claimed.conversationFiles && publishPairedRunProgress(update => send(pairedRunProgressPath, { progress: update }), controller.signal)
              try {
                const configured = await preparePairedConversationJob(new URL(cred.server), claimed)
                output = await executeRun(configured, controller.signal,
                  ({ id: skillId, revision }) => send(machineSkillReadPath, { skillId, revision }),
                  fileId => send(machineCrewFileReadPath, { fileId }), claimed.managedCrew ? async (method, args) => {
                    const result = await send(managedCrewToolPath, { method, arguments: args })
                    if (result.suspended === true) {
                      suspended = true
                      controller.abort()
                    }
                    return result
                  } : undefined, async file => {
                    const result = await send(machineConversationAttachmentPath, { attachmentId: file.id })
                    if (typeof result.content !== 'string' || result.content.length !== Math.ceil(file.size / 3) * 4) throw new Error('机器服务返回无效附件。')
                    return Buffer.from(result.content, 'base64')
                  }, claimed.conversationOptions ? (request, respond) => {
                    void waitForApproval(send, request, controller.signal).then(({ decision, grantIds }) => {
                      respond(decision, grantIds)
                      if (decision === 'cancel') controller.abort()
                    })
                  } : undefined, progress?.report,
                  claimed.taskCli ? input => send(machineConversationTaskCliPath, input) : undefined)
                const eligible = await getEnabled() && (!claimed.workflow || getPolicy() === true)
                resultState = timedOut ? 'failed' : eligible && !controller.signal.aborted ? 'completed' : 'interrupted'
              }
              catch (error) {
                resultState = !timedOut && (controller.signal.aborted || transientMachineError(error)) ? 'interrupted' : 'failed'
                if (claimed.managedCrew && error instanceof MachineHttpError && error.status === 400) output = error.message
                if ((claimed.conversationOptions || claimed.conversationWorkspace) && resultState === 'failed' && error instanceof MachineConversationError) output = error.message
              }
              await progress?.finish()
              if (suspended) return
              const payload = { id: claimed.id, lease: claimed.lease, state: resultState, ...(output !== undefined && resultState !== 'interrupted' ? { output } : {}) }
              const commitDeadline = Date.now() + machineRunLeaseMs
              while (true) {
                try { await post(new URL(cred.server), '/api/machines/runs/finish', payload, cred.token, true); break }
                catch (error) {
                  if (!transientMachineError(error) || controller.signal.aborted || Date.now() >= commitDeadline) break
                  await delay(1000, undefined, { signal: controller.signal }).catch(() => undefined)
                }
              }
            })().finally(() => { clearTimeout(timeout); run = undefined; job = undefined; wake?.abort() })
            run = { controller, done }
          }
        } catch (error) { if (error instanceof MachineRevoked) { revoked = true; await update('revoked', error.message); break }
          claimedRevision = -1
          claimRetryAt = Date.now() + 4000
          claimError = error instanceof MachineConnectionError ? error.message : '无法领取机器任务。'
          await update('online', claimError)
        }
      }
      if (Date.now() >= nextPresence) {
        try {
          const reportedRuntimes = runtimes
          const reportedCatalogs = conversationCatalogs
          const presence = { acceptsRuns: enabled, runtimes: reportedRuntimes, conversationRuns: true }
          const reportLegacyPresence = () => post(new URL(cred.server), '/api/machines/presence', presence, cred.token, true)
          const presenceReply = reportedCatalogs
            ? await post(new URL(cred.server), machineConversationPresencePath, { ...presence, conversationCatalogs: reportedCatalogs, conversationModelTuning: true }, cred.token, true).catch(error => {
              if (!(error instanceof MachineHttpError) || (error.status !== 404 && error.status !== 405)) throw error
              return reportLegacyPresence()
            }) : await reportLegacyPresence()
          nextPresence = Date.now() + interval(presenceReply.heartbeatMs)
          advertisedRuntimes = reportedRuntimes
          if (reportedRuntimes !== runtimes || reportedCatalogs !== conversationCatalogs) nextPresence = 0
          presenceBackoff = 1000
          if (state.status !== 'online') await writeLog('Machine online.')
          await update('online', claimError ?? queueError)
        } catch (error) {
          if (error instanceof MachineRevoked) { revoked = true; await update('revoked', error.message); await writeLog('Machine connection revoked.'); break }
          nextPresence = Date.now() + presenceBackoff
          presenceBackoff = Math.min(60_000, presenceBackoff * 2)
          if (state.status !== 'retrying') await writeLog('Machine connection interrupted; retrying.')
          await update('retrying', error instanceof MachineConnectionError ? error.message : 'Machine connection interrupted.')
        }
      }
      if (observedQueueRevision === queueRevision && !queueRevoked) {
        wake = new AbortController()
        await delay(Math.max(1, Math.min(1000, nextPresence - Date.now())), undefined, { signal: wake.signal }).catch(() => undefined)
        wake = undefined
      }
      if (Date.now() < nextPresence) await update(state?.status ?? 'starting', state?.status === 'online' ? claimError ?? queueError : state?.lastError)
    }
  } finally {
    foreground?.signal.removeEventListener('abort', stopForeground)
    queueConnection.abort()
    await watchQueue
    run?.controller.abort()
    if (run) await run.done
    const active = foreground ? state : await read<State>('status.json')
    if (active?.instance === instance && !revoked) {
      const request = !foreground && retiredForUpgrade && await upgradeRequest(active)
      const handoff = request && request.id === retiredForUpgrade && activeUpgrade(request, Date.now())
      if (!handoff) {
        retiredForUpgrade = undefined
        try { await post(new URL(cred.server), '/api/machines/presence', { offline: true }, cred.token, true) }
        catch (error) {
          if (error instanceof MachineRevoked) {
            await update('revoked', error.message)
            await log('Machine connection revoked.')
            // oxlint-disable-next-line no-unsafe-finally -- Confirmed revocation is the terminal result, including during shutdown.
            return
          }
        }
      }
      await update('stopped')
      await writeLog(handoff ? 'Daemon drained for the bundled upgrade.' : 'Daemon stopped.')
    }
  }
}
