import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useEffect, useRef } from 'react'
import { ArrowLeft, ChevronRight } from './ui-kit/icons'
import { GitHubIdentity } from './GitHubIdentity'
import { JiraCloudConnection } from './JiraCloudConnection'
import { SlackIdentityConnection } from './SlackIdentityConnection'
import { LinearConnection } from './LinearConnection'
import { Button } from './ui-kit/Button'
import './GitHubTaskSettings.css'
import './ecosystem.css'
import './PersonalAccountBindings.css'

export function PersonalAccountBindings({ api, snapshot, openIntegrations, returnTo, focusJira, openJiraImport }: {
  api: AssistantApi
  snapshot: Snapshot
  openIntegrations?: () => void
  returnTo?: { label: string; open: () => void }
  focusJira?: boolean
  openJiraImport?: () => void
}) {
  const contextKey = JSON.stringify([snapshot.account.server ?? '', snapshot.account.current?.id ?? '', snapshot.workspace.organizationId ?? ''])
  const jiraHeading = useRef<HTMLHeadingElement>(null)
  const jira = snapshot.jiraConnection
  useEffect(() => {
    if (focusJira) jiraHeading.current?.focus()
  }, [focusJira])
  return <div className="team-page personal-account-bindings" key={contextKey}>
    <header>
      {returnTo && <Button type="button" variant="ghost" size="sm" onClick={returnTo.open}><ArrowLeft size={14} aria-hidden="true" />{returnTo.label}</Button>}
      <h1>第三方账号绑定</h1><p className="team-muted">管理当前账号的外部服务连接。</p>
    </header>
    <div className="personal-account-bindings-list">
      <GitHubIdentity api={api} snapshot={snapshot} personalPage />
      <div className="personal-account-binding-card"><SlackIdentityConnection api={api} snapshot={snapshot} /></div>
      {jira && <section className="personal-account-binding-card personal-jira-card" aria-label="Jira Cloud 账号绑定">
        <div className="personal-jira-card-heading">
          <div><h2 ref={jiraHeading} tabIndex={focusJira ? -1 : undefined}>Jira Cloud</h2><p className="team-muted">导入工作项时可保留已匹配的本人处理人。</p></div>
          {openJiraImport && jira.source !== 'none' && <Button type="button" size="sm" variant="ghost" onClick={openJiraImport}>前往 Jira 导入 <ChevronRight size={14} aria-hidden="true" /></Button>}
        </div>
        <JiraCloudConnection api={api} connection={jira} />
      </section>}
      <section className="personal-account-binding-card" aria-label="Linear 账号连接">
        <h2>Linear</h2>
        {snapshot.linearConnection ? <LinearConnection api={api} connection={snapshot.linearConnection} /> : <p className="team-muted">当前客户端支持使用启动环境密钥。</p>}
      </section>
    </div>
    {openIntegrations && <div><Button type="button" variant="outline" onClick={openIntegrations}>查看外部应用集成</Button></div>}
  </div>
}
