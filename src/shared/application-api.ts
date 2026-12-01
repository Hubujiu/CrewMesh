import type { OnboardingRanking } from './onboarding-guide.js'
import type { Visibility } from './workspace-access.js'
import type { TaskDraftRequest } from './task-draft.js'
import type {
  AccountCommand,
  AccountView,
  AgentAuthorization,
  AgentModelInheritance,
  WorkspaceCommand,
  WorkspaceResult,
  WorkspaceView,
} from './workspace.js'
import type { OperationInput } from './operations.js'
import type {
  ConnectorSetup,
  MarketSkillReference,
  MarketSkillState,
  SkillHubCategory,
  SkillHubPage,
  SkillHubPreview,
  SkillHubQuery,
  SpaceSkill,
  SpaceSkillDetail,
  SpaceSkillInput,
} from './ecosystem.js'
import type {
  NotificationCategory,
  NotificationChannel,
  NotificationSettings,
} from './notification-preferences.js'
import type { TaskAttachment, TaskAttachmentTarget, TaskCommentAttachment } from './project.js'
import type { MachineDaemonAction, MachineDaemonSettings, MachineDaemonSnapshot } from './machine-daemon.js'
import type { MachineProxySettings, MachineProxySnapshot } from './network-proxy.js'
import type { LocalRunPolicy } from './local-run-policy.js'
import type { CodexRuntimeSettingsInput, CodexRuntimeSettingsView, CodexRuntimeTest } from './codex-launch.js'
import type {
  MachineRuntimeProfileCommand,
  MachineRuntimeProfileResult,
  MachineRuntimeProfiles,
} from './machine-runtime-profiles.js'
import type { AgentLocalRuntimeInput, AgentLocalRuntimeSettings } from './agent-local-runtime.js'
import type {
  ManagedCleanupFilter,
  ManagedCleanupPreview,
  ManagedCleanupResult,
  ManagedFullCleanupPreview,
  ManagedFullCleanupResult,
  ManagedStorageMetrics,
  ManagedStoragePolicy,
  ManagedStorageState,
} from './managed-storage.js'
import type { StorageLocation, StorageMigrationPreview } from './storage-location.js'
import type { ConversationWorkspaceStorage } from './conversation-storage.js'
import type {
  RepositoryCheckInput,
  RepositoryCheckResult,
  RepositoryCheckpoint,
  RepositoryCollaborationView,
  RepositoryMessage,
} from './repository-collaboration.js'
import type { SlashCommandItem } from './slash-commands.js'
import type {
  ConversationAttachment,
  ChannelAgentMentionSource,
  AccessMode,
  RuntimeId,
  AdditionalRuntimeId,
  CodexCollaborationMode,
  WorkspaceScope,
  GitHubConnection,
  VariantLocalField,
  GitAuthorSettings,
  GitAuthors,
  RuntimeOptions,
  PendingCodexUserInput,
  CodexUserInputSubmission,
  PendingCodexApproval,
  CodexApprovalSubmission,
  BuiltInAssistantIdentity,
  SkillSourceRuntime,
  AgentSkill,
  McpConnection,
  AgentProfile,
  RuntimeWorkspace,
  RuntimeCatalog,
  CodexStatus,
  Attachment,
  LocalTextAttachment,
  TurnQuote,
  Conversation,
  LinearConnection,
  JiraConnection,
  BuiltInAssistantProfile,
  BuiltInAssistantSettings,
  BuiltInAssistantSettingsInput,
  BuiltInAssistantWorkspace,
} from './assistant.js'

export type AgentInput = Omit<
  AgentProfile,
  | 'id'
  | 'grokTemplate'
  | 'grokTemplateUpdateError'
  | 'avatarImage'
  | 'skills'
  | 'mcpConnections'
  | 'disabledCodexMcp'
  | 'skillInheritance'
  | 'mcpInheritance'
  | 'workInheritance'
  | 'inheritedWorkDirectory'
  | 'localRuntime'
  | 'inheritedLocalRuntime'
  | 'localRuntimeInheritance'
> & {
  expectedLocalSkillPaths?: string[]
  expectedInstructionRevision?: string
  skillPaths: string[]
  mcpConnectionNames: string[]
  preserveInstructions?: boolean
  preserveIdentity?: boolean
  modelInheritance?: AgentModelInheritance
  spaceId?: string
  visibility?: Visibility
}

