import type { AssistantApi } from '../../shared/application-api'
import { useEffect, useState } from 'react'
import { Bell } from './ui-kit/icons'
import type { EmailNotificationSettings } from '../../shared/email-notifications'
import { notificationCategoryKeys } from '../../shared/notification-preferences'
import type { NotificationCategory } from '../../shared/notification-preferences'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Switch } from './ui-kit/Switch'
import { useUiLanguage } from './ui-language'

const digestStatus = { sending: ['正在提交', 'Sending'], accepted: ['发件服务已接受', 'Accepted for delivery'], uncertain: ['无法确认发件状态', 'Delivery status uncertain'] } as const

export function EmailNotificationPanel({ api, settings, pending, action }: {
  api: AssistantApi
  settings?: EmailNotificationSettings
  pending: boolean
  action: (request: () => Promise<unknown>, success?: string) => Promise<void>
}) {
  const { t, language } = useUiLanguage()
  const categoryLabels: Record<NotificationCategory, string> = { invite: t('邀请与申请', 'Invitations and requests'), assign: t('任务指派', 'Task assignments'), run: t('执行结果', 'Run results'), forward: t('转发', 'Forwards'), 'task-update': t('关注的任务更新', 'Subscribed task updates') }
  const [code, setCode] = useState('')
  const [, tick] = useState(0)
  const now = Date.now()
  const hasTimers = [settings?.codeExpiresAt, settings?.nextTestAt, settings?.nextVerificationAt].some(time => (time ?? 0) > now)
  useEffect(() => {
    if (!hasTimers) return
    const timer = window.setInterval(() => tick(value => value + 1), 1000)
    return () => window.clearInterval(timer)
  }, [hasTimers])

  if (!settings?.address) return <p className="team-muted">{t('请登录已登记邮箱的团队账号，以启用邮件通知。', 'Sign in to a team account with an email address to enable email notifications.')}</p>
  const { address, available, verifiedAt, categories, lastDigest } = settings
  const canVerify = (settings.codeExpiresAt ?? 0) > now
  const codeWait = Math.max(0, Math.ceil(((settings.nextVerificationAt ?? 0) - now) / 1000))
  const testWait = Math.max(0, Math.ceil(((settings.nextTestAt ?? 0) - now) / 1000))

  function send(type: 'notification.email.requestCode' | 'notification.email.test') {
    const verification = type === 'notification.email.requestCode'
    void action(async () => {
      const result = await api.workspaceCommand({ type })
      if (result.delivery !== 'accepted') throw new Error(t('无法确认邮件已提交。请检查收件箱，或稍后重试。', 'Email submission could not be confirmed. Check your inbox or try again later.'))
    }, verification ? t('发件服务已接受验证码邮件。', 'The verification email was accepted for delivery.') : t('发件服务已接受测试邮件。', 'The test email was accepted for delivery.'))
  }

  function setCategory(category: NotificationCategory, enabled: boolean) {
    const next = enabled ? [...categories, category] : categories.filter(value => value !== category)
    void action(() => api.workspaceCommand({ type: 'notification.email.save', categories: next }))
  }

  return <div className="email-notification-panel">
    <div className="email-notification-address">
      <div><span>{t('账号邮箱', 'Account email')}</span><strong>{address}</strong></div>
      <span data-verified={verifiedAt ? true : undefined}>{verifiedAt ? t('已验证', 'Verified') : t('待验证', 'Not verified')}</span>
    </div>
    {!available && <p className="team-muted">{t('团队服务尚未配置邮件发件。请联系团队服务管理员。', 'Email delivery is not configured. Contact the team service administrator.')}</p>}
    {!verifiedAt && (available || canVerify) && <div className="email-verification">
      <p className="team-muted">{t('验证后，可以选择要通过邮件接收的收件箱事件。', 'After verification, choose inbox events to receive by email.')}</p>
      {canVerify && <form onSubmit={event => {
        event.preventDefault()
        if (pending || code.length !== 6) return
        void action(async () => {
          await api.workspaceCommand({ type: 'notification.email.verify', code })
          setCode('')
        }, t('邮箱已验证。', 'Email verified.'))
      }}>
        <label htmlFor="email-notification-code">{t('六位验证码', 'Six-digit code')}</label>
        <div className="email-verification-fields">
          <Input id="email-notification-code" value={code} inputMode="numeric" autoComplete="one-time-code" maxLength={6} disabled={pending}
            onChange={event => setCode(event.currentTarget.value.replace(/\D/g, ''))} />
          <Button type="submit" variant="primary" size="md" disabled={pending || code.length !== 6}>{t('验证邮箱', 'Verify email')}</Button>
        </div>
      </form>}
      {available && <Button type="button" variant="outline" size="sm" disabled={pending || codeWait > 0} onClick={() => send('notification.email.requestCode')}>
        {codeWait > 0 ? t(`${codeWait} 秒后可重发`, `Resend in ${codeWait}s`) : canVerify ? t('重新发送验证码', 'Resend code') : t('发送验证码', 'Send code')}
      </Button>}
    </div>}
    {verifiedAt && <>
      <p className="team-muted">{t('接收新事件的类型和数量。关闭桌面应用后，团队服务仍会投递。', 'Receive event types and counts by email. Delivery continues when the desktop app is closed.')}</p>
      <div role="group" aria-label={t('邮件通知事件', 'Email notification events')} className="notification-category-list">
        {notificationCategoryKeys.map(category => <label key={category} className="notification-category">
          <span>{categoryLabels[category]}</span>
          <Switch size="sm" aria-label={categoryLabels[category]} disabled={pending || !available && !categories.includes(category)}
            checked={categories.includes(category)} onCheckedChange={enabled => setCategory(category, enabled)} />
        </label>)}
      </div>
      <div className="email-notification-actions">
        <Button type="button" variant="outline" size="sm" disabled={!available || pending || testWait > 0}
          onClick={() => send('notification.email.test')}><Bell size={14} />{testWait > 0 ? t(`${testWait} 秒后可再次发送`, `Send again in ${testWait}s`) : t('发送测试邮件', 'Send test email')}</Button>
        {lastDigest && <p className="team-muted">{t('最近的事件摘要', 'Latest event digest')} · {new Date(lastDigest.at).toLocaleString(language)} · {t(digestStatus[lastDigest.state][0], digestStatus[lastDigest.state][1])}</p>}
      </div>
    </>}
  </div>
}
