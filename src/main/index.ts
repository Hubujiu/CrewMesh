import { channels, installUpdateChannel } from '../shared/application-api'
import type { Snapshot } from '../shared/application-api'
import { app, BrowserWindow, clipboard, dialog, ipcMain, net, Notification, safeStorage, session, shell } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { execFile, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join, relative } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { applicationMethods } from '../cli/application-api'
import { surfaceMethods } from '../cli/presentation'
import type { ApplicationSurface } from '../cli/presentation'
import { connectCore } from '../core/client.ts'
import { crewMeshProfile, homeMigrationCommand, needsWindowsHomeMigration, windowsCrewMeshHome } from '../core/profile.ts'
import { coreCredentialArgument } from '../core/protocol.ts'
import type { CorePeer } from '../core/protocol.ts'
import { appearanceThemes } from '../shared/appearance'
import type { WindowTheme } from '../shared/appearance'
import { parseInvitationLink } from '../shared/invitation-link'
import { parseWorkspaceDeepLink } from '../shared/task-deep-link'
import type { DesktopDeepLink } from '../shared/task-deep-link'
import { errorText } from './error-text'
import { daemonLoginArgument } from './machine-daemon'
import { startDevBridge, type DevBridge } from './dev-bridge'
import { checkGitHubUpdates, installGitHubUpdate } from './github-update'
import { releaseVersionParts } from '../shared/release-version.ts'

app.setName('CrewMesh')
const profileDirectory = process.platform === 'win32' || process.env.CREWMESH_PROFILE_DIR
  ? crewMeshProfile() : join(app.getPath('appData'), 'CrewMesh')
// Prepare the shared profile before Chromium opens any of its files.
if (needsWindowsHomeMigration()) {
  const migration = spawnSync(coreNode(), [cliEntry(), 'app', homeMigrationCommand], { windowsHide: true, encoding: 'utf8' })
  if (migration.status !== 0) {
    const message = /^Error: (.+)$/m.exec(migration.stderr ?? '')?.[1]
    dialog.showErrorBox('CrewMesh 无法迁移数据', message || migration.error?.message || '请关闭旧版 CrewMesh，再重新打开应用。')
    process.exit(1)
  }
}
mkdirSync(profileDirectory, { recursive: true })
app.setPath('userData', profileDirectory)
if (process.platform === 'win32') app.setPath('sessionData', profileDirectory)
const rendererFile = fileURLToPath(new URL('../renderer/index.html', import.meta.url))
const devUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL
const headlessDev = !app.isPackaged && process.env.CREWMESH_HEADLESS === '1'
const devBridgePort = !app.isPackaged && process.env.CREWMESH_DEV_BRIDGE_PORT ? Number(process.env.CREWMESH_DEV_BRIDGE_PORT) : undefined
const rendererUrl = devUrl ?? pathToFileURL(rendererFile).href
let window: BrowserWindow | null = null
let devBridge: DevBridge | undefined
let core: CorePeer | undefined
let ready = false
let quitting = false
let restartPending = false
let installingUpdate = false
const updateRestartArgument = '--crewmesh-after-update'
const chromeColor = '#eceff3'
const transparentColor = '#00000000'
// DWM system backdrops are available starting with Windows 11 22H2 (build 22621).
const useWindowAcrylic = process.platform === 'win32' && Number(process.getSystemVersion().split('.')[2]) >= 22621
const pendingWorkspaceLinks: DesktopDeepLink[] = []
function queueWorkspaceLink(value: string) {
  const link = parseWorkspaceDeepLink(value) ?? parseInvitationLink(value)
  if (!link) return false
  pendingWorkspaceLinks.push(link)
  window?.webContents.send(channels.workspaceDeepLinkReady)
  return true
}

app.on('open-url', (event, url) => {
  event.preventDefault()
  if (!queueWorkspaceLink(url)) return
  if (!window && ready) createWindow()
  if (window?.isMinimized()) window.restore()
  window?.show()
  window?.focus()
})

