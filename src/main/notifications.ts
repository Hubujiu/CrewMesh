import type { Snapshot } from '../shared/application-api'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { categorizeInbox } from '../shared/inbox-items'
import { notificationCategories, notificationDefaults, NotificationCursor, notificationPreferencesVersion, parseNotificationCategories, readNotificationPreferences } from '../shared/notification-preferences'
import type { NotificationCategory, NotificationChannel, NotificationPreferences, NotificationSettings } from '../shared/notification-preferences'
import { accountCredentialVariable, connectorCredential } from './ecosystem'
import { sendSlackNotification, slackWebhookUrl } from './slack-notifications'

function accountScope(snapshot: Snapshot) {
  const account = snapshot.account.current?.id
  const organization = snapshot.workspace.organizationId
  return account && organization ? JSON.stringify([account, organization]) : undefined
}

function slackCredential(account: string | undefined) {
  const base = 'CREWMESH_SLACK_NOTIFY_WEBHOOK'
  return account ? accountCredentialVariable(base, account) : base
}

function summary(items: { category: NotificationCategory }[]) {
  const counts = new Map<NotificationCategory, number>()
  for (const item of items) counts.set(item.category, (counts.get(item.category) ?? 0) + 1)
  return [...counts].map(([category, number]) => `${notificationCategories[category]} ${number} 项`).join(' · ')
}

export class Notifications {
  private readonly preferences: Record<string, NotificationPreferences> = Object.create(null)
  private readonly cursor = new NotificationCursor()
  private readonly slackErrors = new Map<string, string>()

  constructor(
    private readonly path: string,
    private readonly desktop: { available(): boolean; foreground(): Promise<boolean>; show(scope: string, body: string): Promise<void> },
    private readonly onDeliveryChanged: () => void,
    private readonly transport: typeof fetch = fetch,
  ) {
    try {
      const saved = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
      for (const [id, value] of Object.entries(saved)) {
        try {
          this.preferences[id] = readNotificationPreferences(value)
        } catch { /* A damaged account's settings do not affect other accounts. */ }
      }
    } catch { /* Earlier versions have no notification preferences. */ }
  }

  view(snapshot: Snapshot): NotificationSettings {
    const account = snapshot.account.current?.id
    const credential = slackCredential(account)
    return {
      channels: account && this.preferences[account] || notificationDefaults(),
      desktopAvailable: this.desktop.available(),
      slackConfigured: !!account && !!slackWebhookUrl(connectorCredential(credential)),
      slackCredential: credential,
      slackError: account ? this.slackErrors.get(account) : undefined,
    }
  }

  save(snapshot: Snapshot, channel: NotificationChannel, input: unknown) {
    const account = snapshot.account.current?.id
    if (!account) throw new Error('请先登录。')
    if (channel !== 'desktop' && channel !== 'slack' && channel !== 'inbox') throw new Error('通知渠道无效。')
    const categories = parseNotificationCategories(input)
    const current = this.view(snapshot)
    if (categories.length && channel === 'slack' && !current.slackConfigured) throw new Error('请先配置 Slack 通知。')
    const next = { ...current.channels, [channel]: categories }
    const saved = Object.fromEntries(Object.entries({ ...this.preferences, [account]: next })
      .map(([id, preferences]) => [id, { ...preferences, version: notificationPreferencesVersion }]))
    mkdirSync(dirname(this.path), { recursive: true })
    writeFileSync(`${this.path}.tmp`, JSON.stringify(saved), { mode: 0o600 })
    renameSync(`${this.path}.tmp`, this.path)
    this.preferences[account] = next
  }

  observe(snapshot: Snapshot) {
    const scope = accountScope(snapshot)
    const settings = this.view(snapshot)
    const desktopEnabled = settings.desktopAvailable && settings.channels.desktop.length > 0
    const slackEnabled = settings.slackConfigured && settings.channels.slack.length > 0
    if (!scope || (!desktopEnabled && !slackEnabled)) { this.cursor.update(undefined, []); return }
    const now = Date.now()
    const fresh = this.cursor.update(scope, categorizeInbox(snapshot, now))
    if (!fresh.length) return
    if (desktopEnabled) {
      const items = fresh.filter(item => settings.channels.desktop.includes(item.category))
      if (items.length) void this.desktop.foreground().then(foreground => {
        if (!foreground) return this.desktop.show(scope, summary(items))
      }).catch(() => undefined)
    }
    if (slackEnabled) {
      const items = fresh.filter(item => settings.channels.slack.includes(item.category))
      if (items.length) void this.deliverSlack(snapshot, `CrewMesh 有新动态。${summary(items)}。`).catch(() => undefined)
    }
  }

  async test(snapshot: Snapshot, channel: Exclude<NotificationChannel, 'inbox'>) {
    const scope = accountScope(snapshot)
    if (!scope) throw new Error('请先打开组织。')
    if (channel === 'desktop') return this.desktop.show(scope, '这是一条测试通知。点击可打开收件箱。')
    if (channel === 'slack') return this.deliverSlack(snapshot, '这是一条来自 CrewMesh 的测试通知。')
    throw new Error('通知渠道无效。')
  }

  private async deliverSlack(snapshot: Snapshot, text: string) {
    const account = snapshot.account.current?.id
    if (!account) throw new Error('请先登录。')
    try {
      await sendSlackNotification(connectorCredential(slackCredential(account)), text, this.transport)
      if (this.slackErrors.delete(account)) this.onDeliveryChanged()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Slack 通知发送失败。'
      if (this.slackErrors.get(account) !== message) {
        this.slackErrors.set(account, message)
        this.onDeliveryChanged()
      }
      throw new Error(message)
    }
  }

}

export { accountScope as notificationScope }
