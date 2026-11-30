import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Plug } from './ui-kit/icons'
import { slackAgentActionName } from '../../shared/slack-agent-app'
import { SlackAgentConnections } from './SlackAgentConnections'
import { SlackAssistantConnection } from './SlackAssistantConnection'
import { SlackIdentityConnection } from './SlackIdentityConnection'
import { SlackTaskAssistant } from './SlackTaskAssistant'
import { SlackWorkspaceConnection } from './SlackWorkspaceConnection'
import { Button } from './ui-kit/Button'

export function SlackIntegrationDetails({ api, snapshot, back, openNotifications, openIntake, openTask, openConversation }: {
  api: AssistantApi
  snapshot: Snapshot
  back: () => void
  openNotifications?: () => void
  openIntake?: (spaceId: string) => void
  openTask?: (id: string, spaceId: string) => void
  openConversation?: (id: string) => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [agentPanel, setAgentPanel] = useState<'configure' | 'inbox'>()
  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [])
  return <section className="ecosystem-page slack-integration-detail" aria-label="Slack 集成详情">
    <Button type="button" variant="ghost" size="sm" className="slack-detail-back" onClick={back}><ArrowLeft size={15} aria-hidden="true" />返回外部应用集成</Button>
    <header className="slack-detail-header">
      <span className="ecosystem-icon" aria-hidden="true"><Plug size={24} /></span>
      <div><h1 ref={heading} tabIndex={-1}>Slack</h1><p>连接工作区、处理 Slack 消息并管理任务。</p></div>
    </header>
    <div className="slack-detail-cards">
      <SlackWorkspaceConnection api={api} snapshot={snapshot} />
      <SlackIdentityConnection api={api} snapshot={snapshot} />
      <SlackAssistantConnection api={api} snapshot={snapshot} openChat={openConversation} />
      <SlackTaskAssistant api={api} snapshot={snapshot} openSlackIntake={openIntake}
        openSlackDrafts={snapshot.workspace.supportsSlackThreadDrafts ? () => setAgentPanel('inbox') : undefined} />
      {snapshot.workspace.supportsSlackAgentBindings && <section aria-labelledby="slack-agent-bindings-heading">
        <h2 id="slack-agent-bindings-heading">绑定 Agent</h2>
        <p>{snapshot.workspace.supportsSlackAgentMessageActions
          ? `每个 Agent 可连接一个 Slack 应用。在指定频道提及 Agent，或从消息菜单选择「${slackAgentActionName}」。`
          : '在指定 Slack 频道接收消息，审阅后由 Agent 处理。'}</p>
        <Button type="button" variant="primary" onClick={() => setAgentPanel('configure')}>绑定 Agent</Button>
      </section>}
      {openNotifications && <section aria-labelledby="slack-local-notifications-heading">
        <h2 id="slack-local-notifications-heading">本机通知</h2>
        <p>使用 Slack 入站 Webhook 发送已选事件的通知。</p>
        <Button type="button" variant="outline" onClick={openNotifications}>配置 Slack 通知</Button>
      </section>}
    </div>
    {agentPanel && <SlackAgentConnections key={agentPanel} mode={agentPanel} api={api} snapshot={snapshot} close={() => setAgentPanel(undefined)}
      openConfiguration={snapshot.workspace.supportsSlackAgentBindings ? () => setAgentPanel('configure') : undefined}
      openTask={openTask} openConversation={openConversation} />}
  </section>
}
