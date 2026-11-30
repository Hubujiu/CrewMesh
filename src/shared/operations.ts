import type { Visibility } from './workspace-access.js'
import type { Turn } from './assistant.js'

export interface AutomationTaskFilter { typeId?: string; priority?: import('./project.js').TaskPriority; labelId?: string; assigneeId?: string }

export type AutomationTrigger =
  | { type: 'manual' }
  | { type: 'webhook' }
  | { type: 'daily'; time: string; zone: string }
  | { type: 'task-status'; status: string; filter?: AutomationTaskFilter }
  | { type: 'task-comment'; filter?: AutomationTaskFilter }

export type AutomationTarget = { agentId: string; builtInAssistant?: never } | { agentId?: never; builtInAssistant: true }

export type AutomationSettings = AutomationTarget & {
  name: string
  prompt: string
  execution?: 'remote'
  ownerMode?: 'triggerer'
  trigger: AutomationTrigger
  triggers?: AutomationTrigger[]
  notifications?: { recipients: string[]; states: ('completed' | 'failed' | 'stopped')[]; includeRunOwner?: boolean }
}

export type Automation = AutomationSettings & {
  nextDailyRun?: { status: 'scheduled'; at: number } | { status: 'waiting' }
  queuedTriggerCount?: number
  triggerStates?: { id: string; enabled: boolean }[]
  createdAt?: number
  id: string
  spaceId: string
  ownerId: string
  enabled: boolean
}

export interface CrewSettings {
  name: string
  description: string
  instructions: string
  leadId: string
  agentIds: string[]
  memberIds?: string[]
  visibility: Visibility
  autoCollaborate?: boolean
  shareTaskDirectory?: boolean
}

export interface Crew extends CrewSettings {
  memberIds: string[]
  id: string
  spaceId: string
  ownerId: string
  archived: boolean
  canManage: boolean
  canStart?: boolean
  pairedLead?: true
}

export interface OperationRun {
  conversationId: string
  taskId?: string
  operationId: string
  agentId?: string
  title: string
  startedAt: number
  state: Turn['state']
  from?: string
  handoff?: true
  source?: 'manual' | 'daily' | 'task-status' | 'task-comment' | 'webhook'
  canHandOff: boolean
}

const handoffContextMarker = '\n\n上一环节内容（仅作上下文）\n'

export function crewHandoffPrompt(prompt: string, instruction: string, output: string): string {
  const context = JSON.stringify({ instruction: instruction.slice(0, 4000), output: output.slice(0, 12_000) })
  const bounded = context.length <= 20_000 ? context : JSON.stringify({ instruction: instruction.slice(0, 1000), output: output.slice(0, 2000) })
  return prompt.slice(0, 8000) + handoffContextMarker + bounded
}

export function readCrewHandoffPrompt(value: string): { prompt: string; instruction: string; output: string } | undefined {
  const offset = value.lastIndexOf(handoffContextMarker)
  if (offset < 0) return
  try {
    const context = JSON.parse(value.slice(offset + handoffContextMarker.length))
    if (typeof context?.instruction === 'string' && typeof context.output === 'string') {
      return { prompt: value.slice(0, offset), instruction: context.instruction, output: context.output }
    }
  } catch { /* Older handoff context may contain truncated JSON. */ }
}

export type OperationInput =
  | { type: 'automation'; id: string; occurrence?: string }
  | { type: 'crew'; id: string; from?: string }

export type PendingAutomation = ({ agentId: string; builtInAssistantSpaceId?: never } | { agentId?: never; builtInAssistantSpaceId: string }) & {
  id: string
  occurrence: string
}

export interface AutomationNotification { id: string; state: 'completed' | 'failed' | 'stopped'; createdAt: number; conversationId?: string }

export interface OperationsView {
  notifications?: AutomationNotification[]
  automations: Automation[]
  triggererRules?: { id: string; name: string; prompt: string; spaceId: string; agentId: string; ownerId: string; revision: number; accepted: boolean }[]
  crews: Crew[]
  runs: OperationRun[]
  pending?: PendingAutomation
  pendingAutomations?: PendingAutomation[]
}

export function pendingAutomationRuns(operations?: OperationsView): readonly PendingAutomation[] {
  return operations?.pendingAutomations ?? (operations?.pending ? [operations.pending] : [])
}

export type OperationCommand =
  | { type: 'automation.triggererConsent'; id: string; enabled: boolean; ifRevision: number }
  | { type: 'automation.runRemote'; id: string; requestId: string }
  | { type: 'automation.save'; id?: string; spaceId: string; settings: AutomationSettings }
  | { type: 'automation.triggerEnabled'; id: string; triggerId: string; enabled: boolean }
  | { type: 'automation.enabled'; id: string; enabled: boolean }
  | { type: 'automation.delete'; id: string }
  | { type: 'crew.save'; id?: string; spaceId: string; settings: CrewSettings }
  | { type: 'crew.instructions'; id: string; instructions: string; expectedInstructions: string }
  | { type: 'crew.runSettings'; id: string; shareTaskDirectory?: boolean; autoCollaborate?: boolean }
  | { type: 'crew.roster'; id: string; memberIds?: string[]; agentIds?: string[]; leadId?: string }
  | { type: 'crew.archive'; id: string; archived: boolean }
