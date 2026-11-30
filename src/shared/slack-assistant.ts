export const slackWorkspaceEventsPath = '/integrations/slack/events'

export type SlackAssistantCommand =
  | { type: 'slack.assistant.bind'; spaceId: string }
  | { type: 'slack.assistant.unbind' }

export type SlackAssistantMessageState = 'queued' | 'running' | 'reply-pending' | 'sending' | 'sent' | 'failed' | 'uncertain' | 'cancelled'

export interface SlackAssistantMessageView {
  id: string
  spaceId: string
  receivedAt: number
  state: SlackAssistantMessageState
  conversationId?: string
  error?: string
}

export interface SlackAssistantView {
  eventsUrl: string
  setup: 'workspace-required' | 'scope-required' | 'identity-required' | 'ready'
  botUrl?: string
  binding?: { spaceId: string }
  messages: SlackAssistantMessageView[]
  pending: { id: string; spaceId: string; conversationId: string | null }[]
}
