import type { SlackAuthorizationStatus } from './slack-workspace.js'

export const slackIdentityOAuthPath = '/integrations/slack/identity/callback'

export type SlackIdentityCommand =
  | { type: 'slack.identity.start' }
  | { type: 'slack.identity.cancel' }
  | { type: 'slack.identity.disconnect' }
  | { type: 'slack.identity.signin'; enabled: true; password: string }
  | { type: 'slack.identity.signin'; enabled: false }

export interface SlackIdentityView {
  available: boolean
  canManage: boolean
  workspaceId?: string
  identity?: { id: string; name?: string; connectedAt: number }
  signIn?: { enabled: boolean }
  authorization?: SlackAuthorizationStatus
}
