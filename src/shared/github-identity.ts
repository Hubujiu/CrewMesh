export interface GitHubIdentityView { available: boolean; login?: string }

export type GitHubIdentityCommand =
  | { type: 'githubIdentity.start' }
  | { type: 'githubIdentity.poll' }
  | { type: 'githubIdentity.cancel' }
  | { type: 'githubIdentity.disconnect' }

export interface GitHubDeviceAuthorization {
  userCode: string
  verificationUrl: string
  expiresAt: number
  pollAfter: number
}

export type GitHubAuthorizationStatus = { state: 'pending' | 'connected' | 'expired' | 'denied'; pollAfter?: number }
