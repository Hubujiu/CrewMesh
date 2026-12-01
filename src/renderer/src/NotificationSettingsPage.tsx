import type { AssistantApi } from '../../shared/application-api'
import { useState } from 'react'
import { Bell, ChevronRight, Globe2, Inbox, Mail, MessageSquare, Monitor, Smartphone } from './ui-kit/icons'
import type { EmailNotificationSettings } from '../../shared/email-notifications'
import { notificationCategoryKeys, notificationDefaults } from '../../shared/notification-preferences'
import type { NotificationCategory, NotificationChannel, NotificationSettings } from '../../shared/notification-preferences'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Switch } from './ui-kit/Switch'
import { EmailNotificationPanel } from './EmailNotificationPanel'
import { useUiLanguage } from './ui-language'
import './notification-settings.css'

const channelRows = [
  { id: 'desktop', label: '桌面端', icon: Monitor },
  { id: 'mobile', label: '移动端', icon: Smartphone, description: '移动设备注册尚未接入。' },
  { id: 'browser', label: '浏览器', icon: Globe2, description: '网页客户端与浏览器推送尚未接入。' },
  { id: 'feishu', label: '飞书', icon: MessageSquare, description: '飞书推送尚未接入。' },
  { id: 'dingtalk', label: '钉钉', icon: MessageSquare, description: '钉钉推送尚未接入。' },
  { id: 'slack', label: 'Slack', icon: MessageSquare },
  { id: 'lark', label: 'Lark', icon: MessageSquare, description: 'Lark 推送尚未接入。' },
  { id: 'inbox', label: 'CrewMesh 收件箱', icon: Inbox },
  { id: 'email', label: '邮件', icon: Mail },
] as const

type ChannelRow = (typeof channelRows)[number]

function availableChannel(id: ChannelRow['id']): id is NotificationChannel { return id === 'desktop' || id === 'slack' || id === 'inbox' }