function resolveAppIcon(format: 'window' | 'notification'): string | undefined {
  const names = format === 'window' && process.platform === 'win32'
    ? ['icon.ico', 'icon.png'] : ['icon.png', 'icon.ico']
  for (const name of names) {
    const candidate = join(app.getAppPath(), 'assets', name)
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

function createWindow(): BrowserWindow {
  const background = useWindowAcrylic ? transparentColor : chromeColor
  const windowIcon = resolveAppIcon('window')
  window = new BrowserWindow({
    width: 1280, height: 850, minWidth: 740, minHeight: 570,
    title: 'CrewMesh', backgroundColor: background, show: false, autoHideMenuBar: true,
    ...(windowIcon && { icon: windowIcon }),
    ...(useWindowAcrylic && { backgroundMaterial: 'acrylic' }),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: background, symbolColor: '#17191e', height: 44 },
    webPreferences: {
      preload: fileURLToPath(new URL('../preload/index.cjs', import.meta.url)),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      additionalArguments: useWindowAcrylic ? ['--crewmesh-window-acrylic'] : [],
    },
  })

  const contents = window.webContents
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', event => event.preventDefault())
  contents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  contents.session.setPermissionCheckHandler(() => false)
  window.once('ready-to-show', () => window?.show())
  window.on('close', event => { if (installingUpdate) event.preventDefault() })
  window.on('closed', () => { window = null })
  const loading = devUrl ? window.loadURL(devUrl) : window.loadFile(rendererFile)
  void loading.catch(error => {
    dialog.showErrorBox('CrewMesh 无法打开', errorText(error))
    app.quit()
  })
  return window
}

function relaunchForWorkspace(link?: string) {
  const args = process.argv.slice(1).filter(arg => !parseWorkspaceDeepLink(arg) && !parseInvitationLink(arg))
  if (link) args.push(link)

  // Electron Vite's development server exits with the Electron child it launched.
  const devNode = devUrl && process.env.NODE_ENV_ELECTRON_VITE === 'development' && process.env.npm_node_execpath
  if (!devNode) {
    app.relaunch({ args })
    return
  }
  const cli = join(app.getAppPath(), 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')
  app.relaunch({ execPath: devNode, args: [cli, 'dev', '--', ...args.slice(1)] })
}

function coreNode() {
  return app.isPackaged && process.platform === 'win32' ? join(process.resourcesPath, 'node.exe')
    : process.env.npm_node_execpath || 'node'
}

function cliEntry() { return join(app.getAppPath(), 'out', 'team-server', 'cli', 'main.js') }

function handleDesktop<Args extends unknown[]>(channel: string, callback: (...args: Args) => unknown): void {
  ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: Args) => {
    const frameUrl = event.senderFrame?.url
    if (event.sender !== window?.webContents || !frameUrl || event.senderFrame !== event.sender.mainFrame
      || new URL(frameUrl).href !== new URL(rendererUrl).href) {
      throw new Error('请求来源无效。')
    }
    if (restartPending) throw new Error('CrewMesh 正在重启。')
    return callback(...args)
  })
}


const toasts = new Set<Notification>()

function showNotification(latest: Snapshot | undefined, scope: string, body: string) {
  if (!Notification.isSupported()) return Promise.reject(new Error('此系统不支持桌面通知。'))
  return new Promise<void>((done, fail) => {
    const notificationIcon = resolveAppIcon('notification')
    const toast = new Notification({ title: 'CrewMesh', body, ...(notificationIcon && { icon: notificationIcon }) })
    toasts.add(toast)
    const expires = setTimeout(() => toasts.delete(toast), 90_000)
    expires.unref()
    const deadline = setTimeout(() => fail(new Error('系统未确认通知。请检查 Windows 通知设置及应用注册。')), 4_000)
    const cleanup = () => { clearTimeout(expires); clearTimeout(deadline); toasts.delete(toast) }
    toast.once('show', () => { clearTimeout(deadline); done() })
    toast.once('failed', () => { cleanup(); fail(new Error('系统未显示通知。')) })
    toast.once('close', cleanup)
    toast.once('click', () => {
      cleanup()
      const current = readLatest?.() ?? latest
      if (!current || JSON.stringify([current.account.current?.id, current.workspace.organizationId]) !== scope) return
      if (!window) {
        const opened = createWindow()
        opened.webContents.once('did-finish-load', () => opened.webContents.send(channels.notificationOpen))
      } else {
        focusWindow()
        window.webContents.send(channels.notificationOpen)
      }
    })
    try { toast.show() } catch { cleanup(); fail(new Error('无法发送桌面通知。')) }
  })
}

