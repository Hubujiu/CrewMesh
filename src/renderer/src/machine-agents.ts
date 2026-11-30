import type { Snapshot } from '../../shared/application-api'
import type { TeamMachine } from '../../shared/machines'

export function currentPairedMachine(snapshot: Snapshot, machineId: string | undefined): TeamMachine | undefined {
  return machineId ? snapshot.workspace.machines?.find(machine =>
    machine.id === machineId && machine.ownerId === snapshot.account.current?.id && machine.canManage) : undefined
}

export function registeredMachineAgents(snapshot: Snapshot, machine: TeamMachine) {
  const ids = machine.boundAgentIds && new Set(machine.boundAgentIds)
  return snapshot.agents.filter(agent => !agent.authorization.archived &&
    (ids ? ids.has(agent.id) : agent.authorization.remoteMachine?.id === machine.id))
}

export function thisComputerAgents(snapshot: Snapshot, paired: TeamMachine | undefined) {
  const pairedIds = new Set(paired ? registeredMachineAgents(snapshot, paired).map(agent => agent.id) : [])
  return snapshot.agents.filter(agent => !agent.authorization.archived &&
    ((agent.machineId === 'local' && agent.authorization.canStart) || pairedIds.has(agent.id)))
}
