import type { AgentRepository } from '../shared/agent-repositories.js'
import type { Account, OrganizationRole, SpaceRole, Visibility } from '../shared/workspace-access.js'
import type { OrganizationBrand, OrganizationIcon } from '../shared/organization-brand.js'
import type { ManagedCrewData } from './crew-managed.js'
import type { CrewArtifactRecord } from './crew-workspace.js'
import type { CrewExecution } from './crew-execution.js'
import type { GitAuthorPolicy } from '../shared/git-author.js'
import type { SlackAgentHistoryScope } from '../shared/slack-agent-app.js'
import type { SlackTaskLinkRef } from '../shared/slack-link-preview.js'
import type { EmailNotificationRecord } from './email-notifications.js'
import type { BuglyConfiguration } from './bugly.js'
import type { GitLabState, GitLabMember } from './gitlab-state.js'
import type { RepositoryWebhookKind } from '../shared/gitlab.js'
import type { AzureDevOpsState } from './azure-devops-state.js'
import type { TapdState } from './tapd-state.js'
import type { InviteDelivery } from './email.js'
import type { SlackAgentAutomationRule, SlackAgentAutomationView, TaskWebhook } from '../shared/webhook.js'
import type { ProjectConfig, TaskAgentSnapshot, TaskAttachment, TaskCommentAttachment, ProjectView } from '../shared/project.js'
import type {
  AgentIdentity, RuntimeId, Turn, ChannelAgentMentionSource, ConversationWorkStatus,
  ConversationAttachment,
} from '../shared/assistant.js'
import type { MachineRegistryState } from './machine-registry.js'
import type { MachineRunRecord } from './machine-runs.js'
import type { DocumentCollectionRecord, DocumentRecord } from './documents.js'
import type { ForwardResource, InboxDisposition, TaskUpdateNotification } from '../shared/inbox.js'
import type { SlackAssistantBinding, SlackAssistantMessage } from './slack-assistant.js'
import type { GitHubTaskSettings } from '../shared/github-tasks.js'
import type { GitHubJob, StoredIssueRule } from './github-job-state.js'
import type { GitHubUserBinding } from './github-user-state.js'
import type { TaskDraftSession } from '../shared/task-draft.js'
import type { OperationsData } from './operations.js'
import type {
  DirectMessage, AgentConfig, AgentEntryControls, AgentGrant, AgentMention, AgentPermission,
  InheritedField, PortableRuntime, ShareContent, SpacePurpose, TeamInvitation, PersonalToken,
} from '../shared/workspace.js'

export interface User extends Account {
  spaceOrders?: Record<string, { ids: string[]; revision: number }>
  avatarImage?: string
  password?: { salt: string; hash: string }
}

export interface Team {
  id: string
  name: string
  description: string
  defaultLanguage?: 'zh-CN' | 'en'
  brand?: OrganizationBrand
  gitAuthorPolicy?: GitAuthorPolicy
  slackWorkspace?: {
    id: string
    name: string
    connectedAt: number
    credential: string
    composerPreviews?: true
    assistantAppId?: string
  }
  slackAuthorization?: {
    stateHash: string
    actorId: string
    sessionHash: string
    refreshWorkspaceId?: string
    expiresAt: number
    state: 'pending' | 'exchanging' | 'denied' | 'failed'
  }
  taskDefaults?: ProjectConfig
  githubTasks?: GitHubTaskConfiguration
  bugly?: BuglyConfiguration
  gitlab?: GitLabState
  gitlabAccounts?: Partial<Record<RepositoryWebhookKind, GitLabMember[]>>
  azureDevOps?: AzureDevOpsState
  tapd?: TapdState
  githubUsers?: GitHubUserBinding[]
  members: { accountId: string; role: OrganizationRole; joinedAt?: number }[]
}

export interface GitHubTaskConfiguration
  extends Omit<GitHubTaskSettings, 'webhookId' | 'lastDeliveryAt' | 'app' | 'issueRules' | 'canPostBacklinks'> {
  webhook?: { id: string; secret: string; ownerId: string; lastDeliveryAt?: number }
  issueRules?: StoredIssueRule[]
  verifiedRepositories?: string[]
}

