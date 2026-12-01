import { FeedbackNotice } from './Feedback'
import type { AssistantApi } from '../../shared/application-api'
import { useState } from 'react'
import { KeyRound } from './ui-kit/icons'
import type { JiraConnection } from '../../shared/assistant'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { useWorkspaceAction } from './workspace-ui'
import './jira-cloud-connection.css'

type SaveConnection = NonNullable<AssistantApi['setJiraConnection']>
const tokenSettingsUrl = 'https://id.atlassian.com/manage-profile/security/api-tokens'

export function JiraCloudConnection({ api, connection, disabled }: { api: AssistantApi; connection: JiraConnection; disabled?: boolean }) {
  const [editing, setEditing] = useState(false)
  const [notice, setNotice] = useState('')
  const { run, pending, error } = useWorkspaceAction()
  const save = api.setJiraConnection
  const verify = api.verifyJiraConnection
  const savedHere = connection.source === 'saved'
  const status = connection.identity ? '已验证' : savedHere ? '已保存凭据' : connection.source === 'environment' ? '使用启动环境凭据' : '尚未绑定'
  const accountAndSite = [connection.identity?.displayName || connection.email, connection.site?.replace(/^https:\/\//, '')].filter(Boolean).join(' · ')

  function remove() {
    if (!save) return
    setNotice('')
    void run(async () => {
      const result = await save(null)
      setNotice(result.source === 'environment' ? '本机绑定已解除，当前仍使用启动环境凭据。' : '本机绑定已解除。')
    })
  }

  return <>
    <div className="team-card team-row jira-cloud-connection">
      <span className="team-row-icon"><KeyRound size={17} aria-hidden="true" /></span>
      <div className="jira-cloud-account"><strong>{status}</strong>{accountAndSite && <small>{accountAndSite}</small>}</div>
      {save && <div className="team-inline">
        {savedHere && !connection.identity && verify && <Button type="button" size="sm" variant="outline" disabled={disabled || pending}
          onClick={() => { setNotice(''); void run(async () => { await verify(); setNotice('已验证 Jira Cloud 账号。') }) }}>验证 Jira 身份</Button>}
        <Button type="button" size="sm" variant="outline" disabled={disabled || pending}
          onClick={() => { setNotice(''); setEditing(true) }}>{savedHere ? '更换凭据' : '绑定 Jira Cloud'}</Button>
        {savedHere && <Button type="button" size="sm" variant="ghost" disabled={disabled || pending} onClick={remove}>解除绑定</Button>}
      </div>}
    </div>
    {notice && <FeedbackNotice message={notice} />}
    {error && <p role="alert" className="team-error" data-feedback="error">{error}</p>}
    {editing && save && <JiraCredentialDialog api={api} close={() => setEditing(false)} connection={connection} save={save}
      saved={() => { setEditing(false); setNotice('Jira Cloud 凭据已验证并保存。') }} />}
  </>
}

function JiraCredentialDialog({ api, connection, save, close, saved }: {
  api: AssistantApi; connection: JiraConnection; save: SaveConnection; close: () => void; saved: () => void
}) {
  const [site, setSite] = useState(connection.site ?? '')
  const [email, setEmail] = useState(connection.email ?? '')
  const [token, setToken] = useState('')
  const { run, pending, error } = useWorkspaceAction()
  const canSubmit = !!site.trim() && !!email.trim() && !!token.trim() && !pending

  return <Modal title="绑定 Jira Cloud" className="project-modal" onClose={() => { if (!pending) close() }}>
    <form className="team-form" onSubmit={event => {
      event.preventDefault()
      if (canSubmit) void run(async () => { await save({ site, email, token }); saved() })
    }}>
      <label>Jira Cloud 域名<Input data-initial-focus name="jira-site" autoComplete="off" placeholder="my-team.atlassian.net"
        maxLength={253} value={site} required disabled={pending} onChange={event => setSite(event.target.value)} /></label>
      <label>Jira 邮箱地址<Input type="email" name="jira-account" autoComplete="off" placeholder="name@example.com"
        maxLength={254} value={email} required disabled={pending} onChange={event => setEmail(event.target.value)} /></label>
      <label>Jira API 令牌<Input type="password" name="jira-api-token" autoComplete="off" spellCheck={false}
        maxLength={4096} value={token} required disabled={pending} onChange={event => setToken(event.target.value)} /></label>
      <div className="team-inline"><Button type="button" variant="ghost" mode="link" size="sm" disabled={pending}
        onClick={() => void run(() => api.openLink(tokenSettingsUrl))}>打开 Atlassian 令牌设置</Button></div>
      <p className="team-muted">本机加密保存令牌，仅供当前账号在当前组织导入 Jira Cloud。此连接使用站点通用 API 令牌。</p>
      {error && <p role="alert" className="team-error" data-feedback="error">{error}</p>}
      <div className="team-actions"><Button type="button" size="sm" variant="outline" disabled={pending} onClick={close}>取消</Button>
        <Button type="submit" size="sm" variant="primary" disabled={!canSubmit}>{pending ? '正在验证…' : '验证并绑定'}</Button></div>
    </form>
  </Modal>
}
