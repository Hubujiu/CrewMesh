import type { Account } from './workspace-access.js'

export const slackSignInApiPath = '/api/auth/slack'
export const slackSignInLoopbackPath = '/crewmesh/slack-sign-in'
export const slackSignInLifetime = 5 * 60_000

export interface SlackSignInStart {
  port: number
  challenge: string
}

export interface SlackSignInAuthorization {
  attempt: string
  authorizationUrl: string
  expiresAt: number
}

export interface SlackSignInProof {
  attempt: string
  verifier: string
  handoff: string
}

export interface SlackSignInLogin {
  account: Account
  token: string
  organizationId: string
}

export interface SlackSignInTransport {
  available(): Promise<boolean>
  start(input: SlackSignInStart): Promise<SlackSignInAuthorization>
  redeem(proof: SlackSignInProof): Promise<SlackSignInLogin>
  cancel(input: Pick<SlackSignInProof, 'attempt' | 'verifier'>): Promise<void>
}

export function isSlackSignInSecret(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(value)
}
