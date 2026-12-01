import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useEffect, useState } from 'react'
import { Badge } from './ui-kit/Badge'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Modal } from './Modal'
import { useSlackAuthorization } from './SlackWorkspaceConnection'
import { useWorkspaceAction } from './workspace-ui'

export function SlackIdentityConnection({ api, snapshot }: { api: AssistantApi; snapshot: Snapshot }) {
  const connection = snapshot.workspace.slackIdentity
  const { busy, error, notice, confirmDisconnect, setConfirmDisconnect, clock, setClock, disconnectButton, connectButton,
    sectionRef, restoreAfterDisconnect, context, currentContext, action, dismissDisconnect, setNotice } =
    useSlackAuthorization(snapshot, !!connection?.identity, connection?.authorization?.expiresAt, true)
  const expiresAt = connection?.authorization?.expiresAt
  const [signInConsent, setSignInConsent] = useState<'enable' | 'disable'>()
  useEffect(() => { setSignInConsent(undefined) }, [context])
  const pending = connection?.authorization?.state === 'pending' || connection?.authorization?.state === 'exchanging'
  const expired = !!expiresAt && expiresAt <= clock
  return <section ref={sectionRef} tabIndex={-1} className="slack-identity-connection" aria-label="我的 Slack 账号连接">
    <div className="slack-workspace-heading"><h2>我的 Slack 账号</h2><span className="team-tag">{connection?.identity ? '已连接' : '未连接'}</span></div>
    {!connection ? <p data-feedback="warning">当前团队服务不支持 Slack 账号连接。</p> : !connection.identity && !connection.workspaceId ? <p data-feedback="warning">请先连接组织 Slack 工作区。</p> : !connection.identity && !connection.available ?
      <p>{snapshot.account.server ? '团队服务尚未配置 Slack 账号授权。' : '连接团队服务后，可以连接你的 Slack 账号。'}</p> : <>
      {connection.identity ? <><p className="slack-identity-profile"><strong>{connection.identity.name || connection.identity.id}</strong>{connection.identity.name ? ` · ${connection.identity.id}` : ''}</p>
        <small>连接于 {new Date(connection.identity.connectedAt).toLocaleString()}</small>
        {connection.canManage ? <Button ref={disconnectButton} type="button" variant="outline" disabled={busy} onClick={() => setConfirmDisconnect(true)}>移除我的 Slack 账号</Button>
          : <p data-feedback="warning">当前账号无法管理此连接。</p>}
        {connection.signIn && <div className="slack-signin-preference">
          <div><strong>Slack 登录</strong> <Badge>{connection.signIn.enabled ? '已启用' : '未启用'}</Badge></div>
          <Button type="button" size="sm" variant="outline" disabled={busy}
            onClick={() => setSignInConsent(connection.signIn!.enabled ? 'disable' : 'enable')}>{connection.signIn.enabled ? '关闭 Slack 登录' : '启用 Slack 登录'}</Button>
        </div>}
      </> : <>
        <p>连接你在该工作区的 Slack 身份。此连接仅属于当前账号。</p>
        {!connection.canManage ? <p data-feedback="warning">当前账号无法连接 Slack 身份。</p> : <>
          {connection.authorization && <p role="status" data-feedback="warning">{expired ? '授权已过期，请重新连接。' : ({ pending: '等待在 Slack 完成授权。', exchanging: '正在完成授权…', denied: 'Slack 授权已取消或拒绝。', failed: '授权未完成，请重试。' } as const)[connection.authorization.state]}</p>}
          <div className="slack-workspace-actions">
            {(!pending || expired) && <Button ref={connectButton} type="button" variant="primary" disabled={busy} onClick={() => void action(async () => {
              const requestContext = context
              const result = await api.workspaceCommand({ type: 'slack.identity.start' })
              if (currentContext.current !== requestContext) return
              if (!result.slackAuthorizationUrl) throw new Error('未收到 Slack 授权地址。')
              let authorizationUrl: URL
              try { authorizationUrl = new URL(result.slackAuthorizationUrl) } catch { throw new Error('Slack 授权地址无效。') }
              if (authorizationUrl.origin !== 'https://slack.com' || authorizationUrl.pathname !== '/openid/connect/authorize' || authorizationUrl.username || authorizationUrl.password || authorizationUrl.hash) throw new Error('Slack 授权地址无效。')
              await api.openLink(authorizationUrl.toString())
              if (currentContext.current !== requestContext) return
              setNotice('已请求打开 Slack 授权页面。完成后可刷新状态。')
            })}>{connection.authorization ? '重新连接我的 Slack 账号' : '连接我的 Slack 账号'}</Button>}
            {pending && <Button type="button" variant="outline" disabled={busy} onClick={() => void action(async () => { await api.workspaceCommand({ type: 'slack.identity.cancel' }); setNotice('已取消本次授权。') })}>取消授权</Button>}
            {connection.authorization && api.refreshWorkspace && <Button type="button" variant="outline" disabled={busy} onClick={() => void action(async () => { await api.refreshWorkspace!(); setClock(Date.now()) })}>刷新授权状态</Button>}
          </div>
        </>}</>}
    </>}
    {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}{notice && <FeedbackNotice message={notice} />}
    {signInConsent && connection?.signIn && <SlackSignInConsent key={context} api={api} enable={signInConsent === 'enable'} close={() => setSignInConsent(undefined)} />}
    {confirmDisconnect && <Modal title="移除我的 Slack 账号连接" onClose={() => { if (!busy) dismissDisconnect() }}><div className="team-form">
      <p>确定移除当前账号的 Slack 身份连接？组织的工作区连接和 Slack 中的应用安装会保留。</p>
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="team-actions"><Button type="button" variant="outline" data-initial-focus disabled={busy} onClick={dismissDisconnect}>取消</Button>
        <Button type="button" variant="primary" disabled={busy} onClick={() => void action(async () => {
          await api.workspaceCommand({ type: 'slack.identity.disconnect' })
          restoreAfterDisconnect.current = true
          setConfirmDisconnect(false); setNotice('Slack 账号连接已移除。')
        })}>确认移除连接</Button></div>
    </div></Modal>}
  </section>
}

function SlackSignInConsent({ api, enable, close }: { api: AssistantApi; enable: boolean; close: () => void }) {
  const [password, setPassword] = useState('')
  const { pending, error, run } = useWorkspaceAction()
  const title = enable ? '启用 Slack 登录' : '关闭 Slack 登录'
  return <Modal title={title} onClose={() => { if (!pending) close() }}>
    <form className="team-form" onSubmit={event => {
      event.preventDefault()
      void run(async () => {
        await api.workspaceCommand(enable ? { type: 'slack.identity.signin', enabled: true, password } : { type: 'slack.identity.signin', enabled: false })
        close()
      })
    }}>
      <p>{enable ? '验证 CrewMesh 密码后，即可在登录页使用此 Slack 账号。' : '使用此 Slack 账号登录的 CrewMesh 会话将退出。'}</p>
      {enable && <label>CrewMesh 密码<Input data-initial-focus type="password" autoComplete="current-password" value={password} required
        minLength={8} maxLength={256} disabled={pending} onChange={event => setPassword(event.target.value)} /></label>}
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="team-actions">
        <Button type="button" size="sm" variant="outline" data-initial-focus={enable ? undefined : true} disabled={pending} onClick={close}>取消</Button>
        <Button type="submit" size="sm" variant="primary" disabled={pending || enable && password.length < 8}>{title}</Button>
      </div>
    </form>
  </Modal>
}
