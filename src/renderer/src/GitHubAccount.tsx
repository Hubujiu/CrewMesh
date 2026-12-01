import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { formatError } from './workspace-ui'
import { useEffect, useState } from 'react'
import type { GitHubConnection } from '../../shared/assistant'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import './ecosystem.css'

export function GitHubAccount({ api, snapshot }: { api: AssistantApi; snapshot: Snapshot }) {
  return <GitHubAccountForm key={snapshot.account.current?.id} api={api} connection={snapshot.githubConnection} />
}

function GitHubAccountForm({ api, connection }: { api: AssistantApi; connection?: GitHubConnection }) {
  const [savedConnection, setSavedConnection] = useState(connection)
  const [token, setToken] = useState('')
  const [pending, setPending] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => { setSavedConnection(connection) }, [connection?.source, connection?.login, connection?.revision])

  const source = savedConnection?.source ?? 'none'
  const login = savedConnection?.login
  const status = { saved: '已连接', environment: '使用环境凭据', none: '未连接' }[source]

  function clearFeedback() {
    setError('')
    setNotice('')
  }

  async function save(value: string | null) {
    setPending(true)
    clearFeedback()
    try {
      setSavedConnection(await api.setGitHubConnection(value))
      setConfirmRemove(false)
      setNotice(value === null ? '已移除保存的 GitHub 凭据。' : 'GitHub 账号已连接。')
    } catch (error) {
      setError(formatError(error))
    } finally {
      setToken('')
      setPending(false)
    }
  }

  return <section className="connector-setup" aria-label="本机 GitHub 凭据">
    <div className="ecosystem-section-header">
      <h2>本机 GitHub 凭据</h2>
      <span className="ecosystem-tag">{status}{login ? ` · ${login}` : ''}</span>
    </div>
    <p>使用具有仓库读取权限的令牌，选择和克隆 GitHub 仓库，或导入 Issue。此凭据与团队个人授权分开管理。</p>
    <label className="agent-field">
      GitHub 令牌
      <Input type="password" autoComplete="off" value={token} placeholder="输入 GitHub 令牌" disabled={pending}
        onChange={event => { setToken(event.target.value); clearFeedback() }} />
    </label>
    <div className="team-inline">
      <Button type="button" className="agent-primary" disabled={pending || !token.trim()} onClick={() => void save(token.trim())}>
        {source === 'saved' ? '更新连接' : '连接账号'}
      </Button>
      {source === 'saved' && <Button type="button" className="secondary-button" disabled={pending} onClick={() => {
        setToken('')
        clearFeedback()
        setConfirmRemove(true)
      }}>移除连接</Button>}
    </div>
    {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
    {notice && <FeedbackNotice message={notice} />}
    {confirmRemove && <Modal title="移除 GitHub 连接" onClose={() => { if (!pending) setConfirmRemove(false) }}>
      <p>移除本机保存的 GitHub 令牌？如果配置了环境凭据，仍可使用该凭据。</p>
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="team-inline">
        <Button type="button" className="secondary-button" disabled={pending} onClick={() => setConfirmRemove(false)}>取消</Button>
        <Button type="button" className="agent-primary" disabled={pending} onClick={() => void save(null)}>确认移除</Button>
      </div>
    </Modal>}
  </section>
}