export interface SpaceRecord {
  gitRepositories?: AgentRepository[]
  createdAt?: number
  icon?: OrganizationIcon
  previousKeys?: string[]
  createRequestId?: string
  createActorId?: string
  createFingerprint?: string
  id: string
  organizationId: string
  name: string
  key: string
  description: string
  visibility: Visibility
  purpose?: SpacePurpose
  archived: boolean
  gitAuthorPolicy?: GitAuthorPolicy
  members: { accountId: string; role: SpaceRole }[]
}

interface InstructionTranslationRequest {
  id: string
  requesterId: string
  claim?: { digest: string; revision: string; expiresAt: number }
  result?: { revision: string; english?: string }
}

export interface AgentRecord {
  id: string
  spaceId: string
  ownerId: string
  visibility: Visibility
  archived: boolean
  entryControls?: AgentEntryControls
  machineBinding?: 'local' | 'unbound'
  remoteMachineId?: string
  runtimeTargetInherited?: true
  sharedSkills?: { skillIds: string[]; revision: number }
  grants: AgentGrant[]
  config: AgentConfig
  clone: AgentPermission
  variant: AgentPermission
  parentId?: string
  inherited?: InheritedField[]
  templateCreation?: { requestId: string; fingerprint: string }
  instructionHistory?: {
    id: string
    instructions: string
    inherited?: true
    savedAt?: number
    authorId?: string
  }[]
  instructionTranslation?: InstructionTranslationRequest
}

export interface DeletedTaskAgent extends Pick<AgentRecord, 'spaceId' | 'ownerId' | 'visibility' | 'grants'> {
  organizationId: string
  identity: TaskAgentSnapshot
  taskIds: string[]
}

export interface AgentMentionRecord extends Omit<AgentMention, 'canStart'> {
  organizationId: string
  spaceId: string
  actorId: string
  requestId: string
  fingerprint: string
  cancelled?: true
  origin?: 'slack'
  slackBindingId?: string
  slackRevision?: number
}

export interface ChatRecord {
  id: string
  organizationId: string
  spaceId?: string
  builtInAssistantSpaceId?: string
  taskId?: string
  ownerId: string
  participants: string[]
  archived: boolean
  workStatus?: ConversationWorkStatus
  forwarded?: { id: string; sourceId: string; fromId: string; note: string; createdAt: number }[]
  branch?: { sourceId: string; turnId: string; part?: 'prompt' | 'reply'; requestId: string }
  agent?: AgentIdentity
  instructions?: string
  instructionSnapshot?: { revision: string; originalLength: number }
  runtime: PortableRuntime
  title: string
  turns: Turn[]
  updatedAt: number
  remoteAutomation?: true
  remoteTask?: true
  turnRequests?: { id: string; fingerprint: string; turnId: string; actorId?: string }[]
  crewId?: string
  crewArtifacts?: CrewArtifactRecord[]
  taskDraft?: TaskDraftSession
  taskDraftOwner?: string
  slackDraftMessageId?: string
  slackAutomationId?: string
  channelAgentMention?: ChannelAgentMentionSource
  slackAssistant?: { bindingId: string; channelId: string; threadTs: string }
  run?: {
    accountId: string
    key: string
    turnId: string
    executionRuntime?: RuntimeId
    crewId?: string
    relayCandidates?: string[]
    variantParentId?: string
    delegateVariantParentId?: string
    cliSpaceId?: string
    cliCreated?: { taskId: string; fingerprint: string }[]
    slackAssistantMessageId?: string
  }
}

export interface SlackAgentAutomationWork extends SlackAgentAutomationView {
  ruleId: string
  requesterId: string
  slackUserId: string
  expiresAt: number
}

export interface DirectThreadRecord {
  id: string
  organizationId: string
  participants: [string, string]
  updatedAt: number
  retired?: true
  messages: (DirectMessage & { requestId: string })[]
  readThrough: Record<string, number>
  preferences?: Record<string, { hidden?: boolean; pinned?: boolean }>
}

export interface ChannelRecord {
  id: string
  organizationId: string
  name: string
  description: string
  ownerId: string
  memberIds: string[]
  revision: number
  archived: boolean
  updatedAt: number
  createRequestId?: string
  createFingerprint?: string
  messages: (Omit<DirectMessage, 'agentMention'> & {
    requestId: string
    agentMention?: { agentId: string; conversationId?: string; cancelled?: boolean }
  })[]
  readThrough: Record<string, number>
}

