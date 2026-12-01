import { arch, hostname, platform } from 'node:os'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import spawn from 'cross-spawn'
import { machineFetch } from './machine-proxy.js'
import { machineConversationTaskCliPath } from '../shared/cli-tasks.js'
import { machineSkillClaimPath, machineSkillReadPath, maxSharedSkillUploadBytes } from '../shared/space-skills.js'
import { machineEventsPath, readTeamEvents } from '../shared/team-events.js'
import type { MachineQueueEvent } from '../shared/team-events.js'
import { machineExecutionClaimPath, machineWorkspaceClaimPath } from '../shared/machines.js'
import { crewWorkspaceFileResponseBytes, machineCrewFileReadPath } from '../shared/crew-workspace.js'
import { machineConfiguredConversationClaimPath, machineConversationAttachmentPath, machineConversationClaimPath, maxConversationAttachmentBytes } from '../shared/conversation-execution.js'
import { managedCrewClaimPath, managedCrewResultBytes, managedCrewTimeoutMs, managedCrewToolPath } from '../shared/crew-integrations.js'

export class MachineConnectionError extends Error {}
export class MachineRevoked extends MachineConnectionError {}
export class MachineHttpError extends MachineConnectionError { constructor(readonly status: number, message: string) { super(message) } }

export async function streamMachineQueue(server: URL, token: string, receive: (queue: MachineQueueEvent) => void, signal: AbortSignal) {
  const connection = new AbortController()
  const timeout = setTimeout(() => connection.abort(), 10_000)
  try {
    const { response, close } = await machineFetch(new URL(machineEventsPath, server), {
      method: 'GET', redirect: 'error', signal: AbortSignal.any([signal, connection.signal]),
      headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
    })
    clearTimeout(timeout)
    try {
      if (response.status === 401) throw new MachineRevoked('机器连接已撤销。')
      if (response.status === 404 || response.status === 405) throw new MachineConnectionError('请升级团队服务以接收机器运行事件。')
      if (!response.ok) throw new MachineConnectionError('无法订阅机器运行事件。')
      await readTeamEvents(response, value => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new MachineConnectionError('机器运行事件无效。')
        const queue = value as Record<string, unknown>
        for (const key of ['ordinary', 'workflow', 'running']) {
          if (queue[key] !== undefined && (typeof queue[key] !== 'string' || queue[key].length > 256)) throw new MachineConnectionError('机器运行事件无效。')
        }
        receive(queue as MachineQueueEvent)
      }, signal)
    } finally { await close() }
  } finally { clearTimeout(timeout) }
}

export async function readCode(env: NodeJS.ProcessEnv): Promise<string> {
  if (env.CREWMESH_MACHINE_CODE !== undefined) return env.CREWMESH_MACHINE_CODE.trim()
  if (process.stdin.isTTY) process.stderr.write('请输入配对码，按 Enter 连接。\n')
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false })
  try { for await (const line of input) return line.trim() }
  finally { input.close() }
  return ''
}

function codexVersion(env: NodeJS.ProcessEnv): string | undefined {
  const { CREWMESH_MACHINE_CODE: _code, CREWMESH_TOKEN: _token, ELECTRON_RUN_AS_NODE: _runAsNode, ...probeEnv } = env
  const result = spawn.sync('codex', ['--version'], { env: probeEnv, windowsHide: true, encoding: 'utf8', timeout: 3000, maxBuffer: 2048 })
  if (result.status !== 0) return undefined
  return /^codex-cli (\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.+-]+)?)\s*$/m.exec(result.stdout ?? '')?.[1]
}