export type TemplateAgentDraft = Pick<
  AgentInput,
  'name' | 'roleTitle' | 'description' | 'avatar' | 'instructions' | 'runtime' | 'work'
> & { spaceId: string; visibility: Visibility; grokUpdateMode?: import('./grok-market.js').GrokUpdateMode; selectedSkillIndices?: number[] }

export type TemplateAgentResult =
  | { status: 'created'; agent: AgentProfile }
  | { status: 'failed'; message: string; preparedSkills: string[]; next: 'edit' | 'retry' | 'check-agents' }

export interface Snapshot {
  localCore?: { version: string }
  builtInAssistantProfiles?: Record<string, BuiltInAssistantProfile>
  builtInAssistantWorkspaces?: Record<string, BuiltInAssistantWorkspace>
  builtInAssistantKnowledge?: Record<string, string[]>
  builtInAssistantIdentity?: Partial<BuiltInAssistantIdentity>
  builtInAssistantInstructions?: string
  builtInAssistantRuntime?: RuntimeOptions
  builtInAssistantSettings?: BuiltInAssistantSettings
  localMachineId?: string
  codexRuntimeSettings?: CodexRuntimeSettingsView
  machineRuntimeProfiles?: MachineRuntimeProfiles
  gitAuthors?: GitAuthors
  spaceGitRepositories?: Record<string, string>
  linearConnection?: LinearConnection
  jiraConnection?: JiraConnection
  githubConnection?: GitHubConnection
  revision: number
  accountName: string
  runtime: { id: 'codex'; label: 'Codex'; machine: string; workspace: string | null }
  codex: CodexStatus
  copilot?: CodexStatus
  copilotRuntimeSettings?: CodexRuntimeSettingsView
  additionalRuntimes?: Partial<Record<AdditionalRuntimeId, CodexStatus>>
  antigravityExecutable?: string
  piDefaultModel?: string
  localExecution: {
    enabled: boolean
    occupied: number
    capacity: number
    queued?: number
    queuedRequestIds?: string[]
    policy?: LocalRunPolicy
  }
  activeId: string | null
  activeKind?: 'turn' | 'compaction'
  activeOperations?: { conversationId: string; kind: 'turn' | 'compaction'; codexFollowUp?: 'queue' | 'steer' }[]
  queuedFollowUps?: { conversationId: string; requestId: string; text: string }[]
  followUpErrors?: Record<string, string>
  pendingUserInput?: PendingCodexUserInput[]
  pendingApproval?: PendingCodexApproval[]
  conversations: Conversation[]
  agents: (AgentProfile & { authorization: AgentAuthorization })[]
  account: AccountView
  workspace: Omit<WorkspaceView, 'account' | 'agents' | 'conversations'>
  busy: boolean
  automationError?: { ruleId: string; message: string }
  assignmentRunErrors?: Record<string, string>
  storageError?: string
  notificationSettings?: NotificationSettings
}

export interface SlashCommandsQuery {
  runtimeId: RuntimeId
  agentId?: string
  conversationId?: string | null
  workspaceOverride?: string
  workspaceMode?: 'temporary'
  builtInAssistantSpaceId?: string
  isRemote?: boolean
  language?: 'zh-CN' | 'en'
  force?: boolean
}

export interface SlashCommandActivation {
  kind: 'skill' | 'harness' | 'mcp'
  name: string
  skillPath?: string
  sharedSkillId?: string
  sharedSkillSpaceId?: string
  harnessMode?: 'rpc' | 'passthrough'
  mcpServer?: string
  mcpPrompt?: string
  mcpArguments?: Record<string, string>
}

export interface SendInput {
  repositoryCheckpoint?: RepositoryCheckpoint
  followUp?: 'queue' | 'steer'
  slashCommand?: SlashCommandActivation
  builtInAssistantSpaceId?: string
  agentAssignmentRunId?: string
  agentMentionId?: string
  channelAgentMention?: ChannelAgentMentionSource
  confirmFullAccess?: true
  requestId?: string
  remoteTargetId?: string
  conversationTarget?: { runtimeId: RuntimeId; machineId?: string; options?: import('./conversation-execution.js').PairedConversationOptions }
  uploadedAttachmentIds?: string[]
  taskCli?: { spaceId: string }
  taskDraft?: TaskDraftRequest
  conversationId: string | null
  operation?: OperationInput
  agentId?: string
  taskId?: string
  assignTaskRevision?: number
  prompt: string
  quote?: TurnQuote
  attachmentIds: string[]
  runtime?: RuntimeOptions
}

