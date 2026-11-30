export const managedCrewClaimPath = '/api/machines/runs/claim-managed-crew'
export const managedCrewToolPath = '/api/machines/runs/managed-crew-tool'
export const crewMcpOAuthCallbackPath = '/api/crew-connections/oauth/callback'

export type CrewConnectionKind = 'mcp' | 'git'
export type CrewConnectionSecret = { type: 'none' } | { type: 'bearer'; token: string } | { type: 'basic'; username: string; token: string }

export interface CrewConnectionView {
  id: string
  kind: CrewConnectionKind
  name: string
  url: string
  authentication: 'none' | 'bearer' | 'basic' | 'oauth'
}

export type CrewJson = string | number | boolean | null | CrewJson[] | { [key: string]: CrewJson }
export type CrewArguments = { [key: string]: CrewJson }

export interface CrewMcpGrant {
  connectionId: string
  tool: string
  approval: 'always' | 'automatic'
  argumentsMatch?: CrewArguments
}

export interface CrewRepositoryBinding {
  remote: string
  branch: string
  connectionId?: string
}

export interface CrewGitRevision { commit: string; ref: string }

export interface CrewIntegrationView {
  crewId: string
  repository?: CrewRepositoryBinding
  mcp: CrewMcpGrant[]
}

export interface CrewToolApproval {
  id: string
  conversationId: string
  turnId: string
  crewId: string
  connection: string
  tool: string
  arguments: CrewArguments
  expiresAt: number
}

export interface ManagedCrewView {
  vaultEnabled: boolean
  oauthEnabled: boolean
  connections: CrewConnectionView[]
  crews: CrewIntegrationView[]
  approvals: CrewToolApproval[]
}

export interface CrewOAuthConfiguration {
  authorizationUrl: string
  tokenUrl: string
  clientId: string
  clientSecret?: string
  scope?: string
}

export type CrewIntegrationCommand =
  | { type: 'crew.connection.save'; id?: string; name: string; kind: CrewConnectionKind; url: string; secret?: CrewConnectionSecret }
  | { type: 'crew.connection.remove'; id: string }
  | { type: 'crew.connection.oauth'; id?: string; name: string; url: string; oauth: CrewOAuthConfiguration }
  | { type: 'crew.integrations.save'; crewId: string; repository?: CrewRepositoryBinding; mcp: CrewMcpGrant[] }
  | { type: 'crew.tool.approve'; id: string; approve: boolean }

export interface ManagedCrewJob {
  repository?: { remote: string; branch: string }
  mcp?: { connectionId: string; connection: string; tool: string; approval: CrewMcpGrant['approval'] }[]
}

export const managedCrewToolNames = ['list_crew_repository', 'read_crew_repository', 'commit_crew_repository', 'call_crew_mcp', 'describe_crew_mcp'] as const
export type ManagedCrewToolName = typeof managedCrewToolNames[number]

export const managedCrewResultBytes = 120_000
export const managedCrewTimeoutMs = 70_000
