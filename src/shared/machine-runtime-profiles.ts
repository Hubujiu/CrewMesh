import type { CodexStatus } from './assistant.js'

export const machineRuntimeProtocols = { codex: 'Codex 兼容' } as const
export type MachineRuntimeProtocol = keyof typeof machineRuntimeProtocols

export const machineRuntimeIcons = { terminal: '终端', box: '容器', monitor: '设备', chip: '芯片' } as const
export type MachineRuntimeIcon = keyof typeof machineRuntimeIcons

export const maxMachineRuntimeName = 64
export const maxMachineRuntimeDescription = 300

export interface MachineRuntimeInput {
  name: string
  protocol: MachineRuntimeProtocol
  command: string
  description: string
  icon?: MachineRuntimeIcon
}

export interface MachineRuntimeProfile extends MachineRuntimeInput {
  id: string
}

export interface MachineRuntimeProfiles {
  items: MachineRuntimeProfile[]
  activeId?: string
}

export type MachineRuntimeProfileCommand =
  | { type: 'save'; id?: string; input: MachineRuntimeInput }
  | { type: 'activate'; id: string | null }
  | { type: 'test' | 'remove'; id: string }

export interface MachineRuntimeProfileResult {
  profile?: MachineRuntimeProfile
  status?: CodexStatus
}

export function activeMachineRuntime(profiles: MachineRuntimeProfiles | undefined) {
  return profiles?.items.find(profile => profile.id === profiles.activeId)
}
