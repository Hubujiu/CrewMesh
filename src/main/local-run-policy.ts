import { cpus, freemem } from 'node:os'
import type { LocalRunPolicy } from '../shared/local-run-policy'

type CpuTimes = { idle: number; total: number }
type Metrics = { freeMemory: () => number; cpuTimes: () => CpuTimes; now: () => number }

function cpuTimes(): CpuTimes {
  return cpus().reduce((sum, cpu) => ({
    idle: sum.idle + cpu.times.idle,
    total: sum.total + cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq,
  }), { idle: 0, total: 0 })
}

// Maximum average host CPU utilization: conservative 50%, balanced 70%, performance 90%.
const loadThresholds = { conservative: 0.5, balanced: 0.7, performance: 0.9 }
const sampleIntervalMs = 1000

export class LocalRunGovernor {
  private readonly metrics: Metrics
  private sample?: CpuTimes
  private sampledAt = 0
  private utilization?: number

  constructor(metrics: Partial<Metrics> = {}) {
    this.metrics = { freeMemory: freemem, cpuTimes, now: Date.now, ...metrics }
  }

  reason(policy: LocalRunPolicy, occupied: number): 'capacity' | 'memory' | 'load' | undefined {
    if (policy.loadGuard) this.sampleCpu()
    if (occupied >= policy.maxConcurrent) return 'capacity'
    // Always allow one run, even when a resource guard is active.
    if (occupied <= 0) return undefined
    if (policy.memoryGuard && this.metrics.freeMemory() < policy.minFreeMemoryMiB * 1024 * 1024) return 'memory'
    if (policy.loadGuard && (this.utilization === undefined || this.utilization >= loadThresholds[policy.loadPolicy])) return 'load'
    return undefined
  }

  private sampleCpu(): void {
    const now = this.metrics.now()
    if (this.sample && now - this.sampledAt < sampleIntervalMs && now >= this.sampledAt) return
    const next = this.metrics.cpuTimes()
    if (this.sample) {
      const total = next.total - this.sample.total
      const idle = next.idle - this.sample.idle
      this.utilization = total > 0 && idle >= 0 && idle <= total ? 1 - idle / total : undefined
    }
    this.sample = next
    this.sampledAt = now
  }
}
