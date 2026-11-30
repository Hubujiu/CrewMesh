import type { LocalStorageInfo, Snapshot } from '../shared/application-api'
import { statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { Assistant } from '../main/assistant'
import { measureDeviceStorage } from '../main/device-storage'
import { SkillLibrary } from '../main/ecosystem'
import { GitRepositoryCache, pruneStorageRepositoryCaches } from '../main/git-repository-cache'
import { History } from '../main/history'
import { teamStorageDirectory } from '../main/storage-location'
import { ManagedStorageCleanup } from '../main/managed-storage'
import { remoteWorkspace, WorkspaceSession } from '../main/workspace'
import { machineDataDirectory } from './machine-proxy-storage.ts'
import { machineRunPolicyStorage } from './machine-workflow-storage.ts'
import { sessionCredentials } from './session-credentials'
import type { CoreCredentials } from './credentials'

type WorkspaceOptions = {
  profile: string
  storagePath: string
  server: string
  agentCliPath?: string
  credentials: CoreCredentials
  fetch: typeof fetch
  publish: (snapshot: Snapshot) => void
  otherWorkspaces: () => Assistant[]
}

export async function openCoreWorkspace(options: WorkspaceOptions) {
  const { profile, storagePath, server, credentials, fetch } = options
  const dataDir = teamStorageDirectory(storagePath, server)
  const history = new History(join(dataDir, 'execution-cache.json'))
  let service: Assistant | undefined
  try {
    const workspace = new WorkspaceSession(remoteWorkspace(server, fetch), join(dataDir, 'workspace-accounts.json'),
      server, sessionCredentials(profile, credentials))
    const workspaceRoot = join(dataDir, 'runtime-workspaces', 'codex')
    const repositoryCache = new GitRepositoryCache(join(dataDir, 'repository-cache'))
    const assistant = service = new Assistant(history, workspace, workspaceRoot, new SkillLibrary(join(dataDir, 'skills')),
      options.publish, fetch, credentials, options.agentCliPath, repositoryCache,
      process.platform === 'win32' ? machineRunPolicyStorage : undefined, undefined, join(profile, 'repository-collaboration'), options.otherWorkspaces)
    await assistant.initialize()
    const daemonRoot = join(machineDataDirectory(), 'runner-workspaces')
    const managed = new ManagedStorageCleanup({ workspaceRoot, daemonRoot,
      statePath: join(profile, 'managed-storage-cleanup.json'),
      repositoryCache: { metrics: () => repositoryCache.metrics(), prune: days => pruneStorageRepositoryCaches(storagePath, days) },
      measureManagedStorage: () => measureDeviceStorage(storagePath, daemonRoot, undefined, 'managed'),
      workspaceCandidates: () => assistant.managedStorageCandidates(),
      withWorkspaceRemoval: (candidate, remove) => assistant.withManagedWorkspaceRemoval(candidate, remove) })
    type StorageMeasurement = Omit<LocalStorageInfo, 'cacheBytes'>
    let lastMeasurement: StorageMeasurement | undefined
    let measuring: Promise<StorageMeasurement> | undefined
    async function measureStorage(): Promise<StorageMeasurement> {
      const [data, disk, usage] = await Promise.all([
        measureDeviceStorage(storagePath, daemonRoot), statfs(storagePath).catch(() => undefined), managed.metrics(false),
      ])
      const { history, skills, workspaces, repositories, daemonRuns } = data.categories
      return {
        profilePath: storagePath, dataBytes: data.bytes, dataIncomplete: data.incomplete,
        categories: { history, skills, workspaces }, scannedAt: Date.now(),
        freeBytes: disk && (disk.frsize || disk.bsize) * disk.bavail, managed: usage,
        device: { serviceCount: data.serviceCount, repositoryBytes: repositories, daemonRunBytes: daemonRuns },
      }
    }
    return {
      dataDir, workspace, assistant, managed,
      async storageInfo(useLastMeasurement: boolean): Promise<StorageMeasurement> {
        const previousMeasurement = lastMeasurement ?? measuring
        if (useLastMeasurement && previousMeasurement) return previousMeasurement
        const scan = measuring = measureStorage()
        try {
          const result = await scan
          if (measuring === scan) lastMeasurement = result
          return result
        } finally {
          if (measuring === scan) measuring = undefined
        }
      },
      async close() {
        await Promise.allSettled([managed.close(), assistant.close()])
      },
    }
  } catch (error) {
    await service?.close().catch(() => undefined)
    throw error
  }
}

export type CoreWorkspace = Awaited<ReturnType<typeof openCoreWorkspace>>
