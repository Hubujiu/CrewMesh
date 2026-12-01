import { FeedbackNotice } from './Feedback'
import type { AssistantApi } from '../../shared/application-api'
import { useState } from 'react'
import type { LinearConnection as Connection } from '../../shared/assistant'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { useWorkspaceAction } from './workspace-ui'

export function LinearConnection({ api, connection }: { api: AssistantApi; connection: Connection }) {
  const [editing, setEditing] = useState(false)
  const [token, setToken] = useState('')
  const [notice, setNotice] = useState('')
  const { run, pending, error } = useWorkspaceAction()
  const save = api.setLinearConnection
  const status = connection.source === 'saved' ? '已绑定到本机账号' : connection.source === 'environment' ? '使用启动环境密钥' : '尚未绑定'
  return <>
    <div className="team-card team-row"><div><strong>{status}</strong><small>用于当前账号的 Linear 一次性导入。</small></div>
      {save && <div className="team-inline"><Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => { setNotice(''); setToken(''); setEditing(true) }}>{connection.source === 'saved' ? '更换密钥' : '绑定 Linear'}</Button>
        {connection.source === 'saved' && <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => void run(async () => { const result = await save(null); setNotice(result.source === 'environment' ? '已解除本机绑定，仍使用启动环境密钥。' : '已解除本机绑定。') })}>解除绑定</Button>}</div>}
    </div>
    {notice && <FeedbackNotice message={notice} />}
    {error && <p role="alert" className="team-error" data-feedback="error">{error}</p>}
    {editing && save && <Modal title="绑定 Linear" className="project-modal" onClose={() => { if (!pending) setEditing(false) }}>
      <form className="team-form" onSubmit={event => { event.preventDefault(); if (token.trim() && !pending) void run(async () => { await save(token); setToken(''); setEditing(false); setNotice('Linear 密钥已验证并加密保存。') }) }}>
        <label>Linear 个人 API 密钥<Input data-initial-focus type="password" autoComplete="off" spellCheck={false} maxLength={4096} value={token} onChange={event => setToken(event.target.value)} disabled={pending} required /></label>
        <p className="team-muted">验证后在本机加密保存，仅供当前账号使用。解除绑定不会撤销 Linear 网站上的密钥。</p>
        {error && <p role="alert" className="team-error" data-feedback="error">{error}</p>}
        <div className="team-actions"><Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => setEditing(false)}>取消</Button><Button type="submit" variant="primary" size="sm" disabled={pending || !token.trim()}>{pending ? '正在验证…' : '验证并绑定'}</Button></div>
      </form>
    </Modal>}
  </>
}
