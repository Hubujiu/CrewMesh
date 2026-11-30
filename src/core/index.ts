import { conversationRuntime } from '../shared/conversation-execution'
import type { SendInput, Snapshot } from '../shared/application-api'
import { localTeamServer, teamServiceOrigin } from '../shared/workspace-access'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import type { Socket } from 'node:net'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { applicationChannels, applicationMethods } from '../cli/application-api'
import { createApplicationHandlers } from '../cli/application-handlers'
import { registerLocalMachine } from '../cli/daemon'
import type { ApplicationOpen, ApplicationSurface, SurfaceCall } from '../cli/presentation'
import { loadConnectorCredentials } from '../main/ecosystem'
import { localMachineInfo } from '../main/local-machine'
import { Notifications } from '../main/notifications'
import { parseSkillArchive } from '../main/skill-archive'
import { BrowserCacheCleanup } from '../main/storage-cleanup'
import { sameStoragePath } from '../main/storage-files'
import { StorageLocationManager } from '../main/storage-location'
import { previewTapdWorkbook } from '../main/tapd-workbook'
import { openWorkspaceConnections, readWorkspaceConnections, saveWorkspaceConnection, verifyWorkspaceConnection } from '../main/workspace-connections'
import { checkForUpdates } from '../main/update-check'
import { readMachineProxy, setMachineProxy } from './machine-proxy-storage'
import type { NotificationChannel } from '../shared/notification-preferences'
import type { CodexApprovalSubmission, CodexUserInputSubmission } from '../shared/assistant'
import type { CliTaskCreateInput } from '../shared/cli-tasks'
import type { ManagedCleanupFilter } from '../shared/managed-storage'
import { assistantMethods } from './assistant-client'
import { CoreCredentials } from './credentials'
import { createCoreNetwork } from './network'
import { createMachineController } from './machine'
import { windowsCrewMeshHome } from './profile.ts'
import { takeProfileLock } from './profile-lock.ts'
import { authenticateCoreSocket, coreEndpointFile, CorePeer, coreProtocolVersion } from './protocol.ts'
import { openCoreWorkspace } from './workspace'
import type { CoreWorkspace } from './workspace'

const desktopMethods = new Set<string>(assistantMethods)
const idleDelay = 1500
const restartMessage = 'CrewMesh 本机核心正在重启。'

type Client = { socket: Socket; peer?: CorePeer; slot?: WorkspaceSlot; application?: boolean; desktop?: boolean; notifications?: boolean;
  handlers?: ReturnType<typeof createApplicationHandlers> }
type WorkspaceSlot = {
  key: string
  opening: Promise<CoreWorkspace>
  core?: CoreWorkspace
  notifications?: Notifications
  clients: Set<Client>
  idle?: ReturnType<typeof setTimeout>
  closing?: Promise<void>
  machineRegistrationAccount?: string
}
type Attach = { mode: 'cli'; server?: string | null } | ApplicationOpen & { mode: 'application' }

