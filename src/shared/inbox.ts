export interface InboxDisposition {
  id: string
  state: 'later' | 'cleared'
  until?: number
}

export type ConversationMessagePart = 'prompt' | 'reply'

export type ForwardResource = { kind: 'task' | 'document'; id: string }
  | { kind: 'task-comment'; id: string; commentId: string }
  | { kind: 'conversation'; id: string; turnId?: string; part?: ConversationMessagePart }

export interface TaskUpdateNotification { id: string; taskId: string; commentId?: string; title: string; detail: string; createdAt: number }

export interface WorkspaceForward {
  id: string
  resource: ForwardResource
  title: string
  from: string
  action?: 'transfer'
  note: string
  createdAt: number
}

export type InboxCommand = {
  type: 'inbox.read'
  ids: string[]
  read: boolean
} | {
  type: 'inbox.set'
  ids: string[]
  state: 'active' | 'later' | 'cleared'
  until?: number
} | {
  type: 'inbox.forward'
  resource: ForwardResource
  recipients: string[]
  note: string
}
