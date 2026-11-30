import type { TaskDraftSession } from './task-draft.js'
import type { AgentLocalRuntimeField, AgentLocalRuntimeSettings } from './agent-local-runtime.js'

export interface RepositoryTranscriptMessage {
  id: string
  from: string
  text: string
  createdAt: number
  agent: AgentIdentity
}

export type ConversationAttachment = { id: string; name: string; size: number }

export type GrokUpdateMode = 'manual' | 'automatic'

export interface GrokTemplateSource {
  slug: string
  version: string
  updatedAt: string
  updateMode?: GrokUpdateMode
}

export type ConversationExecution = {
  runId: string; runtimeId: RuntimeId; machineId?: string; machineName?: string
  options?: PairedConversationOptions
}

export interface ChannelAgentMentionSource { channelId: string; messageId: string }

export interface ConversationBranchSource { conversationId: string; turnId: string; title: string; part?: 'prompt' | 'reply' }

export interface ChatAuthorization {
  channelAgentMention?: ChannelAgentMentionSource
  ownerId: string
  spaceId?: string
  taskId?: string
  draftTurnId?: string
  participants: string[]
  archived: boolean
  workStatus?: ConversationWorkStatus
  canSend: boolean
  canInvite: boolean
  canManage: boolean
  canRequestAgent: boolean
  canBranch?: true
  independentBranch?: true
  remoteAutomation?: true
  slackAssistant?: true
  remoteTask?: true
  remoteRun?: { id: string; state: 'queued' | 'running' }
  crewId?: string
}

export type ConversationWorkStatus = 'completed' | 'unfinished' | 'discarded'

export interface ConversationForward {
  id: string
  sourceId: string
  title: string
  from: string
  note: string
  createdAt: number
}

export const runtimeAccessModes = ['runtime', 'read-only', 'workspace-write', 'request-approval', 'auto-review', 'full-access'] as const
export type AccessMode = typeof runtimeAccessModes[number]
export type PairedConversationOptions = {
  modelId?: string | null
  access: Exclude<AccessMode, 'runtime'>
  directory?: string
  reasoningEffort?: string
  serviceTier?: string
}
export const copilotAccessModes: readonly AccessMode[] = ['runtime', 'read-only', 'request-approval']
export type RuntimeId = 'codex' | 'copilot' | 'pi'
export type AdditionalRuntimeId = 'pi' | 'antigravity'
export type CodexCollaborationMode = 'default' | 'plan'
export type WorkspaceScope = 'conversation' | 'runtime' | 'assistant' | 'git'
export type WorkspaceSource = 'runtime' | 'temporary' | 'manual'

export type GitRepositorySource = { kind: 'url'; url: string } | { kind: 'local'; path: string } | { kind: 'github'; repository: string }
export interface GitHubConnection { source: 'saved' | 'environment' | 'none'; login?: string; revision?: number }
export type AgentWork = { mode: 'none' } | { mode: 'space' } | { mode: 'manual' }
  | { mode: 'repository'; repository: GitRepositorySource; repositories?: never }
  | { mode: 'repository'; repositories: import('./agent-repositories.js').AgentRepository[]; repository?: never }
export type VariantLocalField = 'mcp' | 'work' | 'skills'
export type LocalInheritance = 'parent' | 'unavailable' | 'local'
export interface GitAuthorSettings { name: string; email: string; coauthor: string }
export interface GitAuthors { global: GitAuthorSettings; spaces: Record<string, GitAuthorSettings> }

export interface RuntimeOptions {
  runtimeId: RuntimeId
  access: AccessMode
  workspaceOverride?: string
  workspaceMode?: 'temporary'
  modelId?: string
  reasoningEffort?: string
  serviceTier?: string
  timeoutMinutes?: number
  collaborationMode?: CodexCollaborationMode
}

export interface CodexUserQuestion {
  id: string
  header: string
  question: string
  options?: { label: string; description: string }[]
  isOther?: boolean
  isSecret?: boolean
}

export interface CodexUserInputRequest { id: string; questions: CodexUserQuestion[]; delivery?: 'async' }
export interface PendingCodexUserInput extends CodexUserInputRequest { conversationId: string; turnId: string }
export interface CodexUserInputSubmission {
  conversationId: string
  turnId: string
  id: string
  answers: Record<string, { option?: string; note?: string }>
  confirmFullAccess?: true
}