async function serve(profile: string, agentCliPath?: string): Promise<void> {
  const lock = takeProfileLock(join(profile, 'core-lock.sqlite'))
  if (!lock) return
  const endpoint = join(profile, coreEndpointFile)
  const connections = join(profile, 'workspace-connections.json')
  const credentials = new CoreCredentials(profile)
  const location = new StorageLocationManager(profile)
  const windowsHome = process.platform === 'win32' ? windowsCrewMeshHome() : undefined
  const secret = randomBytes(32).toString('hex')
  const clients = new Set<Client>()
  const workspaces = new Map<string, WorkspaceSlot>()
  let idle: ReturnType<typeof setTimeout> | undefined
  let migrating = false
  let closing = false
  let storage: ReturnType<StorageLocationManager['open']> | undefined
  let desktopClient: Client | undefined
  let stop: () => Promise<void>
  const network = createCoreNetwork(profile, async url => desktopClient?.peer?.call<string>('surface.resolveSystemProxy', url))
  const version = (JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }).version
  const daemon = createMachineController(profile, version)
  const callDesktop = <T,>(method: string, ...args: unknown[]): Promise<T> => {
    if (!desktopClient?.peer) return Promise.reject(new Error('此系统操作需要打开 CrewMesh 桌面端。'))
    return desktopClient.peer.call<T>('surface.' + method, ...args)
  }
  const cache = new BrowserCacheCleanup(join(profile, 'browser-cache-cleanup.json'), () => callDesktop('clearCache'))
  const enrich = (snapshot: Snapshot, slot?: WorkspaceSlot) => ({ ...snapshot, localCore: { version },
    notificationSettings: slot?.notifications?.view(snapshot) })
  loadConnectorCredentials()

  function publish(slot: WorkspaceSlot, snapshot: Snapshot) {
    const value = enrich(snapshot, slot)
    for (const client of slot.clients) {
      if (!client.application || !client.peer) continue
      try { client.peer.notify('snapshot', value) } catch { client.peer.close() }
    }
    slot.notifications?.observe(snapshot)
    registerDesktopMachine(slot, snapshot)
  }

  function machineRegistrationAccount(snapshot: Snapshot) {
    const organization = snapshot.workspace.organizations.find(item => item.id === snapshot.workspace.organizationId)
    if (process.platform === 'win32' && snapshot.workspace.supportsMachineRegistration &&
        organization && organization.role !== 'guest') return snapshot.account.current?.id
  }

  async function connectLocalMachine(slot: WorkspaceSlot, core: CoreWorkspace, accountId: string, explicit: boolean) {
    const status = await daemon.connect(async () => {
      const snapshot = core.assistant.snapshot()
      if (!slot.key || machineRegistrationAccount(snapshot) !== accountId) throw new Error('请先登录有设备登记权限的团队账号。')
      return registerLocalMachine(new URL(slot.key), accountId, snapshot.workspace.machines ?? [], explicit,
        input => core.workspace.registerMachine(accountId, input))
    })
    if (status.machineId) await core.assistant.refreshWorkspace().catch(() => undefined)
    return status
  }

  function registerDesktopMachine(slot: WorkspaceSlot, snapshot: Snapshot) {
    if (desktopClient?.slot !== slot || !slot.core) return
    const accountId = machineRegistrationAccount(snapshot)
    if (!accountId) { slot.machineRegistrationAccount = undefined; return }
    if (slot.machineRegistrationAccount === accountId) return
    slot.machineRegistrationAccount = accountId
    void connectLocalMachine(slot, slot.core, accountId, false).catch(() => undefined)
  }

  function waitUntilIdle() {
    clearTimeout(idle)
    if (!clients.size && !closing) idle = setTimeout(() => {
      if ([...workspaces.values()].some(slot => slot.core?.assistant.hasLocalWork())) waitUntilIdle()
      else void stop()
    }, idleDelay)
  }

  function releaseSlot(slot: WorkspaceSlot) {
    if (slot.clients.size || slot.closing || closing) return
    slot.idle = setTimeout(() => {
      if (slot.clients.size || migrating || closing) return
      if (slot.core?.assistant.hasLocalWork()) { releaseSlot(slot); return }
      slot.closing = slot.opening.then(core => core.close()).catch(() => undefined).finally(() => {
        if (workspaces.get(slot.key) === slot) workspaces.delete(slot.key)
      })
    }, idleDelay)
  }

  async function openSlot(key: string): Promise<WorkspaceSlot> {
    const existing = workspaces.get(key)
    if (existing?.closing) {
      await existing.closing
      if (closing || migrating) throw new Error(restartMessage)
      return openSlot(key)
    }
    if (existing) return existing
    const bound = new Set<Client>()
    storage ??= location.open().catch(error => { storage = undefined; throw error })
    const opening = storage.then(location => openCoreWorkspace({
      profile, storagePath: location.path, server: key, agentCliPath, credentials, fetch: network.fetch,
      otherWorkspaces: () => [...workspaces.values()].filter(slot => slot.key !== key && slot.core).map(slot => slot.core!.assistant),
      publish: snapshot => publish(slot, snapshot),
    })).then(core => {
      const desktop = () => desktopClient?.slot === slot && desktopClient.notifications === true
      slot.notifications = new Notifications(join(core.dataDir, 'notification-preferences.json'), {
        available: desktop,
        foreground: () => desktop() ? callDesktop('isForeground') : Promise.resolve(true),
        show: (scope, body) => desktop() ? callDesktop('notify', scope, body)
          : Promise.reject(new Error('请打开此工作区的桌面窗口以测试系统通知。')),
      }, () => publish(slot, core.assistant.snapshot()), network.fetch)
      return core
    })
    const slot: WorkspaceSlot = { key, opening, clients: bound }
    workspaces.set(key, slot)
    void opening.then(core => { slot.core = core }, () => { if (workspaces.get(key) === slot) workspaces.delete(key) })
    return slot
  }

  function detach(client: Client) {
    clients.delete(client)
    const slot = client.slot
    if (desktopClient === client) {
      desktopClient = undefined
      if (slot) slot.machineRegistrationAccount = undefined
      cache.stop()
      void daemon.close().catch(() => undefined)
      if (slot) void slot.opening.then(core => core.managed.stop(), () => undefined)
    }
    if (slot) {
      slot.clients.delete(client)
      releaseSlot(slot)
    }
    waitUntilIdle()
  }

  async function attach(client: Client, input: Attach) {
    if (client.slot || client.application !== undefined || (input?.mode !== 'cli' && input?.mode !== 'application')) {
      throw new Error('本机核心会话无效。')
    }
    const application = input.mode === 'application'
    const desktop = application && !!input.graphical
    const selected = input.server === undefined
      ? openWorkspaceConnections(connections, process.env.CREWMESH_TEAM_URL).current : input.server
    const key = selected ?? localTeamServer
    if (key && (typeof key !== 'string' || teamServiceOrigin(key) !== key)) throw new Error('团队服务地址无效。')
    if (desktop) {
      if (desktopClient) throw new Error('此配置目录已打开 CrewMesh 桌面端。')
      credentials.setDesktopHelper(input.graphical?.credentialHelper)
      desktopClient = client
      client.notifications = input.graphical?.notifications === true
      void daemon.startFor('application').catch(() => undefined)
    }
    client.application = application
    client.desktop = desktop
    const slot = await openSlot(key)
    client.slot = slot
    clearTimeout(slot.idle)
    slot.clients.add(client)
    if (client.socket.destroyed) {
      detach(client)
      throw new Error('本机核心客户端已断开。')
    }
    const core = await slot.opening
    if (client.socket.destroyed) throw new Error('本机核心客户端已断开。')
    if (desktop) {
      const rememberedAccount = core.workspace.restoreRememberedAccounts()
      if (rememberedAccount) await core.assistant.accountCommand({ type: 'switch', accountId: rememberedAccount }).catch(() => undefined)
      core.managed.start()
      cache.start()
    }
    if (application) {
      const surface: SurfaceCall = (method, ...args) =>
        client.peer!.call('surface.' + method, ...args) as ReturnType<ApplicationSurface[typeof method]>
      client.handlers = createApplicationHandlers({
        call<T>(method: string, ...args: unknown[]) { return dispatch(client, method, args) as Promise<T> },
      }, profile, surface, input)
      if (client.handlers.size !== applicationMethods.length || applicationMethods.some(([, channel]) => !client.handlers!.has(channel))) {
        throw new Error('CrewMesh 应用命令表不完整。')
      }
      if (desktop) void core.assistant.checkCodex().catch(() => undefined)
      const snapshot = core.assistant.snapshot()
      slot.notifications?.observe(snapshot)
      if (desktop) registerDesktopMachine(slot, snapshot)
      return { dataDir: core.dataDir, snapshot: enrich(snapshot, slot) }
    }
  }

  async function moveStorage(core: CoreWorkspace, token: string) {
    const blocked = '请等待本机运行和排队请求结束，再重启并迁移存储。'
    core.assistant.requireContext()
    migrating = true
    try {
      const opened = await Promise.all([...workspaces.values()].filter(slot => !slot.closing).map(slot => slot.opening))
      const reserve = (index: number): Promise<void> => index === opened.length
        ? location.schedule(token)
        : opened[index].assistant.scheduleRestart(() => reserve(index + 1), blocked)
      await reserve(0)
    } catch (error) { migrating = false; throw error }
    // Retire discovery before telling Electron to relaunch. The lock is held until the databases close.
    await rm(endpoint, { force: true }).catch(() => undefined)
    setTimeout(() => void stop(), 500)
  }

  async function dispatch(client: Client, method: string, args: unknown[]) {
    if (closing || migrating) throw new Error(restartMessage)
    if (method === 'attach') return attach(client, args[0] as Attach)
    if (method === 'machine.login') return daemon.startFor('login')
    if (!client.slot) throw new Error('请先打开本机核心会话。')
    const core = await client.slot.opening
    if (closing || migrating) throw new Error(restartMessage)
    if (method === 'cli.auth') {
      const command = args[0] as import('../shared/workspace').AccountCommand
      if (!['login', 'register', 'logout'].includes(command?.type)) throw new Error('认证命令无效。')
      await core.assistant.accountCommand(command)
      if (command.type !== 'logout') saveWorkspaceConnection(connections, readWorkspaceConnections(connections), client.slot.key)
      return { server: client.slot.key, account: core.workspace.account.current }
    }
    if (method.startsWith('cli.')) return runCli(core, method, args, version)
    if (!client.application) throw new Error('请先打开 CrewMesh 应用会话。')
    const slot = client.slot
    const { assistant, managed } = core
    function callAssistant(member: unknown, input: unknown[]) {
      if (typeof member !== 'string' || !desktopMethods.has(member)) throw new Error('本机核心不支持此操作。')
      const callback = assistant[member as typeof assistantMethods[number]] as (...args: unknown[]) => unknown
      return callback.apply(assistant, input)
    }
    switch (method) {
      case 'app.invoke': {
        const [operation, input] = args
        const channel = typeof operation === 'string' && applicationChannels.get(operation)
        const handler = channel && client.handlers?.get(channel)
        if (!handler || !Array.isArray(input)) throw new Error('CrewMesh 应用命令或参数无效。')
        return handler(...input)
      }
      case 'assistant.snapshot': return enrich(assistant.snapshot(), slot)
      case 'assistant.refreshWorkspace': return enrich(await assistant.refreshWorkspace(args[0] === true), slot)
      case 'assistant.inContext': {
        const [context, member, ...input] = args
        if (typeof context !== 'string') throw new Error('账号或组织无效。')
        assistant.requireContext(context)
        return callAssistant(member, input)
      }
      case 'assistant.send': {
        const input = args[0] as SendInput
        return assistant.send(input && { ...input, slackAssistantMessageId: undefined })
      }
      case 'assistant.startSlackSignIn':
        return assistant.startSlackSignIn(url => {
          const parsed = new URL(url)
          if (parsed.protocol !== 'https:') throw new Error('登录地址无效。')
          return client.peer!.call<void>('surface.openExternal', parsed.href)
        })
      case 'assistant.chooseSpaceSkillFolder':
        return assistant.chooseSpaceSkillFolder(args[0] as string, async () => {
          const choice = await client.peer!.call<Awaited<ReturnType<ApplicationSurface['openDialog']>>>(
            'surface.openDialog', { title: '选择技能文件夹', properties: ['openDirectory'] })
          return choice.canceled ? undefined : choice.filePaths[0]
        })
      case 'assistant.setLocalRunPolicy': {
        assistant.setLocalRunPolicy(args[0])
        if (process.platform === 'win32') {
          for (const slot of workspaces.values()) {
            if (slot !== client.slot && !slot.closing) slot.core?.assistant.reloadMachineRunPolicy()
          }
        }
        return
      }
      case 'workspace.connections': return { ...readWorkspaceConnections(connections), current: slot.key }
      case 'workspace.switch': {
        const target = args[0] ?? localTeamServer
        if (typeof target !== 'string' || teamServiceOrigin(target) !== target) throw new Error('团队服务地址无效。')
        await verifyWorkspaceConnection(target, network.fetch)
        return assistant.scheduleRestart(() => {
          saveWorkspaceConnection(connections, readWorkspaceConnections(connections), target)
        }, '请等待本机运行和排队请求结束，再切换工作区。', false)
      }
      case 'network.get': return network.get()
      case 'network.set': return network.set(args[0])
      case 'network.test': return network.test(args[0])
      case 'app.updates': return checkForUpdates(process.env.CREWMESH_UPDATE_FEED, version, network.fetch)
      case 'notification.set': {
        assistant.requireContext()
        const snapshot = assistant.snapshot()
        slot.notifications!.save(snapshot, args[0] as NotificationChannel, args[1])
        publish(slot, snapshot)
        return
      }
      case 'notification.test':
        assistant.requireContext()
        return slot.notifications!.test(assistant.snapshot(), args[0] as Exclude<NotificationChannel, 'inbox'>)
      case 'browser.cacheSize': return callDesktop('cacheSize')
      case 'browser.clearCache':
        if (!desktopClient) throw new Error('清理浏览器缓存需要打开 CrewMesh 桌面端。')
        return cache.clear()
      case 'browser.cleanupSettings': return cache.get()
      case 'browser.setCleanupSettings': return cache.set(args[0])
      case 'machine.proxy': return readMachineProxy()
      case 'machine.setProxy': return setMachineProxy(args[0])
      case 'machine.daemonStatus': return daemon.status()
      case 'machine.connectLocal': {
        const accountId = machineRegistrationAccount(assistant.snapshot())
        if (!accountId) throw new Error('请先登录有设备登记权限的团队账号。')
        return connectLocalMachine(slot, core, accountId, true)
      }
      case 'machine.daemonSettings': return daemon.set(args[0])
      case 'machine.daemonControl': return daemon.control(args[0])
      case 'machine.daemonLogs': return daemon.logs()
      case 'machine.runner': return daemon.setRunner(args[0])
      case 'storage.location': {
        const current = location.get()
        return windowsHome && sameStoragePath(windowsHome.profile, profile) && sameStoragePath(current.path, profile)
          ? { ...current, home: windowsHome.home }
          : current
      }
      case 'storage.info': return core.storageInfo(args[0] === true)
      case 'storage.previewMove': {
        const [folder, context] = args as [string, string]
        assistant.requireContext(context)
        return location.preview(folder)
      }
      case 'storage.move': return moveStorage(core, args[0] as string)
      case 'storage.previewCleanup': {
        const input = args[0] as ManagedCleanupFilter
        if (input?.mode !== 'cache') await assistant.refreshManagedStorageScope()
        return managed.preview(input)
      }
      case 'storage.applyCleanup':
        await assistant.refreshManagedStorageScope()
        return managed.apply(args[0] as string)
      case 'storage.previewFullCleanup':
        await assistant.refreshManagedStorageScope()
        return managed.previewFullCleanup(assistant.context(), assistant.managedFullCleanupCandidates())
      case 'storage.applyFullCleanup': {
        const input = args[0] as { token?: unknown; confirm?: unknown }
        if (input?.confirm !== true || typeof input.token !== 'string') throw new Error('请先预览并明确确认停止本机运行和删除目录。')
        await assistant.refreshManagedStorageScope()
        const context = assistant.context()
        return managed.applyFullCleanup(context, input.token, (targets, remove) => assistant.withFullWorkspaceCleanup(context, targets, remove))
      }
      case 'storage.policy': return managed.get()
      case 'storage.setPolicy': return managed.set(args[0])
      case 'machine.info': return localMachineInfo(args[0] === true)
      case 'tapd.previewWorkbook': return previewTapdWorkbook(args[0])
      case 'skill.parseArchive': return parseSkillArchive(args[0] as Uint8Array)
    }
    if (method.startsWith('assistant.')) return callAssistant(method.slice('assistant.'.length), args)
    throw new Error('本机核心不支持此操作。')
  }

  const server = createServer(socket => {
    clearTimeout(idle)
    const client: Client = { socket }
    clients.add(client)
    socket.once('close', () => detach(client))
    void authenticateCoreSocket(socket, secret, true).then(() => {
      if (!socket.destroyed) client.peer = new CorePeer(socket, (method, args) => dispatch(client, method, args))
    }, () => socket.destroy())
  })

  stop = async () => {
    if (closing) return
    closing = true
    clearTimeout(idle)
    try {
      await rm(endpoint, { force: true })
    } finally {
      for (const client of clients) client.socket.destroy()
      server.close()
      try {
        await Promise.allSettled([...workspaces.values()].map(slot => {
          clearTimeout(slot.idle)
          return slot.closing ?? slot.opening.then(core => core.close())
        }))
        await network.close()
      } finally { lock.close() }
    }
  }

  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('无法打开本机核心连接。')
    const temp = `${endpoint}.${randomUUID()}.tmp`
    try {
      await writeFile(temp, JSON.stringify({ version: coreProtocolVersion, port: address.port, secret }), { flag: 'wx', mode: 0o600 })
      await rename(temp, endpoint)
    } finally { await rm(temp, { force: true }) }
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void stop())
    waitUntilIdle()
  } catch (error) {
    await stop()
    throw error
  }
}