export function activeLocalKind(snapshot: Snapshot, conversationId: string): Snapshot['activeKind'] {
  return (
    snapshot.activeOperations?.find((operation) => operation.conversationId === conversationId)?.kind ??
    (snapshot.activeId === conversationId ? snapshot.activeKind : undefined)
  )
}

export function canQueueLocalRun(snapshot: Snapshot, workflow = false): boolean {
  const execution = snapshot.localExecution
  if (execution?.enabled === false || (workflow && execution?.policy?.allowWorkflows === false)) return false
  return (
    !snapshot.busy ||
    (snapshot.activeOperations !== undefined && (execution.occupied > 0 || (execution.queued ?? 0) > 0))
  )
}

export interface LocalMachineInfo {
  platform: string
  release: string
  architecture: string
  logicalCores: number
  totalMemory: number
  freeMemory: number
  tools: { node: boolean; npm: boolean; bun: boolean; git: boolean; python: boolean; uv: boolean }
  toolPaths: Partial<Record<'node' | 'npm' | 'bun' | 'git' | 'python' | 'uv', string>>
  toolVersions?: Partial<Record<keyof LocalMachineInfo['tools'], string>>
}

export interface LocalStorageInfo {
  profilePath: string
  dataBytes: number
  dataIncomplete: boolean
  cacheBytes: number
  scannedAt: number
  freeBytes?: number
  categories: LocalStorageCategories
  managed?: ManagedStorageMetrics
  device?: {
    serviceCount: number
    repositoryBytes: number
    daemonRunBytes: number
    browserCacheIncomplete?: boolean
  }
}

export interface LocalStorageCategories {
  history: number
  skills: number
  workspaces: number
}

export interface BrowserCacheCleanupSettings {
  enabled: boolean
  intervalHours: number
}

export interface BrowserCacheCleanupState extends BrowserCacheCleanupSettings {
  lastClearedAt?: number
  nextCleanupAt?: number
  lastError?: string
}

export interface WorkspaceConnectionChoices {
  current?: string | null
  servers: string[]
  suggestedServer?: string
}

