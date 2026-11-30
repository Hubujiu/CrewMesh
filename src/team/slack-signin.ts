import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { isSlackSignInSecret, slackSignInLifetime, slackSignInLoopbackPath } from '../shared/slack-signin.js'
import type { SlackSignInAuthorization } from '../shared/slack-signin.js'
import type { SlackIdentityProvider } from './slack-identity.js'

export interface SlackSignInGrant {
  id: string
  accountId: string
  organizationId: string
}

interface Attempt {
  port: number
  expiresAt: number
  nonceHash: string
  challenge: string
  completing?: true
  handoffHash?: string
  grant?: SlackSignInGrant
}

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const secret = () => randomBytes(32).toString('base64url')
const matchesHash = (value: string, expected: string) => timingSafeEqual(Buffer.from(hash(value), 'hex'), Buffer.from(expected, 'hex'))

/** Browser handoffs and desktop verifiers are short-lived and separate from account sessions. */
export class SlackSignInAttempts {
  private readonly attempts = new Map<string, Attempt>()
  private exchanging = 0

  constructor(private readonly provider: SlackIdentityProvider) {}

  start(input: unknown): SlackSignInAuthorization {
    const { port, challenge } = (input ?? {}) as { port?: unknown; challenge?: unknown }
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 1024 || port > 65535 ||
      typeof challenge !== 'string' || !/^[a-f0-9]{64}$/.test(challenge)) throw new Error('Slack 登录请求无效。')
    const now = Date.now()
    for (const [key, attempt] of this.attempts) if (attempt.expiresAt <= now) this.attempts.delete(key)
    if (this.attempts.size >= 256) throw new Error('登录请求较多，请稍后重试。')
    const attempt = secret(), nonce = secret(), expiresAt = now + slackSignInLifetime
    const authorizationUrl = this.provider.authorizationUrl({ state: attempt, nonce })
    this.attempts.set(hash(attempt), { port, expiresAt, nonceHash: hash(nonce), challenge })
    return { attempt, authorizationUrl, expiresAt }
  }

  async complete(input: { state: string; code?: string; error?: string }, findGrant: (workspaceId: string, userId: string) => SlackSignInGrant | undefined) {
    if (!isSlackSignInSecret(input.state)) return
    const key = hash(input.state)
    const attempt = this.attempts.get(key)
    if (!attempt || attempt.completing || attempt.expiresAt <= Date.now()) return
    attempt.completing = true
    if (input.code && this.exchanging < 8) {
      this.exchanging++
      try {
        const { workspaceId, userId } = await this.provider.exchange({ code: input.code, nonceHash: attempt.nonceHash })
        attempt.grant = findGrant(workspaceId, userId)
      } catch { /* The same one-time response is used for failed identity and missing consent. */ }
      finally { this.exchanging-- }
    }
    if (this.attempts.get(key) !== attempt || attempt.expiresAt <= Date.now()) return
    const handoff = secret()
    attempt.handoffHash = hash(handoff)
    const location = new URL(`http://127.0.0.1:${attempt.port}${slackSignInLoopbackPath}`)
    location.search = new URLSearchParams({ attempt: input.state, handoff }).toString()
    return location.href
  }

  redeem(input: unknown): SlackSignInGrant | undefined {
    const { attempt, verifier, handoff } = (input ?? {}) as Record<string, unknown>
    if (!isSlackSignInSecret(attempt) || !isSlackSignInSecret(verifier) || !isSlackSignInSecret(handoff)) return
    const key = hash(attempt), record = this.attempts.get(key)
    if (!record?.handoffHash || record.expiresAt <= Date.now() || !matchesHash(verifier, record.challenge) || !matchesHash(handoff, record.handoffHash)) return
    this.attempts.delete(key)
    return record.grant
  }

  cancel(input: unknown) {
    const { attempt, verifier } = (input ?? {}) as Record<string, unknown>
    if (!isSlackSignInSecret(attempt) || !isSlackSignInSecret(verifier)) return
    const key = hash(attempt), record = this.attempts.get(key)
    if (record && matchesHash(verifier, record.challenge)) this.attempts.delete(key)
  }
}