export interface AssignmentRunRecord {
  id: string
  organizationId: string
  spaceId: string
  actorId: string
  taskId: string
  agentId: string
  createdAt: number
  machineId?: string
  cancelled?: true
  conversationId?: string
}

export interface SharedSkillRecord {
  id: string
  organizationId: string
  spaceId: string
  name: string
  description: string
  body: string
  addedById: string
  updatedAt: number
  revision: number
  upload?: { requestId: string; fingerprint: string; files: { path: string; size: number; blobId?: string }[] }
}

export interface State {
  instanceOwnerId?: string
  sharedSpaceSkills?: SharedSkillRecord[]
  version: 1
  loginEmailChallenges?: Record<
    string,
    {
      session: string
      email: string
      id: string
      hash: string
      expiresAt: number
      attempts: number
      nextRequestAt: number
      delivery?: InviteDelivery
    }
  >
  loginEmailCooldowns?: Record<string, number>
  emailNotifications?: Record<string, EmailNotificationRecord>
  channels?: ChannelRecord[]
  directThreads?: DirectThreadRecord[]
  inboxReads?: { organizationId: string; accountId: string; id: string }[]
  taskFavorites?: { organizationId: string; accountId: string; taskId: string }[]
  taskViewFavorites?: { organizationId: string; accountId: string; viewId: string }[]
  relatedCreates?: {
    organizationId: string
    accountId: string
    key: string
    draftKey?: string
    fingerprint: string
    sourceId: string
    taskId: string
    expiresAt: number
  }[]
  attachmentCreates?: {
    organizationId: string
    spaceId: string
    accountId: string
    draftId: string
    fingerprint: string
    taskId: string
    expiresAt: number
  }[]
  stagedConversationAttachments?: (ConversationAttachment & {
    organizationId: string
    ownerId: string
    requestId: string
    fingerprint: string
    expiresAt: number
  })[]
  stagedTaskAttachments?: (TaskAttachment & {
    organizationId: string
    spaceId: string
    draftId: string
    ownerId: string
    expiresAt: number
  })[]
  stagedCommentAttachments?: (TaskCommentAttachment & {
    organizationId: string
    taskId: string
    ownerId: string
    expiresAt: number
  })[]
  taskSubscriptions?: { organizationId: string; spaceId: string; taskId: string; accountId: string }[]
  taskNotifications?: (Omit<TaskUpdateNotification, 'title'> & {
    organizationId: string
    spaceId: string
    accountId: string
  })[]
  machineRuns?: MachineRunRecord[]
  crewExecutions?: CrewExecution[]
  managedCrew?: ManagedCrewData
  machineRegistry?: MachineRegistryState
  githubJobs?: GitHubJob[]
  documentCollections?: DocumentCollectionRecord[]
  documents?: DocumentRecord[]
  automationNotifications?: {
    id: string
    organizationId: string
    spaceId: string
    accountId: string
    conversationId: string
    state: 'completed' | 'failed' | 'stopped'
    createdAt: number
  }[]
  personalTokens?: (PersonalToken & { accountId: string; digest: string })[]
  selectionCreates?: {
    organizationId: string
    accountId: string
    requestId: string
    fingerprint: string
    parentId: string
    taskId: string
    taskKey: string
    parentUpdatedAt: number
    expiresAt: number
  }[]
  cliCreates?: { tokenId: string; requestId: string; fingerprint: string; taskId: string; expiresAt: number }[]
  automationWebhooks?: {
    id: string
    organizationId: string
    automationId: string
    ownerId: string
    enabled: boolean
    secret: string
  }[]
  automationWebhookDeliveries?: {
    endpointId: string
    delivery: string
    fingerprint: string
    expiresAt: number
  }[]
  taskWebhooks?: (TaskWebhook & { adminId: string; secret: string })[]
  inbox?: (InboxDisposition & { organizationId: string; accountId: string })[]
  forwards?: {
    id: string
    orgId: string
    fromId: string
    toId: string
    resource: ForwardResource
    note: string
    createdAt: number
    action?: 'transfer'
  }[]
  operations?: OperationsData
  slackLinkReceipts?: { key: string; fingerprint: string; expiresAt: number }[]
  slackLinkPreviews?: {
    id: string
    organizationId: string
    workspaceId: string
    accountId: string
    userId: string
    channelId: string
    threadTs?: string
    unfurlId?: string
    tasks: SlackTaskLinkRef[]
    credentialHash: string
    createdAt: number
    state: 'pending' | 'sending' | 'sent' | 'failed' | 'uncertain'
  }[]
  slackTaskReceipts?: { key: string; fingerprint: string; expiresAt: number }[]
  agentMentions?: AgentMentionRecord[]
  slackIdentities?: {
    organizationId: string
    accountId: string
    workspaceId: string
    userId: string
    name?: string
    connectedAt: number
    signIn?: { id: string; enabled: boolean }
  }[]
  slackAssistantBindings?: SlackAssistantBinding[]
  slackAssistantMessages?: SlackAssistantMessage[]
  githubIssueAccounts?: {
    organizationId: string
    ruleId: string
    taskId: string
    updatedAt: number
    accounts: { id: number; login: string }[]
  }[]
  fieldSyncBaselines?: { organizationId: string; spaceId: string; fieldId: string; definition: string }[]
  slackIdentityAuthorizations?: {
    organizationId: string
    accountId: string
    workspaceId: string
    stateHash: string
    nonceHash: string
    sessionHash: string
    expiresAt: number
    state: 'pending' | 'exchanging' | 'denied' | 'failed'
  }[]
  slackAgentBindings?: {
    id: string
    organizationId: string
    spaceId: string
    agentId: string
    ownerId: string
    workspaceId: string
    channelId: string
    secret: string
    enabled: boolean
    revision: number
    verifiedAt?: number
    threadContextEnabled?: boolean
    replyCredential?: string
    replyRevision?: number
    automation?: SlackAgentAutomationRule & { id: string }
    application?: {
      phase: 'creating' | 'creation_uncertain' | 'failed' | 'created' | 'events_ready'
      operationId: string
      name: string
      appId?: string
      clientId?: string
      clientSecret?: string
      signingSecret?: string
      configuring?: boolean
      messageShortcut?: boolean
      install?: 'pending' | 'exchanging' | 'installed' | 'failed'
      installStateHash?: string
      installSessionHash?: string
      installActorId?: string
      installExpiresAt?: number
      installReplyRevision?: number
      installHistoryScope?: SlackAgentHistoryScope
      error?: string
    }
  }[]
  slackThreadMessages?: {
    bindingId: string
    revision: number
    threadTs: string
    messageTs: string
    text: string
    receivedAt: number
  }[]
  slackAgentActionReceipts?: {
    bindingId: string
    revision: number
    channelId: string
    messageTs: string
    expiresAt: number
  }[]
  slackAgentMessages?: {
    id: string
    bindingId: string
    organizationId: string
    ownerId: string
    agentId: string
    spaceId: string
    revision: number
    text: string
    receivedAt: number
    status: 'pending' | 'used' | 'dismissed'
    taskId?: string
    agentMentionId?: string
    instructionsHash?: string
    source?: 'message_action'
    draftConversationId?: string
    messageTs?: string
    threadTs?: string
    replyWorkspaceId?: string
    replyChannelId?: string
    automation?: SlackAgentAutomationWork
    reply?: {
      state: 'sending' | 'sent' | 'failed' | 'uncertain'
      sentAt?: number
      error?: string
      retryAt?: number
      attemptId?: string
    }
  }[]
  slackAgentDeliveries?: {
    organizationId: string
    workspaceId: string
    eventId: string
    fingerprint: string
    expiresAt: number
  }[]
  assignmentConsents?: { organizationId: string; actorId: string; remote?: true }[]
  assignmentRuns?: AssignmentRunRecord[]
  users: User[]
  project?: ProjectView
  sessions: { digest: string; accountId: string; expiresAt: number }[]
  // Older team services only know how to authorize password sessions.
  slackSignInSessions?: { digest: string; accountId: string; expiresAt: number; grantId: string }[]
  teams: Team[]
  spaces: SpaceRecord[]
  agents: AgentRecord[]
  deletedTaskAgents?: DeletedTaskAgent[]
  chats: ChatRecord[]
  invitations: (TeamInvitation & { organizationId: string; issuerId: string; digest: string })[]
  chatInvitations: { id: string; chatId: string; fromId: string; toId: string; note: string }[]
  agentRequests: { id: string; agentId: string; accountId: string }[]
  shares: (ShareContent & {
    id: string
    chatId: string
    creatorId: string
    organizationId: string
    visibility: 'organization' | 'link'
  })[]
}