export type CodexApprovalDecision = 'accept' | 'acceptForSession' | 'decline' | 'cancel'
export interface CodexPermissionGrant { id: string; kind: 'network' | 'read' | 'write'; target: string }
export interface CodexApprovalRequest {
  id: string
  kind: 'command' | 'file' | 'network' | 'permissions'
  fileOperation?: 'read' | 'write'
  command?: string
  cwd?: string
  reason?: string
  paths?: string[]
  host?: string
  protocol?: string
  environmentId?: string
  choices: CodexApprovalDecision[]
  grants?: CodexPermissionGrant[]
  limitations?: string[]
}
export interface PendingCodexApproval extends CodexApprovalRequest { conversationId: string; turnId: string }
export interface CodexApprovalSubmission { conversationId: string; turnId: string; id: string; decision: CodexApprovalDecision; grantIds?: string[] }

export const defaultRuntimeOptions: RuntimeOptions = { runtimeId: 'codex', access: 'runtime' }
export const builtInAssistantRuntime: RuntimeOptions = { runtimeId: 'codex', access: 'full-access' }
export const defaultTurnTimeoutMinutes = 15
export const maxTurnTimeoutMinutes = 180

export const agentAvatars = ['bot', 'code', 'compass', 'sparkles', 'book', 'flask'] as const
export const agentNameLimit = 48
export const maxAgentSkills = 8
export const maxAssistantKnowledgeDocuments = 8
export const assistantKnowledgeExcerptLimit = 4_000
export type AgentAvatar = typeof agentAvatars[number]

export interface AgentIdentity {
  id: string
  name: string
  avatar: AgentAvatar
  avatarImage?: string
}

export type AgentIdentityChange = { name: string } | { avatarImage: string }
export type BuiltInAssistantIdentity = Pick<AgentIdentity, 'name' | 'avatar' | 'avatarImage'>
export const defaultBuiltInAssistant: BuiltInAssistantIdentity = { name: '小助手', avatar: 'bot' }
export const builtInAssistantNameLimit = 80
export const builtInAssistantInstructionLimit = 24_000
export const builtInAssistantBasePrompt = '你是 CrewMesh 的内置使用向导。用户对软件的功能或操作有疑问时，帮助他们了解 CrewMesh 并更好地使用它。结合当前界面和可用的项目上下文，说明功能用途、入口和具体操作步骤。获得用户明确请求后，可以使用当前账号有权使用的 CrewMesh 功能。'
export const builtInAssistantDescription = {
  zh: '遇到 CrewMesh 的使用问题时，帮你找到功能入口、了解操作步骤。',
  en: 'Find your way around CrewMesh and get step-by-step help when you need it.',
}

export type SkillSourceRuntime = 'codex' | 'copilot' | 'pi' | 'antigravity'

export interface AgentSkill {
  name: string
  path: string
  description?: string
  source?: 'runtime' | 'library' | 'market'
  libraryId?: string
}

export interface McpConnection {
  name: string
  transport?: 'http' | 'stdio'
  enabled?: boolean
}

export const maxAgentRoleTitleLength = 64

export interface AgentProfile extends AgentIdentity {
  grokTemplate?: GrokTemplateSource
  grokTemplateUpdateError?: string
  localRuntime?: AgentLocalRuntimeSettings
  inheritedLocalRuntime?: AgentLocalRuntimeSettings
  localRuntimeInheritance?: Record<AgentLocalRuntimeField, LocalInheritance>
  work?: AgentWork
  gitAuthor?: GitAuthorSettings
  mcpInheritance?: LocalInheritance
  workInheritance?: LocalInheritance
  inheritedWorkDirectory?: string
  skillInheritance?: 'parent' | 'unavailable' | 'local'
  roleTitle?: string
  description: string
  instructions: string
  skills: AgentSkill[]
  mcpConnections: McpConnection[]
  disabledCodexMcp?: string[]
  machineId: 'local' | null
  runtime: RuntimeOptions
}

export type RuntimeWorkspace = Pick<RuntimeOptions, 'workspaceOverride' | 'workspaceMode'> & { runtimeId?: RuntimeId; agentId?: string; builtInAssistantSpaceId?: string; force?: boolean }

export interface RuntimeSettings {
  model?: string
  effort?: string
  serviceTier?: string
  sandbox?: string
  approval?: string
  permissionsProfile?: string
}

export interface RuntimeCatalogModel {
  id: string
  label: string
  default?: boolean
  efforts?: string[]
  defaultEffort?: string
  fastTier?: string
}

export interface RuntimeCatalog {
  settings: RuntimeSettings
  settingsError?: string
  models: RuntimeCatalogModel[]
  modelError?: string
}

export interface CodexStatus {
  state: 'checking' | 'ready' | 'signed-out' | 'unavailable' | 'unknown'
  version?: string
  executable?: string
  detail?: string
}

export interface Attachment {
  conversationUpload?: true
  id: string
  name: string
}

export interface LocalTextAttachment { name: string; content: string }
export function formatLocalTextAttachment(file: LocalTextAttachment): string { return `本地文件《${file.name}》\n────\n${file.content}\n────` }

