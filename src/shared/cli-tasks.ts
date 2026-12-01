export const machineConversationTaskCliPath = '/api/machines/runs/conversation-task-cli'

export interface CliTaskScope {
  organizationId: string
  spaceId: string
}

export type MachineTaskCliRequest =
  | { action: 'spaces' }
  | ({ action: 'list'; after: number } & CliTaskScope)
  | { action: 'create'; request: CliTaskCreateInput }

export interface CliSpaceCatalog {
  organizations: {
    id: string
    name: string
    spaces: { id: string; key: string; name: string; canCreate: boolean; types: { id: string; name: string }[]; statuses: { id: string; name: string }[] }[]
  }[]
}

export interface CliTaskCreateInput {
  organizationId: string
  spaceId: string
  title: string
  description: string
  type?: string
  status?: string
  requestId?: string
}

export interface CliTaskCreateResult {
  task: { id: string; key: string; title: string; description: string; typeId: string; status: string; spaceId: string; link?: string }
  replayed?: boolean
}

export interface CliTaskPage {
  tasks: Pick<import('./project.js').ProjectTask, 'id' | 'key' | 'title' | 'description' | 'status' | 'typeId' | 'priority' | 'createdAt' | 'updatedAt' | 'archived'>[]
  truncated: boolean
  nextCursor: number | null
}
