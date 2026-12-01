import { storePreferences, type Preferences } from './workspace-preferences'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import type { GuideDestination } from '../../shared/onboarding-guide'
import { Select } from './ui-kit/Select'
import { Button } from './ui-kit/Button'
import { Switch } from './ui-kit/Switch'
import { useState } from 'react'
import { useUiLanguage } from './ui-language'
import { formatError } from './workspace-ui'
import type { AccountView } from '../../shared/workspace'
import { NotificationSettingsPage } from './NotificationSettingsPage'
import { ShortcutSettingsPage } from './ShortcutSettingsPage'
import { GettingStartedPage } from './GettingStartedPage'
import { AppearanceSettings } from './AppearanceSettings'
import { AboutPage } from './AboutPage'
import type { NotificationChannel } from '../../shared/notification-preferences'

export type PreferencesView = 'preferences' | 'shortcuts' | 'notifications' | 'getting-started' | 'about'

export function PreferencesPage({ api, account, value, update, view = 'preferences', version, openDiagnostics, snapshot, openGuide, initialNotificationChannel, backToSlack }: {
  api: AssistantApi; account: AccountView; value: Preferences; update: (value: Preferences) => void
  view?: PreferencesView; version?: string; openDiagnostics?: () => void; snapshot?: Snapshot
  openGuide?: (destination: GuideDestination) => void
  initialNotificationChannel?: NotificationChannel; backToSlack?: () => void
}) {
  const { t } = useUiLanguage()
  const [failure, setFailure] = useState(false)
  const [languagePending, setLanguagePending] = useState(false)
  const [languageError, setLanguageError] = useState('')
  async function changeLanguage(language: 'zh-CN' | 'en') {
    const actor = account.current?.id
    if (!actor || !snapshot?.workspace.supportsUiLanguage || languagePending) return
    setLanguagePending(true); setLanguageError('')
    try { await api.workspaceCommand({ type: 'profile.uiLanguage', ifActorId: actor, language }) }
    catch (reason) { setLanguageError(formatError(reason)) }
    finally { setLanguagePending(false) }
  }
  function save(next: Preferences) {
    try {
      storePreferences(account, next)
      setFailure(false)
      update(next)
      return true
    } catch { setFailure(true); return false }
  }
  const titles: Record<PreferencesView, string> = { preferences: t('偏好设置', 'Preferences'), shortcuts: t('键盘快捷键', 'Keyboard shortcuts'), notifications: t('推送通知', 'Notifications'), 'getting-started': t('开始使用', 'Getting started'), about: t('关于 CrewMesh', 'About CrewMesh') }
  return <section className={`team-page ${view === 'notifications' ? 'notifications-page' : view === 'shortcuts' ? 'shortcuts-page' : view === 'preferences' ? 'appearance-settings-page' : ''}`}>
    <header className="team-page-heading"><h1>{titles[view]}</h1>{backToSlack &&
      <Button type="button" variant="ghost" onClick={backToSlack}>← {t('返回 Slack', 'Back to Slack')}</Button>}</header>
    {view === 'preferences' && <>
      <AppearanceSettings value={value.appearance} change={appearance => save({ ...value, appearance })} afterTheme={<section className="team-card appearance-language-card" aria-labelledby="ui-language-heading">
        <h2 id="ui-language-heading">{t('常规', 'General')}</h2>
        <div className="appearance-language-row"><div><strong>{t('界面语言', 'Interface language')}</strong>
        <p className="team-muted">{snapshot?.workspace.supportsUiLanguage ? t('语言保存在账号中。英语目前覆盖主要工作界面，其他页面可能显示中文。', 'Saved to your account. English covers the main workspace views. Other screens may appear in Chinese.') : t('升级团队服务后可设置界面语言。', 'Update the team service to change the interface language.')}</p></div>
        <Select aria-label={t('界面语言', 'Interface language')} value={account.current?.uiLanguage ?? 'zh-CN'} disabled={!snapshot?.workspace.supportsUiLanguage || !account.current || languagePending} onChange={event => void changeLanguage(event.target.value === 'en' ? 'en' : 'zh-CN')}>
          <option value="zh-CN">简体中文</option><option value="en">English</option>
        </Select></div>
        {languageError && <p className="team-error" role="alert" data-feedback="error">{t('无法保存界面语言：', 'Could not save interface language: ')}{languageError}</p>}
      </section>} />
      <section className="team-card task-conversation-settings" aria-labelledby="task-conversation-settings">
        <h2 id="task-conversation-settings">{t('任务会话', 'Task conversations')}</h2>
        <label><span><strong>{t('指派给 Agent 或小队后自动打开会话', 'Open conversations when assigning to an Agent or crew')}</strong><small>{t('指派并执行时，在任务旁显示执行会话。', 'Show the conversation beside the task when assigning and running it.')}</small></span>
          <Switch aria-label={t('指派给 Agent 或小队后自动打开会话', 'Open conversations when assigning to an Agent or crew')} size="sm" checked={value.openAssignedTaskChat} onCheckedChange={openAssignedTaskChat => save({ ...value, openAssignedTaskChat })} /></label>
        <label><span><strong>{t('使用快捷指令后自动打开会话', 'Open conversations after a quick command')}</strong><small>{t('执行任务快捷指令时，在任务旁显示回复。', 'Show the reply beside the task after a quick command.')}</small></span>
          <Switch aria-label={t('使用快捷指令后自动打开会话', 'Open conversations after a quick command')} size="sm" checked={value.openTaskCommandChat} onCheckedChange={openTaskCommandChat => save({ ...value, openTaskCommandChat })} /></label>
      </section>
      <section className="team-card appearance-navigation-card" aria-labelledby="workspace-navigation-preferences">
        <h2 id="workspace-navigation-preferences">{t('工作台与导航', 'Workspace & navigation')}</h2>
        <div className="appearance-setting-row">
          <div><strong>{t('启动页面', 'Start page')}</strong><p className="team-muted">{t('打开 CrewMesh 时默认进入的主视图。', 'Default screen when opening CrewMesh.')}</p></div>
          <Select aria-label={t('启动页面', 'Start page')} value={value.start} onChange={event => save({ ...value, start: event.target.value === 'chat' ? 'chat' : 'home' })}>
            <option value="home">{t('首页 · 小助手', 'Home · Assistant')}</option><option value="chat">{t('聊天', 'Chat')}</option>
          </Select>
        </div>
        <div className="appearance-setting-row">
          <div><strong>{t('导航布局', 'Navigation layout')}</strong><p className="team-muted">{t('调整左侧主导航栏的入口排列顺序。', 'Choose the order of primary destinations in the rail.')}</p></div>
          <Select aria-label={t('导航布局', 'Navigation layout')} value={value.layout} onChange={event => save({ ...value, layout: event.target.value === 'chat' ? 'chat' : 'work' })}>
            <option value="work">{t('任务优先', 'Tasks first')}</option><option value="chat">{t('对话优先', 'Conversations first')}</option>
          </Select>
        </div>
        <div className="appearance-setting-row">
          <div><strong>{t('任务状态显示语言', 'Task status language')}</strong><p className="team-muted">{t('控制看板、列表和任务详情中默认状态名称的语言。', 'Language used for default task status names across views.')}</p></div>
          <Select aria-label={t('任务状态显示语言', 'Task status language')} value={value.taskStatusLanguage} onChange={event => save({ ...value, taskStatusLanguage: event.target.value === 'en' ? 'en' : 'zh-CN' })}>
            <option value="zh-CN">简体中文</option><option value="en">English</option>
          </Select>
        </div>
      </section>
    </>}
    {view === 'notifications' && <NotificationSettingsPage api={api} settings={snapshot?.notificationSettings} emailSettings={snapshot?.workspace.emailNotifications} accountEmail={account.current?.email}
      inboxBadge={value.inboxBadge} setBadge={inboxBadge => save({ ...value, inboxBadge })} initialChannel={initialNotificationChannel} />}
    {view === 'shortcuts' && <ShortcutSettingsPage sendKey={value.sendKey} bindings={value.shortcuts}
      setSendKey={sendKey => save({ ...value, sendKey })} setBindings={shortcuts => save({ ...value, shortcuts })} />}
    {view === 'getting-started' && <>
      {snapshot ? <GettingStartedPage api={api} snapshot={snapshot} open={openGuide} /> : <div className="team-card team-row"><div><strong>{t('运行环境', 'Runtime')}</strong><small>{t('查看连接状态和诊断信息。', 'View connection status and diagnostics.')}</small></div>
        {openDiagnostics && <Button type="button" className="secondary-button" onClick={openDiagnostics}>{t('打开诊断', 'Open diagnostics')}</Button>}</div>}
    </>}
    {view === 'about' && <AboutPage api={api} version={version} />}
    {failure && <p role="alert" className="team-error" data-feedback="error">{t('无法保存本机偏好。', 'Could not save local preferences.')}</p>}
  </section>
}
