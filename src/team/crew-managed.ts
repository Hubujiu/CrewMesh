import type { CrewArguments, CrewGitRevision, CrewIntegrationView, CrewJson, CrewMcpGrant, CrewOAuthConfiguration } from '../shared/crew-integrations.js'
import type { CrewConnectionRecord } from './crew-vault.js'
import type { CrewGitEdit } from './crew-git.js'

export interface ManagedCrewBinding extends CrewIntegrationView {
  organizationId: string
  ownerId: string
  revision: string
}

export interface ManagedCrewExecution {
  revision: string
  connections: Record<string, string>
}

export type ManagedCrewCallRequest =
  | { kind: 'mcp'; connectionId: string; tool: string; arguments: CrewArguments }
  | { kind: 'git'; base: CrewGitRevision; edit: CrewGitEdit; resolvedParents?: CrewGitRevision[] }

export interface ManagedCrewCall {
  id: string
  organizationId: string
  ownerId: string
  executionId: string
  nodeId: string
  agentId: string
  request: ManagedCrewCallRequest
  fingerprint: string
  checkpoint: string
  prompt: string
  state: 'approval' | 'ready' | 'executing' | 'completed' | 'denied' | 'failed' | 'uncertain'
  expiresAt: number
  result?: CrewJson
  startedAt?: number
}

export interface ManagedCrewOAuth {
  digest: string
  organizationId: string
  ownerId: string
  connection: CrewConnectionRecord
  priorRevision?: string
  sealed: string
  expiresAt: number
}

export interface CrewOAuthProof { oauth: CrewOAuthConfiguration; verifier: string }

export interface ManagedCrewData {
  connections?: CrewConnectionRecord[]
  bindings?: ManagedCrewBinding[]
  calls?: ManagedCrewCall[]
  oauth?: ManagedCrewOAuth[]
}

export function crewObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('小队工具参数无效。')
  return value as Record<string, unknown>
}

export function crewArguments(value: unknown, bytes = 32_000): CrewArguments {
  function normalize(input: unknown, depth: number): CrewJson {
    if (depth > 12) throw new Error('小队工具参数嵌套过深。')
    if (input === null || typeof input === 'string' || typeof input === 'boolean' || typeof input === 'number' && Number.isFinite(input)) return input
    if (Array.isArray(input)) {
      if (input.length > 1_000) throw new Error('小队工具参数过多。')
      return input.map(entry => normalize(entry, depth + 1))
    }
    const keys = Object.keys(crewObject(input)).sort()
    if (keys.length > 256 || keys.some(key => key === '__proto__' || key === 'prototype' || key === 'constructor' || key.length > 128)) throw new Error('小队工具参数字段无效。')
    return Object.fromEntries(keys.map(key => [key, normalize((input as Record<string, unknown>)[key], depth + 1)]))
  }
  const result = normalize(crewObject(value), 0) as CrewArguments
  if (Buffer.byteLength(JSON.stringify(result)) > bytes) throw new Error('小队工具参数超过大小限制。')
  return result
}

export function permittedCrewTool(grants: readonly CrewMcpGrant[], connectionId: string, tool: string, args?: CrewArguments) {
  return grants.find(grant => grant.connectionId === connectionId && grant.tool === tool && (!args || !grant.argumentsMatch ||
    Object.entries(grant.argumentsMatch).every(([key, value]) => Object.hasOwn(args, key) && JSON.stringify(args[key]) === JSON.stringify(value))))
}

export function pendingManagedCall(state: ManagedCrewCall['state']) {
  return state === 'approval' || state === 'ready' || state === 'executing'
}

export function replaceManagedOwner(data: ManagedCrewData | undefined, keep: (record: { organizationId: string; ownerId: string }) => boolean) {
  if (!data) return
  data.connections = data.connections?.filter(keep)
  data.bindings = data.bindings?.filter(keep)
  data.calls = data.calls?.filter(keep)
  data.oauth = data.oauth?.filter(keep)
}
