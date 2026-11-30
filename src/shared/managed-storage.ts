export type ManagedCleanupStatus = 'completed' | 'cancelled' | 'archived'
export interface ManagedWorkspaceCandidate { path: string; updatedAt: number; status?: ManagedCleanupStatus }
export type ManagedCleanupFilter = { mode: 'cache' } | { mode: 'age'; days: number } | { mode: 'status'; statuses: ManagedCleanupStatus[] } | { mode: 'all' }
export interface ManagedCleanupPreview { token: string; workspaceCount: number; cacheCount: number; bytes: number }
export interface ManagedCleanupResult { removedWorkspaces: number; removedCaches: number; reclaimedBytes: number; skipped: number }
export type ManagedWorkspaceRemove = (beforeDelete?: () => void) => Promise<boolean>
export interface ManagedFullCleanupWorkspace { path: string; title: string; stamp: string; activeCount: number; queuedCount: number }
export interface ManagedFullCleanupPreview extends ManagedCleanupPreview {
  activeCount: number
  queuedCount: number
  workspaces: Omit<ManagedFullCleanupWorkspace, 'stamp'>[]
}
export interface ManagedFullCleanupResult extends ManagedCleanupResult { stoppedRuns: number; cancelledQueued: number }
export const minimumRepositoryRetentionDays = 30
export interface ManagedStoragePolicy { enabled: boolean; intervalHours: number; retentionDays: number; minFreeGiB: number; cacheLimitGiB: number; managedLimitGiB?: number; repositoryRetentionDays?: number }
export interface ManagedStorageState extends ManagedStoragePolicy { lastCleanupAt?: number; nextCleanupAt?: number; lastError?: string; capacity?: { checkedAt: number; limitBytes: number; usedBytes?: number; incomplete: boolean; reclaimedBytes: number } }
export interface ManagedStorageMetrics { disposableBytes: number; disposableCount: number; disposableIncomplete?: boolean; repositoryBytes?: number; repositoryCount?: number; repositoryIncomplete?: boolean }