export async function post(server: URL, path: string, data: object, token?: string, useMachineProxy = false, signal?: AbortSignal): Promise<Record<string, unknown>> {
  let response: Response
  let close: (() => Promise<void>) | undefined
  try {
    const url = new URL(path, server)
    const timeout = AbortSignal.timeout(path === managedCrewToolPath ? managedCrewTimeoutMs : path === machineSkillReadPath || path === machineCrewFileReadPath || path === machineConversationAttachmentPath ? 15_000 : useMachineProxy ? 3500 : 5000)
    const init: RequestInit = { method: 'POST', redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(data),
    }
    if (useMachineProxy) { const result = await machineFetch(url, init); response = result.response; close = result.close }
    else response = await fetch(url, init)
  } catch (error) { throw new MachineConnectionError(useMachineProxy && error instanceof Error ? error.message : '无法连接机器服务。') }
  try {
    if (response.status === 401 && token) throw new MachineRevoked('机器连接已撤销。')
    if (!response.ok && path !== managedCrewToolPath) throw new MachineHttpError(response.status, token ? `机器状态发送失败（HTTP ${response.status}）。` : `配对失败（HTTP ${response.status}），请检查配对码和组织权限。`)
    const reader = response.body?.getReader()
    if (!reader) throw new MachineConnectionError('机器服务返回空响应。')
    const maximum = path === machineSkillReadPath ? maxSharedSkillUploadBytes : path === machineCrewFileReadPath ? crewWorkspaceFileResponseBytes :
      path === machineConversationAttachmentPath ? Math.ceil(maxConversationAttachmentBytes / 3) * 4 + 256 :
      path === machineConversationTaskCliPath ? 16 * 1024 * 1024 :
      path === managedCrewToolPath ? managedCrewResultBytes : ['/api/machines/runs/claim', '/api/machines/runs/claim-with-policy', machineSkillClaimPath, machineExecutionClaimPath, machineWorkspaceClaimPath, managedCrewClaimPath, machineConversationClaimPath, machineConfiguredConversationClaimPath].includes(path) ? 409_600 : 4096
    const chunks: Uint8Array[] = []
    let size = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.length
        if (size > maximum) { await reader.cancel(); throw new MachineConnectionError('机器服务响应过大。') }
        chunks.push(value)
      }
      const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
      const result = value as Record<string, unknown>
      if (!response.ok) throw new MachineHttpError(response.status, typeof result.error === 'string' ? result.error.slice(0, 300) : '小队工具调用未完成。')
      return result
    } catch (error) {
      if (error instanceof MachineConnectionError) throw error
      throw new MachineConnectionError('机器服务响应无效。')
    } finally { reader.releaseLock() }
  } finally { await close?.() }
}

export function interval(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1000 || value > 120_000) throw new MachineConnectionError('机器服务返回无效的心跳间隔。')
  return value
}

export async function enrollMachine(server: URL, requestedName: string | undefined, env: NodeJS.ProcessEnv, suppliedCode?: string, useMachineProxy = false): Promise<{ machineId: string; token: string; heartbeatMs: number }> {
  const code = suppliedCode ?? await readCode(env)
  if (!/^[A-Za-z0-9_-]{32}$/.test(code)) throw new MachineConnectionError('请输入有效的配对码。')
  const name = (requestedName ?? hostname()).trim()
  if (!name || name.length > 128 || /[\x00-\x1f\x7f]/.test(name)) throw new MachineConnectionError('请输入有效的机器名称。')
  const version = codexVersion(env)
  const enrolled = await post(server, '/api/machines/enroll', { code, name, platform: platform(), architecture: arch(), codexVersion: version }, undefined, useMachineProxy)
  const { machineId, token } = enrolled
  if (typeof machineId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(machineId) || typeof token !== 'string' || !/^mach_[A-Za-z0-9_-]{43}$/.test(token)) {
    throw new MachineConnectionError('机器服务返回无效的配对结果。')
  }
  return { machineId, token, heartbeatMs: interval(enrolled.heartbeatMs) }
}

export async function connectMachine(server: URL, requestedName: string | undefined, env: NodeJS.ProcessEnv): Promise<void> {
  const { machineId, token, heartbeatMs } = await enrollMachine(server, requestedName, env)
  let wait = heartbeatMs
  let unavailable = false
  let revoked = false
  const controller = new AbortController()
  const stop = () => controller.abort()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  process.stdout.write(`机器已连接 ${machineId}。按 Ctrl+C 停止。\n`)
  try {
    while (!controller.signal.aborted) {
      await delay(wait, undefined, { signal: controller.signal }).catch(() => undefined)
      if (controller.signal.aborted) break
      try {
        wait = interval((await post(server, '/api/machines/presence', {}, token)).heartbeatMs)
        if (unavailable) process.stdout.write('机器连接已恢复。\n')
        unavailable = false
      } catch (error) {
        if (error instanceof MachineRevoked) { revoked = true; process.stdout.write(`${error.message}\n`); break }
        if (!unavailable) process.stderr.write('机器连接暂时中断，正在重试。\n')
        unavailable = true
        wait = Math.min(60_000, wait * 2)
      }
    }
  } finally {
    process.removeListener('SIGINT', stop)
    process.removeListener('SIGTERM', stop)
    if (!revoked) await post(server, '/api/machines/presence', { offline: true }, token).catch(() => undefined)
  }
}

