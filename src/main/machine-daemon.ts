import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { MachineDaemonAction, MachineDaemonProcessStatus, MachineDaemonSettings, MachineDaemonSnapshot } from '../shared/machine-daemon.js'
import { daemonIsRunning, inheritMachineVariable } from '../shared/machine-daemon.ts'
import { isNewerRelease, releaseVersionParts } from '../shared/release-version.ts'

export const daemonLoginArgument = '--crewmesh-machine-daemon-on-login'
export const daemonLoginItem = 'CrewMesh Machine Daemon'

type Command = MachineDaemonAction | 'status' | 'logs' | 'enableRunner' | 'disableRunner'
type Invoke = (command: Command) => Promise<string>
type LoginItem = { active(): boolean; set(enabled: boolean): void }

export function machineDaemonCli(executable: string, entry: string): Invoke {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => inheritMachineVariable(key) &&
    !/^(?:NODE_OPTIONS|ELECTRON_RUN_AS_NODE)$/i.test(key)))
  return command => new Promise((resolve, reject) => {
    const args = command === 'enableRunner' || command === 'disableRunner'
      ? ['machine', 'runner', command === 'enableRunner' ? 'enable' : 'disable'] : ['machine', 'daemon', command]
    execFile(executable, [entry, ...args], { env, windowsHide: true, timeout: 17_000, maxBuffer: 128 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (!error) { resolve(stdout); return }
        const message = /^Error: ([^\r\n]{1,240})\s*$/.exec(stderr.trim())?.[1]
        reject(new Error(error.killed ? '等待连接服务响应超时。' : message ?? '无法访问本机连接服务。'))
      })
  })
}

function settingsOf(value: unknown): MachineDaemonSettings {
  if (!value || typeof value !== 'object' || !('startup' in value) || !('keepRunning' in value)
    || (value.startup !== 'manual' && value.startup !== 'application' && value.startup !== 'login') || typeof value.keepRunning !== 'boolean') {
    throw new Error('连接服务设置无效。')
  }
  return { startup: value.startup === 'login' ? 'login' : 'application', keepRunning: value.keepRunning }
}

function readStatus(json: string): MachineDaemonProcessStatus {
  const value: unknown = JSON.parse(json)
  if (!value || typeof value !== 'object' || !('status' in value)) throw new Error('连接服务状态无效。')
  const { status } = value
  if (status !== 'unpaired' && status !== 'stopped' && status !== 'starting' && status !== 'online' && status !== 'retrying' && status !== 'revoked') {
    throw new Error('连接服务状态无效。')
  }
  const result: MachineDaemonProcessStatus = { status }
  if ('machineId' in value && typeof value.machineId === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value.machineId)) result.machineId = value.machineId
  if ('runnerEnabled' in value && typeof value.runnerEnabled === 'boolean') result.runnerEnabled = value.runnerEnabled
  if ('startedAt' in value && typeof value.startedAt === 'number' && Number.isSafeInteger(value.startedAt) && value.startedAt > 0) result.startedAt = value.startedAt
  if ('runningVersion' in value && typeof value.runningVersion === 'string' && releaseVersionParts(value.runningVersion)) result.runningVersion = value.runningVersion
  if ('upgradeVersion' in value && typeof value.upgradeVersion === 'string' && releaseVersionParts(value.upgradeVersion)) result.upgradeVersion = value.upgradeVersion
  if ('lastError' in value && typeof value.lastError === 'string') result.lastError = value.lastError.slice(0, 240)
  if ('logPath' in value && typeof value.logPath === 'string' && value.logPath.length <= 4096) result.logPath = value.logPath
  return result
}

export class DesktopMachineDaemon {
  private settings: MachineDaemonSettings = { startup: 'application', keepRunning: true }
  private tail: Promise<unknown> = Promise.resolve()
  private readonly file: string
  private readonly version: string
  private readonly invoke?: Invoke
  private readonly login?: LoginItem

  constructor(file: string, version: string, invoke?: Invoke, login?: LoginItem) {
    this.file = file
    this.version = version
    this.invoke = invoke
    this.login = login
    try { this.settings = settingsOf(JSON.parse(readFileSync(file, 'utf8'))) } catch { /* Use defaults for missing or invalid settings. */ }
  }

