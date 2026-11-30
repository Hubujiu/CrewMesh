export const slackAgentAppOAuthPath = '/integrations/slack/agent/oauth/callback'
export const slackAgentActionPath = '/integrations/slack/agent/actions/'
export const slackAgentActionId = 'crewmesh_task_draft'
export const slackAgentActionName = '整理为 CrewMesh 任务'

export type SlackAgentHistoryScope = 'channels:history' | 'groups:history'

export type SlackAgentAppCommand =
  | { type: 'slack.agent.app.create'; agentId: string; workspaceId: string; channelId: string; name: string; configurationToken: string }
  | { type: 'slack.agent.app.configureEvents'; agentId: string; configurationToken: string }
  | { type: 'slack.agent.app.install'; agentId: string; historyScope?: SlackAgentHistoryScope }
  | { type: 'slack.agent.app.abandon'; agentId: string }

export interface SlackAgentAppView {
  phase: 'creating' | 'creation_uncertain' | 'failed' | 'created' | 'events_ready'
  appId?: string
  messageShortcut?: boolean
  install?: 'pending' | 'exchanging' | 'installed' | 'failed'
  error?: string
}
