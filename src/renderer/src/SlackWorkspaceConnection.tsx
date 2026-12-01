import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useEffect, useRef, useState } from 'react'
import { Button } from './ui-kit/Button'
import { Modal } from './Modal'
import { formatError } from './workspace-ui'

export function useSlackAuthorization(snapshot: Snapshot, connected: boolean, expiresAt: number | undefined, personal = false) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)
  const [clock, setClock] = useState(Date.now())
  const disconnectButton = useRef<HTMLButtonElement>(null)
  const connectButton = useRef<HTMLButtonElement>(null)
  const sectionRef = useRef<HTMLElement>(null)
  const restoreAfterDisconnect = useRef(false)
  const context = JSON.stringify([snapshot.workspace.organizationId, snapshot.account.current?.id, snapshot.account.server, personal ? snapshot.workspace.slackWorkspace?.workspace?.id : undefined, personal ? snapshot.workspace.slackWorkspace?.workspace?.connectedAt : undefined])
  const currentContext = useRef(context)
  currentContext.current = context
  useEffect(() => { setBusy(false); setError(''); setNotice(''); setConfirmDisconnect(false) }, [context])
  useEffect(() => {
    if (connected || busy || confirmDisconnect || !restoreAfterDisconnect.current) return
    restoreAfterDisconnect.current = false
    const frame = requestAnimationFrame(() => (connectButton.current ?? sectionRef.current)?.focus())
    return () => cancelAnimationFrame(frame)
  }, [connected, busy, confirmDisconnect])
  useEffect(() => {
    if (!expiresAt || expiresAt <= Date.now()) return
    const timer = window.setTimeout(() => setClock(Date.now()), expiresAt - Date.now() + 20)
    return () => window.clearTimeout(timer)
  }, [expiresAt])
  async function action(fn: () => Promise<void>) {
    if (busy) return
    const requestedContext = context
    setBusy(true); setError(''); setNotice('')
    try { await fn() } catch (reason) { if (currentContext.current === requestedContext) setError(formatError(reason)) } finally { if (currentContext.current === requestedContext) setBusy(false) }
  }
  function dismissDisconnect() {
    setConfirmDisconnect(false)
    requestAnimationFrame(() => disconnectButton.current?.focus())
  }
  return { busy, error, notice, confirmDisconnect, setConfirmDisconnect, clock, setClock, disconnectButton, connectButton, sectionRef,
    restoreAfterDisconnect, context, currentContext, action, dismissDisconnect, setNotice }
}

export function SlackWorkspaceConnection({ api, snapshot }: { api: AssistantApi; snapshot: Snapshot }) {
  const connection = snapshot.workspace.slackWorkspace
  const { busy, error, notice, confirmDisconnect, setConfirmDisconnect, clock, setClock, disconnectButton, connectButton,
    sectionRef, restoreAfterDisconnect, context, currentContext, action, dismissDisconnect, setNotice } =
    useSlackAuthorization(snapshot, !!connection?.workspace, connection?.authorization?.expiresAt)
  const expiresAt = connection?.authorization?.expiresAt
  const pending = connection?.authorization?.state === 'pending' || connection?.authorization?.state === 'exchanging'
  const expired = !!expiresAt && expiresAt <= clock
  async function beginAuthorization(refresh: boolean) {
    const requestContext = context
    const result = await api.workspaceCommand({ type: refresh ? 'slack.workspace.refresh' : 'slack.workspace.start' })
    if (currentContext.current !== requestContext) return
    if (!result.slackAuthorizationUrl) throw new Error('未收到 Slack 授权地址。')
    let authorizationUrl: URL
    try { authorizationUrl = new URL(result.slackAuthorizationUrl) } catch { throw new Error('Slack 授权地址无效。') }
    if (authorizationUrl.origin !== 'https://slack.com' || authorizationUrl.pathname !== '/oauth/v2/authorize' || authorizationUrl.username || authorizationUrl.password || authorizationUrl.hash) throw new Error('Slack 授权地址无效。')
    await api.openLink(authorizationUrl.toString())
    if (currentContext.current === requestContext) setNotice('已请求打开 Slack 授权页面。完成后可刷新状态。')
  }
  function authorizationActions(refresh: boolean) {
    return <>
      {connection?.authorization && <p role="status" data-feedback="warning">{expired ? '授权已过期，请重新连接。' : ({ pending: '等待在 Slack 完成授权。', exchanging: '正在完成授权…', denied: 'Slack 授权已取消或拒绝。', failed: '授权未完成，请重试。' } as const)[connection.authorization.state]}</p>}
      <div className="slack-workspace-actions">
        {connection?.available && (!pending || expired) && <Button ref={connectButton} type="button" variant={refresh ? 'outline' : 'primary'} disabled={busy} onClick={() => void action(() => beginAuthorization(refresh))}>
          {refresh ? '更新 Slack 授权' : connection.authorization ? '重新连接 Slack' : '连接 Slack 工作区'}
        </Button>}
        {pending && <Button type="button" variant="outline" disabled={busy} onClick={() => void action(async () => { await api.workspaceCommand({ type: 'slack.workspace.cancel' }); setNotice('已取消本次授权。') })}>取消授权</Button>}
        {connection?.authorization && api.refreshWorkspace && <Button type="button" variant="outline" disabled={busy} onClick={() => void action(async () => { await api.refreshWorkspace!(); setClock(Date.now()) })}>刷新授权状态</Button>}
      </div>
    </>
  }
  return <section ref={sectionRef} tabIndex={-1} className="slack-workspace-connection" aria-label="Slack 工作区连接">
    <div className="slack-workspace-heading"><h2>Slack 工作区</h2><span className="team-tag">{connection?.workspace ? '已连接' : '未连接'}</span></div>
    {!connection ? <p data-feedback="warning">当前团队服务不支持组织工作区连接。</p> : !connection.available && !connection.workspace ?
      <p>{snapshot.account.server ? '团队服务尚未配置 Slack 工作区授权。' : '连接团队服务后，可以设置 Slack 工作区。'}</p> : <>
      {connection.workspace ? <><p><strong>{connection.workspace.name}</strong> · {connection.workspace.id}</p>
        <small>连接于 {new Date(connection.workspace.connectedAt).toLocaleString()}</small>
        {connection.canManage ? <>{authorizationActions(true)}<Button ref={disconnectButton} type="button" variant="outline" disabled={busy} onClick={() => setConfirmDisconnect(true)}>移除工作区连接</Button></>
          : <p>仅组织管理员可管理此连接。</p>}</> : <>
        <p>组织管理员可通过 Slack 安装 CrewMesh 应用并绑定一个工作区。</p>
        {!connection.canManage ? <p>请联系组织管理员配置连接。</p> : <>
          {authorizationActions(false)}
        </>}</>}
    </>}
    {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}{notice && <FeedbackNotice message={notice} />}
    {confirmDisconnect && <Modal title="移除 Slack 工作区连接" onClose={() => { if (!busy) dismissDisconnect() }}><div className="team-form">
      <p>确定移除此组织的 CrewMesh 工作区连接？Slack 中的应用安装仍会保留。</p>
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="team-actions"><Button type="button" variant="outline" data-initial-focus disabled={busy} onClick={dismissDisconnect}>取消</Button>
        <Button type="button" variant="primary" disabled={busy} onClick={() => void action(async () => {
          await api.workspaceCommand({ type: 'slack.workspace.disconnect' })
          restoreAfterDisconnect.current = true
          setConfirmDisconnect(false); setNotice('工作区连接已移除。')
        })}>确认移除连接</Button></div>
    </div></Modal>}
  </section>
}
