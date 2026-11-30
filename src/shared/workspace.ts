import type {
  OrganizationRole, SpaceRole, Visibility, Account, OrganizationDefaultLanguage, Organization, Member,
} from './workspace-access.js'
import type { TaskDraftRequest, TaskDraftSession } from './task-draft.js'
import type {
  AgentIdentity, AgentIdentityChange, AgentProfile, Conversation, RuntimeOptions, Turn, ChannelAgentMentionSource,
  ChatAuthorization, ConversationWorkStatus,
} from './assistant.js'
import type { ProjectCommand, ProjectConfig, ProjectResult, ProjectView, SpaceModuleSettings } from './project.js'
import type { DocumentCommand, DocumentResult, DocumentSummary } from './documents.js'
import type { InboxCommand, InboxDisposition, WorkspaceForward } from './inbox.js'
import type { OperationCommand, OperationInput, OperationsView } from './operations.js'
import type { OrganizationColor, OrganizationIcon } from './organization-brand.js'
import type { SharedRunSkill, SharedSkillBinding, SharedSpaceSkill, SharedSpaceSkillCommand, SharedSpaceSkillDetail } from './space-skills.js'

export type SpaceTemplate = 'product'
export const spacePurposes = ['general', 'software', 'design', 'marketing', 'product', 'project-management', 'operations', 'it-support', 'human-resources', 'customer-service', 'legal', 'finance', 'sales', 'data-science'] as const
export type SpacePurpose = (typeof spacePurposes)[number]

export const maxInvitationEmails = 100

