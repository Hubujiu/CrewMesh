import type { CodexSession } from '../shared/codex-acp'
import type { LocalRunPolicy } from '../shared/local-run-policy'
import type { CodexInteractions } from './codex'

export interface CodexWorker {
  chatId: string
  context: string
  cwd: string
  key: string
  openedAt: number
  session: CodexSession
  interactions: { current?: CodexInteractions }
  managesWorkspaceReservation?: true
  reservationId?: string
}

type IdleWorker = CodexWorker & { idleSince: number; unsubscribe?: () => void }
type ClosingWorker = { worker: IdleWorker; done: Promise<void> }

export class CodexSessionPool {
  private readonly idle = new Map<string, IdleWorker>()
  private readonly closing = new Map<string, ClosingWorker>()
  private readonly failed = new Map<string, IdleWorker>()
  private timer?: ReturnType<typeof setTimeout>

  constructor(
    private readonly policy: () => LocalRunPolicy,
    private readonly onExit: (worker: CodexWorker) => void,
    private readonly onExitUnconfirmed: (worker: CodexWorker) => void,
    private readonly now = () => performance.now(),
  ) {}

  hasIdle(chatId: string): boolean { return this.idle.has(chatId) }

  async take(chatId: string, key?: string, nativeId?: string): Promise<CodexWorker | undefined> {
    const worker = this.idle.get(chatId)
    if (worker && key && key === worker.key && nativeId === worker.session.id && this.deadline(worker) > this.now()) {
      if (worker.session.idle) {
        this.idle.delete(chatId)
        worker.unsubscribe?.()
        this.schedule()
        return worker
      }
    }
    if (worker) await this.retire(worker)
    else if (this.failed.has(chatId)) await this.retire(this.failed.get(chatId)!)
    else await this.closing.get(chatId)?.done
  }

  async retain(worker: CodexWorker): Promise<void> {
    const entry: IdleWorker = { ...worker, idleSince: this.now() }
    this.idle.set(entry.chatId, entry)
    entry.unsubscribe = worker.session.onStateChange(() => {
      if (!worker.session.idle) void this.retire(entry).catch(() => undefined)
    })
    if (!worker.session.idle) { await this.retire(entry); return }
    await this.applyPolicy()
  }

  managesReservation(chatId: string, cwd: string): boolean {
    const worker = this.idle.get(chatId) ?? this.closing.get(chatId)?.worker
    return worker?.cwd === cwd && worker.managesWorkspaceReservation === true
  }

  async applyPolicy(): Promise<void> {
    const now = this.now()
    const newest = [...this.idle.values()].reverse()
    const limit = this.policy().maxConcurrent
    await Promise.allSettled(newest.filter((worker, index) => index >= limit || this.deadline(worker) <= now)
      .map(worker => this.retire(worker)))
    this.schedule()
  }

  async closeMatching(matches: (worker: CodexWorker) => boolean): Promise<boolean> {
    const pending = new Set([...this.closing.values()].filter(item => matches(item.worker)).map(item => item.done))
    for (const worker of this.idle.values()) {
      if (matches(worker)) pending.add(this.retire(worker))
    }
    for (const worker of this.failed.values()) {
      if (matches(worker)) pending.add(this.retire(worker))
    }
    const outcomes = await Promise.allSettled(pending)
    return outcomes.every(result => result.status === 'fulfilled')
  }

  private deadline(worker: IdleWorker): number {
    const policy = this.policy()
    return Math.min(worker.idleSince + policy.sessionIdleMinutes * 60_000, worker.openedAt + policy.sessionLifetimeMinutes * 60_000)
  }

  private retire(worker: IdleWorker): Promise<void> {
    this.idle.delete(worker.chatId)
    this.failed.delete(worker.chatId)
    worker.unsubscribe?.()
    const done = Promise.resolve().then(() => worker.session.dispose()).then(() => this.onExit(worker)).catch(error => {
      this.failed.set(worker.chatId, worker)
      this.onExitUnconfirmed(worker)
      throw error
    }).finally(() => this.closing.delete(worker.chatId))
    this.closing.set(worker.chatId, { worker, done })
    this.schedule()
    return done
  }

  private schedule(): void {
    clearTimeout(this.timer)
    if (!this.idle.size) return
    const next = Math.min(...[...this.idle.values()].map(worker => this.deadline(worker)))
    this.timer = setTimeout(() => { void this.applyPolicy() }, Math.max(1, Math.ceil(next - this.now())))
    this.timer.unref()
  }
}
