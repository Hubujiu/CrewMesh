import { createHash, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import type { EmailNotificationSettings } from '../shared/email-notifications.js'
import { notificationCategories, notificationCategoryKeys } from '../shared/notification-preferences.js'
import type { NotificationCategory } from '../shared/notification-preferences.js'

export const emailActionInterval = 60_000

interface Challenge {
  id: string
  hash: string
  expiresAt: number
  attempts: number
}

export type EmailInboxEvents = Map<string, Map<string, NotificationCategory>>
type ObservedInbox = Record<string, string[]>

export interface EmailNotificationRecord {
  address: string
  verifiedAt?: number
  challenge?: Challenge
  nextVerificationAt?: number
  nextTestAt?: number
  categories: NotificationCategory[]
  observed: ObservedInbox
  lastDigest?: NonNullable<EmailNotificationSettings['lastDigest']> & { id: string }
}

function codeHash(id: string, code: string) {
  return createHash('sha256').update(id).update(code).digest()
}

export function createEmailChallenge(now: number) {
  const id = randomUUID()
  const code = String(randomInt(1_000_000)).padStart(6, '0')
  return { code, challenge: { id, hash: codeHash(id, code).toString('hex'), expiresAt: now + 10 * 60_000, attempts: 5 } }
}

export function matchesEmailChallenge(challenge: Challenge, code: string) {
  return timingSafeEqual(codeHash(challenge.id, code), Buffer.from(challenge.hash, 'hex'))
}

export function emailNotificationView(available: boolean, address: string | undefined, record: EmailNotificationRecord | undefined, now: number): EmailNotificationSettings {
  const current = record?.address === address ? record : undefined
  const lastDigest = current?.lastDigest
  return {
    available, address, verifiedAt: current?.verifiedAt, categories: current?.categories ?? [],
    codeExpiresAt: current?.challenge && current.challenge.expiresAt > now ? current.challenge.expiresAt : undefined,
    nextVerificationAt: current?.nextVerificationAt, nextTestAt: current?.nextTestAt,
    lastDigest: lastDigest && { state: lastDigest.state, at: lastDigest.at },
  }
}

export function baselineEmailInbox(record: EmailNotificationRecord, inbox: EmailInboxEvents): ObservedInbox {
  return Object.fromEntries([...inbox].map(([organizationId, events]) => {
    const previous = record.observed[organizationId]
    if (!previous) return [organizationId, [...events.keys()]]
    const baseline = [...events].flatMap(([id, category]) => record.categories.includes(category) ? [] : [id])
    return [organizationId, [...new Set([...previous, ...baseline])]]
  }))
}

export function scanEmailInbox(
  record: EmailNotificationRecord, inbox: EmailInboxEvents, inactive: Map<string, Set<string>>,
) {
  const counts = new Map<NotificationCategory, number>()
  const observed: ObservedInbox = {}
  let changed = inbox.size !== Object.keys(record.observed).length
  for (const [organizationId, events] of inbox) {
    const previous = record.observed[organizationId]
    const ids = [...events.keys()]
    observed[organizationId] = ids
    const seen = new Set(previous)
    if (!previous || seen.size !== ids.length) changed = true
    for (const [id, category] of events) {
      if (seen.has(id)) continue
      changed = true
      if (previous && record.categories.includes(category) && !inactive.get(organizationId)?.has(id)) {
        counts.set(category, (counts.get(category) ?? 0) + 1)
      }
    }
  }
  const lines = notificationCategoryKeys.flatMap(category => {
    const count = counts.get(category)
    return count ? [`${notificationCategories[category]}：${count}`] : []
  })
  return { changed, observed, lines }
}
