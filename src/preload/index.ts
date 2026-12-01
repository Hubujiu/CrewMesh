import { channels, installUpdateChannel } from '../shared/application-api'
import type { AssistantApi, Snapshot } from '../shared/application-api'
import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import type { DesktopDeepLink } from '../shared/task-deep-link'

if (process.argv.includes('--crewmesh-window-acrylic')) {
  window.addEventListener('DOMContentLoaded', () => {
    document.documentElement.dataset.windowBackdrop = 'acrylic'
  }, { once: true })
}

const workspaceLinks: DesktopDeepLink[] = []
let workspaceLinkListener: ((link: DesktopDeepLink) => void) | undefined
function flushWorkspaceLinks() {
  if (workspaceLinkListener) while (workspaceLinks.length) workspaceLinkListener(workspaceLinks.shift()!)
}
function drainWorkspaceLinks() {
  if (!workspaceLinkListener) return
  void ipcRenderer.invoke(channels.workspaceDeepLinkDrain).then((links: DesktopDeepLink[]) => { workspaceLinks.push(...links); flushWorkspaceLinks() })
}
ipcRenderer.on(channels.workspaceDeepLinkReady, drainWorkspaceLinks)

const api: AssistantApi = {
  setLinearConnection: input => ipcRenderer.invoke(channels.setLinearConnection, input),
  setJiraConnection: input => ipcRenderer.invoke(channels.setJiraConnection, input),
  verifyJiraConnection: () => ipcRenderer.invoke(channels.verifyJiraConnection),
  setBuiltInAssistantInstructions: (instructions, identity) => ipcRenderer.invoke(channels.setBuiltInAssistantInstructions, instructions, identity),
  setBuiltInAssistantProfile: (spaceId, profile) => ipcRenderer.invoke(channels.setBuiltInAssistantProfile, spaceId, profile),
  setBuiltInAssistantWorkspace: (spaceId, workspace) => ipcRenderer.invoke(channels.setBuiltInAssistantWorkspace, spaceId, workspace),
  setBuiltInAssistantRuntime: runtime => ipcRenderer.invoke(channels.setBuiltInAssistantRuntime, runtime),
  setBuiltInAssistantSettings: settings => ipcRenderer.invoke(channels.setBuiltInAssistantSettings, settings),
  setBuiltInAssistantKnowledge: (spaceId, documentIds) => ipcRenderer.invoke(channels.setBuiltInAssistantKnowledge, spaceId, documentIds),
  networkProxySettings: () => ipcRenderer.invoke(channels.networkProxySettings),
  setNetworkProxySettings: input => ipcRenderer.invoke(channels.setNetworkProxySettings, input),
  testNetworkProxySettings: input => ipcRenderer.invoke(channels.testNetworkProxySettings, input),
  snapshot: () => ipcRenderer.invoke(channels.snapshot),
  refreshWorkspace: requireLatest => ipcRenderer.invoke(channels.refreshWorkspace, requireLatest),
  setWindowTheme: theme => ipcRenderer.invoke(channels.setWindowTheme, theme),
  onSnapshot: listener => {
    const handler = (_event: IpcRendererEvent, snapshot: Snapshot) => listener(snapshot)
    ipcRenderer.on(channels.changed, handler)
    return () => ipcRenderer.removeListener(channels.changed, handler)
  },
  setNotificationChannel: (channel, categories) => ipcRenderer.invoke(channels.setNotificationChannel, channel, categories),
  testNotification: channel => ipcRenderer.invoke(channels.testNotification, channel),
  onNotificationOpen: listener => {
    const handler = () => listener()
    ipcRenderer.on(channels.notificationOpen, handler)
    return () => ipcRenderer.removeListener(channels.notificationOpen, handler)
  },
  onWorkspaceDeepLink: listener => {
    workspaceLinkListener = listener
    flushWorkspaceLinks()
    drainWorkspaceLinks()
    return () => { if (workspaceLinkListener === listener) workspaceLinkListener = undefined }
  },
  checkCodex: () => ipcRenderer.invoke(channels.checkCodex),
  checkCopilot: () => ipcRenderer.invoke(channels.checkCopilot),
  checkAdditionalRuntime: runtime => ipcRenderer.invoke(channels.checkAdditionalRuntime, runtime),
  setAntigravityExecutable: path => ipcRenderer.invoke(channels.setAntigravityExecutable, path),
  setPiDefaultModel: model => ipcRenderer.invoke(channels.setPiDefaultModel, model),
  setCopilotRuntimeSettings: input => ipcRenderer.invoke(channels.setCopilotRuntimeSettings, input),
  testCopilotRuntime: () => ipcRenderer.invoke(channels.testCopilotRuntime),
  setCodexRuntimeSettings: input => ipcRenderer.invoke(channels.setCodexRuntimeSettings, input),
  machineRuntimeProfileCommand: command => ipcRenderer.invoke(channels.machineRuntimeProfileCommand, command),
  chooseMachineRuntimeExecutable: () => ipcRenderer.invoke(channels.chooseMachineRuntimeExecutable),
  setAgentLocalRuntime: (id, input) => ipcRenderer.invoke(channels.setAgentLocalRuntime, id, input),
  testCodexRuntime: () => ipcRenderer.invoke(channels.testCodexRuntime),
  machineDaemonStatus: () => ipcRenderer.invoke(channels.machineDaemonStatus),
  connectLocalMachine: () => ipcRenderer.invoke(channels.connectLocalMachine),
  setMachineDaemonSettings: settings => ipcRenderer.invoke(channels.setMachineDaemonSettings, settings),
  setMachineRunnerEnabled: enabled => ipcRenderer.invoke(channels.setMachineRunnerEnabled, enabled),
  controlMachineDaemon: action => ipcRenderer.invoke(channels.controlMachineDaemon, action),
  machineDaemonLogs: () => ipcRenderer.invoke(channels.machineDaemonLogs),
  machineProxySettings: () => ipcRenderer.invoke(channels.machineProxySettings),
  setMachineProxySettings: settings => ipcRenderer.invoke(channels.setMachineProxySettings, settings),
  localMachineInfo: probe => ipcRenderer.invoke(channels.localMachineInfo, probe),
  setLocalExecutionEnabled: enabled => ipcRenderer.invoke(channels.setLocalExecutionEnabled, enabled),
  setLocalRunPolicy: input => ipcRenderer.invoke(channels.setLocalRunPolicy, input),
  cancelLocalRun: requestId => ipcRenderer.invoke(channels.cancelLocalRun, requestId),
  localStorageInfo: useLastMeasurement => ipcRenderer.invoke(channels.localStorageInfo, useLastMeasurement),
  openProfileFolder: () => ipcRenderer.invoke(channels.openProfileFolder),
  storageLocation: () => ipcRenderer.invoke(channels.storageLocation),
  chooseStorageLocation: () => ipcRenderer.invoke(channels.chooseStorageLocation),
  moveStorageLocation: token => ipcRenderer.invoke(channels.moveStorageLocation, token),
  clearBrowserCache: () => ipcRenderer.invoke(channels.clearBrowserCache),
  browserCacheCleanup: () => ipcRenderer.invoke(channels.browserCacheCleanup),
  setBrowserCacheCleanup: input => ipcRenderer.invoke(channels.setBrowserCacheCleanup, input),
  previewManagedCleanup: input => ipcRenderer.invoke(channels.previewManagedCleanup, input),
  applyManagedCleanup: token => ipcRenderer.invoke(channels.applyManagedCleanup, token),
  previewFullManagedCleanup: () => ipcRenderer.invoke(channels.previewFullManagedCleanup),
  applyFullManagedCleanup: input => ipcRenderer.invoke(channels.applyFullManagedCleanup, input),
  managedStoragePolicy: () => ipcRenderer.invoke(channels.managedStoragePolicy),
  setManagedStoragePolicy: input => ipcRenderer.invoke(channels.setManagedStoragePolicy, input),
  workspaceConnections: () => ipcRenderer.invoke(channels.workspaceConnections),
  selectWorkspaceConnection: address => ipcRenderer.invoke(channels.selectWorkspaceConnection, address),
  accountCommand: command => ipcRenderer.invoke(channels.accountCommand, command),
  slackSignInAvailable: () => ipcRenderer.invoke(channels.slackSignInAvailable),
  startSlackSignIn: () => ipcRenderer.invoke(channels.startSlackSignIn),
  cancelSlackSignIn: () => ipcRenderer.invoke(channels.cancelSlackSignIn),
  workspaceCommand: command => ipcRenderer.invoke(channels.workspaceCommand, command),
  previewJira: (project, cursor) => ipcRenderer.invoke(channels.previewJira, project, cursor),
  githubRepositories: page => ipcRenderer.invoke(channels.githubRepositories, page),
  setGitHubConnection: token => ipcRenderer.invoke(channels.setGitHubConnection, token),
  githubIssues: (repository, page) => ipcRenderer.invoke(channels.githubIssues, repository, page),
  previewTapdWorkbook: input => ipcRenderer.invoke(channels.previewTapdWorkbook, input),
  previewLinear: (cursor, projectId) => ipcRenderer.invoke(channels.previewLinear, cursor, projectId),
  linearProjects: cursor => ipcRenderer.invoke(channels.linearProjects, cursor),
  linearCredentialName: () => ipcRenderer.invoke(channels.linearCredentialName),
  selectOrganization: id => ipcRenderer.invoke(channels.selectOrganization, id),
  canOpenDocumentLink: (organizationId, documentId) => ipcRenderer.invoke(channels.canOpenDocumentLink, organizationId, documentId),
  copyText: value => ipcRenderer.invoke(channels.copyText, value),
  saveTextFile: (kind, content) => ipcRenderer.invoke(channels.saveTextFile, kind, content),
  chooseWorkspace: scope => ipcRenderer.invoke(channels.chooseWorkspace, scope),
  validateGitRepository: path => ipcRenderer.invoke(channels.validateGitRepository, path),
  setGitAuthorSettings: (spaceId, author) => ipcRenderer.invoke(channels.setGitAuthorSettings, spaceId, author),
  setSpaceGitRepository: (spaceId, path) => ipcRenderer.invoke(channels.setSpaceGitRepository, spaceId, path),
  setVariantInheritance: (id, field, inherit) => ipcRenderer.invoke(channels.setVariantInheritance, id, field, inherit),
  setAgentCodexMcp: (id, name, enabled) => ipcRenderer.invoke(channels.setAgentCodexMcp, id, name, enabled),
  openConversationWorkspace: id => ipcRenderer.invoke(channels.openConversationWorkspace, id),
  repositoryCollaboration: id => ipcRenderer.invoke(channels.repositoryCollaboration, id),
  repositorySendMessage: (id, input) => ipcRenderer.invoke(channels.repositorySendMessage, id, input),
  repositoryAutoDeliver: (id, enabled) => ipcRenderer.invoke(channels.repositoryAutoDeliver, id, enabled),
  repositoryVerify: (id, check) => ipcRenderer.invoke(channels.repositoryVerify, id, check),
  repositoryOpenPath: (id, peer, path) => ipcRenderer.invoke(channels.repositoryOpenPath, id, peer, path),
  onboardingRanking: () => ipcRenderer.invoke(channels.onboardingRanking),
  conversationWorkspaceStorage: id => ipcRenderer.invoke(channels.conversationWorkspaceStorage, id),
  chooseConversationWorkspaceMigration: id => ipcRenderer.invoke(channels.chooseConversationWorkspaceMigration, id),
  migrateConversationWorkspace: (id, token) => ipcRenderer.invoke(channels.migrateConversationWorkspace, id, token),
  clearRuntimeWorkspace: () => ipcRenderer.invoke(channels.clearRuntimeWorkspace),
  runtimeCatalog: workspace => ipcRenderer.invoke(channels.runtimeCatalog, workspace),
  slashCommands: query => ipcRenderer.invoke(channels.slashCommands, query),
  runtimeMcp: workspace => ipcRenderer.invoke(channels.runtimeMcp, workspace),
  previewCodexSkillImport: (spaceId, paths, source) => ipcRenderer.invoke(channels.previewCodexSkillImport, spaceId, paths, source),
  importCodexSkills: (spaceId, source) => ipcRenderer.invoke(channels.importCodexSkills, spaceId, source),
  runtimeSkills: (workspace, source) => ipcRenderer.invoke(channels.runtimeSkills, workspace, source),
  restoreConversationContext: conversationId => ipcRenderer.invoke(channels.restoreConversationContext, conversationId),
  autoCompactionLimit: conversationId => ipcRenderer.invoke(channels.autoCompactionLimit, conversationId),
  chooseConversationAttachments: remaining => ipcRenderer.invoke(channels.chooseConversationAttachments, remaining),
  downloadConversationAttachment: (conversationId, attachmentId) => ipcRenderer.invoke(channels.downloadConversationAttachment, conversationId, attachmentId),
  chooseChatFiles: draftLength => ipcRenderer.invoke(channels.chooseChatFiles, draftLength),
  chooseImages: () => ipcRenderer.invoke(channels.chooseImages),
  chooseTextAttachments: () => ipcRenderer.invoke(channels.chooseTextAttachments),
  chooseTaskCommentAttachments: (taskId, remaining) => ipcRenderer.invoke(channels.chooseTaskCommentAttachments, taskId, remaining),
  downloadTaskCommentAttachment: (taskId, commentId, attachmentId) => ipcRenderer.invoke(channels.downloadTaskCommentAttachment, taskId, commentId, attachmentId),
  chooseTaskAttachments: (target, remaining) => ipcRenderer.invoke(channels.chooseTaskAttachments, target, remaining),
  downloadTaskAttachment: (taskId, attachmentId) => ipcRenderer.invoke(channels.downloadTaskAttachment, taskId, attachmentId),
  downloadCrewArtifact: (conversationId, fileId) => ipcRenderer.invoke(channels.downloadCrewArtifact, conversationId, fileId),
  chooseAgentSkills: () => ipcRenderer.invoke(channels.chooseAgentSkills),
  previewSkillUrlImport: (spaceId, url) => ipcRenderer.invoke(channels.previewSkillUrlImport, spaceId, url),
  parseSkillArchive: data => ipcRenderer.invoke(channels.parseSkillArchive, data),
  chooseSpaceSkillFolder: spaceId => ipcRenderer.invoke(channels.chooseSpaceSkillFolder, spaceId),
  listSpaceSkills: spaceId => ipcRenderer.invoke(channels.listSpaceSkills, spaceId),
  getMarketSkillState: (spaceId, catalogId) => ipcRenderer.invoke(channels.getMarketSkillState, spaceId, catalogId),
  listSkillHub: query => ipcRenderer.invoke(channels.listSkillHub, query),
  listGrokMarket: () => ipcRenderer.invoke(channels.listGrokMarket),
  previewGrokTemplate: slug => ipcRenderer.invoke(channels.previewGrokTemplate, slug),
  updateGrokTemplate: (agentId, templateId, currentVersion) => ipcRenderer.invoke(channels.updateGrokTemplate, agentId, templateId, currentVersion),
  setGrokTemplateUpdateMode: (agentId, mode) => ipcRenderer.invoke(channels.setGrokTemplateUpdateMode, agentId, mode),
  skillHubCategories: () => ipcRenderer.invoke(channels.skillHubCategories),
  previewSkillHub: (slug, version, publisherHandle) => ipcRenderer.invoke(channels.previewSkillHub, slug, version, publisherHandle),
  readSpaceSkill: (spaceId, id) => ipcRenderer.invoke(channels.readSpaceSkill, spaceId, id),
  saveSpaceSkill: (spaceId, input) => ipcRenderer.invoke(channels.saveSpaceSkill, spaceId, input),
  saveSpaceSkillBatchItem: (spaceId, accountId, organizationId, requestId, input) => ipcRenderer.invoke(channels.saveSpaceSkillBatchItem, spaceId, accountId, organizationId, requestId, input),
  installSpaceSkill: (spaceId, id) => ipcRenderer.invoke(channels.installSpaceSkill, spaceId, id),
  attachMarketSkill: (agentId, id) => ipcRenderer.invoke(channels.attachMarketSkill, agentId, id),
  connectorSetup: id => ipcRenderer.invoke(channels.connectorSetup, id),
  checkConnector: id => ipcRenderer.invoke(channels.checkConnector, id),
  setAgentConnector: (agent, id, enabled) => ipcRenderer.invoke(channels.setAgentConnector, agent, id, enabled),
  saveAgent: (id, input) => ipcRenderer.invoke(channels.saveAgent, id, input),
  createTemplateAgent: (templateId, requestId, draft) => ipcRenderer.invoke(channels.createTemplateAgent, templateId, requestId, draft),
  send: input => ipcRenderer.invoke(channels.send, input),
  answerCodexUserInput: input => ipcRenderer.invoke(channels.answerCodexUserInput, input),
  answerCodexApproval: input => ipcRenderer.invoke(channels.answerCodexApproval, input),
  setConversationCollaborationMode: (conversationId, mode) => ipcRenderer.invoke(channels.setConversationCollaborationMode, conversationId, mode),
  setConversationModel: (conversationId, modelId, options) => ipcRenderer.invoke(channels.setConversationModel, conversationId, modelId, options),
  compactConversation: conversationId => ipcRenderer.invoke(channels.compactConversation, conversationId),
  setConversationAccess: (conversationId, access) => ipcRenderer.invoke(channels.setConversationAccess, conversationId, access),
  stop: conversationId => ipcRenderer.invoke(channels.stop, conversationId),
  checkForUpdates: () => ipcRenderer.invoke(channels.checkForUpdates),
  installUpdate: version => ipcRenderer.invoke(installUpdateChannel, version),
  openLink: url => ipcRenderer.invoke(channels.openLink, url),
}

contextBridge.exposeInMainWorld('assistant', api)
