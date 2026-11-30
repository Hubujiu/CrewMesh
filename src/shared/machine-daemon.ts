export type DaemonStartup = 'application' | 'login'
export type MachineDaemonAction = 'start' | 'stop' | 'restart' | 'upgrade'

export interface MachineDaemonSettings {
  startup: DaemonStartup
  keepRunning: boolean
}

export interface MachineDaemonProcessStatus {
  status: 'unpaired' | 'stopped' | 'starting' | 'online' | 'retrying' | 'revoked'
  machineId?: string
  runnerEnabled?: boolean
  startedAt?: number
  runningVersion?: string
  upgradeVersion?: string
  lastError?: string
  logPath?: string
}

export function inheritMachineVariable(name: string): boolean {
  return !/^CREWMESH_/i.test(name) || /^CREWMESH_(?:MACHINE_STATE_DIR|PROFILE_DIR|RUNNER_REPOSITORIES)$/i.test(name)
}

export function daemonIsRunning(status: MachineDaemonProcessStatus['status']): boolean {
  return status === 'starting' || status === 'online' || status === 'retrying'
}

export interface MachineDaemonSnapshot extends MachineDaemonProcessStatus {
  available: boolean
  settings: MachineDaemonSettings
  version: string
  loginItemActive?: boolean
  canUpgrade?: true
}