export interface AssistantApi {
  setLinearConnection?(token: string | null): Promise<LinearConnection>
  setJiraConnection?(input: { site: string; email: string; token: string } | null): Promise<JiraConnection>
  verifyJiraConnection?(): Promise<JiraConnection>
  setBuiltInAssistantInstructions?(instructions: string | null, identity?: Partial<BuiltInAssistantIdentity>): Promise<void>
  setBuiltInAssistantRuntime?(runtime: RuntimeOptions): Promise<void>
  setBuiltInAssistantSettings?(settings: BuiltInAssistantSettingsInput): Promise<void>
  setBuiltInAssistantProfile?(spaceId: string, profile: BuiltInAssistantProfile): Promise<void>
  setBuiltInAssistantWorkspace?(spaceId: string, workspace: BuiltInAssistantWorkspace | null): Promise<void>
  setBuiltInAssistantKnowledge?(spaceId: string, documentIds: string[]): Promise<void>
  answerCodexApproval?(input: CodexApprovalSubmission): Promise<void>
  answerCodexUserInput?(input: CodexUserInputSubmission): Promise<void>
  setConversationCollaborationMode?(
    conversationId: string,
    mode: CodexCollaborationMode | undefined,
  ): Promise<void>
  setConversationModel?(
    conversationId: string,
    modelId?: string,
    options?: { reasoningEffort?: string | null; serviceTier?: string | null },
  ): Promise<void>
  setCodexRuntimeSettings?(input: CodexRuntimeSettingsInput): Promise<void>
  machineRuntimeProfileCommand?(command: MachineRuntimeProfileCommand): Promise<MachineRuntimeProfileResult>
  chooseMachineRuntimeExecutable?(): Promise<string | null>
  testCodexRuntime?(): Promise<CodexRuntimeTest>
  machineDaemonStatus?(): Promise<MachineDaemonSnapshot>
  connectLocalMachine?(): Promise<MachineDaemonSnapshot>
  setMachineDaemonSettings?(settings: MachineDaemonSettings): Promise<MachineDaemonSnapshot>
  setMachineRunnerEnabled?(enabled: boolean): Promise<MachineDaemonSnapshot>
  controlMachineDaemon?(action: MachineDaemonAction): Promise<MachineDaemonSnapshot>
  machineDaemonLogs?(): Promise<string>
  machineProxySettings?(): Promise<MachineProxySnapshot>
  setMachineProxySettings?(settings: MachineProxySettings): Promise<MachineProxySnapshot>
  networkProxySettings(): Promise<import('./network-proxy.js').NetworkProxySettings>
  setNetworkProxySettings(
    input: import('./network-proxy.js').NetworkProxySettings,
  ): Promise<import('./network-proxy.js').NetworkProxySettings>
  testNetworkProxySettings(
    input: import('./network-proxy.js').NetworkProxySettings,
  ): Promise<import('./network-proxy.js').NetworkProxyTest>
  snapshot(): Promise<Snapshot>
  onboardingRanking(): Promise<OnboardingRanking>
  refreshWorkspace?(requireLatest?: boolean): Promise<Snapshot>
  onSnapshot(listener: (snapshot: Snapshot) => void): () => void
  setWindowTheme(theme: import('./appearance.js').WindowTheme): Promise<void>
  setNotificationChannel(channel: NotificationChannel, categories: NotificationCategory[]): Promise<void>
  testNotification(channel: Exclude<NotificationChannel, 'inbox'>): Promise<void>
  onNotificationOpen(listener: () => void): () => void
  onWorkspaceDeepLink?(listener: (link: import('./task-deep-link.js').DesktopDeepLink) => void): () => void
  checkCodex(): Promise<void>
  checkCopilot(): Promise<void>
  checkAdditionalRuntime(runtimeId: AdditionalRuntimeId): Promise<void>
  setAntigravityExecutable(path: string | null): Promise<void>
  setPiDefaultModel(model: string | null): Promise<void>
  setCopilotRuntimeSettings(input: CodexRuntimeSettingsInput): Promise<void>
  testCopilotRuntime(): Promise<CodexRuntimeTest>
  localMachineInfo(probeVersions?: boolean): Promise<LocalMachineInfo>
  setLocalExecutionEnabled(enabled: boolean): Promise<void>
  setLocalRunPolicy?(input: LocalRunPolicy): Promise<void>
  cancelLocalRun?(requestId: string): Promise<void>
  localStorageInfo(useLastMeasurement?: boolean): Promise<LocalStorageInfo>
  openProfileFolder(): Promise<void>
  storageLocation(): Promise<StorageLocation>
  chooseStorageLocation(): Promise<StorageMigrationPreview | null>
  moveStorageLocation(token: string): Promise<void>
  clearBrowserCache(): Promise<void>
  browserCacheCleanup(): Promise<BrowserCacheCleanupState>
  setBrowserCacheCleanup(input: BrowserCacheCleanupSettings): Promise<BrowserCacheCleanupState>
  previewManagedCleanup(input: ManagedCleanupFilter): Promise<ManagedCleanupPreview>
  applyManagedCleanup(token: string): Promise<ManagedCleanupResult>
  previewFullManagedCleanup(): Promise<ManagedFullCleanupPreview>
  applyFullManagedCleanup(input: { token: string; confirm: true }): Promise<ManagedFullCleanupResult>
  managedStoragePolicy(): Promise<ManagedStorageState>
  setManagedStoragePolicy(input: ManagedStoragePolicy): Promise<ManagedStorageState>
  workspaceConnections?(): Promise<WorkspaceConnectionChoices>
  selectWorkspaceConnection?(address: string | null): Promise<'opened' | 'restarting'>
  accountCommand(command: AccountCommand): Promise<void>
  slackSignInAvailable?(): Promise<boolean>
  startSlackSignIn?(): Promise<boolean>
  cancelSlackSignIn?(): Promise<void>
  workspaceCommand(command: WorkspaceCommand): Promise<WorkspaceResult>
  previewJira(
    project: string,
    cursor: string | null,
  ): Promise<import('./transfer.js').TaskTransferPreview & { nextCursor: string | null }>
  githubRepositories(page: number): Promise<{ items: { fullName: string; private: boolean }[]; hasNext: boolean }>
  setGitHubConnection(token: string | null): Promise<GitHubConnection>
  githubIssues(
    repository: string,
    page: number,
  ): Promise<import('./transfer.js').TaskTransferPreview & { hasNext: boolean }>
  previewTapdWorkbook(input: {
    bytes: ArrayBuffer
    kind: 'story' | 'bug'
    projectId?: string
  }): Promise<import('./transfer.js').TaskTransferPreview>
  previewLinear(
    cursor: string | null,
    projectId?: string,
  ): Promise<import('./transfer.js').TaskTransferPreview & { nextCursor: string | null }>
  linearProjects(
    cursor: string | null,
  ): Promise<{ items: { id: string; name: string }[]; nextCursor: string | null }>
  linearCredentialName(): Promise<string>
  selectOrganization(id: string): Promise<void>
  canOpenDocumentLink(organizationId: string, documentId: string): Promise<boolean>
  copyText(value: string): Promise<void>
  saveTextFile(kind: 'tasks' | 'markdown' | 'text' | 'csv' | 'conversation', content: string): Promise<boolean>
  chooseWorkspace(scope: WorkspaceScope): Promise<string | null>
  validateGitRepository(path: string): Promise<string>
  setGitAuthorSettings(spaceId: string | undefined, author: GitAuthorSettings): Promise<void>
  setSpaceGitRepository(spaceId: string, path: string | null): Promise<void>
  setVariantInheritance(id: string, field: VariantLocalField, inherit: boolean): Promise<void>
  setAgentCodexMcp(id: string, name: string, enabled: boolean): Promise<void>
  openConversationWorkspace(id: string): Promise<void>
  repositoryCollaboration?(id: string): Promise<RepositoryCollaborationView | undefined>
  repositorySendMessage?(
    id: string,
    input: { to: string; text: string; requestId: string; replyTo?: string },
  ): Promise<RepositoryMessage>
  repositoryAutoDeliver?(id: string, enabled: boolean): Promise<void>
  repositoryVerify?(id: string, check: RepositoryCheckInput): Promise<RepositoryCheckResult>
  repositoryOpenPath?(id: string, peer: string, path: string): Promise<void>
  conversationWorkspaceStorage(id: string): Promise<ConversationWorkspaceStorage>
  chooseConversationWorkspaceMigration(id: string): Promise<StorageMigrationPreview | null>
  migrateConversationWorkspace(id: string, token: string): Promise<void>
  clearRuntimeWorkspace(): Promise<void>
  runtimeCatalog(workspace?: RuntimeWorkspace): Promise<RuntimeCatalog>
  slashCommands?(query: SlashCommandsQuery): Promise<SlashCommandItem[]>
  runtimeMcp(workspace?: RuntimeWorkspace): Promise<McpConnection[]>
  runtimeSkills(workspace?: RuntimeWorkspace, source?: SkillSourceRuntime): Promise<AgentSkill[]>
  previewCodexSkillImport(
    spaceId: string,
    paths: string[],
    source?: SkillSourceRuntime,
  ): Promise<(SpaceSkillInput & { path: string })[]>
  importCodexSkills(spaceId: string, source?: SkillSourceRuntime): Promise<number>
  restoreConversationContext(conversationId: string): Promise<void>
  autoCompactionLimit(conversationId: string): Promise<number | null>
  chooseConversationAttachments?(
    remaining: number,
  ): Promise<{ attachments: ConversationAttachment[]; errors: string[] }>
  downloadConversationAttachment?(conversationId: string, attachmentId: string): Promise<boolean>
  chooseChatFiles?(draftLength: number): Promise<{ images: Attachment[]; text: LocalTextAttachment[] } | null>
  chooseImages(): Promise<Attachment[] | null>
  chooseTextAttachments(): Promise<LocalTextAttachment[] | null>
  chooseTaskCommentAttachments(
    taskId: string,
    remaining: number,
  ): Promise<{ attachments: TaskCommentAttachment[]; errors: string[] }>
  downloadTaskCommentAttachment(taskId: string, commentId: string, attachmentId: string): Promise<boolean>
  chooseTaskAttachments(
    target: TaskAttachmentTarget,
    remaining: number,
  ): Promise<{ attachments: TaskAttachment[]; errors: string[] }>
  downloadTaskAttachment(taskId: string, attachmentId: string): Promise<boolean>
  downloadCrewArtifact?(conversationId: string, fileId: string): Promise<boolean>
  chooseAgentSkills(): Promise<AgentSkill[] | null>
  previewSkillUrlImport(
    spaceId: string,
    url: string,
  ): Promise<SpaceSkillInput & { sourceUrl: string; additionalFiles: number; descriptionTruncated?: boolean }>
  chooseSpaceSkillFolder(spaceId: string): Promise<{ name: string; input: SpaceSkillInput } | null>
  parseSkillArchive(data: Uint8Array): Promise<SpaceSkillInput>
  listSpaceSkills(spaceId: string): Promise<SpaceSkill[]>
  getMarketSkillState(spaceId: string | null, reference: MarketSkillReference): Promise<MarketSkillState>
  listSkillHub(query: SkillHubQuery): Promise<SkillHubPage>
  listGrokMarket(): Promise<import('./grok-market.js').GrokCatalog>
  previewGrokTemplate(slug: string): Promise<import('./grok-market.js').GrokTemplatePreview>
  updateGrokTemplate(agentId: string, templateId: string, currentVersion: string): Promise<AgentProfile>
  setGrokTemplateUpdateMode(agentId: string, mode: import('./grok-market.js').GrokUpdateMode): Promise<void>
  skillHubCategories(): Promise<SkillHubCategory[]>
  previewSkillHub(slug: string, version: string, publisherHandle?: string): Promise<SkillHubPreview>
  readSpaceSkill(spaceId: string, id: string): Promise<SpaceSkillDetail>
  saveSpaceSkill(spaceId: string, input: SpaceSkillInput): Promise<SpaceSkill>
  saveSpaceSkillBatchItem?(
    spaceId: string,
    accountId: string,
    organizationId: string,
    requestId: string,
    input: SpaceSkillInput,
  ): Promise<SpaceSkill>
  installSpaceSkill(spaceId: string, reference: MarketSkillReference): Promise<SpaceSkill>
  attachMarketSkill(agentId: string, reference: MarketSkillReference): Promise<void>
  connectorSetup(id: string): Promise<ConnectorSetup>
  checkConnector(id: string): Promise<void>
  setAgentConnector(agentId: string, connectorId: string, enabled: boolean): Promise<void>
  saveAgent(id: string | null, input: AgentInput): Promise<AgentProfile>
  createTemplateAgent(
    templateId: string,
    requestId: string,
    draft: TemplateAgentDraft,
  ): Promise<TemplateAgentResult>
  setAgentLocalRuntime?(id: string, input: AgentLocalRuntimeInput): Promise<AgentLocalRuntimeSettings>
  send(input: SendInput): Promise<string>
  compactConversation(conversationId: string): Promise<void>
  setConversationAccess(conversationId: string, access: AccessMode): Promise<void>
  stop(conversationId?: string): Promise<void>
  checkForUpdates(): Promise<UpdateCheckResult>
  installUpdate?(version: string): Promise<void>
  openLink(url: string): Promise<void>
}

