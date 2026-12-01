import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useId, useState } from 'react'
import { ArrowUpRight, MessageSquare } from './ui-kit/icons'
import type { SlackAssistantMessageState } from '../../shared/slack-assistant'
import { shortDateTime, spaceWritable } from './project-ui'
import { Button } from './ui-kit/Button'
import { Select } from './ui-kit/Select'
import { useWorkspaceAction } from './workspace-ui'
import './slack-assistant.css'

const setupLabels = {
  'workspace-required': '请由组织管理员连接 Slack 工作区。',
  'scope-required': '请由组织管理员更新 Slack 授权，开放应用接收私信的权限。',
  'identity-required': '请先在 Slack 集成中验证并绑定个人账号。',
}

const messageLabels: Record<SlackAssistantMessageState, string> = {
  queued: '等待本机执行', running: '小助手处理中', 'reply-pending': '等待回复 Slack', sending: '正在回复 Slack',
  sent: '已回复 Slack', failed: '处理失败', uncertain: '回复状态待确认', cancelled: '已取消',
}

export function SlackAssistantConnection({ api, snapshot, spaceId, manage, openChat }: {
  api: AssistantApi
  snapshot: Snapshot
  spaceId?: string
  manage?: () => void
  openChat?: (id: string) => void
}) {
  const id = useId()
  const [selection, setSelection] = useState<string>()
  const { pending, error, run } = useWorkspaceAction()
  const connection = snapshot.workspace.slackAssistant
  const bound = connection?.binding?.spaceId
  const spaces = snapshot.workspace.spaces.filter(spaceWritable)
  const selected = spaces.find(space => space.id === (spaceId ?? selection ?? bound ?? (spaces.length === 1 ? spaces[0].id : '')))
  const boundSpace = spaces.find(space => space.id === bound)
  const messages = connection?.messages.filter(message => !spaceId || message.spaceId === spaceId).slice(0, manage ? 4 : 10) ?? []
  const canRun = snapshot.localExecution?.enabled && snapshot.localExecution.policy?.allowWorkflows && snapshot.codex.state === 'ready'
  return <section className={manage ? 'slack-assistant-connection slack-assistant-compact' : 'slack-assistant-connection'} aria-labelledby={id}>
    <div className="slack-assistant-heading">
      {manage && <MessageSquare size={16} aria-hidden="true" />}
      <h2 id={id}>Slack 私信</h2>
    </div>
    {!connection ? <p data-feedback="warning">{snapshot.account.server ? '当前账号或团队服务暂未启用 Slack 私信。' : '连接团队服务后可配置 Slack 私信。'}</p>
      : connection.setup !== 'ready' ? <p>{setupLabels[connection.setup]}</p>
        : <>
          <p>绑定个人账号后，在 Slack 给应用发消息。本机小助手使用所选空间以只读权限运行，并在原线程回复。</p>
          {boundSpace && <p role="status">已绑定到 <strong>{boundSpace.name}</strong></p>}
          <div className="slack-assistant-actions">
            {!spaceId && spaces.length > 0 && <Select aria-label="Slack 私信小助手空间" value={selected?.id ?? ''} disabled={pending}
              onChange={event => setSelection(event.target.value)}>
              <option value="">选择一个空间</option>
              {spaces.map(space => <option key={space.id} value={space.id}>{space.name}</option>)}
            </Select>}
            {selected && selected.id !== bound && <Button type="button" size="sm" variant="primary" disabled={pending}
              onClick={() => void run(() => api.workspaceCommand({ type: 'slack.assistant.bind', spaceId: selected.id }))}>
              {bound ? '切换到此空间' : '绑定到此空间'}
            </Button>}
            {bound && (!spaceId || spaceId === bound) && <Button type="button" size="sm" variant="outline" disabled={pending}
              onClick={() => void run(() => api.workspaceCommand({ type: 'slack.assistant.unbind' }))}>解绑 Slack 私信</Button>}
            {bound && connection.botUrl && (!spaceId || spaceId === bound) && <Button type="button" size="sm" variant="ghost" disabled={pending}
              onClick={() => void run(() => api.openLink(connection.botUrl!))}>在 Slack 打开应用 <ArrowUpRight size={14} aria-hidden="true" /></Button>}
          </div>
          {!selected && <p>{spaces.length ? '请选择有写权限的空间。' : '需要一个有写权限的空间。'}</p>}
          {bound && !canRun && <p>此设备需要可用的 Codex，并允许本机执行自动化工作流。</p>}
        </>}
    {manage && <Button type="button" size="sm" variant="outline" onClick={manage}>打开 Slack 集成设置</Button>}
    {!manage && connection && snapshot.workspace.slackWorkspace?.canManage && <div className="slack-assistant-endpoint">
      <span>Slack Events API 请求地址</span><code>{connection.eventsUrl}</code>
    </div>}
    {messages.length > 0 && <ul className="slack-assistant-history" aria-label="近期 Slack 私信处理状态">
      {messages.map(message => <li key={message.id}>
        <div><strong>{messageLabels[message.state]}</strong><time dateTime={new Date(message.receivedAt).toISOString()}>{shortDateTime.format(message.receivedAt)}</time></div>
        {message.error && <span data-feedback="warning">{message.error}</span>}
        {message.conversationId && openChat && <Button type="button" size="sm" variant="ghost" onClick={() => openChat(message.conversationId!)}>打开私信会话</Button>}
      </li>)}
    </ul>}
    {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
  </section>
}
