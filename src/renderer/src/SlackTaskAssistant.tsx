import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useState } from 'react'
import { slackTaskCommandExamples } from '../../shared/slack-task-commands'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui-kit/Accordion'
import { Button } from './ui-kit/Button'
import { formatError } from './workspace-ui'
import './slack-space-bindings.css'

export function SlackTaskAssistant({ api, snapshot, openSlackIntake, openSlackDrafts }: {
  api: AssistantApi; snapshot: Snapshot; openSlackIntake?: (spaceId: string) => void; openSlackDrafts?: () => void
}) {
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')
  const org = snapshot.workspace.organizations.find(item => item.id === snapshot.workspace.organizationId)
  const admin = org?.role === 'owner' || org?.role === 'admin'
  const spaces = snapshot.workspace.spaces.filter(space => !space.archived && space.role === 'admin')
  const requestUrl = snapshot.workspace.slackTaskAssistant?.requestUrl
  const previews = snapshot.workspace.slackLinkPreviews
  function copy(address: string, message: string) {
    setError(''); setFeedback('')
    void api.copyText(address).then(() => setFeedback(message)).catch(reason => setError(formatError(reason)))
  }
  return <section className="slack-task-assistant" aria-label="Slack 任务助手">
    <h2>Slack 任务助手</h2>
    <p>在 Slack 管理任务，或把频道消息交给 CrewMesh 审阅。</p>
    {openSlackIntake && (spaces.length ?
      <ul className="slack-space-bindings" aria-label="空间 Slack 分拣连接">{spaces.map(space => {
        const binding = snapshot.workspace.taskWebhooks?.find(item => item.spaceId === space.id && item.kind === 'slack')
        return <li key={space.id} className="slack-space-binding"><div><strong>{space.name}</strong>
          <span>{binding?.enabled ? `已连接${binding.channelId ? ` · ${binding.channelId}` : ''}` : binding ? '已停用' : '未连接'}</span></div>
          <Button type="button" variant="outline" aria-label={`${binding?.enabled ? '管理' : '绑定'} ${space.name} 的 Slack 分拣`} onClick={() => openSlackIntake(space.id)}>{binding?.enabled ? '管理连接' : '绑定 Slack'}</Button></li>
      })}</ul> : <p>没有可管理的活跃空间。</p>)}
    {openSlackDrafts && <div className="slack-task-inbox-row">
      <div><h3>线程需求草稿</h3><p>{snapshot.workspace.supportsSlackAgentMessageActions
        ? '审阅来自 Agent 提及或 Slack 消息菜单的内容。' : '审阅 Slack 线程中提及 Agent 的消息。'}</p></div>
      <Button type="button" variant="outline" onClick={openSlackDrafts}>整理 Slack 线程</Button>
    </div>}
    <Accordion type="single" collapsible className="slack-task-commands">
      <AccordionItem value="commands">
        <AccordionTrigger>查看命令示例</AccordionTrigger>
        <AccordionContent className="slack-task-command-content">
          <p>{!snapshot.workspace.slackWorkspace?.workspace ? '需先连接组织 Slack 工作区及个人账号。' : !snapshot.workspace.slackIdentity?.identity
            ? '需先连接个人 Slack 账号。' : '命令结果仅对你可见，并受你在 CrewMesh 中的空间和任务权限限制。'}</p>
          <p>SPACE 为可访问的空间标识，TASK 为任务编号。方括号内的内容可省略。</p>
          <ul>{['/crewmesh help', ...slackTaskCommandExamples].map(command => <li key={command}><code>{command}</code></li>)}</ul>
          {admin && (requestUrl ? <><p>在 Slack 应用中添加 <code>/crewmesh</code> 命令并设置请求地址。</p>
            <Button type="button" variant="outline" onClick={() => copy(requestUrl, '命令请求地址已复制。')}>复制命令请求地址</Button></>
            : <p>团队服务尚未配置命令接收。服务管理员可设置 <code>CREWMESH_SLACK_SIGNING_SECRET</code>、<code>CREWMESH_SLACK_APP_ID</code>、<code>CREWMESH_SLACK_PUBLIC_URL</code> 和工作区 OAuth。</p>)}
        </AccordionContent>
      </AccordionItem>
      <AccordionItem value="previews">
        <AccordionTrigger>Slack 任务链接预览</AccordionTrigger>
        <AccordionContent className="slack-task-command-content">
          <div className="slack-composer-guidance" aria-label="Slack 链接卡片说明">
            <p>在任务的“更多操作”中选择“复制 Slack 任务链接”，粘贴到 Slack 输入框后会显示通用任务卡，不展示任务标题或状态。发送后，已连接 Slack 身份的发布者可在其当前任务权限范围内看到仅本人可见的标题和状态。</p>
            {!previews ? <p role="status">团队服务尚未提供任务链接预览。</p>
              : !snapshot.workspace.slackWorkspace?.workspace ? <p role="status" data-feedback="warning">请先绑定 Slack 工作区。</p>
              : previews.composerReady === undefined ? <p role="status">当前服务未提供输入时卡片的授权状态。</p>
              : !previews.composerReady ? <p role="status">输入时卡片尚需组织管理员更新 Slack 工作区授权。</p>
              : !snapshot.workspace.slackIdentity?.identity ? <p role="status" data-feedback="warning">请先绑定个人 Slack 账号以使用输入时卡片。</p>
              : <p role="status">输入时的通用任务卡已可用。</p>}

          </div>
          {admin && (previews ? <><p>在 Slack 应用中订阅 <code>link_shared</code>，启用 <code>links:read</code> 和 <code>links:write</code>，并注册域名 <code>{previews.domain}</code>。</p>
            {previews.composerReady === false && snapshot.workspace.slackWorkspace?.workspace && <p>请在上方 Slack 工作区选择“更新 Slack 授权”。</p>}
            <Button type="button" variant="outline" onClick={() => copy(previews.eventUrl, '预览事件地址已复制。')}>复制预览事件地址</Button></>
            : <p>团队服务尚未配置链接预览地址。</p>)}
        </AccordionContent>
      </AccordionItem>
    </Accordion>
    {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}{feedback && <FeedbackNotice message={feedback} />}
  </section>
}
