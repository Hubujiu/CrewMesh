import { validateCodexParameters } from './codex-launch.js'
import type { CodexEnvironmentEdit, CodexLaunchParameter } from './codex-launch.js'

export interface AgentWorkHours { enabled: boolean; days: number[]; start: string; end: string; timeZone: string }
export interface AgentRunLimits { taskConcurrency?: number; chatConcurrency?: number; queueTimeoutHours?: number; workHours?: AgentWorkHours }
export interface AgentLocalRuntimeSettings { parameters?: CodexLaunchParameter[]; environment?: string[]; limits?: AgentRunLimits }
export const agentLocalRuntimeFields = ['parameters', 'environment', 'workHours'] as const
export type AgentLocalRuntimeField = typeof agentLocalRuntimeFields[number]
export interface AgentLocalRuntimeInput { parameters?: CodexLaunchParameter[]; environment?: CodexEnvironmentEdit[]; limits?: AgentRunLimits; inheritance?: Partial<Record<AgentLocalRuntimeField, 'parent' | 'local'>> }
export const defaultAgentQueueTimeoutHours = 24

export function validateAgentRunLimits(input: unknown): AgentRunLimits {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['taskConcurrency', 'chatConcurrency', 'queueTimeoutHours', 'workHours'].includes(key))) throw new Error('运行限制无效。')
  const limits = input as AgentRunLimits
  for (const key of ['taskConcurrency', 'chatConcurrency', 'queueTimeoutHours'] as const) {
    const value = limits[key]
    if (value !== undefined && (!Number.isInteger(value) || value < 1 || value > (key === 'queueTimeoutHours' ? 168 : 20))) throw new Error('运行限制超出允许范围。')
  }
  if (limits.workHours !== undefined) {
    const hours = limits.workHours
    if (!hours || typeof hours !== 'object' || Array.isArray(hours) || Object.keys(hours).some(key => !['enabled', 'days', 'start', 'end', 'timeZone'].includes(key)) || typeof hours.enabled !== 'boolean' || !Array.isArray(hours.days) || !hours.days.length || hours.days.some(day => !Number.isInteger(day) || day < 0 || day > 6) || new Set(hours.days).size !== hours.days.length || typeof hours.start !== 'string' || typeof hours.end !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hours.start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hours.end) || hours.start === hours.end || typeof hours.timeZone !== 'string' || !hours.timeZone) throw new Error('工作时间设置无效。')
    try { new Intl.DateTimeFormat('en-US', { timeZone: hours.timeZone }) } catch { throw new Error('工作时间时区无效。') }
    return { ...limits, workHours: { ...hours, days: [...hours.days] } }
  }
  return { ...limits }
}

/** Evaluate the recurring window in its saved zone, including overnight windows. */
export function isAgentWorkHoursOpen(hours: AgentWorkHours | undefined, now: number): boolean {
  if (!hours?.enabled) return true
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: hours.timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  const part = (type: string) => parts.find(item => item.type === type)?.value ?? ''
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(part('weekday'))
  const minute = Number(part('hour')) * 60 + Number(part('minute'))
  const toMinutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3))
  const start = toMinutes(hours.start), end = toMinutes(hours.end)
  if (start < end) return hours.days.includes(day) && minute >= start && minute < end
  return (hours.days.includes(day) && minute >= start) || (hours.days.includes((day + 6) % 7) && minute < end)
}

export function parseAgentLaunchParameters(text: string): CodexLaunchParameter[] {
  if (typeof text !== 'string' || text.length > 24_000) throw new Error('Codex 参数无效。')
  const rows = text.split(/\r?\n/).filter(line => line.trim()).map(line => {
    const flag = /^--(enable|disable)\s+([a-z][a-z0-9_]*)$/.exec(line.trim())
    if (flag) return { key: `features.${flag[2]}`, value: String(flag[1] === 'enable') }
    let assignment = line.trim().replace(/^(?:-c\s+|--config(?:\s+|=))/, '')
    if (assignment[0] === assignment.at(-1) && (assignment[0] === "'" || assignment[0] === '"')) assignment = assignment.slice(1, -1)
    const match = /^([a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)*)(?:\s*=\s*|\s+)(.+)$/.exec(assignment)
    if (!match) throw new Error('请填写 key=value。')
    const [, key, value] = match
    if (value.startsWith('[')) return { key, value }
    if (/^'[^']*'$/.test(value)) return { key, value: value.slice(1, -1) }
    if (value.startsWith('"')) {
      try { return { key, value: JSON.parse(value) as string } }
      catch { throw new Error('参数的引号无效。') }
    }
    if (/\s|['"=]/.test(value)) throw new Error('含空格的参数值需要使用引号。')
    return { key, value }
  })
  return validateCodexParameters(rows)
}
