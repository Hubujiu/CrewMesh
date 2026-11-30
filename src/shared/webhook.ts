export interface TaskWebhook {
  id: string
  spaceId: string
  enabled: boolean
  kind?: 'generic' | 'slack'
  channelId?: string
  workspaceId?: string
}

export type TaskWebhookCommand =
  | { type: 'webhook.rotate'; spaceId: string }
  | { type: 'webhook.disable'; spaceId: string; kind?: 'generic' | 'slack' }
  | { type: 'webhook.configureSlack'; spaceId: string; channelId: string; workspaceId: string; signingSecret: string }

export interface SlackAgentBinding {
  id: string
  agentId: string
  spaceId: string
  workspaceId: string
  channelId: string
  enabled: boolean
  verifiedAt?: number
  replyEnabled?: boolean
  threadContextEnabled?: boolean
  application?: import('./slack-agent-app.js').SlackAgentAppView
  automation?: SlackAgentAutomationRule
}

export interface SlackAgentAutomationRule {
  enabled: boolean
  instructions: string
  includeThreadContext: boolean
}
export interface SlackAgentAutomationView {
  id: string
  state: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
  error?: string
}

export interface SlackAgentReply {
  state: 'sending' | 'sent' | 'failed' | 'uncertain'
  sentAt?: number
  error?: string
  retryAt?: number
}

export interface SlackAgentMessage {
  id: string
  bindingId: string
  agentId: string
  spaceId: string
  text: string
  receivedAt: number
  status: 'pending' | 'used' | 'dismissed'
  source?: 'message_action'
  automation?: SlackAgentAutomationView
  taskId?: string
  agentMentionId?: string
  threadContext?: SlackAgentContextItem[]
  historyAvailable?: { thread: boolean; channel: true }
  history?: Partial<Record<SlackAgentHistoryKind, SlackAgentHistoryView>>
  historyThreads?: (SlackAgentHistoryView & { rootId: string })[]
  draftConversationId?: string
  threadAvailable?: true
  replyAvailable?: true
  replyChannel?: { workspaceId: string; channelId: string }
  reply?: SlackAgentReply
}

export const slackAgentReplyMaxLength = 4000
export const slackAgentMaxContextItems = 8

export type SlackAgentHistoryKind = 'channel' | 'thread'
export interface SlackAgentHistoryView {
  count: number
  expiresAt: number
  truncated: boolean
  hasMore?: boolean
  limited?: boolean
  pages?: number
}
export interface SlackAgentContextItem {
  id: string
  text: string
  source?: SlackAgentHistoryKind
  threadRoot?: true
  threadRootId?: string
}
export type SlackAgentHistoryCommand = { type: 'slack.agent.loadHistory'; id: string; kind: SlackAgentHistoryKind; more?: boolean; threadRootId?: string }

export type SlackAgentReplyCommand =
  | { type: 'slack.agent.configureReplies'; agentId: string; botToken: string }
  | { type: 'slack.agent.disableReplies'; agentId: string }
  | { type: 'slack.agent.sendReply'; id: string; text: string }

export type SlackAgentCommand =
  | { type: 'slack.agent.configure'; agentId: string; workspaceId: string; channelId: string; signingSecret: string }
  | { type: 'slack.agent.disable'; agentId: string }
  | { type: 'slack.agent.threadContext'; agentId: string; enabled: boolean }
  | { type: 'slack.agent.automation'; agentId: string; enabled: boolean; instructions?: string; includeThreadContext?: boolean }
  | { type: 'slack.agent.review'; id: string; instructions: string }
  | { type: 'slack.agent.dismiss'; id: string }
  | SlackAgentHistoryCommand
  | SlackAgentReplyCommand
  | import('./slack-agent-app.js').SlackAgentAppCommand

export const taskWebhookPath = '/webhooks/task/'
export const slackTaskWebhookPath = '/webhooks/slack/'
export const slackAgentWebhookPath = '/webhooks/slack-agent/'

export const automationWebhookPath = '/webhooks/automation/'