export function NotificationSettingsPage({ api, settings, emailSettings, accountEmail, inboxBadge, setBadge, initialChannel }: {
  api: AssistantApi; settings?: NotificationSettings; emailSettings?: EmailNotificationSettings; accountEmail?: string
  inboxBadge: boolean; setBadge: (value: boolean) => void; initialChannel?: NotificationChannel
}) {
  const { t } = useUiLanguage()
  const labels: Record<ChannelRow['id'], string> = { desktop: t('桌面端', 'Desktop'), mobile: t('移动端', 'Mobile'), browser: t('浏览器', 'Browser'), feishu: '飞书', dingtalk: '钉钉', slack: 'Slack', lark: 'Lark', inbox: t('CrewMesh 收件箱', 'CrewMesh inbox'), email: t('邮件', 'Email') }
  const categories: Record<NotificationCategory, string> = { invite: t('邀请与申请', 'Invitations and requests'), assign: t('任务指派', 'Task assignments'), run: t('执行结果', 'Run results'), forward: t('转发', 'Forwards'), 'task-update': t('关注的任务更新', 'Subscribed task updates') }
  const [selected, setSelected] = useState<ChannelRow | undefined>(() => channelRows.find(row => row.id === initialChannel))
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState<{ message: string; failed: boolean }>()
  const values = settings?.channels ?? notificationDefaults()
  const email = emailSettings ?? { available: false, address: accountEmail, categories: [] }
  const configured = (channel: NotificationChannel) => channel === 'inbox' || (channel === 'desktop' ? !!settings?.desktopAvailable : !!settings?.slackConfigured)
  function status(row: ChannelRow) {
    let enabled: NotificationCategory[]
    if (row.id === 'email') {
      if (!email?.address) return t('没有记录邮箱', 'No email on file')
      if (!email.available) return t('邮件服务未配置', 'Email service not configured')
      if (!email.verifiedAt) return t('邮箱待验证', 'Email not verified')
      enabled = email.categories
    } else {
      if (!availableChannel(row.id)) return t('尚未接入', 'Not available')
      if (!configured(row.id)) return row.id === 'desktop' ? t('系统通知不可用', 'System notifications unavailable') : t('未配置 Webhook', 'Webhook not configured')
      enabled = values[row.id]
    }
    if (!enabled.length) return t('已关闭', 'Off')
    if (enabled.length === notificationCategoryKeys.length) return t('所有通知已开启', 'All notifications on')
    return t(`已开启${enabled.length} 项 · ${enabled.map(item => categories[item]).join('、')}`, `${enabled.length} enabled · ${enabled.map(item => categories[item]).join(', ')}`)
  }

  async function action(request: () => Promise<unknown>, success?: string) {
    if (pending) return
    setPending(true)
    setFeedback(undefined)
    try { await request(); if (success) setFeedback({ message: success, failed: false }) }
    catch (error) {
      const detail = error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : t('无法完成通知操作。', 'Could not complete the notification action.')
      setFeedback({ message: detail, failed: true })
    } finally { setPending(false) }
  }

  const channel = selected && availableChannel(selected.id) ? selected.id : undefined
  const allowed = !!channel && configured(channel)
  function setCategory(category: NotificationCategory, enabled: boolean) {
    if (!channel) return
    const current = values[channel]
    const next = enabled ? [...new Set([...current, category])] : current.filter(value => value !== category)
    void action(() => api.setNotificationChannel(channel, next))
  }

  return <>
    <p className="team-page-description">{t('选择各渠道接收的事件。收件箱的选择同时决定侧栏计数。', 'Choose events for each channel. Inbox selections also control the sidebar count.')}</p>
    <section className="team-card notification-channels" aria-label={t('推送通知渠道', 'Notification channels')}>
      {channelRows.map(row => {
        const active = row.id === 'email' ? !!email?.available && !!email.verifiedAt && email.categories.length > 0
          : availableChannel(row.id) && configured(row.id) && values[row.id].length > 0
        return <Button key={row.id} type="button" className="notification-channel" onClick={() => { setFeedback(undefined); setSelected(row) }} aria-label={labels[row.id]}>
          <span className="notification-channel-icon" aria-hidden="true"><row.icon size={17} /></span>
          <span className="notification-channel-copy"><strong>{labels[row.id]}</strong><small data-active={active || undefined}>{status(row)}</small></span>
          <ChevronRight size={16} aria-hidden="true" />
        </Button>
      })}
    </section>
    {selected && <Modal title={t(`${labels[selected.id]}通知`, `${labels[selected.id]} notifications`)} className="notification-dialog" onClose={() => { if (!pending) setSelected(undefined) }}>
      {selected.id === 'email' ? <EmailNotificationPanel key={email?.address} api={api} settings={email} pending={pending} action={action} />
        : !channel ? <p className="team-muted">{'description' in selected ? t(selected.description, selected.id === 'mobile' ? 'Mobile device registration is not available.' : selected.id === 'browser' ? 'Browser push notifications are not available.' : 'This channel is not available.') : t('此渠道暂无可用配置。', 'No configuration is available for this channel.')}</p> : <>
        {channel === 'desktop' && <p className="team-muted">{t('CrewMesh 在后台时，系统会显示选定事件的简要通知，点击可打开收件箱。', 'When CrewMesh is in the background, system notifications summarize selected events and open the inbox when clicked.')}</p>}
        {channel === 'desktop' && !allowed && <p className="team-muted">{t('当前系统不支持应用通知。', 'System notifications are unavailable on this device.')}</p>}
        {channel === 'slack' && <p className="team-muted">发送选定事件的类型和数量。Webhook 对应的频道会收到这些通知。</p>}
        {channel === 'slack' && !allowed && <div className="notification-credential">
          <p>创建 Slack 入站 Webhook，将地址设为本机环境变量后重新启动 CrewMesh。</p>
          <div><code>{settings?.slackCredential}</code>
            {settings?.slackCredential && <Button type="button" className="secondary-button" disabled={pending} onClick={() => void action(() => api.copyText(settings.slackCredential), '已复制变量名。')}>复制变量名</Button>}</div>
          <Button type="button" className="project-text-button" onClick={() => void action(() => api.openLink('https://api.slack.com/messaging/webhooks'))}>查看 Slack Webhook 设置</Button>
        </div>}
        {allowed && <div role="group" aria-label={t('通知事件', 'Notification events')} className="notification-category-list">
          {notificationCategoryKeys.map(category => <label key={category} className="notification-category">
            <span>{categories[category]}</span><Switch size="sm" aria-label={categories[category]} disabled={pending} checked={values[channel].includes(category)} onCheckedChange={enabled => setCategory(category, enabled)} />
          </label>)}
          {channel === 'inbox' && <label className="notification-category notification-badge">
            <span>{t('在侧栏显示待处理消息数', 'Show pending count in the sidebar')}</span><Switch size="sm" aria-label={t('在侧栏显示待处理消息数', 'Show pending count in the sidebar')} checked={inboxBadge} onCheckedChange={setBadge} />
          </label>}
        </div>}
        {allowed && channel !== 'inbox' && <Button type="button" className="secondary-button notification-test" disabled={pending}
          onClick={() => void action(() => api.testNotification(channel), channel === 'desktop' ? t('系统已确认测试通知。', 'The system accepted the test notification.') : t('Slack 已接受测试通知。', 'Slack accepted the test notification.'))}><Bell size={14} />{t('发送测试通知', 'Send test notification')}</Button>}
        {channel === 'slack' && settings?.slackError && !feedback && <p role="status" className="team-muted">{settings.slackError}</p>}
      </>}
      {feedback && <p role={feedback.failed ? 'alert' : 'status'} className={feedback.failed ? 'team-error' : 'team-muted'} data-feedback={feedback.failed ? 'error' : 'success'}>{feedback.message}</p>}
    </Modal>}
  </>
}
