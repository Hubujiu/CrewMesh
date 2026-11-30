import type { Snapshot } from './application-api.js'
import { guideProgress, guideSteps } from './onboarding-guide.js'
import type { OnboardingStepId } from './onboarding-guide.js'
import { isTriageEnabled, taskAssignees } from './project.js'
import type { WorkspaceView } from './workspace.js'

interface OnboardingResources extends Pick<WorkspaceView, 'project' | 'documents' | 'documentCollections' | 'operations' | 'machines'> {
  actor?: string
  memberCount: number
  spaceIds: string[]
  agents: { ownerId: string; hasInstructions: boolean; isVariant?: boolean; hasSkills?: boolean }[]
  conversations: { shared: boolean; hasAgentTurn: boolean }[]
  localRuntimeReady?: boolean
}

export function collectGuideEvidence(resources: OnboardingResources): OnboardingStepId[] {
  const { actor, project, agents, conversations, operations, spaceIds } = resources
  const live = new Set(spaceIds)
  const tasks = project?.tasks.filter(task => !task.archived && task.deletedAt === undefined && live.has(task.spaceId)) ?? []
  const taskIds = new Set(tasks.map(task => task.id))
  const configs = project?.configs.filter(config => live.has(config.spaceId)) ?? []
  const configBySpace = new Map(configs.map(config => [config.spaceId, config]))
  const iterations = new Set(project?.iterations.filter(iteration => live.has(iteration.spaceId)).map(iteration => iteration.id))
  const epics = new Set(project?.epics.filter(epic => live.has(epic.spaceId) || epic.additionalSpaceIds.some(id => live.has(id))).map(epic => epic.id))
  const rules = operations?.automations.filter(rule => live.has(rule.spaceId)) ?? []
  const ruleIds = new Set(rules.map(rule => rule.id))
  const triggers = new Set(rules.flatMap(rule => rule.triggers?.length ? rule.triggers : [rule.trigger]).map(trigger => trigger.type))
  const completed: Record<OnboardingStepId, boolean> = {
    'connect-machine': resources.localRuntimeReady === true || resources.machines?.some(machine => machine.status !== 'disconnected') === true,
    'create-agent': agents.some(agent => agent.ownerId === actor),
    'create-task': tasks.some(task => task.creatorId === actor),
    'assign-agent': tasks.some(task => taskAssignees(task).some(assignee => assignee.kind === 'agent')),
    'import-task': tasks.some(task => !!task.external),
    'add-member': resources.memberCount > 1,
    comment: tasks.some(task => task.comments.some(comment => comment.deletedAt === undefined)),
    'create-document': resources.documents?.some(document => document.format !== 'folder' && (!document.spaceId || live.has(document.spaceId))) === true,
    'share-chat': conversations.some(chat => chat.shared),
    'document-collection': resources.documentCollections?.some(collection => !collection.spaceId || live.has(collection.spaceId)) === true,
    'agent-instructions': agents.some(agent => agent.hasInstructions),
    'agent-skill': agents.some(agent => agent.hasSkills),
    'agent-chat': conversations.some(chat => chat.hasAgentTurn),
    'agent-draft': tasks.some(task => task.origin?.type === 'agent-draft'),
    'agent-variant': agents.some(agent => agent.isVariant),
    'agent-crew': operations?.crews.some(crew => !crew.archived && live.has(crew.spaceId)) === true,
    'finish-task': tasks.some(task => task.status === 'done' ||
      configBySpace.get(task.spaceId)?.statuses.some(status => status.id === task.status && status.group === 'done')),
    'task-date': tasks.some(task => !!task.startDate || !!task.dueDate),
    'task-label': tasks.some(task => task.labels.length > 0),
    'task-relation': tasks.some(task => task.relations.some(relation => taskIds.has(relation.taskId))),
    'save-view': project?.savedViews.some(view => live.has(view.spaceId)) === true,
    subtask: tasks.some(task => !!task.parentId && taskIds.has(task.parentId)),
    'task-iteration': tasks.some(task => !!task.iterationId && iterations.has(task.iterationId)),
    'task-epic': tasks.some(task => !!task.epicId && epics.has(task.epicId)),
    'join-space': live.size > 0,
    'more-spaces': live.size > 1,
    'custom-field': configs.some(config => config.fields.length > 0),
    iteration: iterations.size > 0,
    epic: epics.size > 0,
    triage: !!project && spaceIds.some(id => isTriageEnabled(project, id)),
    'automation-rule': rules.length > 0,
    'automation-notification': rules.some(rule => !!rule.notifications?.recipients.length || rule.notifications?.includeRunOwner === true),
    'automation-run': operations?.runs.some(run => run.state === 'completed' && ruleIds.has(run.operationId)) === true,
    'automation-time': triggers.has('daily'),
    'automation-task': triggers.has('task-status') || triggers.has('task-comment'),
    'automation-webhook': triggers.has('webhook'),
  }
  return guideSteps.filter(step => completed[step.id]).map(step => step.id)
}

export function onboarding(snapshot: Snapshot) {
  const spaces = snapshot.workspace.spaces.filter(space => space.role && !space.archived)
  const active = new Set(spaces.map(space => space.id))
  return guideProgress(collectGuideEvidence({
    ...snapshot.workspace,
    actor: snapshot.account.current?.id,
    memberCount: snapshot.workspace.members.length,
    spaceIds: spaces.map(space => space.id),
    agents: snapshot.agents.filter(agent => !agent.authorization.archived && active.has(agent.authorization.spaceId)).map(agent => ({
      ownerId: agent.authorization.ownerId, hasInstructions: !!agent.instructions.trim(), hasSkills: agent.skills.length > 0, isVariant: agent.authorization.isVariant,
    })),
    conversations: snapshot.conversations.filter(chat => !chat.sharing.archived && (!chat.sharing.spaceId || active.has(chat.sharing.spaceId))).map(chat => ({
      shared: chat.sharing.participants.length > 0, hasAgentTurn: !!chat.agent && chat.turns.length > 0,
    })),
    localRuntimeReady: snapshot.codex.state === 'ready',
  }))
}
