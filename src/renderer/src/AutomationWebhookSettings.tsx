import { FeedbackNotice } from './Feedback'
import type { AssistantApi } from '../../shared/application-api'
import { teamServiceOrigin } from '../../shared/workspace-access'
import { useRef, useState } from 'react'
import { Copy, RotateCcw, Webhook } from './ui-kit/icons'
import { automationWebhookPath } from '../../shared/webhook'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { useWorkspaceAction } from './workspace-ui'

type Confirmation = { type: 'confirm'; action: 'rotate' | 'disable' }
type Credential = { type: 'credential'; id: string; secret: string }

export function AutomationWebhookSettings({ api, ruleId, server, endpoint, editable, accepting }: {
  api: AssistantApi; ruleId: string; server?: string | null; endpoint?: { id: string; enabled: boolean }; editable: boolean; accepting: boolean
}) {
  const [dialog, setDialog] = useState<Confirmation | Credential>()
  const [notice, setNotice] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const lastTrigger = useRef<HTMLButtonElement>(null)
  const { pending, error, run } = useWorkspaceAction()
  const origin = server ? teamServiceOrigin(server) : undefined
  const address = (id: string) => origin ? new URL(automationWebhookPath + id, origin).href : ''

  function closeDialog() {
    if (pending) return
    setDialog(undefined)
    requestAnimationFrame(() => {
      const button = lastTrigger.current
      if (button?.isConnected && !button.disabled) button.focus()
      else heading.current?.focus()
    })
  }

  function configure(action: 'enable' | 'rotate' | 'disable') {
    if (!origin || !editable) return
    setNotice('')
    void run(async () => {
      const response = await api.workspaceCommand({ type: 'automation.webhook.configure', id: ruleId, action })
      const configured = response.automationWebhookCredential
      if (!configured) throw new Error('团队服务没有返回 Webhook 配置结果。')
      if (configured.secret) setDialog({ type: 'credential', id: configured.id, secret: configured.secret })
      else {
        setDialog(undefined)
        setNotice(configured.enabled ? '接收地址已启用。' : '接收地址已停用。')
        requestAnimationFrame(() => heading.current?.focus())
      }
    })
  }

  function copy(value: string, label: string) {
    if (!value) return
    void run(async () => { await api.copyText(value); setNotice(`已复制${label}。`) })
  }

  return <section className="ops-webhook" aria-labelledby="ops-webhook-heading">
    <h3 id="ops-webhook-heading" ref={heading} tabIndex={-1}><Webhook size={16} aria-hidden="true" />Webhook 接收地址</h3>
    {!origin ? <p className="team-muted">连接团队服务后，可在这里生成接收地址和签名密钥。</p> : <>
      <p className="team-muted">{!endpoint?.enabled ? '启用接收地址后，外部系统可以将签名事件提交给此规则。'
        : accepting ? '通过签名校验的请求会进入本规则的执行队列。' : '规则或触发器已暂停，接收地址会暂时拒绝新请求。'}</p>
      {endpoint?.enabled && <label className="ops-webhook-field">POST 地址
        <span><Input readOnly value={address(endpoint.id)} aria-label="Webhook 地址" onFocus={event => event.currentTarget.select()} />
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => copy(address(endpoint.id), '接收地址')}><Copy size={14} aria-hidden="true" />复制地址</Button>
        </span>
      </label>}
      {editable && <div className="ops-actions">
        {endpoint?.enabled ? <>
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={event => {
            lastTrigger.current = event.currentTarget; setNotice(''); setDialog({ type: 'confirm', action: 'rotate' })
          }}><RotateCcw size={14} aria-hidden="true" />轮换签名密钥</Button>
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={event => {
            lastTrigger.current = event.currentTarget; setNotice(''); setDialog({ type: 'confirm', action: 'disable' })
          }}>停用接收地址</Button>
        </> : <Button type="button" variant="outline" size="sm" disabled={pending} onClick={event => {
          lastTrigger.current = event.currentTarget; configure('enable')
        }}>生成接收地址</Button>}
      </div>}
    </>}
    {!dialog && error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
    {!dialog && notice && <FeedbackNotice message={notice} />}
    {dialog?.type === 'confirm' && <Modal title={dialog.action === 'rotate' ? '轮换签名密钥' : '停用接收地址'} onClose={closeDialog}>
      <div className="team-form">
        <p>{dialog.action === 'rotate' ? '轮换后请用新密钥更新发送端。待处理的 Webhook 事件会清除。' : '停用后，接收地址将拒绝新请求，并清除待处理的 Webhook 事件。'}</p>
        {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
        <div className="team-actions"><Button type="button" variant="outline" data-initial-focus disabled={pending} onClick={closeDialog}>取消</Button>
          <Button type="button" variant="primary" disabled={pending} onClick={() => configure(dialog.action)}>
            {dialog.action === 'rotate' ? '确认轮换' : '确认停用'}
          </Button></div>
      </div>
    </Modal>}
    {dialog?.type === 'credential' && <Modal className="ops-webhook-credentials" title="Webhook 签名凭据" onClose={closeDialog}>
      <div className="team-form">
        <p>签名密钥只在此处显示，请将它保存到发送端的密钥存储。</p>
        <label className="ops-webhook-field">POST 地址<span><Input readOnly value={address(dialog.id)} aria-label="新 Webhook 地址" />
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => copy(address(dialog.id), '接收地址')}>复制地址</Button></span></label>
        <label className="ops-webhook-field">签名密钥<span><Input readOnly value={dialog.secret} aria-label="Webhook 签名密钥" />
          <Button type="button" variant="outline" size="sm" data-initial-focus disabled={pending} onClick={() => copy(dialog.secret, '签名密钥')}>复制密钥</Button></span></label>
        <div className="ops-webhook-protocol">
          <strong>发送签名请求</strong>
          <p className="team-muted">使用 <code>application/json</code> 发送空对象，或附带同空间的 <code>taskId</code>。时间戳采用 Unix 秒，投递标识在重试时保持一致。</p>
          <dl><dt>时间戳</dt><dd><code>x-crewmesh-timestamp</code></dd>
            <dt>投递标识</dt><dd><code>x-crewmesh-delivery</code></dd>
            <dt>签名</dt><dd><code>x-crewmesh-signature</code></dd></dl>
          <p className="team-muted">使用密钥对 <code>时间戳.投递标识.原始请求体</code> 计算 HMAC-SHA256，签名前缀为 <code>sha256=</code>。</p>
        </div>
        {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
        {notice && <FeedbackNotice message={notice} />}
        <div className="team-actions"><Button type="button" variant="primary" disabled={pending} onClick={closeDialog}>完成</Button></div>
      </div>
    </Modal>}
  </section>
}
