export interface ConversationWorkspaceUsage {
  bytes: number
  fileCount: number
  incomplete: boolean
}

export interface ConversationWorkspaceStorage {
  path: string
  usage: ConversationWorkspaceUsage
  migrationUnavailable?: string
  previousPath?: string
}