async function runCli(core: CoreWorkspace, method: string, args: unknown[], version: string) {
  const { assistant, workspace } = core
  switch (method) {
    case 'cli.spaces': {
      const context = assistant.context()
      const catalog = await workspace.cliSpaces()
      assistant.requireContext(context)
      return { ...catalog, context }
    }
    case 'cli.tasks': {
      const [context, organizationId, spaceId, after] = args as [string, string, string, number?]
      assistant.requireContext(context)
      return workspace.cliTasks(organizationId, spaceId, after)
    }
    case 'cli.createTask': {
      const [context, input] = args as [string, CliTaskCreateInput]
      assistant.requireContext(context)
      const result = await workspace.cliCreateTask(input)
      await assistant.refreshWorkspace()
      return result
    }
  }
  const snapshot = assistant.snapshot()
  switch (method) {
    case 'cli.status':
      return { version, pid: process.pid, server: workspace.account.server, account: snapshot.account.current?.name,
        organization: snapshot.workspace.organizations.find(item => item.id === snapshot.workspace.organizationId)?.name }
    case 'cli.agents':
      return snapshot.agents.filter(agent => !agent.authorization.archived).map(({ id, name, runtime }) => ({ id, name, runtime: runtime.runtimeId }))
    case 'cli.chats':
      return snapshot.conversations.map(({ id, title, updatedAt }) => ({ id, title, updatedAt }))
    case 'cli.send': {
      const [prompt, conversation, agent, confirmFullAccess, machineId, requestedRuntime] = args as [string, string?, string?, true?, string?, string?]
      const chat = snapshot.conversations.find(item => item.id === conversation)
      const profile = snapshot.agents.find(item => item.id === (agent ?? chat?.agent?.id))
      const runtimeId = requestedRuntime ?? chat?.turns.at(-1)?.runSource?.runtimeId ?? profile?.runtime.runtimeId ?? snapshot.builtInAssistantRuntime?.runtimeId ?? 'codex'
      if (!conversationRuntime(runtimeId)) throw new Error('请选择可用的 Runtime。')
      const conversationTarget = machineId || requestedRuntime ? { machineId, runtimeId } : undefined
      const conversationId = await assistant.send({ conversationId: conversation ?? null, agentId: agent, prompt, attachmentIds: [], confirmFullAccess, conversationTarget })
      const turn = assistant.snapshot().conversations.find(chat => chat.id === conversationId)?.turns.at(-1)
      if (!turn) throw new Error('无法读取本机运行状态。')
      return { conversationId, turnId: turn.id }
    }
    case 'cli.turn': {
      const [conversationId, turnId] = args
      const latest = workspace.view.requiresPairedConversationRuns ? await assistant.refreshWorkspace() : snapshot
      const turn = latest.conversations.find(chat => chat.id === conversationId)?.turns.find(item => item.id === turnId)
      if (!turn) throw new Error('会话已不可访问。')
      const question = snapshot.pendingUserInput?.find(item => item.conversationId === conversationId && item.turnId === turnId)
      const approval = snapshot.pendingApproval?.find(item => item.conversationId === conversationId && item.turnId === turnId)
      return { state: turn.state, reply: turn.reply, error: turn.error, question, approval }
    }
    case 'cli.answer': return assistant.answerCodexUserInput(args[0] as CodexUserInputSubmission)
    case 'cli.approve': return assistant.answerCodexApproval(args[0] as CodexApprovalSubmission)
    default: throw new Error('本机 CLI 不支持此操作。')
  }
}

export async function runLocalCore(profile: string, agentCliPath?: string) {
  if (!profile || !isAbsolute(profile) || (agentCliPath && !isAbsolute(agentCliPath))) throw new Error('CrewMesh 本机核心启动参数无效。')
  await serve(profile, agentCliPath)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await runLocalCore(process.argv[2], process.argv[3])
}
