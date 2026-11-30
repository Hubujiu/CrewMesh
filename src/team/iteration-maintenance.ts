import type { TeamStore } from './store.js'

export type IterationMaintenanceOptions = {
  intervalMs?: number
  now?: () => Date
  onError?: (error: unknown) => void
}

export function startIterationMaintenance(
  store: Pick<TeamStore, 'maintainAutomaticIterations'>,
  { intervalMs = 60_000, now = () => new Date(), onError = error => console.error('Automatic iteration maintenance failed:', error) }: IterationMaintenanceOptions = {},
  onUpdate?: () => Promise<unknown>,
): () => void {
  const maintain = () => {
    try {
      if (store.maintainAutomaticIterations(now()) && onUpdate) void onUpdate().catch(onError)
    } catch (error) {
      onError(error)
    }
  }
  maintain()
  const timer = setInterval(maintain, intervalMs)
  timer.unref()
  return () => clearInterval(timer)
}
