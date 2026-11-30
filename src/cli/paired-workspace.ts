import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { crewMeshProfile } from '../core/profile.js'
import { StorageLocationManager, teamStorageDirectory } from '../main/storage-location.js'
import type { BuiltInAssistantWorkspace, RuntimeOptions } from '../shared/assistant.js'
import type { PairedWorkspaceScope } from '../shared/conversation-execution.js'

type WorkspaceDefaults = Pick<RuntimeOptions, 'workspaceOverride' | 'workspaceMode'>
type LocalWorkSettings = {
  id: string
  accountId?: string
  runtime?: WorkspaceDefaults
  work?: unknown
  gitAuthor?: unknown
  variantOverrides?: { work?: boolean }
}
type WorkspaceHistory = {
  agents?: LocalWorkSettings[]
  builtInAssistantRuntime?: Record<string, WorkspaceDefaults>
  builtInAssistantWorkspaces?: Record<string, Record<string, BuiltInAssistantWorkspace>>
  runtimeWorkspaces?: Record<string, string>
}

export async function pairedWorkspaceDefault(server: URL, scope: PairedWorkspaceScope, profile = crewMeshProfile()): Promise<string | undefined> {
  const storagePath = await new StorageLocationManager(profile).currentPath()
  const file = join(teamStorageDirectory(storagePath, server.origin), 'execution-cache.json')
  const source = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return undefined
  })
  if (source === undefined) return
  const history = JSON.parse(source) as WorkspaceHistory
  const { accountId, organizationId, agentId, parentAgentId, assistantSpaceId } = scope
  const context = accountId + ':' + organizationId
  const localAgent = (id: string) => history.agents?.find(agent => agent.id === id && agent.accountId === accountId)
  const agent = agentId ? localAgent(agentId) : undefined
  const ownWork = agent?.variantOverrides?.work ?? !!(agent?.work || agent?.gitAuthor || agent?.runtime?.workspaceOverride || agent?.runtime?.workspaceMode)
  const runtime = agentId
    ? parentAgentId && !ownWork ? localAgent(parentAgentId)?.runtime : agent?.runtime
    : history.builtInAssistantRuntime?.[context]
  const space = !agentId && assistantSpaceId ? history.builtInAssistantWorkspaces?.[context]?.[assistantSpaceId] : undefined
  if (runtime?.workspaceOverride) return runtime.workspaceOverride
  if (runtime?.workspaceMode === 'temporary') return
  if (space?.workspaceOverride) return space.workspaceOverride
  if (space?.workspaceMode === 'temporary') return
  return history.runtimeWorkspaces?.[accountId]
}
