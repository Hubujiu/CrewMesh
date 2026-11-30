export const slackWorkspaceOAuthPath = '/integrations/slack/oauth/callback'

export type SlackWorkspaceCommand =
  | { type: 'slack.workspace.start' }
  | { type: 'slack.workspace.refresh' }
  | { type: 'slack.workspace.cancel' }
  | { type: 'slack.workspace.disconnect' }

export interface SlackAuthorizationStatus {
  state: 'pending' | 'exchanging' | 'denied' | 'failed'
  expiresAt?: number
}

export interface SlackWorkspaceConnectionView {
  available: boolean
  canManage: boolean
  workspace?: { id: string; name: string; connectedAt: number; composerPreviews?: true }
  authorization?: SlackAuthorizationStatus
}
