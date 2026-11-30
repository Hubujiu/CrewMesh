import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { McpServer } from '../shared/codex-acp'
import type { AgentProfile, BuiltInAssistantIdentity, BuiltInAssistantProfile, BuiltInAssistantSettings, BuiltInAssistantWorkspace, Conversation, GitAuthors, GitRepositorySource, RuntimeOptions, VariantLocalField } from '../shared/assistant'
import type { LocalRunPolicy } from '../shared/local-run-policy'
import type { StoredCodexRuntimeSettings } from './codex-launch-settings'
import type { MachineRuntimeProfiles } from '../shared/machine-runtime-profiles'
import type { StoredAgentLocalRuntime } from './agent-local-runtime'
import type { JiraAccountIdentity } from './jira-import'

export interface StoredJiraConnection {
  site: string
  email: string
  credential: string
  identity?: JiraAccountIdentity & { verifiedAt: number }
}

export interface CrewTaskDirectoryScope {
  organizationId: string
  crewId: string
  taskId: string
  identity?: { path: string; device: string; inode: string }
}

export interface StoredConversation extends Omit<Conversation, 'canCompact' | 'sharing'> {
  accountId?: string
  branchSeeded?: true
  workspaceRemoved?: true
  workspaceMigration?: { previousPath: string }
  managedRuntimePending?: true
  nativeUpTo?: string
  sessionId?: string
  nativeRuntimeKey?: string
  agentInstructions?: string
  agentLocalInstructionSnapshot?: string
  builtInAssistantBaseInstructions?: string
  builtInAssistantProfileStamp?: string
  builtInAssistantAutomation?: true
  slackAssistant?: true
  variantSkillStamp?: string
  variantSkillSourceId?: string
  sharedSkillStamp?: string
  variantMcpStamp?: string
  inheritedWorkFrom?: string
  gitSource?: GitRepositorySource
  gitRepositories?: import('../shared/agent-repositories').AgentRepository[]
  crewTaskDirectory?: CrewTaskDirectoryScope
  agentMcp?: McpServer[]
}

export interface StoredAgent extends Omit<AgentProfile, 'mcpConnections' | 'localRuntime' | 'inheritedLocalRuntime' | 'localRuntimeInheritance' | 'grokTemplateUpdateError'> {
  localRuntime?: StoredAgentLocalRuntime
  mcpConfig: string
  accountId?: string
  localVariantSkills?: true
  templateCreationId?: string
  grokTemplateBaseline?: { instructionsHash: string; skillPaths: string[] }
  variantOverrides?: Partial<Record<Exclude<VariantLocalField, 'skills'>, boolean>>
}

interface HistoryData {
  version: 3
  localExecutionEnabled?: boolean
  builtInAssistantIdentity?: Record<string, Partial<BuiltInAssistantIdentity>>
  builtInAssistantInstructions?: Record<string, string>
  builtInAssistantRuntime?: Record<string, RuntimeOptions>
  builtInAssistantSettings?: Record<string, BuiltInAssistantSettings>
  builtInAssistantProfiles?: Record<string, Record<string, BuiltInAssistantProfile>>
  builtInAssistantWorkspaces?: Record<string, Record<string, BuiltInAssistantWorkspace>>
  builtInAssistantKnowledge?: Record<string, Record<string, string[]>>
  localInboxReads?: Record<string, string[]>
  localRunPolicy?: LocalRunPolicy
  codexRuntimeSettings?: StoredCodexRuntimeSettings
  copilotRuntimeSettings?: StoredCodexRuntimeSettings
  antigravityExecutable?: string
  piDefaultModel?: string
  machineRuntimeProfiles?: MachineRuntimeProfiles
  localMachineId?: string
  runtimeWorkspaces?: Record<string, string>
  gitAuthors?: Record<string, GitAuthors>
  spaceGitRepositories?: Record<string, Record<string, string>>
  linearConnections?: Record<string, { credential: string }>
  jiraConnections?: Record<string, StoredJiraConnection>
  githubConnections?: Record<string, { login: string; credential: string }>
  authorizedGitRepositories?: Record<string, string[]>
  conversations: StoredConversation[]
  agents: StoredAgent[]
}

function readJsonState(file: string): string | undefined {
  try { return readFileSync(file, 'utf8') }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

function writeJsonState(file: string, json: string): void {
  mkdirSync(dirname(file), { recursive: true })
  const pending = file + '.tmp'
  writeFileSync(pending, json, { encoding: 'utf8', mode: 0o600 })
  renameSync(pending, file)
}

export class History {
  readonly data: HistoryData

  constructor(private readonly file: string) {
    this.data = this.read(readJsonState(file))
    for (const chat of this.data.conversations) {
      for (const turn of chat.turns) {
        if (turn.state === 'starting' || turn.state === 'running' || turn.state === 'stopping') {
          if (chat.workspaceSource === 'temporary') chat.managedRuntimePending = true
          turn.state = 'failed'
          turn.error = '上次运行未正常结束。可以在此会话中继续发送消息。'
        }
        for (const item of turn.activity) {
          if (item.state === 'running') item.state = 'interrupted'
        }
        delete turn.streamPhase
        for (const item of turn.reasoning ?? []) if (item.state === 'thinking') item.state = 'interrupted'
      }
    }
    if (!this.data.localMachineId) {
      this.data.localMachineId = randomUUID()
      this.save()
    }
  }

  private read(payload?: string): HistoryData {
    if (payload === undefined) return { version: 3, conversations: [], agents: [] }
    const data = JSON.parse(payload) as HistoryData
    if (data?.version !== 3 || !Array.isArray(data.conversations) || !Array.isArray(data.agents)) {
      throw new Error('执行缓存格式无法识别。')
    }
    return data
  }

  save(): void {
    const payload = JSON.stringify(this.data)
    writeJsonState(this.file, payload)
  }
}
