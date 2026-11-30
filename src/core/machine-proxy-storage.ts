import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { crewMeshProfile } from './profile.ts'
import { validateMachineProxy, validateNetworkProxy } from '../shared/network-proxy.js'
import type { MachineProxySnapshot, NetworkProxySettings } from '../shared/network-proxy.js'

export function machineDataDirectory(): string {
  const override = process.env.CREWMESH_MACHINE_STATE_DIR
  if (override) {
    if (!isAbsolute(override)) throw new Error('机器数据目录必须是绝对路径。')
    return override
  }
  if (process.platform !== 'win32') return join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'crewmesh', 'machine-daemon')
  return join(crewMeshProfile(), 'machine-daemon')
}

export function machineDesktopProxyPath(): string { return join(machineDataDirectory(), 'desktop-proxy.json') }
function machineProxyPath(): string { return join(machineDataDirectory(), 'proxy-settings.json') }

function readSettings<T>(path: string, validate: (value: unknown) => T): T | undefined {
  let raw: string
  try { raw = readFileSync(path, 'utf8') }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error }
  return validate(JSON.parse(raw))
}

function writeSettings(path: string, value: object): void {
  mkdirSync(dirname(path), { recursive: true })
  const temp = `${path}.${randomUUID()}.tmp`
  try {
    writeFileSync(temp, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
    renameSync(temp, path)
  } finally { rmSync(temp, { force: true }) }
}

export function migrateDesktopProxy(legacyPath: string): string {
  const target = machineDesktopProxyPath()
  try { if (readSettings(target, validateNetworkProxy)) return target }
  catch { return target }
  let legacy: NetworkProxySettings | undefined
  try { legacy = readSettings(legacyPath, validateNetworkProxy) } catch { return target }
  if (legacy) writeSettings(target, legacy)
  return target
}

export function readMachineProxy(): MachineProxySnapshot {
  const settings: MachineProxySnapshot['settings'] = readSettings(machineProxyPath(), validateMachineProxy) ?? { mode: 'desktop' }
  return { settings, desktop: readDesktopProxy(settings.mode === 'desktop') }
}

export function setMachineProxy(input: unknown): MachineProxySnapshot {
  const settings = validateMachineProxy(input)
  // An independent override can repair the machine route even if desktop settings are unavailable.
  const desktop = readDesktopProxy(settings.mode === 'desktop')
  writeSettings(machineProxyPath(), settings)
  return { settings, desktop }
}

function readDesktopProxy(required: boolean): NetworkProxySettings {
  try { return readSettings(machineDesktopProxyPath(), validateNetworkProxy) ?? { mode: 'system' } }
  catch (error) { if (required) throw error; return { mode: 'system' } }
}

export function resolveMachineProxy(snapshot: MachineProxySnapshot): NetworkProxySettings {
  return snapshot.settings.mode === 'desktop' ? snapshot.desktop : validateNetworkProxy(snapshot.settings)
}