  async status(): Promise<MachineDaemonSnapshot> {
    return this.view(this.invoke ? readStatus(await this.invoke('status')) : { status: 'unpaired' })
  }

  set(input: unknown): Promise<MachineDaemonSnapshot> {
    return this.enqueue(async () => {
      const next = settingsOf(input)
      const current = readStatus(await this.requireCli()('status'))
      const startupChanged = next.startup !== this.settings.startup
      const repairLogin = next.startup === 'login' && next.keepRunning === this.settings.keepRunning && !this.login?.active()
      const changeLogin = (startupChanged && (next.startup === 'login' || this.settings.startup === 'login')) || repairLogin
      const priorLogin = changeLogin && !!this.login?.active()
      if (changeLogin && !this.login) throw new Error('当前系统不支持登录启动。')

      const temp = `${this.file}.${randomUUID()}.tmp`
      mkdirSync(dirname(this.file), { recursive: true })
      try {
        writeFileSync(temp, JSON.stringify(next), { mode: 0o600, flag: 'wx' })
        if (changeLogin) {
          const enabled = next.startup === 'login'
          this.login!.set(enabled)
          if (this.login!.active() !== enabled) throw new Error('Windows 未保存登录启动设置。')
        }
        renameSync(temp, this.file)
        this.settings = next
      } catch (error) {
        if (changeLogin && this.login?.active() !== priorLogin) this.login?.set(priorLogin)
        throw error
      } finally { rmSync(temp, { force: true }) }
      return this.view(current)
    })
  }

  control(action: unknown): Promise<MachineDaemonSnapshot> {
    if (action !== 'start' && action !== 'stop' && action !== 'restart' && action !== 'upgrade') return Promise.reject(new Error('连接服务命令无效。'))
    return this.enqueue(async () => this.view(readStatus(await this.requireCli()(action))))
  }

  connect(register: () => Promise<boolean>): Promise<MachineDaemonSnapshot> {
    return this.enqueue(async () => {
      const invoke = this.requireCli()
      const registered = await register()
      const current = readStatus(await invoke('status'))
      if (registered && current.status === 'stopped') {
        return this.view(readStatus(await invoke('start')))
      }
      return this.view(current)
    })
  }

  async logs(): Promise<string> { return (await this.requireCli()('logs')).trimEnd() }

  setRunner(input: unknown): Promise<MachineDaemonSnapshot> {
    if (typeof input !== 'boolean') return Promise.reject(new Error('远程运行设置无效。'))
    return this.enqueue(async () => {
      await this.requireCli()(input ? 'enableRunner' : 'disableRunner')
      return this.status()
    })
  }

  async startFor(trigger: 'application' | 'login'): Promise<void> {
    await this.enqueue(async () => {
      if (!this.invoke || (trigger === 'login' && (this.settings.startup !== 'login' || !this.login?.active()))) return
      const process = await this.status()
      if (process.canUpgrade || (process.status === 'stopped' && process.upgradeVersion)) {
        await this.invoke('upgrade')
      } else if (process.status === 'stopped') await this.invoke('start')
    })
  }

  async close(): Promise<void> {
    await this.enqueue(async () => {
      if (this.invoke && !this.settings.keepRunning) await this.invoke('stop')
    })
  }

  private view(process: MachineDaemonProcessStatus): MachineDaemonSnapshot {
    const canUpgrade = daemonIsRunning(process.status) && !process.upgradeVersion && (process.runningVersion
      ? isNewerRelease(this.version, process.runningVersion)
      : process.runnerEnabled === false)
    return { ...process, available: !!this.invoke, settings: { ...this.settings }, version: this.version,
      loginItemActive: this.settings.startup === 'login' ? this.login?.active() : undefined,
      canUpgrade: canUpgrade ? true : undefined }
  }

  private requireCli(): Invoke {
    if (!this.invoke) throw new Error('当前版本不包含 Windows 连接服务。')
    return this.invoke
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.tail.then(task)
    this.tail = result.catch(() => undefined)
    return result
  }
}
