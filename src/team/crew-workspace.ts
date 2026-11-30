import { randomUUID } from 'node:crypto'
import { crewWorkspaceArtifactBytes, crewWorkspaceMaxArtifacts } from '../shared/crew-workspace.js'
import type { CrewArtifactInput, CrewWorkspaceFile } from '../shared/crew-workspace.js'
import type { TaskAttachment } from '../shared/project.js'

export interface CrewArtifactRecord extends CrewWorkspaceFile {
  source: 'artifact'
  content: string
}

export function crewArtifactView({ id, name, size, source }: CrewArtifactRecord): CrewWorkspaceFile {
  return { id, name, size, source }
}

export function crewWorkspaceFiles(task: readonly TaskAttachment[], artifacts: readonly CrewArtifactRecord[]): CrewWorkspaceFile[] {
  return [...task.map(item => ({ ...item, source: 'task' as const })), ...artifacts.map(crewArtifactView)]
}

export function buildCrewArtifacts(existing: readonly CrewArtifactRecord[], files: readonly CrewArtifactInput[]) {
  const additions: CrewArtifactRecord[] = files.map(file => ({ ...file, id: randomUUID(), source: 'artifact', size: Buffer.byteLength(file.content) }))
  if (existing.length + additions.length > crewWorkspaceMaxArtifacts ||
    [...existing, ...additions].reduce((size, item) => size + item.size, 0) > crewWorkspaceArtifactBytes) return null
  return additions
}
