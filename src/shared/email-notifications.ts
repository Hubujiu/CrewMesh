import type { NotificationCategory } from './notification-preferences.js'

export interface EmailNotificationSettings {
  available: boolean
  address?: string
  verifiedAt?: number
  codeExpiresAt?: number
  nextVerificationAt?: number
  nextTestAt?: number
  categories: NotificationCategory[]
  lastDigest?: { state: 'sending' | 'accepted' | 'uncertain'; at: number }
}

export type EmailNotificationCommand =
  | { type: 'notification.email.requestCode' }
  | { type: 'notification.email.verify'; code: string }
  | { type: 'notification.email.save'; categories: NotificationCategory[] }
  | { type: 'notification.email.test' }

export function isEmailNotificationCommand(input: unknown): input is EmailNotificationCommand {
  const type = (input as { type?: unknown } | null)?.type
  return type === 'notification.email.requestCode' || type === 'notification.email.verify' ||
    type === 'notification.email.save' || type === 'notification.email.test'
}
