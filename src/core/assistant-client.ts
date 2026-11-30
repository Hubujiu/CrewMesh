import type { SendInput } from '../shared/application-api'
import type { Assistant } from '../main/assistant'
import type { CorePeer } from './protocol.ts'

export const assistantMethods = [
  'accountCommand', 'addConversationUpload', 'answerCodexApproval', 'answerCodexUserInput', 'attachMarketSkill',
  'autoCompactionLimit', 'cancelLocalRun', 'cancelSlackSignIn', 'canOpenDocumentLink', 'checkAdditionalRuntime', 'checkCodex',
  'checkCopilot', 'compactConversation', 'connectorSetup', 'context', 'conversationAttachment', 'conversationWorkspacePath',
  'conversationWorkspaceStorage', 'createTemplateAgent', 'crewArtifact', 'downloadCrewArtifact', 'downloadTaskAttachment',
  'downloadTaskCommentAttachment', 'getMarketSkillState', 'githubIssues', 'githubRepositories', 'importCodexSkills',
  'installSpaceSkill', 'linearCredentialName', 'linearProjects', 'listSkillHub', 'listSpaceSkills', 'loadConversationAttachment',
  'machineRuntimeProfileCommand', 'migrateConversationWorkspace', 'onboardingRanking', 'pickAgentSkills', 'pickImages',
  'previewCodexSkillImport', 'previewConversationWorkspaceMigration', 'previewJira', 'previewLinear', 'previewSkillHub',
  'previewSkillUrlImport', 'readSpaceSkill', 'refreshWorkspace', 'rememberWorkspaceChoice', 'repositoryAutoDeliver',
  'repositoryCollaboration', 'repositoryOpenPath', 'repositorySendMessage', 'repositoryVerify', 'requireCommentAttachmentTask',
  'requireContext', 'requireTaskAttachmentUpload', 'restoreConversationContext', 'runtimeCatalog', 'runtimeMcp', 'runtimeSkills',
  'saveAgent', 'saveSpaceSkill', 'saveSpaceSkillBatchItem', 'selectOrganization', 'setAgentCodexMcp', 'setAgentConnector',
  'setAgentLocalRuntime', 'setAntigravityExecutable', 'setBuiltInAssistantInstructions', 'setBuiltInAssistantKnowledge',
  'setBuiltInAssistantProfile', 'setBuiltInAssistantRuntime', 'setBuiltInAssistantSettings', 'setBuiltInAssistantWorkspace',
  'setCodexRuntimeSettings', 'setConversationAccess', 'setConversationCollaborationMode', 'setConversationModel',
  'setCopilotRuntimeSettings', 'setGitAuthorSettings', 'setGitHubConnection', 'setJiraConnection', 'setLinearConnection',
  'setLocalExecutionEnabled', 'setLocalRunPolicy', 'setPiDefaultModel', 'setRuntimeWorkspace', 'setSpaceGitRepository',
  'setVariantInheritance', 'skillHubCategories', 'slackSignInAvailable', 'slashCommands', 'snapshot', 'stageTaskCommentAttachment',
  'stop', 'taskAttachment', 'taskCommentAttachment', 'testCodexRuntime', 'testCopilotRuntime', 'uploadTaskAttachment',
  'validateGitRepository', 'verifyConnector', 'verifyJiraConnection', 'workspaceCommand',
  'listGrokMarket', 'previewGrokTemplate', 'updateGrokTemplate', 'setGrokTemplateUpdateMode',
] as const satisfies readonly (keyof Assistant)[]

type AssistantMethod = typeof assistantMethods[number]
type ApplicationDispatch = Pick<CorePeer, 'call'>
export type AssistantClient = {
  [Method in AssistantMethod]: (...args: Parameters<Assistant[Method]>) => Promise<Awaited<ReturnType<Assistant[Method]>>>
} & {
  send(input: SendInput): Promise<string>
  startSlackSignIn(): Promise<boolean>
  chooseSpaceSkillFolder(spaceId: string): Promise<Awaited<ReturnType<Assistant['chooseSpaceSkillFolder']>>>
}

export function createAssistantClient(core: ApplicationDispatch): AssistantClient {
  return Object.fromEntries([...assistantMethods, 'send', 'startSlackSignIn', 'chooseSpaceSkillFolder']
    .map(method => [method, (...args: unknown[]) => core.call('assistant.' + method, ...args)])) as AssistantClient
}

export function callAssistantInContext<Method extends AssistantMethod>(core: ApplicationDispatch, context: string, method: Method,
  ...args: Parameters<Assistant[Method]>): Promise<Awaited<ReturnType<Assistant[Method]>>> {
  return core.call('assistant.inContext', context, method, ...args)
}
