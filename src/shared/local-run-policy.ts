export type LocalRunPolicy = {
  maxConcurrent: number
  sessionIdleMinutes: number
  sessionLifetimeMinutes: number
  memoryGuard: boolean
  minFreeMemoryMiB: number
  loadGuard: boolean
  loadPolicy: 'conservative' | 'balanced' | 'performance'
  allowWorkflows: boolean
}

export const defaultLocalRunPolicy: LocalRunPolicy = {
  maxConcurrent: 2,
  sessionIdleMinutes: 10,
  sessionLifetimeMinutes: 120,
  memoryGuard: false,
  minFreeMemoryMiB: 300,
  loadGuard: false,
  loadPolicy: 'balanced',
  allowWorkflows: true,
}

export const maxSessionIdleMinutes = 1_440
export const maxSessionLifetimeMinutes = 10_080

export function validateLocalRunPolicy(input: unknown): LocalRunPolicy {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('本地运行设置无效。')
  const value = input as Record<string, unknown>
  const idle = Object.hasOwn(value, 'sessionIdleMinutes') ? value.sessionIdleMinutes : defaultLocalRunPolicy.sessionIdleMinutes
  const lifetime = Object.hasOwn(value, 'sessionLifetimeMinutes') ? value.sessionLifetimeMinutes : defaultLocalRunPolicy.sessionLifetimeMinutes
  if (Object.keys(value).some(key => !(key in defaultLocalRunPolicy)) ||
      !Number.isSafeInteger(value.maxConcurrent) || (value.maxConcurrent as number) < 1 || (value.maxConcurrent as number) > 20 ||
      !Number.isSafeInteger(idle) || (idle as number) < 0 || (idle as number) > maxSessionIdleMinutes ||
      !Number.isSafeInteger(lifetime) || (lifetime as number) < 1 || (lifetime as number) > maxSessionLifetimeMinutes ||
      typeof value.memoryGuard !== 'boolean' || !Number.isSafeInteger(value.minFreeMemoryMiB) || (value.minFreeMemoryMiB as number) < 0 || (value.minFreeMemoryMiB as number) > 1048576 ||
      typeof value.loadGuard !== 'boolean' || !['conservative', 'balanced', 'performance'].includes(value.loadPolicy as string) ||
      typeof value.allowWorkflows !== 'boolean') throw new Error('本地运行设置无效。')
  return { maxConcurrent: value.maxConcurrent as number, sessionIdleMinutes: idle as number, sessionLifetimeMinutes: lifetime as number,
    memoryGuard: value.memoryGuard, minFreeMemoryMiB: value.minFreeMemoryMiB as number,
    loadGuard: value.loadGuard, loadPolicy: value.loadPolicy as LocalRunPolicy['loadPolicy'], allowWorkflows: value.allowWorkflows }
}
