import { isAbsolute } from 'node:path'
import type { CodexRuntimeLaunch } from '../shared/codex-launch'
import { machineRuntimeIcons, machineRuntimeProtocols, maxMachineRuntimeDescription, maxMachineRuntimeName } from '../shared/machine-runtime-profiles'
import type { MachineRuntimeInput, MachineRuntimeProtocol, MachineRuntimeProfile } from '../shared/machine-runtime-profiles'
import { detectCodex, verifyCodexAppServer } from './codex'

export function normalizeMachineRuntime(input: MachineRuntimeInput): MachineRuntimeInput {
  if (!input || typeof input.protocol !== 'string' || !Object.hasOwn(machineRuntimeProtocols, input.protocol)) {
    throw new Error('请选择受支持的兼容协议。')
  }
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (!name || name.length > maxMachineRuntimeName || /[\r\n\0]/.test(name)) throw new Error('请填写有效的 Runtime 显示名称。')
  const description = typeof input.description === 'string' ? input.description.trim() : ''
  if (description.length > maxMachineRuntimeDescription || description.includes('\0')) throw new Error('Runtime 描述无效。')
  const command = (typeof input.command === 'string' ? input.command.trim() : '').replace(/^"([^"]+)"$/, '$1')
  if (command.length > 32_767 || /[\r\n\0"]/.test(command) || (command !== 'codex' && !isAbsolute(command))) {
    throw new Error('请填写 codex 或程序的绝对文件路径。')
  }
  if (input.icon !== undefined && (typeof input.icon !== 'string' || !Object.hasOwn(machineRuntimeIcons, input.icon))) {
    throw new Error('请选择有效的 Runtime 图标。')
  }
  return { name, protocol: input.protocol, command, description, icon: input.icon }
}

async function probeCodexRuntime(profile: MachineRuntimeProfile, cwd: string, launch: CodexRuntimeLaunch) {
  const expected = profile.command === 'codex' ? undefined : profile.command
  const result = await detectCodex(expected, launch)
  const installation = result.installation
  if (installation?.via !== 'executable' || (expected && installation.command !== expected)) {
    throw new Error(result.status.detail ?? '无法使用所选的 Codex 兼容程序。')
  }
  await verifyCodexAppServer(installation, cwd, launch)
  return { ...result, installation }
}

const runtimeProbes = { codex: probeCodexRuntime } satisfies Record<MachineRuntimeProtocol, typeof probeCodexRuntime>

export function probeMachineRuntime(profile: MachineRuntimeProfile, cwd: string, launch: CodexRuntimeLaunch) {
  if (!Object.hasOwn(runtimeProbes, profile.protocol)) throw new Error('该 Runtime 协议暂不可用。')
  return runtimeProbes[profile.protocol](profile, cwd, launch)
}