export function parseInvitationEmails(value: string): { addresses: string[]; invalid: string[] } {
  const parts = [...new Set(value.toLowerCase().split(/[\s,;，；]+/u).filter(Boolean))]
  const addresses = parts.filter(email => email.length <= 254 && !email.includes('\0') && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
  const accepted = new Set(addresses)
  return { addresses, invalid: parts.filter(email => !accepted.has(email)) }
}

export interface SpaceTaskSetup {
  taskTypeIds?: string[]
  modules?: SpaceModuleSettings
  iterationMode?: 'manual' | 'automatic'
}
export type AgentPermission = 'manage' | 'use'
export const agentEntries = ['assignment', 'autoAssignment', 'directChat', 'crew', 'mention', 'workflow'] as const
export type AgentEntry = typeof agentEntries[number]
export type AgentEntryControls = Partial<Record<AgentEntry, boolean>>

export interface Space {
  gitRepositories?: import('./agent-repositories.js').AgentRepository[]
  createdAt?: number
  creatorName?: string
  taskCount?: number
  memberCount?: number
  icon?: OrganizationIcon
  id: string
  name: string
  key: string
  description: string
  visibility: Visibility
  purpose?: SpacePurpose
  archived: boolean
  role?: SpaceRole
  canEdit: boolean
  canManageMembers: boolean
  canJoin: boolean
  members?: { id: string; name: string; role: SpaceRole }[]
}

export const spaceCopySourceUnavailable = '来源空间已不可用。请选择其他来源。'
export const spaceCopySourcePermissionError = '没有权限复制该空间的任务配置。'

export function isSpaceCopySourceError(message: string): boolean {
  return message === spaceCopySourceUnavailable || message === spaceCopySourcePermissionError
}

export function isSpaceCopySource(space: Pick<Space, 'archived' | 'role'>): boolean {
  return !space.archived && !!space.role && space.role !== 'guest'
}

export interface AgentGrant {
  accountId: string
  permission: AgentPermission
}

export type { PortableRuntime } from './portable-runtime.js'
import type { PortableRuntime } from './portable-runtime.js'
export type AgentConfig = Pick<AgentProfile, 'name' | 'roleTitle' | 'description' | 'avatar' | 'avatarImage' | 'instructions'> & { runtime: PortableRuntime }
export type InheritedField = 'description' | 'avatar' | 'instructions' | 'access' | 'modelId' | 'timeoutMinutes'
export type AgentModelInheritance = 'preserve' | 'parent' | 'local'
export const inheritedFields: InheritedField[] = ['description', 'avatar', 'instructions', 'access', 'modelId', 'timeoutMinutes']
export const maxTranslatedInstructionLength = 64_000

export interface AgentInstructionTranslation {
  state: 'off' | 'empty' | 'waiting' | 'translating' | 'ready' | 'failed'
  requestId?: string
  inherited?: true
  canProcess?: true
}

export interface AgentMachineTarget {
  id: string
  name: string
  available: boolean
}

export interface AgentMachineBindingExpectation {
  agentId: string
  /** Null represents the local execution option. */
  machineId: string | null
}

export interface AgentAuthorization {
  instructionRevision?: string
  instructionTranslation?: AgentInstructionTranslation
  spaceId: string
  ownerId: string
  visibility: Visibility
  permission: AgentPermission
  archived: boolean
  canStart: boolean
  entryControls?: AgentEntryControls
  machineBinding?: 'local' | 'unbound' | 'remote'
  remoteMachine?: AgentMachineTarget
  canClone: boolean
  canCreateVariant: boolean
  policy?: {
    grants: AgentGrant[]
    clone: AgentPermission
    variant: AgentPermission
    inherited?: InheritedField[]
  }
  isVariant: boolean
  variantSource?: { id: string; name: string }
  runtimeTargetInherited?: true
  canInheritRuntimeTarget?: true
  skillSource?: { id: string; name: string }
  sharedSkills?: SharedSkillBinding
}

export interface WorkspaceConversation extends Pick<Conversation, 'id' | 'agent' | 'title' | 'updatedAt' | 'turns' | 'forwarded' | 'branchSource'> {
  runtime: PortableRuntime
  builtInAssistantSpaceId?: string
  taskDraft?: TaskDraftSession
  sharing: ChatAuthorization
}

export interface WorkspaceAgent extends AgentConfig {
  id: string
  authorization: AgentAuthorization
}

export interface TeamInvitation {
  id: string
  role: Exclude<OrganizationRole, 'owner'>
  email?: string
  spaces: string[]
  expiresAt: number
}

export interface ChatInvitation {
  id: string
  title: string
  from: string
  note: string
}

export interface AgentAccessRequest {
  id: string
  agentId: string
  agentName: string
  accountName: string
}

export interface ShareContent {
  title: string
  text: string
}

export interface PersonalToken { id: string; name: string; createdAt: number; expiresAt: number; writeScope?: { organizationId: string; spaceId: string } }

export interface TrashedTask { id: string; spaceId: string; key: string; title: string; deletedAt: number; updatedAt: number; archived: boolean }

export interface ChannelAgentMention { agentId: string; agentName: string; canStart: boolean; conversationId?: string }
export interface DirectMessage { id: string; seq: number; authorId: string; body: string; createdAt: number; agentMention?: ChannelAgentMention }
export interface DirectThreadSummary { id: string; otherId: string; updatedAt: number; lastSeq: number; lastAuthorId: string; peerReadThrough: number; hidden: boolean; pinned: boolean; preview: string; unreadCount: number }
export interface ChannelSummary { id: string; name: string; description: string; ownerId: string; memberIds: string[]; revision: number; archived: boolean; updatedAt: number; lastSeq: number; unreadCount: number; preview: string }
export interface DirectPage { threadId: string; messages: DirectMessage[]; hasMore: boolean }

export interface AgentMention {
  id: string
  taskId: string
  commentId: string
  agentId: string
  canStart: boolean
  origin?: 'slack'
  conversationId?: string
}

export interface AgentAssignmentRun {
  id: string
  taskId: string
  agentId: string
  createdAt: number
  state: 'waiting' | 'queued' | 'cancelled' | Turn['state']
  conversationId?: string
  remoteMachineId?: string
}

export interface ExternalAccountDirectoryEntry {
  id: string
  provider: 'github' | 'slack'
  account: string
  displayName?: string
  sources: ('authorization' | 'issue-sync')[]
  member?: { id: string; name: string }
}

export interface AgentInstructionVersion { id: string; instructions: string; savedAt?: number; author?: string; inherited?: true }

export interface WorkspaceView {
  supportsSpaceGitRepositories?: true
  managedCrew?: import('./crew-integrations.js').ManagedCrewView
  supportsGitAuthorPolicies?: true
  gitAuthorPolicies?: import('./git-author.js').GitAuthorPolicies
  spaceOrder?: { ids: string[]; revision: number }
  supportsSharedSpaceSkills?: true
  supportsSharedSkillPackages?: true
  sharedSpaceSkills?: SharedSpaceSkill[]
  supportsUiLanguage?: true
  loginEmailBinding?: { available: boolean; nextRequestAt?: number; challenge?: { id: string; email: string; expiresAt: number; delivery?: 'accepted' | 'unavailable' | 'uncertain' } }
  accountDeletion?: { requiresPassword: boolean; ownerBlockers?: { id: string; name: string; reason?: string }[] }
  emailNotifications?: import('./email-notifications.js').EmailNotificationSettings
  externalAccounts?: ExternalAccountDirectoryEntry[]
  supportsOnboardingRanking?: true
  supportsAutomationOwnership?: true
  supportsOrganizationDeletion?: true
  supportsOrganizationBrand?: true
  supportsAgentEntryControls?: true
  supportsAgentAssignmentRuns?: true
  supportsRemoteAgentAssignmentRuns?: true
  agentAssignmentConsent?: boolean
  remoteAgentAssignmentConsent?: boolean
  agentAssignmentRuns?: AgentAssignmentRun[]
  supportsAgentMentions?: true
  agentMentions?: AgentMention[]
  supportsSlackAgentBindings?: true
  slackAgentAppSetup?: { publicOrigin: string }
  supportsSlackAgentMessageActions?: boolean
  supportsSlackThreadDrafts?: true
  supportsSlackAgentHistory?: true
  supportsSlackAgentAutomation?: true
  slackAssistant?: import('./slack-assistant.js').SlackAssistantView
  slackWorkspace?: import('./slack-workspace.js').SlackWorkspaceConnectionView
  slackIdentity?: import('./slack-identity.js').SlackIdentityView
  slackTaskAssistant?: { requestUrl: string }
  slackLinkPreviews?: { eventUrl: string; domain: string; composerReady?: boolean }
  supportsSlackAgentReplies?: true
  slackAgentBindings?: import('./webhook.js').SlackAgentBinding[]
  slackAgentMessages?: import('./webhook.js').SlackAgentMessage[]
  supportsAutomationWebhooks?: true
  automationWebhooks?: { automationId: string; id: string; enabled: boolean }[]
  supportsProfileAvatars?: true
  supportsChannels?: true
  supportsChannelAgentMentions?: true
  channels?: ChannelSummary[]
  supportsDirectMessages?: true
  directThreads?: DirectThreadSummary[]
  directPeers?: { id: string; name: string; retired?: true }[]
  supportsTeamMachines?: true
  supportsMachineRegistration?: true
  machineSharingSpaces?: MachineSharingSpace[]
  machines?: TeamMachine[]
  supportsMachineRuns?: true
  supportsExecutionEvents?: true
  supportsCrewExecutions?: true
  supportsAutomationQueueStatus?: true
  supportsAutomationTriggerPause?: true
  supportsRemoteAutomation?: true
  supportsRemoteTaskRuns?: true
  supportsConversationAttachments?: true
  requiresPairedConversationRuns?: true
  supportsMachineConversationRuns?: true
  supportsPairedConversationOptions?: true
  pairedConversationApprovals?: import('./assistant.js').PendingCodexApproval[]
  supportsAgentMachineTarget?: true
  machineRuns?: MachineRunSummary[]
  supportsCliTasks?: true
  githubIdentity?: GitHubIdentityView
  supportsGitHubTaskIntegration?: true
  githubTasks?: GitHubTaskSettings
  bugly?: import('./bugly.js').BuglyIntegrationView
  gitlab?: Record<import('./gitlab.js').GitLabKind, import('./gitlab.js').GitLabConnectionView>
  azureDevOps?: import('./azure-devops.js').AzureDevOpsView
  tapd?: import('./tapd.js').TapdView
  supportsAgentInstructionHistory?: true
  supportsAgentInstructionTranslation?: true
  supportsAgentInstructionEdits?: true
  supportsAgentRoleTitle?: true
  supportsAgentTemplateCreateReceipts?: true
  supportsAgentModelInheritance?: true
  supportsAgentRuntimeTargetInheritance?: true
  supportsCodexCollaborationMode?: true
  supportsCodexApproval?: true
  supportsCodexAutoReview?: true
  supportsAgentSkillInheritance?: true
  supportsVariantNaming?: true
  supportsVariantLocalInheritance?: true
  supportsVariantDelegateLocalInheritance?: true
  supportsTaskAssignmentRun?: true
  supportsTaskTriagePolicies?: true
  supportsTaskTrash?: true
  trashedTasks?: TrashedTask[]
  supportsTaskFavorites?: true
  supportsTaskImportTypes?: true
  favoriteTaskIds?: string[]
  supportsTaskRelatedCreate?: true
  supportsInboxReadState?: true
  inboxReadIds?: string[]
  inboxReadableIds?: string[]
  inboxLocalReadableIds?: string[]
  supportsTaskSubscriptions?: true
  supportsTaskSubscriberFilter?: true
  taskNotifications?: import('./inbox.js').TaskUpdateNotification[]
  supportsTaskTriageRejectSubscription?: true
  supportsTaskTriageRejectReasonComment?: true
  supportsTaskTriageAcceptDetails?: true
  supportsTaskCommentActions?: true
  supportsConversationReplies?: true
  supportsTaskCommentReactions?: true
  supportsTaskSelectionSubtask?: true
  supportsTaskAttachments?: true
  supportsTaskCommentAttachments?: true
  supportsTaskStatusDetails?: true
  supportsTaskRelationManagement?: true
  supportsTaskLabelGroups?: true
  supportsOrganizationDefaultLanguage?: true
  supportsOrganizationFieldAttach?: true
  supportsOrganizationStatusAttach?: true
  supportsOrganizationStatusDelete?: true
  supportsTaskStatusCollapseDefaults?: true
  supportsTaskFieldLibrary?: true
  supportsTaskFieldRevisions?: true
  supportsTaskFieldMultiFilter?: true
  supportsSpaceIdentifierChanges?: true
  supportsSpaceIcons?: true
  supportsSpaceCreateIcon?: true
  supportsSpaceVisibilitySettings?: true
  supportsSpaceTemplates?: true
  supportsSpaceTaskSetup?: true
  supportsMultipleTaskAssignees?: true
  supportsSpaceCreateIterationMode?: true
  supportsSpacePurposeCatalog?: true
  supportsBulkTaskMove?: true
  supportsBulkLabelRemoval?: true
  supportsBulkLabelGroupReplacement?: true
  supportsBulkTaskIteration?: true
  supportsIterationProgressHistory?: true
  supportsEpicLabels?: true
  supportsEpicSaveOwner?: true
  supportsEpicMetadata?: true
  supportsEpicPriority?: true
  supportsEpicDelete?: true
  supportsEpicInlineStatus?: true
  supportsIterationManagement?: true
  supportsUnscheduledIterations?: true
  supportsIterationCompleteCreate?: true
  supportsIterationCancellation?: true
  supportsCompletedIterationMetadata?: true
  supportsPlannedIterationReschedule?: true
  supportsBuiltInAssistantSpace?: true
  supportsJiraImportAssignee?: true
  supportsBuiltInAssistantAutomation?: true
  supportsTaskViewEditing?: true
  supportsTaskViewFavorites?: true
  favoriteTaskViewIds?: string[]
  supportsTaskListNesting?: true
  supportsTaskCatalogSharing?: true
  supportsTaskTypeFieldControls?: true
  supportsTaskTypeManagement?: true
  supportsTaskStatusOrdering?: true
  supportsCrewTaskAssignmentRun?: true
  supportsCrewInstructions?: true
  supportsCrewMembers?: true
  supportsCrewRelay?: true
  personalTokens?: PersonalToken[]
  taskWebhooks?: TaskWebhook[]
  inbox?: InboxDisposition[]
  forwards?: WorkspaceForward[]
  supportsDocumentRelocation?: true
  supportsDocumentTaskCreation?: true
  supportsDocumentContentSearch?: true
  supportsDocumentCollections?: true
  documentCollections?: import('./documents.js').DocumentCollection[]
  documents?: DocumentSummary[]
  operations?: OperationsView
  project?: ProjectView
  organizationTaskDefaults?: ProjectConfig
  account: Account | null
  organizations: Organization[]
  organizationId: string | null
  spaces: Space[]
  members: Member[]
  teamInvitations: TeamInvitation[]
  chatInvitations: ChatInvitation[]
  agentRequests: AgentAccessRequest[]
  agents: WorkspaceAgent[]
  conversations: WorkspaceConversation[]
}

export interface AccountView {
  current: Account | null
  remembered: Account[]
  mode: 'server'
  server: string
  syncError?: string
}

export interface AccountDeletionRequest { type: 'delete'; confirmation: string; password?: string; ifActorId: string }
export interface AccountDeletionResult { accountId: string; deletedOrganizationIds: string[] }

export type AccountCommand =
  | { type: 'register'; name: string; email: string; password: string }
  | { type: 'login'; email: string; password: string }
  | { type: 'switch'; accountId: string }
  | { type: 'logout' }
  | AccountDeletionRequest

export type WorkspaceCommand =
  | { type: 'git.shareRepository'; spaceId: string; repository: import('./agent-repositories.js').AgentRepository }
  | import('./crew-execution.js').CrewRunCommand
  | import('./crew-integrations.js').CrewIntegrationCommand
  | { type: 'git.authorPolicy'; spaceId?: string; policy: import('./git-author.js').GitAuthorPolicy; ifPolicy?: import('./git-author.js').GitAuthorPolicy }
  | SharedSpaceSkillCommand
  | import('./email-notifications.js').EmailNotificationCommand
  | TaskWebhookCommand
  | import('./slack-workspace.js').SlackWorkspaceCommand
  | import('./slack-identity.js').SlackIdentityCommand
  | import('./slack-assistant.js').SlackAssistantCommand
  | import('./webhook.js').SlackAgentCommand
  | TeamMachineCommand
  | GitHubTaskCommand
  | import('./bugly.js').BuglyCommand
  | import('./gitlab.js').GitLabCommand
  | import('./azure-devops.js').AzureDevOpsCommand
  | import('./tapd.js').TapdCommand
  | GitHubIdentityCommand
  | InboxCommand
  | DocumentCommand
  | OperationCommand
  | ProjectCommand
  | { type: 'channel.create'; name: string; description: string; memberIds: string[]; requestId?: string }
  | { type: 'channel.update'; id: string; name: string; description: string; memberIds: string[]; ifRevision: number }
  | { type: 'channel.leave'; id: string }
  | { type: 'channel.archive'; id: string; archived: boolean; ifRevision: number }
  | { type: 'channel.send'; id: string; body: string; requestId: string; agentMention?: { agentId: string } }
  | { type: 'channel.page'; id: string; before?: number }
  | { type: 'channel.markRead'; id: string; through: number }
  | { type: 'direct.send'; recipientId: string; body: string; requestId: string }
  | { type: 'direct.page'; id: string; before?: number }
  | { type: 'direct.markRead'; id: string; through: number }
  | { type: 'direct.setVisibility'; id: string; hidden?: boolean; pinned?: boolean }
  | { type: 'personalToken.create'; name: string; days: number; writeSpaceId?: string }
  | { type: 'personalToken.revoke'; id: string }
  | { type: 'profile.avatar.get'; accountId: string; revision: string }
  | { type: 'profile.avatar.set'; image: string | null; ifRevision: string | null; ifActorId: string }
  | { type: 'profile.loginEmail.requestCode'; ifActorId: string; email: string }
  | { type: 'profile.loginEmail.confirm'; ifActorId: string; ifChallengeId: string; code: string; password: string }
  | { type: 'profile.deletionPreview'; ifActorId: string }
  | { type: 'profile.uiLanguage'; ifActorId: string; language: import('./ui-language.js').UiLanguage }
  | { type: 'space.reorder'; ifActorId: string; ifOrganizationId: string; ifRevision: number; ids: string[] }
  | { type: 'profile.update'; name: string; bio: string }
  | { type: 'organization.create'; name: string; description: string }
  | { type: 'organization.statusDelete'; statusId: string; ifSourceRevision: number }
  | { type: 'organization.statusSync'; statusId: string; ifSourceRevision: number; targets: { spaceId: string; ifStatusRevision: number; ifBindingRevision: number }[] }
  | { type: 'organization.statusDetach'; statusId: string; targets: { spaceId: string; typeId: string; ifRevision: number; ifBindingRevision: number }[] }
  | { type: 'organization.statusAttach'; statusId: string; ifSourceRevision?: number; targets: { spaceId: string; typeId: string; ifRevision: number; ifBindingRevision: number | null }[] }
  | { type: 'organization.fieldAttach'; fieldId: string; targets: { spaceId: string; typeId: string; ifRevision: number }[] }
  | { type: 'organization.taskDefaults'; command: Extract<ProjectCommand, { type: 'project.status' | 'project.statusDefault' | 'project.statusReorder' | 'project.type' | 'project.typeDefault' | 'project.typeReorder' | 'project.label' | 'project.labelDelete' | 'project.labelGroup' | 'project.labelGroupDelete' | 'project.field' | 'project.relation' | 'project.relationDelete' }> }
  | { type: 'organization.defaultLanguage'; id: string; language: OrganizationDefaultLanguage }
  | { type: 'automation.webhook.configure'; id: string; action: 'enable' | 'rotate' | 'disable' }
  | { type: 'organization.update'; name: string; description: string; defaultPriority?: import('./project.js').TaskPriority; priorityLevels?: 4 | 5 }
  | { type: 'organization.updateBrand'; id: string; icon: OrganizationIcon; color: OrganizationColor; slug: string | null; ifRevision: number }
  | { type: 'organization.leave' }
  | { type: 'organization.delete'; id: string; name: string }
  | { type: 'organization.member'; accountId: string; role: OrganizationRole | null; ifRole?: OrganizationRole }
  | { type: 'organization.memberSpaces'; accountId: string; changes: { spaceId: string; joined: boolean }[] }
  | { type: 'organization.invite'; email?: string; role: TeamInvitation['role']; spaces: string[]; deliverEmail?: boolean; ifOrganizationId?: string; ifActorId?: string }
  | { type: 'organization.revoke'; id: string }
  | { type: 'organization.join'; code: string }
  | { type: 'space.create'; name: string; key: string; description: string; visibility: Visibility; icon?: OrganizationIcon; purpose?: SpacePurpose; copyFrom?: string; template?: SpaceTemplate; setup?: SpaceTaskSetup; requestId?: string }
  | { type: 'space.update'; id: string; ifKey?: string; ifVisibility?: Visibility; icon?: OrganizationIcon; name: string; key: string; description: string; visibility: Visibility; purpose?: SpacePurpose }
  | { type: 'space.visibility'; id: string; visibility: Visibility; ifVisibility: Visibility }
  | { type: 'space.purpose'; id: string; purpose: SpacePurpose }
  | { type: 'space.join' | 'space.leave'; id: string }
  | { type: 'space.member'; id: string; accountId: string; role: SpaceRole | null }
  | { type: 'space.archive'; id: string; archived: boolean }
  | { type: 'agent.policy'; id: string; spaceId: string; visibility: Visibility; grants: AgentGrant[]; clone: AgentPermission; variant: AgentPermission }
  | { type: 'agent.transfer'; id: string; accountId: string }
  | { type: 'agent.machineBinding'; ids: string[]; binding: 'local' | 'unbound'; ifBindings?: AgentMachineBindingExpectation[] }
  | { type: 'agent.remoteMachine'; id: string; machineId: string | null }
  | { type: 'agent.runtimeTargetInheritance'; id: string; inherit: boolean }
  | { type: 'agent.archive'; id: string; archived: boolean }
  | { type: 'agent.delete'; id: string }
  | { type: 'agent.duplicate'; id: string; spaceId: string; variant: boolean; name?: string }
  | { type: 'agent.inherit'; id: string; fields: InheritedField[]; ifInstructionRevision?: string }
  | { type: 'agent.instructions'; id: string; instructions: string; ifRevision?: string }
  | ({ type: 'agent.identity'; id: string } & AgentIdentityChange)
  | { type: 'agent.instructionHistory'; id: string }
  | { type: 'agent.instructionTranslation'; id: string; action: 'enable' | 'disable' | 'retry'; ifRequest: string | null }
  | { type: 'agent.claimInstructionTranslation'; id: string; requestId: string; revision: string }
  | { type: 'agent.finishInstructionTranslation'; id: string; requestId: string; lease: string; english?: string }
  | { type: 'agent.entryControl'; id: string; entry: AgentEntry; enabled: boolean }
  | { type: 'agent.assignmentConsent'; enabled: boolean; destination?: 'remote' }
  | { type: 'agent.assignmentCancel'; id: string }
  | { type: 'agent.request'; id: string }
  | { type: 'agent.decide'; id: string; accept: boolean }
  | { type: 'chat.update'; id: string; title?: string; archived?: boolean; workStatus?: ConversationWorkStatus | null }
  | { type: 'task.runRemote'; taskId: string; agentId: string; machineId: string; requestId: string; instruction?: string; assignTaskRevision?: number }
  | { type: 'task.continueRemote'; conversationId: string; machineId: string; prompt: string; requestId: string }
  | import('./conversation-execution.js').RunConversationOnMachine
  | { type: 'chat.sendRemote'; conversationId: string | null; agentId?: string; machineId?: string; prompt: string; requestId: string }
  | { type: 'chat.stopRemote'; id: string }
  | { type: 'chat.answerPairedApproval'; input: import('./assistant.js').CodexApprovalSubmission }
  | { type: 'chat.forwardTo'; id: string; targetId: string; note: string }
  | { type: 'chat.branch'; id: string; turnId: string; part?: 'prompt' | 'reply'; requestId: string }
  | { type: 'chat.createTaskFromDraft'; id: string; turnId: string; input: import('./project.js').TaskInput }
  | { type: 'chat.createTask'; id: string; spaceId: string; title: string; description: string }
  | { type: 'chat.bindTask'; id: string; taskId: string | null }
  | { type: 'chat.invite'; id: string; accountId: string; note: string }
  | { type: 'chat.decide'; id: string; accept: boolean }
  | { type: 'chat.remove'; id: string; accountId: string }
  | { type: 'chat.transfer'; id: string; accountId: string; note?: string }
  | { type: 'chat.share'; id: string; turnIds: string[]; visibility: 'organization' | 'link'; items?: { turnId: string; part: 'prompt' | 'reply' }[]; includeProcess?: boolean; snapshotText?: string }
  | { type: 'chat.unshare'; id: string }
  | { type: 'share.open'; code: string }

export interface AgentDuplicationReceipt { id: string; spaceId: string; name: string; variant: boolean }

export interface WorkspaceResult extends DocumentResult, ProjectResult {
  crewAuthorizationUrl?: string
  duplicatedAgent?: AgentDuplicationReceipt
  sharedSpaceSkill?: SharedSpaceSkillDetail
  uiLanguage?: import('./ui-language.js').UiLanguage
  loginEmail?: string
  loginEmailBinding?: WorkspaceView['loginEmailBinding']
  accountDeletion?: WorkspaceView['accountDeletion']
  profileAvatar?: string
  channelMessageId?: string
  instructionHistory?: { currentRevision: string; versions: AgentInstructionVersion[] }
  instructionTranslationLease?: string
  slackAuthorizationUrl?: string
  agentMentionId?: string
  automationWebhookCredential?: { id: string; enabled: boolean; secret?: string }
  attached?: number
  directPage?: DirectPage
  taskReference?: { content: string; parentUpdatedAt: number }
  machinePair?: MachinePair
  machineRun?: MachineRun
  githubAuthorization?: GitHubDeviceAuthorization
  githubAuthorizationStatus?: GitHubAuthorizationStatus
  githubTaskWebhook?: { id: string; secret: string }
  buglyWebhookUrl?: string
  gitLabCleanup?: number
  azureAuthorizationUrl?: string
  azureCleanup?: number
  tapdWebhook?: { url: string; secret: string }
  taskWebhook?: { id: string; secret: string }
  code?: string
  personalToken?: string
  delivery?: 'accepted' | 'unavailable' | 'uncertain'
  share?: ShareContent
}

export interface SaveWorkspaceAgent {
  id: string | null
  config: Omit<AgentConfig, 'avatarImage'>
  preserveInstructions?: boolean
  preserveIdentity?: boolean
  ifInstructionRevision?: string
  modelInheritance?: AgentModelInheritance
  spaceId?: string
  visibility?: Visibility
  templateCreation?: { requestId: string; fingerprint: string }
}

export interface BeginTurn {
  attachmentIds?: string[]
  executionRuntime?: import('./assistant.js').RuntimeId
  executionMachine?: { id: string; name: string }
  requestId?: string
  channelAgentMention?: ChannelAgentMentionSource
  builtInAssistantSpaceId?: string
  slackAssistantMessageId?: string
  agentAssignmentRunId?: string
  agentMentionId?: string
  taskCli?: { spaceId: string }
  variantLocal?: true
  supportsSharedSkills?: true
  supportsSharedSkillPackages?: true
  taskDraft?: TaskDraftRequest
  conversationId: string | null
  operation?: OperationInput
  agentId?: string
  taskId?: string
  assignTaskRevision?: number
  prompt: string
  quote?: import('./assistant.js').TurnQuote
  attachments: string[]
  runtime?: PortableRuntime
}

export interface BeginCrewDelegate { conversationId: string; lease: string; agentId: string; request: string; variantLocal?: true; supportsSharedSkills?: true; supportsSharedSkillPackages?: true }
export interface CrewDelegateTicket {
  agent: AgentIdentity
  instructions?: string
  runtime: RuntimeOptions
  variantSkills?: { parentId?: string }
  variantLocalManage?: true
  variantLocalParentId?: string
  sharedSkills?: SharedRunSkill[]
}
export interface FinishCrewDelegate { conversationId: string; lease: string; state: 'completed' | 'failed' | 'stopped'; reply: string }

export interface RunTicket {
  variantLocalManage?: true
  variantSkills?: { parentId?: string }
  crewRelay?: { agents: AgentIdentity[] }
  chat: WorkspaceConversation
  lease: string
  turnId: string
  instructions?: string
  sharedSkills?: SharedRunSkill[]
  checkInstructionSnapshot?: true
}

export interface FinishTurn {
  conversationId: string
  lease: string
  reply: string
  replyQuotes?: import('./assistant.js').TurnQuote[]
  state: Extract<Turn['state'], 'completed' | 'failed' | 'stopped'>
}

type Awaitable<T> = Promise<T> | T
export interface TeamTransport {
  listSessionCliSpaces(token: string): Awaitable<import('./cli-tasks.js').CliSpaceCatalog>
  readSessionCliTasks(token: string, organizationId: string, spaceId: string, after?: number): Awaitable<import('./cli-tasks.js').CliTaskPage>
  createSessionCliTask(token: string, input: import('./cli-tasks.js').CliTaskCreateInput): Awaitable<import('./cli-tasks.js').CliTaskCreateResult>
  authenticate(input: Extract<AccountCommand, { type: 'login' | 'register' }>): Awaitable<{ account: Account; token: string }>
  slackSignIn?: import('./slack-signin.js').SlackSignInTransport
  logout(token: string): Awaitable<void>
  deleteAccount?(token: string, input: AccountDeletionRequest): Awaitable<AccountDeletionResult>
  snapshot(token: string, organizationId: string | null): Awaitable<WorkspaceView>
  registerMachine?(token: string, organizationId: string, input: MachineRegistration): Awaitable<MachineCredential>
  streamExecutionEvents?(token: string, organizationId: string, changed: () => void, signal: AbortSignal): Promise<void>
  onboardingEvidence?(token: string): Awaitable<import('./onboarding-guide.js').OrganizationGuideEvidence[]>
  command(token: string, organizationId: string | null, command: WorkspaceCommand): Awaitable<WorkspaceResult>
  saveAgent(token: string, organizationId: string | null, input: SaveWorkspaceAgent): Awaitable<string>
  beginTurn(token: string, organizationId: string | null, input: BeginTurn): Awaitable<RunTicket>
  beginCrewDelegate(token: string, input: BeginCrewDelegate): Awaitable<CrewDelegateTicket>
  finishCrewDelegate(token: string, input: FinishCrewDelegate): Awaitable<void>
  checkRun(token: string, conversationId: string, lease: string): Awaitable<boolean>
  finishTurn(token: string, input: FinishTurn): Awaitable<void>
  uploadTaskAttachment?(token: string, organizationId: string | null, target: import('./project.js').TaskAttachmentTarget, name: string, bytes: Uint8Array): Awaitable<import('./project.js').TaskAttachment>
  stageConversationAttachment?(token: string, organizationId: string | null, requestId: string, name: string, bytes: Uint8Array): Awaitable<import('./assistant.js').ConversationAttachment>
  downloadConversationAttachment?(token: string, organizationId: string | null, conversationId: string, attachmentId: string): Awaitable<Uint8Array>
  downloadTaskAttachment?(token: string, organizationId: string | null, taskId: string, attachmentId: string): Awaitable<Uint8Array>
  downloadCrewArtifact?(token: string, organizationId: string | null, conversationId: string, fileId: string): Awaitable<Uint8Array>
  stageTaskCommentAttachment?(token: string, organizationId: string | null, taskId: string, name: string, bytes: Uint8Array): Awaitable<import('./project.js').TaskCommentAttachment>
  downloadTaskCommentAttachment?(token: string, organizationId: string | null, taskId: string, commentId: string, attachmentId: string): Awaitable<Uint8Array>
  cliRunSpaces?(token: string, conversationId: string, lease: string, spaceId: string): Awaitable<CliSpaceCatalog>
  listCliRunTasks?(token: string, conversationId: string, lease: string, organizationId: string, spaceId: string, after?: number): Awaitable<{ tasks: unknown[]; truncated: boolean; nextCursor: number | null }>
  createCliRunTask?(token: string, conversationId: string, lease: string, request: CliTaskCreateInput): Awaitable<CliTaskCreateResult>
}
import type { CliSpaceCatalog, CliTaskCreateInput, CliTaskCreateResult } from './cli-tasks.js'
import type { MachineCredential, MachinePair, MachineRegistration, MachineRun, MachineRunSummary, MachineSharingSpace, TeamMachine, TeamMachineCommand } from './machines.js'
import type { TaskWebhook, TaskWebhookCommand } from './webhook.js'
import type { GitHubTaskCommand, GitHubTaskSettings } from './github-tasks.js'
import type { GitHubAuthorizationStatus, GitHubDeviceAuthorization, GitHubIdentityCommand, GitHubIdentityView } from './github-identity.js'
