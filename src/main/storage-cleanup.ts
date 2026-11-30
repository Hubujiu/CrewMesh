import type { BrowserCacheCleanupSettings, BrowserCacheCleanupState } from '../shared/application-api.js'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export interface BrowserCacheCleanupOptions {
  now?: () => number
  setTimeout?: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>
  clearTimeout?: (timer: ReturnType<typeof setTimeout>) => void
}

const HOUR = 60 * 60 * 1000
const MAX_DELAY = 2_147_483_647
const DEFAULT_INTERVAL = 24
const MAX_DATE = 8_640_000_000_000_000

function dueAfter(time: number, delay: number): number { return Math.min(MAX_DATE, time + delay) }

function validTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_DATE
}

function settingsOf(input: unknown): BrowserCacheCleanupSettings {
  if (!input || typeof input !== 'object' || !('enabled' in input) || !('intervalHours' in input)
    || typeof input.enabled !== 'boolean' || typeof input.intervalHours !== 'number'
    || !Number.isInteger(input.intervalHours) || input.intervalHours < 1 || input.intervalHours > 720) {
    throw new Error('缓存清理设置无效，清理间隔须为 1 至 720 小时的整数。')
  }
  return { enabled: input.enabled, intervalHours: input.intervalHours }
}

export class BrowserCacheCleanup {
  private readonly filePath: string
  private readonly clearCache: () => Promise<void>
  private state: BrowserCacheCleanupState = { enabled: false, intervalHours: DEFAULT_INTERVAL }
  private timer?: ReturnType<typeof setTimeout>
  private running = false
  private inFlight?: Promise<void>
  private readonly now: () => number
  private readonly scheduleTimer: NonNullable<BrowserCacheCleanupOptions['setTimeout']>
  private readonly cancelTimer: NonNullable<BrowserCacheCleanupOptions['clearTimeout']>

  constructor(filePath: string, clearCache: () => Promise<void>, options: BrowserCacheCleanupOptions = {}) {
    this.filePath = filePath
    this.clearCache = clearCache
    this.now = options.now ?? Date.now
    this.scheduleTimer = options.setTimeout ?? setTimeout
    this.cancelTimer = options.clearTimeout ?? clearTimeout
    try {
      const saved: unknown = JSON.parse(readFileSync(filePath, 'utf8'))
      const settings = settingsOf(saved)
      const value = saved as Record<string, unknown>
      this.state = { ...settings,
        ...(validTime(value.lastClearedAt) ? { lastClearedAt: value.lastClearedAt } : {}),
        ...(typeof value.lastError === 'string' ? { lastError: value.lastError.slice(0, 240) } : {}),
        ...(settings.enabled && validTime(value.nextCleanupAt) ? { nextCleanupAt: value.nextCleanupAt } : {}) }
      if (settings.enabled && this.state.nextCleanupAt === undefined) {
        this.state.nextCleanupAt = this.state.lastClearedAt !== undefined
          ? dueAfter(this.state.lastClearedAt, settings.intervalHours * HOUR) : dueAfter(this.now(), settings.intervalHours * HOUR)
      }
    } catch { /* Missing or damaged preferences remain opt-in. */ }
  }

  get(): BrowserCacheCleanupState { return { ...this.state } }

  async set(input: unknown): Promise<BrowserCacheCleanupState> {
    const settings = settingsOf(input)
    const previous = this.state
    const next: BrowserCacheCleanupState = { ...previous, ...settings }
    if (!settings.enabled) delete next.nextCleanupAt
    else if (!previous.enabled) next.nextCleanupAt = dueAfter(this.now(), settings.intervalHours * HOUR)
    else if (settings.intervalHours !== previous.intervalHours) {
      next.nextCleanupAt = previous.lastClearedAt !== undefined
        ? dueAfter(previous.lastClearedAt, settings.intervalHours * HOUR) : dueAfter(this.now(), settings.intervalHours * HOUR)
    }
    try { this.save(next) } catch { throw new Error('无法保存缓存清理设置。') }
    this.state = next
    this.reschedule()
    return this.get()
  }

  clear(): Promise<void> {
    if (this.inFlight) return this.inFlight
    this.cancelScheduled()
    const attempt = this.performClear()
    this.inFlight = attempt
    void attempt.finally(() => {
      if (this.inFlight === attempt) this.inFlight = undefined
      this.reschedule()
    }).catch(() => {})
    return attempt
  }

  start(): void { this.running = true; this.reschedule() }
  stop(): void { this.running = false; this.cancelScheduled() }

  private async performClear(): Promise<void> {
    try {
      await this.clearCache()
    } catch {
      const next = { ...this.state, lastError: '清理浏览器缓存失败，请稍后重试。' }
      if (next.enabled) next.nextCleanupAt = dueAfter(this.now(), HOUR)
      this.state = next
      try { this.save(next) } catch { /* Retain the failure and retry time in memory. */ }
      throw new Error(next.lastError)
    }
    const now = this.now()
    const next = { ...this.state, lastClearedAt: now }
    delete next.lastError
    if (next.enabled) next.nextCleanupAt = dueAfter(now, next.intervalHours * HOUR)
    else delete next.nextCleanupAt
    try { this.save(next) } catch {
      this.state = { ...this.state, lastError: '缓存已清理，但无法保存清理时间。' }
      if (this.state.enabled) this.state.nextCleanupAt = dueAfter(now, HOUR)
      throw new Error(this.state.lastError)
    }
    this.state = next
  }

  private save(value: BrowserCacheCleanupState): void {
    const temp = `${this.filePath}.${randomUUID()}.tmp`
    mkdirSync(dirname(this.filePath), { recursive: true })
    try {
      writeFileSync(temp, JSON.stringify(value), { encoding: 'utf8', mode: 0o600, flag: 'wx' })
      renameSync(temp, this.filePath)
    } finally { rmSync(temp, { force: true }) }
  }

  private cancelScheduled(): void {
    if (this.timer !== undefined) this.cancelTimer(this.timer)
    this.timer = undefined
  }

  private reschedule(): void {
    this.cancelScheduled()
    if (!this.running || !this.state.enabled || this.state.nextCleanupAt === undefined || this.inFlight) return
    const delay = Math.min(MAX_DELAY, Math.max(0, this.state.nextCleanupAt - this.now()))
    this.timer = this.scheduleTimer(() => {
      this.timer = undefined
      if (!this.running || !this.state.enabled) return
      if (this.state.nextCleanupAt !== undefined && this.state.nextCleanupAt > this.now()) { this.reschedule(); return }
      void this.clear().catch(() => {})
    }, delay)
    this.timer.unref?.()
  }
}
