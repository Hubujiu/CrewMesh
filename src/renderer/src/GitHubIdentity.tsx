import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { formatError } from './workspace-ui'
import { useEffect, useState } from 'react'
import { Clipboard } from './ui-kit/icons'
import { Button } from './ui-kit/Button'
import { Modal } from './Modal'
import './GitHubTaskSettings.css'

type Authorization = { userCode: string; verificationUrl: string; expiresAt: number; pollAfter: number }

export function GitHubIdentity({ api, snapshot, personalPage = false }: { api: AssistantApi; snapshot: Snapshot; personalPage?: boolean }) {
  const identity = snapshot.workspace.githubIdentity
  const Heading = personalPage ? 'h2' : 'h3'
  const [authorization, setAuthorization] = useState<Authorization>()
  const [dialog, setDialog] = useState(false)
  const [state, setState] = useState<'pending' | 'connected' | 'expired' | 'denied'>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [retry, setRetry] = useState(0)
  const [pollAfter, setPollAfter] = useState(0)

  useEffect(() => {
    if (!authorization || state !== 'pending' || error) return
    let cancelled = false
    const delay = Math.max(0, Math.min(pollAfter - Date.now(), authorization.expiresAt - Date.now()))
    const timer = window.setTimeout(async () => {
      if (Date.now() >= authorization.expiresAt) { setState('expired'); return }
      try {
        const result = await api.workspaceCommand({ type: 'githubIdentity.poll' })
        if (cancelled) return
        const status = result.githubAuthorizationStatus
        if (!status) throw new Error('未收到授权状态，请重试。')
        setState(status.state)
        if (status.state === 'pending') { setPollAfter(status.pollAfter ?? Date.now() + 5000); setRetry(value => value + 1) }
        else setAuthorization(undefined)
      } catch (reason) { if (!cancelled) setError(formatError(reason)) }
    }, delay)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [api, authorization, state, error, retry, pollAfter])

  useEffect(() => {
    if (!authorization || state !== 'pending') return
    const timer = window.setTimeout(() => { setAuthorization(undefined); setState('expired'); setError('') }, Math.max(0, authorization.expiresAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [authorization, state])

  async function start() {
    setDialog(true)
    setState(undefined)
    setAuthorization(undefined)
    setPending(true); setError(''); setNotice('')
    try {
      const result = await api.workspaceCommand({ type: 'githubIdentity.start' })
      if (!result.githubAuthorization) throw new Error('未收到授权信息，请重试。')
      setAuthorization(result.githubAuthorization); setPollAfter(result.githubAuthorization.pollAfter); setState('pending')
    } catch (reason) { setError(formatError(reason)) } finally { setPending(false) }
  }
  async function command(type: 'githubIdentity.cancel' | 'githubIdentity.disconnect') {
    setPending(true); setError(''); setNotice('')
    try {
      await api.workspaceCommand({ type })
      setAuthorization(undefined); setState(undefined)
      setDialog(false)
      setNotice(type === 'githubIdentity.disconnect' ? '已断开个人 GitHub 授权。' : '已取消授权。')
    } catch (reason) { setError(formatError(reason)) } finally { setPending(false) }
  }
  async function openAuthorization() {
    if (!authorization) return
    try {
      const url = new URL(authorization.verificationUrl)
      if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.username || url.password || url.port) throw new Error('授权地址不是安全的 GitHub 地址。')
      await api.openLink(url.toString())
    } catch (reason) { setError(formatError(reason)) }
  }
  const connected = !!identity?.login
  const activeAuthorization = state === 'pending' && authorization
  function closeAuthorization() {
    if (pending) return
    if (activeAuthorization) void command('githubIdentity.cancel')
    else { setError(''); setDialog(false) }
  }
  return <section className="github-task-card github-task-form" aria-label="团队个人 GitHub 授权">
    <div className="github-task-card-head"><div><Heading>{personalPage ? 'GitHub' : '个人 GitHub 授权'}</Heading><p>{personalPage ? '将 GitHub 身份关联到当前组织，用于 Issue 指派和评论归属。' : '连接后，可使用个人身份创建 Issue、双向匹配任务负责人与 GitHub 指派人，并按同步规则以评论作者的身份发布评论。公开仓库仍需单独开启公开同步。'}</p></div><span className="ecosystem-tag">{connected ? `已连接 · ${identity.login}` : '未连接'}</span></div>
    {!identity?.available && !connected && <p data-feedback="warning">当前团队或账号不支持个人 GitHub 授权。</p>}
    {(identity?.available || connected) && <div className="github-task-actions">
      <Button type="button" className={connected ? 'secondary-button' : 'agent-primary'} disabled={pending || dialog || !identity?.available}
        data-layout-hidden={!identity?.available || undefined} onClick={() => void start()}>{connected ? '重新授权' : '连接 GitHub 账号'}</Button>
      <Button type="button" className="secondary-button" disabled={pending || dialog || !connected}
        data-layout-hidden={!connected || undefined} onClick={() => void command('githubIdentity.disconnect')}>撤销连接</Button>
    </div>}
    <p className={error ? 'team-error github-identity-feedback' : 'ecosystem-success github-identity-feedback'} data-layout-hidden={dialog || !error && !notice || undefined} role={error && !dialog ? 'alert' : 'status'} data-feedback={error && !dialog ? 'error' : 'info'}>
      {!dialog && (error || notice)}
    </p>
    {dialog && <Modal title="GitHub 授权" onClose={closeAuthorization} className="github-identity-dialog">
      <p className="github-identity-instruction" role="status" data-feedback="warning">
        {activeAuthorization ? `在 GitHub 输入一次性代码，完成账号授权。代码有效期至 ${new Date(activeAuthorization.expiresAt).toLocaleTimeString()}。`
          : state === 'expired' ? '授权代码已过期，请重新连接。'
          : state === 'denied' ? 'GitHub 授权已被拒绝，请重新连接。'
          : state === 'connected' ? '已完成 GitHub 授权。' : pending ? '正在读取授权代码…' : '授权代码暂不可用。'}
      </p>
      <div className="github-identity-code"><code>{activeAuthorization ? activeAuthorization.userCode : pending ? <LoadingSkeleton variant="inline" label="正在读取授权代码…" /> : '—'}</code>
        <Button type="button" className="secondary-button" disabled={!activeAuthorization || pending} onClick={() => {
          if (activeAuthorization) void api.copyText(activeAuthorization.userCode).then(() => setNotice('代码已复制。')).catch(reason => setError(formatError(reason)))
        }}><Clipboard size={15} />复制代码</Button>
      </div>
      <p className={error ? 'team-error github-identity-feedback' : 'github-identity-feedback'} role={error ? 'alert' : 'status'} data-feedback={error ? 'error' : 'info'}>
        {error || notice || (activeAuthorization ? '等待 GitHub 授权…' : '')}
      </p>
      <div className="github-task-actions">
        <Button type="button" className="agent-primary" disabled={!activeAuthorization || pending} onClick={() => void openAuthorization()}>打开 GitHub 授权页面 ↗</Button>
        <Button type="button" className="secondary-button" disabled={pending || (!error && state !== 'expired' && state !== 'denied')} onClick={() => {
          if (activeAuthorization) { setError(''); setRetry(value => value + 1) }
          else void start()
        }}>重试授权</Button>
        <Button type="button" className="secondary-button" disabled={pending} onClick={closeAuthorization}>{activeAuthorization ? '取消授权' : '关闭'}</Button>
      </div>
    </Modal>}
  </section>
}