let readLatest: (() => Snapshot | undefined) | undefined

function focusWindow() {
  if (window?.isMinimized()) window.restore()
  window?.show()
  window?.focus()
}

function presentation(): ApplicationSurface {
  return {
    async openDialog(options) { return window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options) },
    async saveDialog(options) { return window ? dialog.showSaveDialog(window, options) : dialog.showSaveDialog(options) },
    openExternal: url => shell.openExternal(url),
    openPath: path => shell.openPath(path),
    async showItemInFolder(path) { shell.showItemInFolder(path) },
    async copyText(value) { clipboard.writeText(value) },
    async setWindowTheme(theme: WindowTheme) {
      if (!window || window.isDestroyed()) return
      const colors = appearanceThemes[theme]
      if (!useWindowAcrylic) window.setBackgroundColor(colors.chrome)
      if (process.platform === 'win32' || process.platform === 'linux') {
        window.setTitleBarOverlay({ color: useWindowAcrylic ? transparentColor : colors.chrome, symbolColor: colors.ink, height: 44 })
      }
    },
    async takeDeepLinks() { return pendingWorkspaceLinks.splice(0) },
    async queueDeepLink(link) { queueWorkspaceLink(link) },
    async restart(link) {
      if (restartPending || quitting || installingUpdate) throw new Error('CrewMesh 正在更新或重启。')
      restartPending = true
      try { relaunchForWorkspace(link) }
      catch (error) { restartPending = false; throw error }
      setTimeout(() => app.quit(), 100)
    },
    resolveSystemProxy: url => session.defaultSession.resolveProxy(url),
    cacheSize: () => session.defaultSession.getCacheSize(),
    clearCache: () => session.defaultSession.clearCache(),
    async isForeground() { return !!window?.isFocused() },
    notify: (scope, body) => showNotification(readLatest?.(), scope, body),
  }
}

async function nativeCall(surface: ApplicationSurface, method: string, args: unknown[]) {
  if (method.startsWith('surface.')) {
    const name = method.slice('surface.'.length)
    if (!surfaceMethods.has(name)) throw new Error('系统操作无效。')
    return (surface[name as keyof ApplicationSurface] as (...args: unknown[]) => Promise<unknown>)(...args)
  }
  throw new Error('系统操作无效。')
}

