export const notificationCategories = {
  invite: '邀请与申请', assign: '任务指派', run: '执行结果', forward: '转发', 'task-update': '关注的任务更新',
} as const

export type NotificationCategory = keyof typeof notificationCategories
export type NotificationChannel = 'desktop' | 'slack' | 'inbox'
export type NotificationPreferences = Record<NotificationChannel, NotificationCategory[]>

export interface NotificationSettings {
  channels: NotificationPreferences
  desktopAvailable: boolean
  slackConfigured: boolean
  slackCredential: string
  slackError?: string
}

export const notificationCategoryKeys = Object.keys(notificationCategories) as NotificationCategory[]
export const notificationPreferencesVersion = 1

export function notificationDefaults(): NotificationPreferences {
  return { inbox: [...notificationCategoryKeys], desktop: [], slack: [] }
}

export function parseNotificationCategories(input: unknown): NotificationCategory[] {
  if (!Array.isArray(input) || input.length > notificationCategoryKeys.length ||
      input.some(item => typeof item !== 'string' || !Object.hasOwn(notificationCategories, item))) {
    throw new Error('通知事件无效。')
  }
  return notificationCategoryKeys.filter(category => input.includes(category))
}

export function readNotificationPreferences(input: unknown): NotificationPreferences {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('通知偏好无效。')
  const saved = input as Partial<Record<NotificationChannel | 'version', unknown>>
  const defaults = notificationDefaults()
  const inbox = parseNotificationCategories(saved.inbox ?? defaults.inbox)
  if (saved.version === undefined && !inbox.includes('task-update') && inbox.length === notificationCategoryKeys.length - 1) {
    inbox.push('task-update')
  }
  return {
    inbox,
    desktop: parseNotificationCategories(saved.desktop ?? defaults.desktop),
    slack: parseNotificationCategories(saved.slack ?? defaults.slack),
  }
}

/** Marks all observed identities even when the user has muted their category. */
export class NotificationCursor {
  private scope: string | undefined
  private observed = new Set<string>()

  update<T extends { id: string; state: string }>(scope: string | undefined, items: readonly T[]): T[] {
    if (this.scope !== scope || !scope) {
      this.scope = scope
      this.observed = new Set(items.map(item => item.id))
      return []
    }
    const fresh: T[] = []
    for (const item of items) {
      if (!this.observed.has(item.id) && item.state === 'active') fresh.push(item)
      this.observed.add(item.id)
    }
    return fresh
  }
}
