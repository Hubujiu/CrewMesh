import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useEffect, useRef, useState } from 'react'
import { parseTaskDraftReply } from '../../shared/task-draft'
import { slackAgentActionId, slackAgentActionName, slackAgentActionPath } from '../../shared/slack-agent-app'
import type { SlackAgentHistoryScope } from '../../shared/slack-agent-app'
import { slackAgentMaxContextItems, slackAgentReplyMaxLength, slackAgentWebhookPath } from '../../shared/webhook'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Select } from './ui-kit/Select'
import { Textarea } from './ui-kit/Textarea'
import { Checkbox } from './ui-kit/Checkbox'
import { Switch } from './ui-kit/Switch'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui-kit/Accordion'
import { formatError } from './workspace-ui'
import './slack-agent-connections.css'

export function SlackAgentConnections({ api, snapshot, initialAgentId, close, openTask, openConversation, mode, openConfiguration }: {
  api: AssistantApi; snapshot: Snapshot; initialAgentId?: string; close: () => void
  openTask?: (id: string, spaceId: string) => void; openConversation?: (id: string) => void
  mode?: 'configure' | 'inbox'; openConfiguration?: () => void
}) {
  const agents = snapshot.agents.filter(agent => !agent.authorization.archived && agent.authorization.canStart && agent.authorization.permission === 'manage' &&
    snapshot.workspace.spaces.some(space => space.id === agent.authorization.spaceId && space.role === 'admin' && !space.archived))
  const [agentId, setAgentId] = useState(initialAgentId ?? (mode === 'inbox' ? agents.find(agent => snapshot.workspace.slackAgentMessages?.some(message => message.agentId === agent.id && message.status === 'pending'))?.id : undefined) ?? agents[0]?.id ?? '')
  const agent = agents.find(item => item.id === agentId)
  const binding = snapshot.workspace.slackAgentBindings?.find(item => item.agentId === agentId)
  const automationWorkspaceReady = !!binding && snapshot.workspace.slackWorkspace?.workspace?.id === binding.workspaceId
  const [workspaceId, setWorkspaceId] = useState(binding?.workspaceId ?? '')
  const [channelId, setChannelId] = useState(binding?.channelId ?? '')
  const [secret, setSecret] = useState('')
  const [appName, setAppName] = useState('')
  const [configurationToken, setConfigurationToken] = useState('')
  const [abandonApp, setAbandonApp] = useState(false)
  const [automationDialog, setAutomationDialog] = useState(false)
  const [automationEnabled, setAutomationEnabled] = useState(false)
  const [automationInstructions, setAutomationInstructions] = useState('')
  const [automationContext, setAutomationContext] = useState(false)
  const automationButton = useRef<HTMLButtonElement>(null)
  const [botToken, setBotToken] = useState('')
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const [clock, setClock] = useState(Date.now())
  const [replyReview, setReplyReview] = useState<{ id: string; text: string; channel: string }>()
  const [instructions, setInstructions] = useState<Record<string, string>>({})
  const [contextSelections, setContextSelections] = useState<Record<string, string[]>>({})
  const [collapsedThreads, setCollapsedThreads] = useState<Record<string, boolean>>({})
  const [loadingHistory, setLoadingHistory] = useState<{ id: string; kind: 'channel' | 'thread'; threadRootId?: string; more?: boolean }>()
  const [historyError, setHistoryError] = useState<{ id: string; text: string; threadRootId?: string }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const previewButtons = useRef(new Map<string, HTMLButtonElement>())
  const messageNodes = useRef(new Map<string, HTMLElement>())
  const appContext = JSON.stringify([snapshot.workspace.organizationId, snapshot.account.current?.id, snapshot.account.server, agentId])
  const currentAppContext = useRef(appContext)
  currentAppContext.current = appContext
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => { setWorkspaceId(binding?.workspaceId ?? ''); setChannelId(binding?.channelId ?? ''); setSecret(''); setBotToken(''); setConfigurationToken(''); setAppName(''); setAbandonApp(false); setAutomationDialog(false); setError('') }, [agentId, binding?.workspaceId, binding?.channelId])
  const application = binding?.application
  const setup = snapshot.workspace.slackAgentAppSetup
  const canCreateApp = !!setup && (!application || application.phase === 'failed') && !binding?.enabled
  const canConfigureEvents = !!setup && application?.phase === 'created'
  const defaultAppName = agent?.name.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().slice(0, 35).trim() || 'CrewMesh Agent'
  const server = snapshot.account.server
  const endpoint = server && binding ? `${server.replace(/\/$/, '')}${slackAgentWebhookPath}${binding.id}` : undefined
  const publicEndpoint = setup && binding ? `${setup.publicOrigin.replace(/\/$/, '')}${slackAgentWebhookPath}${binding.id}` : undefined
  const actionOrigin = setup?.publicOrigin ?? server
  const actionEndpoint = snapshot.workspace.supportsSlackAgentMessageActions && actionOrigin && binding?.enabled
    ? `${actionOrigin.replace(/\/$/, '')}${slackAgentActionPath}${binding.id}` : undefined
  const messages = snapshot.workspace.slackAgentMessages?.filter(item => item.agentId === agentId)
    .sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending') || b.receivedAt - a.receivedAt) ?? []
  const nextRetry = messages.reduce<number | undefined>((next, message) => {
    const at = message.reply?.state === 'failed' ? message.reply.retryAt : undefined
    return at && at > clock && (!next || at < next) ? at : next
  }, undefined)
  useEffect(() => {
    if (!nextRetry) return
    const timer = window.setTimeout(() => setClock(Date.now()), Math.min(2_147_000_000, Math.max(0, nextRetry - Date.now()) + 20))
    return () => window.clearTimeout(timer)
  }, [nextRetry, clock])
  function closeReplyReview() {
    const id = replyReview?.id
    setReplyReview(undefined)
    setError('')
    if (id) requestAnimationFrame(() => previewButtons.current.get(id)?.focus())
  }
  async function action(fn: () => Promise<void>) {
    if (busy) return
    setBusy(true); setError(''); setNotice('')
    try { await fn() } catch (reason) { if (mounted.current) setError(formatError(reason)) }
    finally { if (mounted.current) setBusy(false) }
  }
  function authorizeApp(historyScope?: SlackAgentHistoryScope) {
    const requestedContext = appContext
    void action(async () => {
      const result = await api.workspaceCommand({ type: 'slack.agent.app.install', agentId, historyScope })
      if (!mounted.current || currentAppContext.current !== requestedContext) return
      let url: URL
      try { url = new URL(result.slackAuthorizationUrl ?? '') } catch { throw new Error('Slack 安装授权地址无效。') }
      if (url.origin !== 'https://slack.com' || url.pathname !== '/oauth/v2/authorize' || url.username || url.password || url.hash) throw new Error('Slack 安装授权地址无效。')
      await api.openLink(url.toString())
    })
  }
  function loadHistory(id: string, kind: 'channel' | 'thread', more = false, threadRootId?: string) {
    setLoadingHistory({ id, kind, more, threadRootId })
    setHistoryError(undefined)
    void action(async () => {
      try { await api.workspaceCommand({ type: 'slack.agent.loadHistory', id, kind, ...(more ? { more: true } : {}), ...(threadRootId ? { threadRootId } : {}) }) }
      catch (reason) { if (mounted.current) setHistoryError({ id, text: formatError(reason), threadRootId }) }
      finally { if (mounted.current) setLoadingHistory(undefined) }
    })
  }
  async function start(id: string, taskId: string, targetAgent: string) {
    const conversationId = await api.send({ conversationId: null, agentId: targetAgent, taskId, agentMentionId: id, requestId: id,
      prompt: '处理任务评论中的 Agent 提及', attachmentIds: [] })
    if (mounted.current) { setNotice('Agent 运行已启动。'); if (openConversation) { close(); openConversation(conversationId) } }
  }
  return <Modal title={mode === 'inbox' ? 'Slack 线程草稿' : 'Slack Agent 连接'} className="slack-agent-dialog" onClose={() => { if (!busy) close() }}>
    <div className="team-form slack-agent-content">
      {!replyReview && (error || notice) && <div className="slack-agent-feedback">{error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}{notice && <FeedbackNotice message={notice} />}</div>}
      {!server && <p className="team-muted" data-feedback="warning">请先连接团队服务，才能提供 Slack 事件接收地址。</p>}
      {!agents.length && <p className="team-muted">没有可管理且所在空间由你管理的 Agent。</p>}
      <label>目标 Agent<Select data-initial-focus aria-label="Slack 目标 Agent" value={agentId} disabled={busy} onChange={event => setAgentId(event.target.value)}>
        <option value="">选择 Agent</option>{agents.map(item => <option key={item.id} value={item.id}>{item.name} · {snapshot.workspace.spaces.find(space => space.id === item.authorization.spaceId)?.name}</option>)}
      </Select></label>
      {agent && <>{mode === 'inbox' && !binding?.enabled && <div className="team-inline"><p className="team-muted" data-feedback="warning">此 Agent 尚未启用 Slack 连接。</p>
        {openConfiguration && <Button type="button" variant="outline" onClick={openConfiguration}>配置 Slack 连接</Button>}</div>}
        {mode !== 'inbox' && <><p className="team-muted">{binding?.threadContextEnabled ? '在指定 Slack 频道的线程内提及此 Agent，即可在这里选择讨论内容并生成任务草稿。' : '仅接收指定频道的人工消息。消息须由你审阅并填写指令后，才会创建任务并在本机只读工作区运行。'}</p>
        {!application && binding?.enabled && <><p role="status" data-feedback={binding.verifiedAt ? 'success' : 'info'}>{binding.verifiedAt ? '已验证签名事件' : '已保存，等待签名事件验证'}</p>
          {endpoint && <div className="slack-agent-endpoint"><label>Slack 事件 URL<Input readOnly value={endpoint} onFocus={event => event.currentTarget.select()} /></label><Button type="button" variant="outline" disabled={busy} onClick={() => void action(async () => { await api.copyText(endpoint); setNotice('事件地址已复制。') })}>复制事件地址</Button></div>}</>}
        {(canCreateApp || application) && <section className="slack-app-setup" aria-label="Slack 应用引导">
          <h3>创建 Slack 应用</h3>
          {canCreateApp && <p className="team-muted">使用目标工作区的 Slack 应用配置令牌。提交后，表单会清空令牌。</p>}
          <label>Slack 工作区 ID<Input maxLength={64} value={workspaceId} disabled={busy || !canCreateApp} onChange={event => setWorkspaceId(event.target.value)} /></label>
          <label>Slack 频道 ID<Input maxLength={64} value={channelId} disabled={busy || !canCreateApp} onChange={event => setChannelId(event.target.value)} /></label>
          {application && <p role="status" data-feedback="warning">{({ creating: '正在创建应用…', creation_uncertain: '无法确认应用是否已创建，请先在 Slack 检查，避免重复创建。', failed: '应用创建失败。', created: '应用已创建，等待配置事件。', events_ready: '事件配置已提交。' } as const)[application.phase]}{application.appId ? ` · ${application.appId}` : ''}{application.error ? ` · ${application.error}` : ''}</p>}
          {canCreateApp && <label>Slack 应用名称<Input maxLength={35} value={appName} placeholder={defaultAppName} disabled={busy} onChange={event => setAppName(event.target.value)} /></label>}
          {(canCreateApp || canConfigureEvents) && <label>Slack 应用配置令牌<Input type="password" autoComplete="off" maxLength={512} value={configurationToken} disabled={busy} onChange={event => setConfigurationToken(event.target.value)} /></label>}
          <div className="team-actions">
            {canCreateApp && <Button type="button" variant="primary" disabled={busy || !workspaceId.trim() || !channelId.trim() || !configurationToken.trim()} onClick={() => {
              const token = configurationToken.trim(); setConfigurationToken('')
              const requestedContext = appContext
              void action(async () => {
                const result = await api.workspaceCommand({ type: 'slack.agent.app.create', agentId, workspaceId: workspaceId.trim(), channelId: channelId.trim(), name: appName.trim() || defaultAppName, configurationToken: token })
                if (!result.id) throw new Error('未收到应用创建确认，请刷新状态后检查。')
                if (!mounted.current || currentAppContext.current !== requestedContext) return
                try {
                  await api.workspaceCommand({ type: 'slack.agent.app.configureEvents', agentId, configurationToken: token })
                  if (mounted.current && currentAppContext.current === requestedContext) setNotice('应用已创建，事件配置请求已完成。')
                } catch (reason) {
                  if (mounted.current && currentAppContext.current === requestedContext) throw new Error(`应用已创建，但事件配置未完成：${formatError(reason)}。请重新输入配置令牌并重试配置事件。`)
                }
              })
            }}>创建 Slack 应用</Button>}
            {canConfigureEvents && <Button type="button" variant="outline" disabled={busy || !configurationToken.trim()} onClick={() => {
              const token = configurationToken.trim(); setConfigurationToken('')
              void action(async () => { await api.workspaceCommand({ type: 'slack.agent.app.configureEvents', agentId, configurationToken: token }); setNotice('事件配置请求已完成。') })
            }}>配置 Slack 事件</Button>}
            {application && api.refreshWorkspace && <Button type="button" variant="outline" disabled={busy} onClick={() => void action(async () => { await api.refreshWorkspace!() })}>刷新应用状态</Button>}
            {application && <Button type="button" variant="outline" disabled={busy} onClick={() => setAbandonApp(true)}>放弃本地引导</Button>}
          </div>
          {application?.phase === 'events_ready' && <>{!binding?.verifiedAt && <p className="team-muted">在 Slack 应用设置的 App Manifest 中验证事件地址，完成后返回并刷新状态。</p>}
            {publicEndpoint && <div className="slack-agent-endpoint"><label>公开事件 URL<Input readOnly value={publicEndpoint} onFocus={event => event.currentTarget.select()} /></label><Button type="button" variant="outline" disabled={busy} onClick={() => void action(async () => { await api.copyText(publicEndpoint); setNotice('公开事件地址已复制。') })}>复制公开事件地址</Button></div>}
            {!binding?.verifiedAt && application.appId && /^[A-Z0-9]+$/.test(application.appId) && <Button type="button" variant="outline" disabled={busy} onClick={() => void action(() => api.openLink(`https://api.slack.com/apps/${application.appId}`))}>在 Slack 验证事件</Button>}
            <p role="status" data-feedback="warning">{binding?.verifiedAt ? '事件签名已验证' : '等待事件验证'}{application.install ? ` · ${({ pending: '等待安装', exchanging: '正在安装…', installed: '已安装', failed: '安装未完成，请重试' } as const)[application.install]}` : ''}</p>
            {setup && binding?.verifiedAt && (!binding.replyEnabled || application.install !== 'installed') && application.install !== 'exchanging' && <Button type="button" variant="primary" disabled={busy} onClick={() => authorizeApp()}>{application.install === 'pending' ? '重新打开安装授权' : '授权安装 Slack 应用'}</Button>}
            {application.install === 'installed' && <p className="team-muted">{application.messageShortcut ? `将应用加入绑定频道后，可提及 Agent 或在消息菜单选择「${slackAgentActionName}」。消息菜单仅供已连接 Slack 账号的绑定所有者使用。` : '将应用加入绑定频道后，即可接收 Agent 提及。'}</p>}
            {application.install === 'installed' && <p className="team-muted">此前创建的应用需在 Slack 的 App Manifest 中启用此消息操作，并保留原有事件配置；新创建的应用默认包含此操作。</p>}
            {setup && snapshot.workspace.supportsSlackAgentHistory && binding?.replyEnabled && <Accordion type="single" collapsible className="slack-agent-manual">
              <AccordionItem value="history"><AccordionTrigger>更新 Slack 历史权限</AccordionTrigger><AccordionContent className="slack-agent-manual-content">
                <p className="team-muted">按绑定频道类型申请历史权限。请在 Slack 完成授权，返回后刷新应用状态。</p>
                <div className="slack-history-actions">
                  <Button type="button" variant="outline" size="sm" disabled={busy || application.install === 'exchanging'} onClick={() => authorizeApp('channels:history')}>授权公开频道历史</Button>
                  <Button type="button" variant="outline" size="sm" disabled={busy || application.install === 'exchanging'} onClick={() => authorizeApp('groups:history')}>授权私有频道历史</Button>
                </div>
              </AccordionContent></AccordionItem>
            </Accordion>}
          </>}
        </section>}
        {!application && <Accordion type="single" collapsible defaultValue={!setup || binding?.enabled ? 'manual' : undefined} className="slack-agent-manual"><AccordionItem value="manual"><AccordionTrigger>手动配置 Slack 连接</AccordionTrigger><AccordionContent className="slack-agent-manual-content">
        <p className="team-muted">在 Slack 的 Event Subscriptions 中填写事件地址，订阅 app_mention，并将应用加入频道。</p>
        <Button type="button" size="sm" mode="link" onClick={() => void action(() => api.openLink('https://docs.slack.dev/apis/events-api/using-http-request-urls/'))}>Slack 配置说明</Button>
        <form className="team-form" onSubmit={event => { event.preventDefault(); void action(async () => {
          await api.workspaceCommand({ type: 'slack.agent.configure', agentId, workspaceId: workspaceId.trim(), channelId: channelId.trim(), signingSecret: secret.trim() })
          setSecret(''); setNotice('连接已保存。')
        }) }}>
          <label>Slack 工作区 ID<Input required maxLength={64} value={workspaceId} onChange={event => setWorkspaceId(event.target.value)} /></label>
          <label>Slack 频道 ID<Input required maxLength={64} value={channelId} onChange={event => setChannelId(event.target.value)} /></label>
          <label>Slack 签名密钥<Input required type="password" autoComplete="off" maxLength={64} value={secret} onChange={event => setSecret(event.target.value)} /></label>
          <div className="team-actions"><Button type="submit" variant="primary" disabled={busy || !server || !workspaceId.trim() || !channelId.trim() || !secret.trim()}>保存 Slack Agent 连接</Button>
            {binding?.enabled && <Button type="button" variant="outline" disabled={busy} onClick={() => void action(async () => { await api.workspaceCommand({ type: 'slack.agent.disable', agentId }); setNotice('连接已停用。') })}>停用 Slack Agent 连接</Button>}</div>
        </form></AccordionContent></AccordionItem></Accordion>}
        {actionEndpoint && !application?.messageShortcut && <Accordion type="single" collapsible className="slack-agent-manual">
          <AccordionItem value="actions"><AccordionTrigger>配置 Slack 消息菜单</AccordionTrigger><AccordionContent className="slack-agent-manual-content">
            <div className="team-form">
              <p className="team-muted">在 Slack 应用的 Interactivity &amp; Shortcuts 中启用交互，填写公网 HTTPS 地址，创建名为「{slackAgentActionName}」的消息快捷操作。保存后在 Slack 更新应用授权。</p>
              <label>消息操作 ID<Input readOnly value={slackAgentActionId} onFocus={event => event.currentTarget.select()} /></label>
              <div className="slack-agent-endpoint"><label>交互请求地址<Input readOnly value={actionEndpoint} onFocus={event => event.currentTarget.select()} /></label>
                <Button type="button" variant="outline" disabled={busy} onClick={() => void action(async () => { await api.copyText(actionEndpoint); setNotice('交互请求地址已复制。') })}>复制交互地址</Button></div>
              <Button type="button" size="sm" mode="link" onClick={() => void action(() => api.openLink('https://docs.slack.dev/interactivity/implementing-shortcuts/'))}>Slack 消息快捷操作说明</Button>
            </div>
          </AccordionContent></AccordionItem>
        </Accordion>}
        {snapshot.workspace.supportsSlackAgentAutomation && binding?.enabled && !!binding.verifiedAt && <section className="slack-agent-automation" aria-label="Slack 自动任务规则">
          <div><strong>Slack 自动任务</strong><p className="team-muted">{!automationWorkspaceReady ? '在 Slack 详情连接组织工作区后可启用。'
            : `${binding.automation?.enabled ? '已启用' : '未启用'} · 符合授权条件的提及可自动整理为任务。`}</p></div>
          <Button ref={automationButton} type="button" variant="outline" disabled={busy} onClick={() => {
            setAutomationEnabled(binding.automation?.enabled === true)
            setAutomationInstructions(binding.automation?.instructions ?? '')
            setAutomationContext(binding.threadContextEnabled === true && binding.automation?.includeThreadContext === true)
            setAutomationDialog(true)
          }}>配置自动任务</Button>
        </section>}
        {snapshot.workspace.supportsSlackThreadDrafts && binding?.enabled && !!binding.verifiedAt && <div className="slack-thread-context-setting">
          <div><strong>收集线程上下文</strong><p className="team-muted">保留最近收到且签名验证通过的同线程消息，生成草稿前需由你逐条选择。</p></div>
          <Switch aria-label="收集线程上下文" checked={binding.threadContextEnabled === true} disabled={busy}
            onCheckedChange={enabled => void action(async () => { await api.workspaceCommand({ type: 'slack.agent.threadContext', agentId, enabled }) })} />
        </div>}
        {snapshot.workspace.supportsSlackAgentReplies && <section className="slack-agent-reply-settings" aria-label="Slack 线程回复设置">
          <h3>Slack 线程回复</h3>
          <p className="team-muted">{snapshot.workspace.supportsSlackAgentHistory
            ? '回复在确认后发到原线程。Bot 凭据也用于按需读取频道历史，停用凭据会同时停用这两项功能。'
            : '回复需要单独预览和确认，发送到原消息的线程。Bot Token 只用于发送，不会再次显示。'}</p>
          <p role="status">{binding?.replyEnabled ? '线程回复已启用' : '线程回复未启用'}</p>
          {application ? binding?.replyEnabled && <Button type="button" variant="outline" disabled={busy} onClick={() => void action(async () => { await api.workspaceCommand({ type: 'slack.agent.disableReplies', agentId }); setNotice('线程回复已停用。') })}>停用线程回复</Button>
          : !binding?.enabled || !binding.verifiedAt ? <p className="team-muted" data-feedback="warning">请先启用连接并收到经过签名验证的 Slack 事件。</p> : <form className="team-form" onSubmit={event => { event.preventDefault(); void action(async () => {
            await api.workspaceCommand({ type: 'slack.agent.configureReplies', agentId, botToken: botToken.trim() })
            setBotToken(''); setNotice('线程回复设置已保存。')
          }) }}><label>Slack Bot Token<Input type="password" autoComplete="off" maxLength={512} value={botToken} onChange={event => setBotToken(event.target.value)} placeholder="xoxb-…" /></label>
            <div className="team-actions"><Button type="submit" variant="outline" disabled={busy || !botToken.trim().startsWith('xoxb-')}>保存回复凭据</Button>
              {binding.replyEnabled && <Button type="button" variant="outline" disabled={busy} onClick={() => void action(async () => { await api.workspaceCommand({ type: 'slack.agent.disableReplies', agentId }); setBotToken(''); setNotice('线程回复已停用。') })}>停用线程回复</Button>}</div></form>}
        </section>}
        </>}
        {mode !== 'configure' && <section className="slack-agent-messages" aria-label="Slack 待审消息"><h3>Slack 消息</h3>
          {!messages.length && <p className="team-muted">暂无消息。</p>}
          {messages.map(message => { const mention = snapshot.workspace.agentMentions?.find(item => item.id === message.agentMentionId)
            const task = snapshot.workspace.project?.tasks.find(item => item.id === message.taskId)
            const draftConversation = snapshot.conversations.find(item => item.id === message.draftConversationId)
            const draftTurn = draftConversation?.turns.at(-1)
            const draftRetry = !!draftConversation && (!draftTurn || draftTurn.state === 'failed' || draftTurn.state === 'stopped' ||
              message.automation?.state === 'failed' || message.automation?.state === 'cancelled')
            const conversation = snapshot.conversations.find(item => item.id === (message.draftConversationId ?? mention?.conversationId))
            const firstTurn = conversation?.turns[0]
            const replyState = message.reply?.state
            const canDraftReply = message.status === 'used' && !!task && snapshot.workspace.supportsSlackAgentReplies && binding?.id === message.bindingId && binding.enabled && binding.replyEnabled &&
              message.replyAvailable && !!message.replyChannel && message.threadAvailable && firstTurn?.state === 'completed' && (!replyState || replyState === 'failed')
            const proposal = message.draftConversationId && firstTurn ? parseTaskDraftReply(firstTurn.reply) : undefined
            const replyText = replyDrafts[message.id] ?? (message.draftConversationId ? (proposal ? `${proposal.title}\n\n${proposal.description}` : '') : firstTurn?.reply ?? '').slice(0, slackAgentReplyMaxLength)
            const selectedContext = (contextSelections[message.id] ?? []).filter(id => message.threadContext?.some(item => item.id === id)).slice(0, slackAgentMaxContextItems)
            const automaticActive = message.automation?.state === 'queued' || message.automation?.state === 'running'
            const draftEnabled = !!snapshot.workspace.supportsSlackThreadDrafts && !!(binding?.threadContextEnabled || message.historyAvailable || message.automation)
            return <article className="slack-agent-message" key={message.id} tabIndex={-1} ref={node => { if (node) messageNodes.current.set(message.id, node); else messageNodes.current.delete(message.id) }}><p className="slack-agent-message-text">{message.text}</p>{message.source === 'message_action' && <span className="team-tag slack-message-source">Slack 消息菜单</span>}<small>{new Date(message.receivedAt).toLocaleString()} · {message.status === 'pending' ? '待审阅' : message.status === 'used' ? '已处理' : '已忽略'}</small>
              {message.automation && <div className="slack-agent-automation-status" role="status" data-feedback="warning"><span>自动任务：{({ queued: '等待运行', running: '运行中', completed: '已完成', failed: '失败', cancelled: '已取消' } as const)[message.automation.state]}{message.automation.error ? ` · ${message.automation.error}` : ''}</span>
                {automaticActive && message.draftConversationId && openConversation && <Button type="button" variant="outline" size="sm" onClick={() => { close(); openConversation(message.draftConversationId!) }}>查看自动任务运行</Button>}
              </div>}
              {message.status === 'pending' && !automaticActive && snapshot.workspace.supportsSlackThreadDrafts && message.historyAvailable && <div className="slack-history-picker" aria-label="Slack 历史上下文">
                <strong>按需读取历史</strong><p className="team-muted">单次最多读取 15 条更早的消息，暂存 15 分钟。选择最多 {slackAgentMaxContextItems} 条加入草稿。</p>
                <div className="slack-history-actions">{(['thread', 'channel'] as const).filter(kind => message.historyAvailable?.[kind]).map(kind => {
                  const history = message.history?.[kind]
                  const loading = loadingHistory?.id === message.id && loadingHistory.kind === kind && !loadingHistory.threadRootId
                  return <div key={kind}><Button type="button" variant="outline" size="sm" disabled={busy} aria-busy={loading} onClick={() => loadHistory(message.id, kind)}>{loading && !loadingHistory?.more ? '正在读取…' : kind === 'thread' ? '读取线程历史' : '读取频道历史'}</Button>
                    {history && <span role="status" data-feedback="warning">{history.count ? `已读取 ${history.count} 条` : '没有可用的历史消息'}{history.limited ? ' · 已达到读取上限' : history.truncated ? history.hasMore ? ' · Slack 还有其他历史' : ' · Slack 未返回后续页' : ''} · {new Date(history.expiresAt).toLocaleTimeString()} 过期</span>}
                    {history?.hasMore && !history.limited && <Button type="button" variant="outline" size="sm" aria-label={kind === 'thread' ? '加载更多线程历史' : '加载更多频道历史'} aria-busy={loading && !!loadingHistory?.more} disabled={busy} onClick={() => loadHistory(message.id, kind, true)}>{loading && loadingHistory?.more ? '正在加载…' : '加载更多'}</Button>}
                  </div>
                })}</div>
                {historyError?.id === message.id && !historyError.threadRootId && <p className="team-error" role="alert" data-feedback="error">{historyError.text}</p>}
              </div>}
              {message.status === 'pending' && !automaticActive && snapshot.workspace.supportsSlackThreadDrafts && draftEnabled && !!message.threadContext?.length && <Accordion type="single" collapsible className="slack-thread-context"><AccordionItem value="context"><AccordionTrigger>{message.history?.channel ? '查看消息上下文' : '查看线程上下文'}（已选 {selectedContext.length}）</AccordionTrigger><AccordionContent className="slack-thread-context-body">
                <p className="team-muted">勾选要提供给 Agent 的消息。</p>
                <div className="slack-thread-context-list">{message.threadContext.filter(item => !item.threadRootId || !message.threadContext?.some(root => root.id === item.threadRootId && root.threadRoot)).map(item => {
                  const thread = message.historyThreads?.find(entry => entry.rootId === item.id)
                  const loading = loadingHistory?.id === message.id && loadingHistory.threadRootId === item.id
                  const threadKey = `${message.id}:${item.id}`
                  const expanded = !collapsedThreads[threadKey]
                  const replies = item.threadRoot ? (message.threadContext?.filter(entry => entry.threadRootId === item.id) ?? []) : []
                  const threadPanelId = `slack-replies-${message.id}-${item.id}`
                  const renderChoice = (entry: typeof item) => <label className="slack-thread-context-item"><Checkbox aria-label={`选择${entry.source === 'channel' ? '频道' : '线程'}消息 ${entry.id}`} checked={selectedContext.includes(entry.id)} disabled={busy || !selectedContext.includes(entry.id) && selectedContext.length >= slackAgentMaxContextItems}
                    onCheckedChange={checked => setContextSelections(current => ({ ...current, [message.id]: checked === true ? [...(current[message.id] ?? []), entry.id] : (current[message.id] ?? []).filter(id => id !== entry.id) }))} /><span>{entry.source && <small className="slack-history-source">{entry.source === 'channel' ? '频道历史' : entry.threadRootId ? '其他线程回复' : '线程历史'} · </small>}{entry.text}</span></label>
                  return <div className="slack-thread-context-row" key={item.id}>
                    {renderChoice(item)}
                    {item.threadRoot && <div className="slack-thread-row-actions">
                      {!thread ? <Button type="button" variant="outline" size="sm" aria-label={`查看线程回复 ${item.id}`} aria-busy={loading && !loadingHistory?.more} disabled={busy} onClick={() => { setCollapsedThreads(current => ({ ...current, [threadKey]: false })); loadHistory(message.id, 'thread', false, item.id) }}>{loading ? '正在读取…' : '查看线程回复'}</Button>
                        : <Button type="button" variant="outline" size="sm" aria-label={`${expanded ? '收起' : '展开'}线程回复 ${item.id}`} aria-expanded={expanded} aria-controls={expanded && replies.length ? threadPanelId : undefined} onClick={() => setCollapsedThreads(current => ({ ...current, [threadKey]: !current[threadKey] }))}>{expanded ? '收起线程回复' : '展开线程回复'}</Button>}
                      {thread && <span role="status" data-feedback="warning">{thread.count ? `已读取 ${thread.count} 条` : '没有可用的回复'}{thread.limited ? ' · 已达到读取上限' : thread.truncated ? thread.hasMore ? ' · Slack 还有其他回复' : ' · Slack 未返回后续页' : ''} · {new Date(thread.expiresAt).toLocaleTimeString()} 过期</span>}
                      {thread?.hasMore && !thread.limited && <Button type="button" variant="outline" size="sm" aria-label={`加载更多线程回复 ${item.id}`} aria-busy={loading && !!loadingHistory?.more} disabled={busy} onClick={() => {
                        setCollapsedThreads(current => ({ ...current, [threadKey]: false }))
                        loadHistory(message.id, 'thread', true, item.id)
                      }}>{loading && loadingHistory?.more ? '正在加载…' : '加载更多'}</Button>}
                    </div>}
                    {historyError?.id === message.id && historyError.threadRootId === item.id && <p className="team-error slack-thread-row-error" role="alert" data-feedback="error">{historyError.text}</p>}
                    {thread && expanded && replies.length > 0 && <div id={threadPanelId} role="group" className="slack-thread-replies" aria-label={`线程回复 ${item.id}`}>{replies.map(reply => <div key={reply.id}>{renderChoice(reply)}</div>)}</div>}
                  </div>
                })}</div>
              </AccordionContent></AccordionItem></Accordion>}
              {message.status === 'pending' && <>{!automaticActive && <><label>处理指令<Textarea aria-label={`处理 Slack 消息 ${message.id}`} maxLength={8000} rows={3} value={instructions[message.id] ?? ''} onChange={event => setInstructions(current => ({ ...current, [message.id]: event.target.value }))} /></label>
                <small>{draftEnabled || message.draftConversationId ? '原消息和已选上下文用于生成草稿，确认草稿后才会写入该 Agent 所在空间。' : '审核后，消息将保存到该 Agent 所在空间的任务。'}</small>
                </>}<div className="team-actions">{!automaticActive && <>{(draftEnabled || message.draftConversationId) && <>
                  {message.draftConversationId && openConversation && <Button type="button" variant="outline" onClick={() => { close(); openConversation(message.draftConversationId!) }}>打开任务草稿</Button>}
                  {draftEnabled && (!message.draftConversationId || draftRetry) && <Button type="button" variant="primary" disabled={busy || !(instructions[message.id] ?? '').trim()} onClick={() => void action(async () => {
                    const conversationId = await api.send({ conversationId: null, agentId: message.agentId, taskDraft: { spaceId: message.spaceId, attributes: {}, autoCreate: false,
                      slackSource: { messageId: message.id, contextIds: selectedContext } }, prompt: instructions[message.id].trim(), attachmentIds: [] })
                    if (mounted.current && openConversation) { close(); openConversation(conversationId) }
                    else if (mounted.current) setNotice('任务草稿已启动。')
                  })}>{draftRetry ? '重试生成 Slack 任务草稿' : '生成 Slack 任务草稿'}</Button>}</>}
                  {!draftEnabled && !message.draftConversationId && <Button type="button" variant="primary" disabled={busy || !(instructions[message.id] ?? '').trim()} onClick={() => void action(async () => {
                  const result = await api.workspaceCommand({ type: 'slack.agent.review', id: message.id, instructions: instructions[message.id].trim() })
                  if (!result.id || !result.agentMentionId) throw new Error('消息已提交，但未收到运行引用；请刷新后检查。')
                  if (!mounted.current) return
                  try { await start(result.agentMentionId, result.id, message.agentId) } catch (reason) { setNotice(`任务已创建，Agent 尚未启动：${formatError(reason)}。可在此重试。`) }
                })}>创建任务并请求 Agent</Button>}</>}<Button type="button" variant="outline" disabled={busy} onClick={() => void action(async () => { await api.workspaceCommand({ type: 'slack.agent.dismiss', id: message.id }); setNotice('消息已忽略。') })}>{automaticActive ? '忽略消息并取消自动任务' : '忽略消息'}</Button></div></>}
              {message.status === 'used' && <div className="team-actions">{message.draftConversationId && openConversation && <Button type="button" variant="outline" onClick={() => { close(); openConversation(message.draftConversationId!) }}>{message.automation?.state === 'completed' ? '查看自动任务运行' : '打开任务草稿'}</Button>}{task && openTask && <Button type="button" variant="outline" onClick={() => { close(); openTask(task.id, task.spaceId) }}>打开任务</Button>}
                {mention?.conversationId && openConversation ? <Button type="button" variant="outline" onClick={() => { close(); openConversation(mention.conversationId!) }}>打开运行</Button>
                  : message.agentMentionId && message.taskId && mention?.canStart && <Button type="button" variant="outline" disabled={busy} onClick={() => void action(() => start(message.agentMentionId!, message.taskId!, message.agentId))}>重试启动 Agent</Button>}</div>}
              {(message.reply || snapshot.workspace.supportsSlackAgentReplies && message.status === 'used') && <div className="slack-agent-reply">
                <strong>Slack 线程回复 · {message.replyChannel ? `${message.replyChannel.workspaceId} / ${message.replyChannel.channelId}` : '原频道不可用'}</strong>
                {message.reply && <p role="status" data-feedback="warning">{({ sending: '正在发送', sent: '已发送', failed: '发送失败，可重试', uncertain: '发送结果无法确认，请到 Slack 检查后再处理' } as const)[message.reply.state]}
                  {message.reply.sentAt ? ` · ${new Date(message.reply.sentAt).toLocaleString()}` : ''}{message.reply.error ? ` · ${message.reply.error}` : ''}</p>}
                {canDraftReply && <><label>回复内容<Textarea aria-label={`Slack 线程回复 ${message.id}`} rows={4} maxLength={slackAgentReplyMaxLength} value={replyText}
                  onChange={event => setReplyDrafts(current => ({ ...current, [message.id]: event.target.value }))} /></label>
                  <Button ref={node => { if (node) previewButtons.current.set(message.id, node); else previewButtons.current.delete(message.id) }} type="button" variant="outline" disabled={busy || !replyText.trim() || !!message.reply?.retryAt && message.reply.retryAt > clock}
                    onClick={() => setReplyReview({ id: message.id, text: replyText.trim(), channel: `${message.replyChannel!.workspaceId} / ${message.replyChannel!.channelId}` })}>预览线程回复</Button>
                  {!!message.reply?.retryAt && message.reply.retryAt > clock && <small>可在 {new Date(message.reply.retryAt).toLocaleTimeString()} 后重试。</small>}</>}
                {!canDraftReply && !message.reply && <span data-feedback="warning">{!snapshot.workspace.supportsSlackAgentReplies ? '此团队服务未提供 Slack 回复。' : !message.threadAvailable ? '此消息没有可回复的线程信息。' : !message.replyChannel || !binding?.enabled || binding.id !== message.bindingId || binding.channelId !== message.replyChannel.channelId || binding.workspaceId !== message.replyChannel.workspaceId ? '原 Slack 连接不可用。' : !binding.replyEnabled ? '请先配置线程回复凭据。' : !task || task.archived ? '关联任务不可用。' : firstTurn?.state === 'completed' ? '团队服务确认首轮运行结果后即可预览。' : '完成关联 Agent 的首轮运行后即可预览。'}</span>}
              </div>}
            </article> })}
        </section>}</>}
    </div>
    {automationDialog && <Modal title="配置 Slack 自动任务" onClose={() => { if (!busy) { setAutomationDialog(false); requestAnimationFrame(() => automationButton.current?.focus()) } }}><div className="team-form">
      <p>处理已签名的 Agent 提及。发送者需连接组织 Slack 账号，并有该空间的任务写入权限。负责运行的桌面需开启任务工作流。</p>
      <p>Codex 在本机临时只读目录生成任务，符合格式的结果会写入绑定空间。</p>
      {!automationWorkspaceReady && <p className="team-muted" data-feedback="warning">请先在 Slack 详情连接该工作区。</p>}
      <label className="slack-automation-option"><Switch aria-label="启用 Slack 自动任务" checked={automationEnabled} disabled={busy || !automationWorkspaceReady && !automationEnabled} onCheckedChange={setAutomationEnabled} />启用 Slack 自动任务</label>
      <label>自动处理指令<Textarea aria-label="自动处理指令" rows={4} maxLength={4000} value={automationInstructions} disabled={busy || !automationEnabled} onChange={event => setAutomationInstructions(event.target.value)} /></label>
      <label className="slack-automation-option"><Checkbox aria-label="包含最近收到的线程消息" checked={automationContext} disabled={busy || !automationEnabled || !binding?.threadContextEnabled} onCheckedChange={checked => setAutomationContext(checked === true)} />包含最近收到的线程消息</label>
      {!binding?.threadContextEnabled && <small className="team-muted">启用收集线程上下文后，可选择把这些消息交给自动规则。</small>}
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="team-actions"><Button type="button" variant="outline" data-initial-focus disabled={busy} onClick={() => { setAutomationDialog(false); requestAnimationFrame(() => automationButton.current?.focus()) }}>取消</Button>
        <Button type="button" variant="primary" disabled={busy || automationEnabled && (!automationWorkspaceReady || !automationInstructions.trim())} onClick={() => void action(async () => {
          await api.workspaceCommand({ type: 'slack.agent.automation', agentId, enabled: automationEnabled, instructions: automationInstructions.trim(), includeThreadContext: automationContext })
          setAutomationDialog(false); setNotice('Slack 自动任务规则已保存。'); requestAnimationFrame(() => automationButton.current?.focus())
        })}>确认保存自动规则</Button></div>
    </div></Modal>}
    {abandonApp && <Modal title="放弃本地应用引导" onClose={() => { if (!busy) setAbandonApp(false) }}><div className="team-form">
      <p>只移除 CrewMesh 的引导记录，不会删除或卸载 Slack 中可能已创建的应用。请先在 Slack 核实创建结果。</p>
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="team-actions"><Button type="button" variant="outline" data-initial-focus disabled={busy} onClick={() => setAbandonApp(false)}>取消</Button>
        <Button type="button" variant="primary" disabled={busy} onClick={() => void action(async () => { await api.workspaceCommand({ type: 'slack.agent.app.abandon', agentId }); setAbandonApp(false); setNotice('本地引导已放弃。') })}>确认放弃本地引导</Button></div>
    </div></Modal>}
    {replyReview && <Modal title="确认发送 Slack 线程回复" className="slack-agent-preview-dialog" onClose={() => { if (!busy) closeReplyReview() }}>
      <div className="team-form"><p className="team-muted">原 Slack 线程 · {replyReview.channel}</p><p className="slack-agent-reply-preview">{replyReview.text}</p>
        {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
        <div className="team-actions"><Button data-initial-focus type="button" variant="outline" disabled={busy} onClick={closeReplyReview}>取消</Button>
          <Button type="button" variant="primary" disabled={busy} onClick={() => void action(async () => {
            await api.workspaceCommand({ type: 'slack.agent.sendReply', id: replyReview.id, text: replyReview.text })
            const id = replyReview.id
            setReplyReview(undefined)
            requestAnimationFrame(() => { const node = messageNodes.current.get(id); node?.scrollIntoView({ block: 'nearest' }); node?.focus({ preventScroll: true }) })
          })}>确认发送线程回复</Button></div></div>
    </Modal>}
  </Modal>
}