if (process.argv.includes(coreCredentialArgument)) {
  void app.whenReady().then(() => {
    const { action, value } = JSON.parse(readFileSync(0, 'utf8')) as { action: string; value: string }
    const input = Buffer.from(value, 'base64')
    if (!safeStorage.isEncryptionAvailable() || !['encrypt', 'decrypt'].includes(action)) throw new Error('凭据请求无效。')
    const result = action === 'encrypt' ? safeStorage.encryptString(input.toString('utf8'))
      : Buffer.from(safeStorage.decryptString(input), 'utf8')
    process.stdout.write(JSON.stringify({ value: result.toString('base64') }), () => app.exit())
  }).catch(() => app.exit(1))
} else if (process.argv.includes(daemonLoginArgument)) {
  // Windows may still have a login item created by a previous portable version.
  execFile(coreNode(), [cliEntry(), 'app', 'daemon-login'], { windowsHide: true }, error => app.exit(error ? 1 : 0))
} else if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  for (const arg of process.argv) queueWorkspaceLink(arg)
  app.on('second-instance', (_event, argv) => {
    for (const arg of argv) queueWorkspaceLink(arg)
    if (!window && ready) createWindow()
    focusWindow()
  })

  void app.whenReady().then(async () => {
    if (app.isPackaged && !process.env.CREWMESH_PROFILE_DIR) app.setAsDefaultProtocolClient('crewmesh')
    if (process.platform === 'win32') app.setAppUserModelId(process.execPath)
    let latest: Snapshot | undefined
    readLatest = () => latest
    const publish = (snapshot: Snapshot) => {
      if (latest && snapshot.revision < latest.revision) return
      latest = snapshot
      window?.webContents.send(channels.changed, snapshot)
      devBridge?.broadcast(snapshot)
    }
    const appPath = app.getAppPath()
    const agentCliPath = process.platform === 'win32'
      ? (app.isPackaged ? join(dirname(process.execPath), 'CrewMeshCli.cmd') : join(appPath, 'scripts', 'CrewMeshCli-dev.cmd'))
      : undefined
    const native = presentation()
    const attach = async () => {
      // Give an idle core from the previous bundle time to release the profile.
      if (process.argv.includes(updateRestartArgument)) await delay(2500)
      const peer = core = await connectCore({
        profile: profileDirectory, cliEntry: cliEntry(), executable: coreNode(), agentCliPath,
        event: (name, value) => { if (name === 'snapshot') publish(value as Snapshot) },
        handle: (method, args) => nativeCall(native, method, args),
      })
      const credentialHelper = process.platform !== 'win32' && safeStorage.isEncryptionAvailable() ? {
        executable: process.execPath, appPath: app.isPackaged ? undefined : appPath,
        protected: process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text',
      } : undefined
      const initial = await peer.call<{ snapshot: Snapshot }>('attach', {
        mode: 'application', graphical: { notifications: Notification.isSupported(), credentialHelper },
        documents: app.getPath('documents'), downloads: app.getPath('downloads'),
      })
      peer.socket.once('close', () => {
        if (quitting || restartPending) return
        dialog.showErrorBox('CrewMesh CLI 已断开', '请重新打开 CrewMesh，继续使用当前工作区。')
        app.quit()
      })
      publish(latest ?? initial.snapshot)

      return peer
    }
    const attached = attach()

    const githubUpdates = app.isPackaged && process.platform === 'win32' && process.arch === 'x64' && !process.env.CREWMESH_UPDATE_FEED
    const installHome = windowsCrewMeshHome().home
    const canInstallUpdate = githubUpdates && /^[0-9]+\.[0-9]+\.[0-9]+-[0-9a-f]{16}\\CrewMesh\.exe$/i.test(
      relative(join(installHome, 'releases'), process.execPath),
    )
    handleDesktop(installUpdateChannel, async (version: unknown) => {
      if (!canInstallUpdate || typeof version !== 'string' || !releaseVersionParts(version)) throw new Error('此安装不支持直接更新。')
      if (installingUpdate || quitting) throw new Error('CrewMesh 正在更新或退出。')
      installingUpdate = true
      try {
        // Node's fetch exposes the Location header for a manual redirect.
        const executable = await installGitHubUpdate(installHome, version, app.getVersion(), net.fetch, fetch)
        app.relaunch({ execPath: executable, args: [updateRestartArgument] })
        restartPending = true
        setTimeout(() => app.quit(), 100)
      } catch (error) {
        console.error('CrewMesh update failed:', error)
        throw new Error('更新失败。请检查 GitHub 连接与磁盘空间后重试。')
      } finally { installingUpdate = false }
    })

    const devHandlers = devBridgePort ? new Map<string, (...args: unknown[]) => unknown>() : undefined
    for (const [method, channel] of applicationMethods) {
      const invoke = githubUpdates && method === 'checkForUpdates'
        ? () => checkGitHubUpdates(app.getVersion(), net.fetch, canInstallUpdate)
        : async (...args: unknown[]) => (await attached).call('app.invoke', method, args)
      handleDesktop(channel, invoke)
      if (!method.startsWith('repository') && !['workspaceConnections', 'selectWorkspaceConnection'].includes(method)) {
        devHandlers?.set(channel, (...args) => {
          if (restartPending) throw new Error('CrewMesh 正在重启。')
          return invoke(...args)
        })
      }
    }
    ready = true
    app.on('activate', () => { if (!headlessDev && !window) createWindow() })
    if (!headlessDev && !window) createWindow()
    await attached
    if (devBridgePort && devHandlers) devBridge = startDevBridge(devBridgePort, devHandlers, () => latest!)
    app.on('will-quit', () => { devBridge?.close() })
  }).catch(error => {
    dialog.showErrorBox('CrewMesh 无法启动', errorText(error))
    app.quit()
  })

  app.on('window-all-closed', () => { if (!headlessDev && process.platform !== 'darwin') app.quit() })
  app.on('before-quit', () => {
    quitting = true
    core?.close()
  })
}