export type UpdateCheckResult =
  | { status: 'unconfigured' }
  | { status: 'current' }
  | { status: 'available'; version: string; releaseUrl: string; canInstall?: boolean }
  | { status: 'error'; message: string }

export const installUpdateChannel = 'desktop:install-update'

type ApplicationChannel =
  | Exclude<keyof AssistantApi, 'onSnapshot' | 'onNotificationOpen' | 'onWorkspaceDeepLink' | 'installUpdate'>
  | 'changed'
  | 'notificationOpen'
  | 'workspaceDeepLinkReady'
  | 'workspaceDeepLinkDrain'

export const channels = {
  setLinearConnection: 'assistant:set-linear-connection',
  setJiraConnection: 'assistant:set-jira-connection',
  verifyJiraConnection: 'assistant:verify-jira-connection',
  setBuiltInAssistantInstructions: 'assistant:set-built-in-instructions',
  setBuiltInAssistantProfile: 'assistant:set-built-in-profile',
  setBuiltInAssistantWorkspace: 'assistant:set-built-in-workspace',
  setBuiltInAssistantRuntime: 'assistant:set-built-in-runtime',
  setBuiltInAssistantSettings: 'assistant:set-built-in-settings',
  setBuiltInAssistantKnowledge: 'assistant:set-built-in-knowledge',
  answerCodexApproval: 'assistant:answer-codex-approval',
  answerCodexUserInput: 'assistant:answer-codex-user-input',
  setConversationCollaborationMode: 'assistant:set-conversation-collaboration-mode',
  setConversationModel: 'assistant:set-conversation-model',
  networkProxySettings: 'network:proxy-settings',
  setNetworkProxySettings: 'network:set-proxy-settings',
  testNetworkProxySettings: 'network:test-proxy-settings',
  snapshot: 'assistant:snapshot',
  refreshWorkspace: 'assistant:refresh-workspace',
  changed: 'assistant:changed',
  setWindowTheme: 'assistant:set-window-theme',
  setNotificationChannel: 'notifications:set-channel',
  testNotification: 'notifications:test',
  notificationOpen: 'notifications:open-inbox',
  workspaceDeepLinkReady: 'workspace-link:ready',
  workspaceDeepLinkDrain: 'workspace-link:drain',
  workspaceConnections: 'workspace-connection:list',
  selectWorkspaceConnection: 'workspace-connection:select',
  accountCommand: 'assistant:account-command',
  slackSignInAvailable: 'assistant:slack-sign-in-available',
  startSlackSignIn: 'assistant:start-slack-sign-in',
  cancelSlackSignIn: 'assistant:cancel-slack-sign-in',
  workspaceCommand: 'assistant:workspace-command',
  previewTapdWorkbook: 'assistant:preview-tapd-workbook',
  previewLinear: 'assistant:preview-linear',
  linearCredentialName: 'assistant:linear-credential-name',
  linearProjects: 'assistant:linear-projects',
  previewJira: 'assistant:preview-jira',
  githubRepositories: 'assistant:github-repositories',
  setGitHubConnection: 'assistant:set-github-connection',
  githubIssues: 'assistant:github-issues',
  selectOrganization: 'assistant:select-organization',
  canOpenDocumentLink: 'assistant:can-open-document-link',
  copyText: 'assistant:copy-text',
  saveTextFile: 'assistant:save-text-file',
  checkCodex: 'assistant:check-codex',
  checkCopilot: 'assistant:check-copilot',
  checkAdditionalRuntime: 'assistant:check-additional-runtime',
  setAntigravityExecutable: 'assistant:set-antigravity-executable',
  setPiDefaultModel: 'assistant:set-pi-default-model',
  setCopilotRuntimeSettings: 'assistant:set-copilot-runtime-settings',
  testCopilotRuntime: 'assistant:test-copilot-runtime',
  setCodexRuntimeSettings: 'assistant:set-codex-runtime-settings',
  machineRuntimeProfileCommand: 'assistant:machine-runtime-profile-command',
  chooseMachineRuntimeExecutable: 'assistant:choose-machine-runtime-executable',
  testCodexRuntime: 'assistant:test-codex-runtime',
  machineDaemonStatus: 'assistant:machine-daemon-status',
  connectLocalMachine: 'assistant:connect-local-machine',
  setMachineDaemonSettings: 'assistant:set-machine-daemon-settings',
  setMachineRunnerEnabled: 'assistant:set-machine-runner-enabled',
  controlMachineDaemon: 'assistant:control-machine-daemon',
  machineDaemonLogs: 'assistant:machine-daemon-logs',
  machineProxySettings: 'assistant:machine-proxy-settings',
  setMachineProxySettings: 'assistant:set-machine-proxy-settings',
  localMachineInfo: 'assistant:local-machine-info',
  setLocalExecutionEnabled: 'assistant:set-local-execution-enabled',
  setLocalRunPolicy: 'assistant:set-local-run-policy',
  cancelLocalRun: 'assistant:cancel-local-run',
  localStorageInfo: 'assistant:local-storage-info',
  openProfileFolder: 'assistant:open-profile-folder',
  storageLocation: 'assistant:storage-location',
  chooseStorageLocation: 'assistant:choose-storage-location',
  moveStorageLocation: 'assistant:move-storage-location',
  clearBrowserCache: 'assistant:clear-browser-cache',
  browserCacheCleanup: 'assistant:browser-cache-cleanup',
  setBrowserCacheCleanup: 'assistant:set-browser-cache-cleanup',
  previewManagedCleanup: 'assistant:preview-managed-cleanup',
  applyManagedCleanup: 'assistant:apply-managed-cleanup',
  previewFullManagedCleanup: 'assistant:preview-full-managed-cleanup',
  applyFullManagedCleanup: 'assistant:apply-full-managed-cleanup',
  managedStoragePolicy: 'assistant:managed-storage-policy',
  setManagedStoragePolicy: 'assistant:set-managed-storage-policy',
  chooseWorkspace: 'assistant:choose-workspace',
  validateGitRepository: 'assistant:validate-git-repository',
  setGitAuthorSettings: 'assistant:set-git-author-settings',
  setSpaceGitRepository: 'assistant:set-space-git-repository',
  setVariantInheritance: 'assistant:set-variant-inheritance',
  setAgentCodexMcp: 'assistant:set-agent-codex-mcp',
  openConversationWorkspace: 'assistant:open-conversation-workspace',
  repositoryCollaboration: 'assistant:repository-collaboration',
  repositorySendMessage: 'assistant:repository-send-message',
  repositoryAutoDeliver: 'assistant:repository-auto-deliver',
  repositoryVerify: 'assistant:repository-verify',
  repositoryOpenPath: 'assistant:repository-open-path',
  onboardingRanking: 'assistant:onboarding-ranking',
  conversationWorkspaceStorage: 'assistant:conversation-workspace-storage',
  chooseConversationWorkspaceMigration: 'assistant:choose-conversation-workspace-migration',
  migrateConversationWorkspace: 'assistant:migrate-conversation-workspace',
  clearRuntimeWorkspace: 'assistant:clear-runtime-workspace',
  runtimeCatalog: 'assistant:runtime-catalog',
  slashCommands: 'assistant:slash-commands',
  runtimeMcp: 'assistant:runtime-mcp',
  runtimeSkills: 'assistant:runtime-skills',
  previewCodexSkillImport: 'assistant:preview-codex-skill-import',
  importCodexSkills: 'assistant:import-codex-skills',
  restoreConversationContext: 'assistant:restore-conversation-context',
  autoCompactionLimit: 'assistant:auto-compaction-limit',
  chooseConversationAttachments: 'assistant:choose-conversation-attachments',
  downloadConversationAttachment: 'assistant:download-conversation-attachment',
  chooseChatFiles: 'assistant:choose-chat-files',
  chooseImages: 'assistant:choose-images',
  chooseTextAttachments: 'assistant:choose-text-attachments',
  chooseTaskCommentAttachments: 'assistant:choose-task-comment-attachments',
  downloadTaskCommentAttachment: 'assistant:download-task-comment-attachment',
  chooseTaskAttachments: 'assistant:choose-task-attachments',
  downloadTaskAttachment: 'assistant:download-task-attachment',
  downloadCrewArtifact: 'assistant:download-crew-artifact',
  chooseAgentSkills: 'assistant:choose-agent-skills',
  previewSkillUrlImport: 'ecosystem:preview-skill-url-import',
  parseSkillArchive: 'ecosystem:parse-skill-archive',
  chooseSpaceSkillFolder: 'ecosystem:choose-space-skill-folder',
  listSpaceSkills: 'ecosystem:list-space-skills',
  getMarketSkillState: 'ecosystem:market-skill-state',
  listSkillHub: 'ecosystem:list-skillhub',
  listGrokMarket: 'ecosystem:list-grok-market',
  previewGrokTemplate: 'ecosystem:preview-grok-template',
  updateGrokTemplate: 'ecosystem:update-grok-template',
  setGrokTemplateUpdateMode: 'ecosystem:set-grok-update-mode',
  skillHubCategories: 'ecosystem:skillhub-categories',
  previewSkillHub: 'ecosystem:preview-skillhub',
  readSpaceSkill: 'ecosystem:read-space-skill',
  saveSpaceSkill: 'ecosystem:save-space-skill',
  saveSpaceSkillBatchItem: 'ecosystem:save-space-skill-batch-item',
  installSpaceSkill: 'ecosystem:install-space-skill',
  attachMarketSkill: 'ecosystem:attach-market-skill',
  connectorSetup: 'ecosystem:connector-setup',
  checkConnector: 'ecosystem:check-connector',
  setAgentConnector: 'ecosystem:set-agent-connector',
  saveAgent: 'assistant:save-agent',
  createTemplateAgent: 'assistant:create-template-agent',
  setAgentLocalRuntime: 'assistant:set-agent-local-runtime',
  send: 'assistant:send',
  compactConversation: 'assistant:compact-conversation',
  setConversationAccess: 'assistant:set-conversation-access',
  stop: 'assistant:stop',
  checkForUpdates: 'assistant:check-for-updates',
  openLink: 'assistant:open-link',
} as const satisfies Record<ApplicationChannel, string>
