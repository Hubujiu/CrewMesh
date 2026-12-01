import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { useState } from 'react'
import { Copy } from './ui-kit/icons'
import { slackTaskWebhookPath, taskWebhookPath } from '../../shared/webhook'
import { Modal } from './Modal'
import { useWorkspaceAction } from './workspace-ui'

export function WebhookIntakeSettings({ api, snapshot, spaceId, triageEnabled, writable, slackOnly }: {
  api: AssistantApi; snapshot: Snapshot; spaceId: string; triageEnabled: boolean; writable: boolean; slackOnly?: boolean
}) {
  const [issuedSecret, setIssuedSecret] = useState<string>()
  const [confirmation, setConfirmation] = useState<'rotate' | 'disable'>()
  const [copied, setCopied] = useState<'url' | 'secret'>()
  const { pending, error, run } = useWorkspaceAction()
  if (!writable) return null
  const webhook = snapshot.workspace.taskWebhooks?.find(item => item.spaceId === spaceId && item.kind !== 'slack')
  const server = snapshot.account.server
  const endpoint = webhook && server ? `${server.replace(/\/$/, '')}${taskWebhookPath}${webhook.id}` : undefined
  if (slackOnly) return server ? <SlackIntakeSettings api={api} snapshot={snapshot} server={server} spaceId={spaceId} triageEnabled={triageEnabled} />
    : <p className="team-muted">连接团队服务后可配置 Slack 消息分拣。</p>

  function update(operation: 'rotate' | 'disable') {
    void run(async () => {
      const result = await api.workspaceCommand({ type: operation === 'rotate' ? 'webhook.rotate' : 'webhook.disable', spaceId })
      setIssuedSecret(result.taskWebhook?.secret)
      setConfirmation(undefined)
      setCopied(undefined)
    })
  }

  return <><section className="team-card team-form">
    <h2 className="product-section-heading">Webhook 任务入口</h2>
    <p className="team-muted">接收已签名的 JSON 请求，并在此空间创建待分拣任务。</p>
    {!server && <p className="team-muted">连接团队服务后可发布 Webhook URL。</p>}
    {server && <>
      {endpoint && <label>Webhook URL<Input readOnly value={endpoint} onFocus={event => event.currentTarget.select()} /></label>}
      {endpoint && <div className="team-inline">
        <span className="team-tag">{webhook?.enabled ? '已启用' : '已停用'}</span>
        <Button type="button" className="secondary-button" disabled={pending} onClick={() => void run(async () => {
          await api.copyText(endpoint)
          setCopied('url')
        })}><Copy size={15} />{copied === 'url' ? '已复制 URL' : '复制 URL'}</Button>
      </div>}
      {issuedSecret && <div className="team-form">
        <label>签名密钥<Input readOnly type="password" value={issuedSecret} autoComplete="off" /></label>
        <Button type="button" className="secondary-button" disabled={pending} onClick={() => void run(async () => {
          await api.copyText(issuedSecret)
          setCopied('secret')
        })}><Copy size={15} />{copied === 'secret' ? '已复制密钥' : '复制签名密钥'}</Button>
        <p className="team-muted" data-feedback="warning">离开此页后将无法查看这次签发的密钥。</p>
      </div>}
      <div className="team-inline">
        <Button type="button" className="team-primary" disabled={!triageEnabled || pending} onClick={() => {
          if (webhook?.enabled) setConfirmation('rotate'); else update('rotate')
        }}>{webhook?.enabled ? '轮换密钥' : '启用 Webhook'}</Button>
        {webhook?.enabled && <Button type="button" className="secondary-button" disabled={pending} onClick={() => setConfirmation('disable')}>停用 Webhook</Button>}
      </div>
      {!triageEnabled && <p className="team-muted">启用分拣台后可接收请求。</p>}
    </>}
    {error && !confirmation && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
    {confirmation && <Modal title={confirmation === 'disable' ? '停用 Webhook' : '轮换签名密钥'} onClose={() => { if (!pending) setConfirmation(undefined) }}>
      <div className="team-form">
        <p>当前签名密钥将立即失效。已接收的任务会保留。</p>
        {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
        <div className="team-actions">
          <Button type="button" className="secondary-button" disabled={pending} onClick={() => setConfirmation(undefined)}>取消</Button>
          <Button type="button" className="team-primary" disabled={pending} onClick={() => update(confirmation)}>确认</Button>
        </div>
      </div>
    </Modal>}
  </section>
    {server && <SlackIntakeSettings api={api} snapshot={snapshot} server={server} spaceId={spaceId} triageEnabled={triageEnabled} />}
  </>
}

function SlackIntakeSettings({ api, snapshot, server, spaceId, triageEnabled }: {
  api: AssistantApi; snapshot: Snapshot; server: string; spaceId: string; triageEnabled: boolean
}) {
  const slack = snapshot.workspace.taskWebhooks?.find(item => item.spaceId === spaceId && item.kind === 'slack')
  const [workspaceId, setWorkspaceId] = useState(slack?.workspaceId ?? '')
  const [channelId, setChannelId] = useState(slack?.channelId ?? '')
  const [signingSecret, setSigningSecret] = useState('')
  const [disable, setDisable] = useState(false)
  const [copied, setCopied] = useState(false)
  const { pending, error, run } = useWorkspaceAction()
  const endpoint = slack ? `${server.replace(/\/$/, '')}${slackTaskWebhookPath}${slack.id}` : undefined
  const valid = !!(workspaceId.trim() && channelId.trim() && signingSecret.trim())
  return <section className="team-card team-form">
    <h2 className="product-section-heading">Slack 消息分拣</h2>
    <p className="team-muted">将指定 Slack 工作区和频道的人工消息加入分拣台。</p>
    {!triageEnabled && <p className="team-muted">启用上方的分拣台后，即可保存 Slack 连接。</p>}
    {endpoint && <label>Slack 事件 URL<Input readOnly value={endpoint} onFocus={event => event.currentTarget.select()} /></label>}
    {endpoint && <div className="team-inline">
      <span className="team-tag">{slack?.enabled ? '已启用' : '已停用'}</span>
      <Button type="button" className="secondary-button" disabled={pending} onClick={() => void run(async () => {
        await api.copyText(endpoint)
        setCopied(true)
      })}><Copy size={15} />{copied ? '已复制' : '复制事件 URL'}</Button>
    </div>}
    <form className="team-form" onSubmit={event => {
      event.preventDefault()
      if (!triageEnabled || pending || !valid) return
      void run(async () => {
        await api.workspaceCommand({ type: 'webhook.configureSlack', spaceId, channelId, workspaceId, signingSecret })
        setSigningSecret('')
      })
    }}>
      <fieldset disabled={pending || !triageEnabled}>
        <label>Slack 工作区 ID<Input required value={workspaceId} maxLength={64} onChange={event => setWorkspaceId(event.target.value)} /></label>
        <label>Slack 频道 ID<Input required value={channelId} maxLength={64} onChange={event => setChannelId(event.target.value)} /></label>
        <label>Slack 签名密钥<Input required type="password" value={signingSecret} maxLength={64} autoComplete="off"
          onChange={event => setSigningSecret(event.target.value)} /></label>
      </fieldset>
      <div className="team-inline">
        <Button type="submit" className="team-primary" disabled={!valid || !triageEnabled || pending}>保存 Slack 连接</Button>
        {slack?.enabled && <Button type="button" className="secondary-button" disabled={pending} onClick={() => setDisable(true)}>停用 Slack</Button>}
      </div>
    </form>
    {error && !disable && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
    {disable && <Modal title="停用 Slack 消息分拣" onClose={() => { if (!pending) setDisable(false) }}>
      <div className="team-form">
        <p>接收端将立即停用。已生成的待分拣任务会保留。</p>
        {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
        <div className="team-actions">
          <Button type="button" className="secondary-button" disabled={pending} onClick={() => setDisable(false)}>取消</Button>
          <Button type="button" className="team-primary" disabled={pending} onClick={() => void run(async () => {
            await api.workspaceCommand({ type: 'webhook.disable', spaceId, kind: 'slack' })
            setSigningSecret('')
            setDisable(false)
          })}>确认停用</Button>
        </div>
      </div>
    </Modal>}
  </section>
}
