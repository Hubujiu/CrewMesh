import type { State } from './state.js'
import { replaceManagedOwner } from './crew-managed.js'

// Called inside TeamStore.write on the isolated candidate, after authorization.
// Collect indirect IDs before removing their owners; never delete account-wide data.
export function removeOrganization(state: State, organizationId: string): void {
  const spaces = new Set(state.spaces.filter(item => item.organizationId === organizationId).map(item => item.id))
  const agents = new Set(state.agents.filter(item => spaces.has(item.spaceId)).map(item => item.id))
  const chats = new Set(state.chats.filter(item => item.organizationId === organizationId).map(item => item.id))
  const tasks = new Set(state.project?.tasks.filter(item => spaces.has(item.spaceId)).map(item => item.id) ?? [])
  const epics = new Set(state.project?.epics.filter(item => spaces.has(item.spaceId)).map(item => item.id) ?? [])
  const iterations = new Set(state.project?.iterations.filter(item => spaces.has(item.spaceId)).map(item => item.id) ?? [])
  const automations = new Set(state.operations?.automations.filter(item => spaces.has(item.spaceId)).map(item => item.id) ?? [])
  const crews = new Set(state.operations?.crews.filter(item => spaces.has(item.spaceId)).map(item => item.id) ?? [])
  const bindings = new Set(state.slackAgentBindings?.filter(item => item.organizationId === organizationId).map(item => item.id) ?? [])
  const endpoints = new Set(state.automationWebhooks?.filter(item => item.organizationId === organizationId).map(item => item.id) ?? [])
  const tokens = new Set(state.personalTokens?.filter(item => item.writeScope?.organizationId === organizationId).map(item => item.id) ?? [])
  const keep = (item: { organizationId: string }) => item.organizationId !== organizationId

  state.teams = state.teams.filter(item => item.id !== organizationId)
  state.spaces = state.spaces.filter(keep)
  state.agents = state.agents.filter(item => !agents.has(item.id))
  state.deletedTaskAgents = state.deletedTaskAgents?.filter(keep)
  state.chats = state.chats.filter(keep)
  state.invitations = state.invitations.filter(keep)
  state.chatInvitations = state.chatInvitations.filter(item => !chats.has(item.chatId))
  state.agentRequests = state.agentRequests.filter(item => !agents.has(item.agentId))
  state.shares = state.shares.filter(keep)
  state.channels = state.channels?.filter(keep)
  state.directThreads = state.directThreads?.filter(keep)
  state.inboxReads = state.inboxReads?.filter(keep)
  state.inbox = state.inbox?.filter(keep)
  state.forwards = state.forwards?.filter(item => item.orgId !== organizationId)
  state.taskFavorites = state.taskFavorites?.filter(keep)
  state.taskViewFavorites = state.taskViewFavorites?.filter(keep)
  state.taskSubscriptions = state.taskSubscriptions?.filter(keep)
  state.taskNotifications = state.taskNotifications?.filter(keep)
  state.relatedCreates = state.relatedCreates?.filter(keep)
  state.selectionCreates = state.selectionCreates?.filter(keep)
  state.attachmentCreates = state.attachmentCreates?.filter(keep)
  state.stagedTaskAttachments = state.stagedTaskAttachments?.filter(keep)
  state.stagedCommentAttachments = state.stagedCommentAttachments?.filter(keep)
  state.stagedConversationAttachments = state.stagedConversationAttachments?.filter(keep)
  state.documentCollections = state.documentCollections?.filter(keep)
  state.documents = state.documents?.filter(keep)
  state.sharedSpaceSkills = state.sharedSpaceSkills?.filter(keep)
  for (const document of state.documents ?? []) document.taskIds = document.taskIds.filter(id => !tasks.has(id))
  state.machineRuns = state.machineRuns?.filter(keep)
  state.crewExecutions = state.crewExecutions?.filter(keep)
  replaceManagedOwner(state.managedCrew, keep)
  if (state.machineRegistry) {
    state.machineRegistry.machines = state.machineRegistry.machines?.filter(machine => machine.deviceDigest || keep(machine))
    for (const machine of state.machineRegistry.machines ?? []) {
      if (machine.spaceIds) machine.spaceIds = machine.spaceIds.filter(id => !spaces.has(id))
    }
    state.machineRegistry.tickets = state.machineRegistry.tickets?.filter(keep)
  }
  state.personalTokens = state.personalTokens?.filter(item => !tokens.has(item.id))
  state.cliCreates = state.cliCreates?.filter(item => !tokens.has(item.tokenId) && !tasks.has(item.taskId))
  state.githubJobs = state.githubJobs?.filter(item => item.teamId !== organizationId)
  state.githubIssueAccounts = state.githubIssueAccounts?.filter(keep)
  state.fieldSyncBaselines = state.fieldSyncBaselines?.filter(keep)
  state.automationNotifications = state.automationNotifications?.filter(keep)
  state.automationWebhooks = state.automationWebhooks?.filter(keep)
  state.automationWebhookDeliveries = state.automationWebhookDeliveries?.filter(item => !endpoints.has(item.endpointId))
  state.taskWebhooks = state.taskWebhooks?.filter(item => !spaces.has(item.spaceId))
  state.agentMentions = state.agentMentions?.filter(keep)
  state.assignmentConsents = state.assignmentConsents?.filter(keep)
  state.assignmentRuns = state.assignmentRuns?.filter(keep)
  state.slackIdentities = state.slackIdentities?.filter(keep)
  state.slackIdentityAuthorizations = state.slackIdentityAuthorizations?.filter(keep)
  state.slackAgentBindings = state.slackAgentBindings?.filter(keep)
  state.slackAgentMessages = state.slackAgentMessages?.filter(keep)
  state.slackAssistantBindings = state.slackAssistantBindings?.filter(keep)
  state.slackAssistantMessages = state.slackAssistantMessages?.filter(keep)
  state.slackAgentDeliveries = state.slackAgentDeliveries?.filter(keep)
  state.slackLinkPreviews = state.slackLinkPreviews?.filter(keep)
  state.slackThreadMessages = state.slackThreadMessages?.filter(item => !bindings.has(item.bindingId))
  state.slackAgentActionReceipts = state.slackAgentActionReceipts?.filter(item => !bindings.has(item.bindingId))

  if (state.operations) {
    const operations = state.operations
    operations.automations = operations.automations.filter(item => !automations.has(item.id))
    operations.crews = operations.crews.filter(item => !crews.has(item.id))
    operations.runs = operations.runs.filter(item => !automations.has(item.operationId) && !crews.has(item.operationId) && !chats.has(item.conversationId))
    operations.events = operations.events.filter(item => !automations.has(item.automationId) && !tasks.has(item.taskId))
    operations.triggererConsents = operations.triggererConsents?.filter(item => !automations.has(item.automationId))
  }
  if (state.project) {
    const project = state.project
    project.tasks = project.tasks.filter(item => !tasks.has(item.id))
    project.iterations = project.iterations.filter(item => !iterations.has(item.id))
    project.epics = project.epics.filter(item => !epics.has(item.id))
    project.configs = project.configs.filter(item => !spaces.has(item.spaceId))
    project.savedViews = project.savedViews.filter(item => !spaces.has(item.spaceId))
    for (const id of spaces) { if (project.taskSequences) delete project.taskSequences[id]; if (project.iterationSequences) delete project.iterationSequences[id] }
    for (const epic of project.epics) epic.additionalSpaceIds = epic.additionalSpaceIds.filter(id => !spaces.has(id))
    for (const task of project.tasks) {
      task.relations = task.relations.filter(item => !tasks.has(item.taskId))
      if (task.parentId && tasks.has(task.parentId)) task.parentId = undefined
      if (task.epicId && epics.has(task.epicId)) task.epicId = undefined
      if (task.iterationId && iterations.has(task.iterationId)) task.iterationId = undefined
      if (task.triage?.duplicateId && tasks.has(task.triage.duplicateId)) task.triage.duplicateId = undefined
    }
  }
}
