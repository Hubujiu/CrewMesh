import type { SharedRunSkill } from './space-skills.js'
import type { ConversationExecution, RuntimeId } from './assistant.js'
import type { CrewWorkspaceFile } from './crew-workspace.js'
import type { ManagedCrewJob } from './crew-integrations.js'

export type MachineVisibility = 'private' | 'organization' | 'space'

export interface MachineAccessSettings {
  visibility?: MachineVisibility
  allowedOrganizationId?: string | null
  spaceIds?: string[]
}

export interface MachineSharingSpace {
  id: string
  name: string
  organizationId: string
}

export interface MachineRegistration {
  deviceKey: string
  previousToken?: string
  reconnect?: boolean
  name: string
  platform: string
  architecture: string
  timeZone?: string
}

export interface MachineCredential {
  machineId: string
  token: string
  heartbeatMs: number
}

export interface TeamMachine extends MachineAccessSettings {
  id: string
  name: string
  ownerId: string
  visibility: MachineVisibility
  platform: string
  architecture: string
  timeZone?: string
  codexVersion?: string
  runtimes?: RuntimeId[]
  runtimeProbing?: true
  conversationRuns?: true
  conversationCatalogs?: import('./conversation-execution.js').PairedRuntimeCatalogs
  conversationModelTuning?: true
  registeredAt: number
  lastSeenAt: number
  status: 'online' | 'offline' | 'disconnected'
  canManage: boolean
  outsideAllowedOrganization?: true
  acceptsRuns?: boolean
  boundAgentIds?: string[]
}

export function pairedConversationTarget(machines: readonly TeamMachine[], ownerId: string | undefined,
  configuredId: string | undefined, runtimeId: RuntimeId, previous?: ConversationExecution) {
  if (previous?.machineId && machines.some(machine => machine.id === previous.machineId && machine.ownerId === ownerId && machine.conversationRuns && !machine.outsideAllowedOrganization)) return { machineId: previous.machineId, runtimeId: previous.runtimeId }
  if (configuredId) return { machineId: configuredId, runtimeId }
  const own = machines.filter(machine => machine.ownerId === ownerId && machine.conversationRuns && !machine.outsideAllowedOrganization)
  if (own.length === 1) return { machineId: own[0].id, runtimeId }
}

export type MachineRunStatus = 'queued' | 'running' | 'suspended' | 'completed' | 'failed' | 'interrupted' | 'cancelled'

export interface MachineRun {
  id: string
  machineId: string
  agentId: string
  agentName: string
  prompt: string
  status: MachineRunStatus
  createdAt: number
  updatedAt: number
  output?: string
}

export type MachineRunSummary = Omit<MachineRun, 'prompt' | 'output'> & { promptPreview: string }

export interface MachineRunJob {
  taskCli?: import('./cli-tasks.js').CliTaskScope
  conversationWorkspace?: import('./conversation-execution.js').PairedWorkspaceScope
  conversationOptions?: import('./conversation-execution.js').PairedConversationOptions
  conversationFiles?: import('./assistant.js').ConversationAttachment[]
  conversationGit?: import('./conversation-execution.js').ConversationGitContext
  workflow?: boolean
  crew?: true
  id: string
  lease: string
  agentName: string
  instructions: string
  prompt: string
  modelId?: string
  runtimeId?: RuntimeId
  sharedSkillPackages?: Pick<SharedRunSkill, 'id' | 'revision'>[]
  crewFiles?: CrewWorkspaceFile[]
  managedCrew?: ManagedCrewJob
}

export const machineExecutionClaimPath = '/api/machines/runs/claim-execution'
export const machineWorkspaceClaimPath = '/api/machines/runs/claim-crew-workspace'
export const machineRunLeaseMs = 20_000

export type TeamMachineCommand =
  | { type: 'machine.pair'; id?: string }
  | ({ type: 'machine.update'; id: string; name?: string } & MachineAccessSettings)
  | { type: 'machine.disconnect'; id: string }
  | { type: 'machine.run.create'; machineId: string; agentId: string; prompt: string; requestId?: string }
  | { type: 'machine.run.cancel'; id: string }
  | { type: 'machine.run.open'; id: string }

export interface MachinePair { code: string; expiresAt: number }