export interface Activity {
  id: string
  tool: string
  input?: string
  output?: string
  exitCode?: number
  replyOffset?: number
  order?: number
  files?: CodexFileChange[]
  state: 'running' | 'completed' | 'failed' | 'interrupted'
}

export interface CodexFileChange { path: string; kind: 'add' | 'delete' | 'update' | 'rename'; previousPath?: string; diff?: string }
export interface CodexFollowUp { id: string; text: string; replyOffset: number; order?: number }
export interface CodexAsyncQuestion extends CodexUserInputRequest { delivery: 'async'; state: 'pending' | 'answered'; sessionId: string }
export interface CodexReasoningSummary {
  id: string
  parts: Record<number, string>
  replyOffset: number
  order?: number
  state: 'thinking' | 'completed' | 'interrupted'
}

export const crewDelegateRequestLimit = 4_000
export const crewDelegateReplyLimit = 12_000

export interface CrewRelay {
  lead: AgentIdentity
  delegate: AgentIdentity
  request: string
  state: 'running' | 'completed' | 'failed' | 'stopped'
  reply: string
}

export interface TurnQuote {
  turnId: string
  part: 'prompt' | 'reply'
  authorName: string
  text: string
}

export interface TurnExecutionStep {
  id: string
  label: string
  durationMs?: number
  at: number
}

export interface TurnExecution {
  startedAt: number
  environmentReadyAt?: number
  processingStartedAt?: number
  firstResponseAt?: number
  finishedAt?: number
  steps?: TurnExecutionStep[]
}

export interface Turn {
  attachmentRefs?: ConversationAttachment[]
  runSource?: ConversationExecution
  execution?: TurnExecution
  crewRelay?: CrewRelay
  id: string
  prompt: string
  quote?: TurnQuote
  attachments: string[]
  crewArtifacts?: import('./crew-workspace.js').CrewWorkspaceFile[]
  crewGit?: { revision: import('./crew-integrations.js').CrewGitRevision; conflicts?: import('./crew-integrations.js').CrewGitRevision[] }
  reply: string
  replyQuotes?: TurnQuote[]
  activity: Activity[]
  changedFiles?: CodexFileChange[]
  steered?: CodexFollowUp[]
  codexNotices?: CodexFollowUp[]
  reasoning?: CodexReasoningSummary[]
  streamPhase?: 'thinking' | 'replying' | 'tool'
  codexQuestions?: CodexAsyncQuestion[]
  state: 'starting' | 'running' | 'stopping' | 'completed' | 'stopped' | 'failed'
  error?: string
  authorName?: string
  repositoryDelivery?: true
}

export interface ConversationContext {
  source?: 'compaction'
  usedTokens?: number
  windowTokens?: number
  inputTokens?: number
  cachedInputTokens?: number
  outputTokens?: number
}

export interface Conversation {
  builtInAssistantSpaceId?: string
  taskDraft?: TaskDraftSession
  id: string
  agent?: AgentIdentity
  title: string
  cwd: string
  runtime: RuntimeOptions
  workspaceSource: WorkspaceSource
  repositoryCollaboration?: true
  repositoryTranscript?: RepositoryTranscriptMessage[]
  model?: string
  context?: ConversationContext
  canCompact: boolean
  updatedAt: number
  turns: Turn[]
  forwarded?: ConversationForward[]
  branchSource?: ConversationBranchSource
  sharing: ChatAuthorization
}

export interface LinearConnection { source: 'none' | 'saved' | 'environment'; revision: number }
export interface JiraConnection {
  source: 'none' | 'saved' | 'environment'
  site?: string
  email?: string
  identity?: { displayName?: string; verifiedAt: number }
  revision: number
}

export interface BuiltInAssistantProfile {
  skillIds: string[]
  connectorIds: string[]
}

export interface BuiltInAssistantAccess {
  spaceId?: string
  visibility: 'private' | 'public'
  grants?: { accountId: string; permission: 'use' | 'manage' }[]
  clone?: 'use' | 'manage'
  variant?: 'use' | 'manage'
  allowCloneEnv?: boolean
  allowVariantEnv?: boolean
}

export interface BuiltInAssistantSettings {
  description?: string
  roleTitle?: string
  skills?: AgentSkill[]
  work?: AgentWork
  gitAuthor?: GitAuthorSettings
  disabledCodexMcp?: string[]
  access?: BuiltInAssistantAccess
}

export interface BuiltInAssistantSettingsInput {
  description?: string
  roleTitle?: string
  skillPaths?: string[]
  work?: AgentWork
  gitAuthor?: GitAuthorSettings
  disabledCodexMcp?: string[]
  access?: BuiltInAssistantAccess
}

export type BuiltInAssistantWorkspace = { workspaceOverride: string; workspaceMode?: never } | { workspaceOverride?: never; workspaceMode: 'temporary' }
