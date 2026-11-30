import type { Snapshot } from '../../shared/application-api'
import type { Crew } from '../../shared/operations'

export function canRunCrew(snapshot: Snapshot, crew: Crew) {
  return !crew.archived && (crew.canStart ?? (snapshot.workspace.spaces.some(space => space.id === crew.spaceId && space.role && space.role !== 'guest' && !space.archived) &&
    snapshot.agents.some(agent => agent.id === crew.leadId && agent.authorization.spaceId === crew.spaceId && agent.authorization.canStart &&
      (crew.visibility === 'private' || agent.authorization.visibility === 'public'))))
}

export function pairedCrewAgent(snapshot: Snapshot, agentId: string) {
  if (!snapshot.workspace.supportsCrewExecutions) return false
  const agent = snapshot.agents.find(item => item.id === agentId)
  return !!agent?.authorization.remoteMachine && !agent.authorization.archived &&
    agent.authorization.ownerId === snapshot.account.current?.id &&
    snapshot.workspace.machines?.some(machine => machine.id === agent.authorization.remoteMachine?.id && machine.status !== 'disconnected') === true
}
