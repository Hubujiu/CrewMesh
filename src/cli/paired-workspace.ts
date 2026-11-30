import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { crewMeshProfile } from '../core/profile.js'
import { StorageLocationManager, teamStorageDirectory } from '../main/storage-location.js'
import type { AgentSkill, BuiltInAssistantWorkspace, RuntimeOptions } from '../shared/assistant.js'
import type { PairedWorkspaceScope } from '../shared/conversation-execution.js'
import type { MachineRunJob } from '../shared/machines.js'
import { prepareSkillInstructions } from '../runtime/agent-skill-instructions.js'
import { MachineConversationError } from './runner.js'

type WorkspaceDefaults = Pick<RuntimeOptions, 'workspaceOverride' | 'workspaceMode'>
type LocalAgentSettings = {
  id: string
  accountId?: string
  runtime?: WorkspaceDefaults
  skills?: AgentSkill[]
  localVariantSkills?: true
  work?: unknown
  gitAuthor?: unknown
  variantOverrides?: { work?: boolean }
}
type WorkspaceHistory = {
  agents?: LocalAgentSettings[]
  builtInAssistantRuntime?: Record<string, WorkspaceDefaults>
  builtInAssistantWorkspaces?: Record<string, Record<string, BuiltInAssistantWorkspace>>
  runtimeWorkspaces?: Record<string, string>
}

async function readWorkspaceHistory(server: URL, profile: string): Promise<WorkspaceHistory> {
  const storagePath = await new StorageLocationManager(profile).currentPath()
  const file = join(teamStorageDirectory(storagePath, server.origin), 'execution-cache.json')
  const source = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return undefined
  })
  return source === undefined ? {} : JSON.parse(source) as WorkspaceHistory
}

function workspaceDefault(history: WorkspaceHistory, scope: PairedWorkspaceScope, agent?: LocalAgentSettings, parent?: LocalAgentSettings) {
  const { accountId, organizationId, agentId, parentAgentId, assistantSpaceId } = scope
  const context = accountId + ':' + organizationId
  const ownWork = agent?.variantOverrides?.work ?? !!(agent?.work || agent?.gitAuthor || agent?.runtime?.workspaceOverride || agent?.runtime?.workspaceMode)
  const runtime = agentId
    ? parentAgentId && !ownWork ? parent?.runtime : agent?.runtime
    : history.builtInAssistantRuntime?.[context]
  const space = !agentId && assistantSpaceId ? history.builtInAssistantWorkspaces?.[context]?.[assistantSpaceId] : undefined
  if (runtime?.workspaceOverride) return runtime.workspaceOverride
  if (runtime?.workspaceMode === 'temporary') return
  if (space?.workspaceOverride) return space.workspaceOverride
  if (space?.workspaceMode === 'temporary') return
  return history.runtimeWorkspaces?.[accountId]
}

export async function preparePairedConversationJob(server: URL, job: MachineRunJob, profile = crewMeshProfile()): Promise<MachineRunJob> {
  const scope = job.conversationWorkspace
  if (!scope) return job
  const history = await readWorkspaceHistory(server, profile).catch(cause => {
    throw new MachineConversationError('无法读取执行机器上的 Agent 本机配置。', { cause })
  })
  const localAgent = (id?: string) => id ? history.agents?.find(agent => agent.id === id && agent.accountId === scope.accountId) : undefined
  const agent = localAgent(scope.agentId)
  const parent = localAgent(scope.parentAgentId)
  const skills = (scope.parentAgentId && !agent?.localVariantSkills && !agent?.skills?.length ? parent : agent)?.skills ?? []
  const skillInstructions = await prepareSkillInstructions(skills).catch(cause => {
    throw new MachineConversationError('无法读取执行机器上的 Agent 本机技能，请在 Agent 设置中检查技能文件。', { cause })
  })
  const directory = job.conversationOptions?.directory ?? workspaceDefault(history, scope, agent, parent)
  return {
    ...job,
    ...(directory ? { conversationOptions: { access: 'read-only', ...job.conversationOptions, directory } } : {}),
    instructions: [job.instructions, ...skillInstructions].filter(Boolean).join('\n\n'),
  }
}
