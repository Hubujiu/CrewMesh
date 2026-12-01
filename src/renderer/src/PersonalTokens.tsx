import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { KeyRound, Plus } from './ui-kit/icons'
import { Select } from './ui-kit/Select'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Modal } from './Modal'
import { useState } from 'react'
import { useWorkspaceAction } from './workspace-ui'
import { useUiLanguage } from './ui-language'
import './personal-tokens.css'

export function PersonalTokens({ api, snapshot }: { api: AssistantApi; snapshot: Snapshot }) {
  const { t, language } = useUiLanguage()
  const [name, setName] = useState('')
  const [days, setDays] = useState(30)
  const [token, setToken] = useState('')
  const [creating, setCreating] = useState(false)
  const [copied, setCopied] = useState(false)
  const [spaceId, setSpaceId] = useState('')
  const [permission, setPermission] = useState<'read' | 'write'>('read')
  const [writeSpaceId, setWriteSpaceId] = useState('')
  const [revoke, setRevoke] = useState<{ id: string; name: string }>()
  const { pending, error, run } = useWorkspaceAction()
  const spaces = snapshot.workspace.spaces.filter(space => !space.archived && !!space.role)
  const selectedSpace = spaces.find(space => space.id === spaceId) ?? spaces[0]
  const writableSpaces = spaces.filter(space => space.role !== 'guest')
  const selectedWriteSpace = writableSpaces.find(space => space.id === writeSpaceId) ?? writableSpaces[0]
  const supportsCliTasks = snapshot.workspace.supportsCliTasks === true
  const psQuote = (value: string) => `'${value.replace(/'/g, "''")}'`
  const cliBase = snapshot.account.server && selectedSpace && snapshot.workspace.organizationId
    ? `--server ${psQuote(snapshot.account.server)} --organization ${psQuote(snapshot.workspace.organizationId)} --space ${psQuote(selectedSpace.id)}`
    : undefined
  const listCommand = cliBase ? `& '.\\CrewMeshCli.cmd' task list ${cliBase} --output json` : undefined
  const createCommand = cliBase ? `& '.\\CrewMeshCli.cmd' task create ${cliBase} --title '示例任务' --output json` : undefined
  const endpoint = snapshot.account.server && selectedSpace && snapshot.workspace.organizationId
    ? `${snapshot.account.server.replace(/\/$/, '')}/api/tasks?${new URLSearchParams({ organizationId: snapshot.workspace.organizationId, spaceId: selectedSpace.id })}`
    : undefined
  const tokens = snapshot.workspace.personalTokens ?? []
  return <section className="team-card team-form personal-tokens" aria-labelledby="personal-tokens-title">
    <header className="personal-tokens-header">
      <div><h1 id="personal-tokens-title">{t('个人访问令牌', 'Personal access tokens')}</h1>
        <p className="team-muted">{t('访问当前有权限的空间任务，有效期最长 90 天。令牌仅在创建时显示；请妥善保存。', 'Access tasks in spaces you can currently use, for up to 90 days. Tokens are shown only once; store them securely.')}</p></div>
      {!creating && !token && <Button type="button" className="team-primary" onClick={() => setCreating(true)}><Plus size={16} /> {t('创建令牌', 'Create token')}</Button>}
    </header>
    {endpoint && <div className="team-form personal-tokens-endpoint">
      <label>{t('任务 API 空间', 'Task API space')}<Select value={selectedSpace?.id} onChange={event => setSpaceId(event.target.value)}>
        {spaces.map(space => <option value={space.id} key={space.id}>{space.name}</option>)}
      </Select></label>
      <label>{t('任务 API 请求地址', 'Task API URL')}<Input readOnly value={endpoint} onFocus={event => event.currentTarget.select()} /></label>
      <Button type="button" className="secondary-button" disabled={pending} onClick={() => void run(async () => { await api.copyText(endpoint) })}>{t('复制请求地址', 'Copy URL')}</Button>
    </div>}
    {cliBase && <div className="personal-tokens-cli">
      <div><strong>{t('命令行访问', 'Command-line access')}</strong><p className="team-muted">{t('在 CLI 所在目录的 PowerShell 中运行。先将令牌安全地设置为当前进程的 CREWMESH_TOKEN 环境变量；命令中无需包含令牌。示例使用上方选择的空间。', 'Run in PowerShell from the CLI directory. Set CREWMESH_TOKEN securely in the current process; the command does not contain the token. Examples use the selected space.')}</p></div>
      <div className="personal-tokens-command"><code>{listCommand}</code><Button type="button" className="secondary-button" onClick={() => void run(async () => { await api.copyText(listCommand!) })}>{t('复制查看命令', 'Copy list command')}</Button></div>
      {supportsCliTasks && <div className="personal-tokens-command"><code>{createCommand}</code><Button type="button" className="secondary-button" onClick={() => void run(async () => { await api.copyText(createCommand!) })}>{t('复制创建命令', 'Copy create command')}</Button></div>}
      <p className="team-muted">{t('创建任务需要选择对应空间的创建权限。更多用法：', 'Creating tasks requires permission in the selected space. More usage: ')}<code>&amp; '.\CrewMeshCli.cmd' --help</code></p>
    </div>}
    {!snapshot.account.server && <p className="team-muted">{t('独立运行时保留令牌管理。连接团队服务后可访问任务 HTTP API。', 'Tokens can be managed locally. Connect a team service to use the task HTTP API.')}</p>}
    {token && <div className="team-form personal-tokens-secret" role="status" data-feedback="warning"><strong>{t('请立即保存令牌，关闭后无法再次查看。', 'Save this token now. It cannot be shown again after closing.')}</strong><Input aria-label={t('新令牌', 'New token')} readOnly value={token} onFocus={event => event.currentTarget.select()} />
      <div className="personal-tokens-actions"><Button type="button" className="secondary-button" onClick={() => void run(async () => { await api.copyText(token); setCopied(true) })}>{copied ? t('已复制', 'Copied') : t('复制令牌', 'Copy token')}</Button>
      <Button type="button" className="secondary-button" onClick={() => { setToken(''); setCopied(false) }}>{t('关闭令牌', 'Close token')}</Button></div></div>}
    {creating && <form className="team-form personal-tokens-create" onSubmit={event => { event.preventDefault(); void run(async () => {
      const result = await api.workspaceCommand({ type: 'personalToken.create', name, days, ...(supportsCliTasks && permission === 'write' && selectedWriteSpace ? { writeSpaceId: selectedWriteSpace.id } : {}) })
      setToken(result.personalToken ?? ''); setName(''); setCopied(false); setCreating(false)
    }) }}>
      <label>{t('令牌名称', 'Token name')}<Input autoFocus required maxLength={64} value={name} onChange={event => setName(event.target.value)} /></label>
      <label>{t('有效天数', 'Validity in days')}<Input type="number" min={1} max={90} required value={days} onChange={event => setDays(Number(event.target.value))} /></label>
      {supportsCliTasks && <><label>{t('权限', 'Permission')}<Select value={permission} onChange={event => setPermission(event.target.value as 'read' | 'write')}>
        <option value="read">{t('仅查看', 'Read only')}</option><option value="write" disabled={!writableSpaces.length}>{t('查看和创建任务', 'Read and create tasks')}</option>
      </Select></label>
      {permission === 'write' && <><label>{t('可创建任务的空间', 'Space for task creation')}<Select value={selectedWriteSpace?.id ?? ''} onChange={event => setWriteSpaceId(event.target.value)}>
        {writableSpaces.map(space => <option key={space.id} value={space.id}>{space.name}</option>)}
      </Select></label><p className="team-muted">{t('创建权限仅适用于所选空间；查看权限仍受当前成员权限限制。', 'Create permission applies only to the selected space; read access remains subject to membership.')}</p></>}
      {!writableSpaces.length && <p className="team-muted">{t('当前没有可创建任务的活跃空间。', 'No active space permits task creation.')}</p>}</>}
      {!supportsCliTasks && <p className="team-muted">{t('当前服务仅支持创建只读令牌。', 'This service only supports read-only tokens.')}</p>}
      <div className="personal-tokens-actions"><Button className="team-primary" disabled={pending || (supportsCliTasks && permission === 'write' && !selectedWriteSpace)}>{t('创建令牌', 'Create token')}</Button><Button type="button" className="secondary-button" disabled={pending} onClick={() => setCreating(false)}>{t('取消', 'Cancel')}</Button></div>
    </form>}
    {tokens.length ? <div className="personal-tokens-list">{tokens.map(item => <div className="team-row" key={item.id}>
      <div><strong>{item.name}</strong><small>{new Date(item.expiresAt).toLocaleDateString(language)} {t('到期', 'expires')} · {item.writeScope ? t(`查看和创建任务 · ${snapshot.workspace.spaces.find(space => space.id === item.writeScope?.spaceId && snapshot.workspace.organizationId === item.writeScope?.organizationId)?.name ?? item.writeScope.spaceId}`, `Read and create tasks · ${snapshot.workspace.spaces.find(space => space.id === item.writeScope?.spaceId && snapshot.workspace.organizationId === item.writeScope?.organizationId)?.name ?? item.writeScope.spaceId}`) : t('仅查看', 'Read only')}</small></div>
      <Button type="button" className="secondary-button team-danger" aria-label={t(`撤销令牌 ${item.name}`, `Revoke token ${item.name}`)} disabled={pending} onClick={() => setRevoke(item)}>{t('撤销', 'Revoke')}</Button>
    </div>)}</div> : !creating && !token && <div className="personal-tokens-empty"><KeyRound size={28} aria-hidden="true" /><span>{t('暂无令牌', 'No tokens')}</span><Button type="button" className="secondary-button" onClick={() => setCreating(true)}><Plus size={16} /> {t('创建令牌', 'Create token')}</Button></div>}
    {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
    {revoke && <RevokeTokenDialog api={api} token={revoke} close={() => setRevoke(undefined)} />}
  </section>
}

function RevokeTokenDialog({ api, token, close }: { api: AssistantApi; token: { id: string; name: string }; close: () => void }) {
  const { t } = useUiLanguage()
  const { pending, error, run } = useWorkspaceAction()
  return <Modal title={t('撤销个人访问令牌', 'Revoke personal access token')} onClose={() => { if (!pending) close() }}>
    <div className="team-form">
      <p>{t(`撤销“${token.name}”后，使用此令牌的客户端将无法继续访问。此操作无法撤销。`, `Revoking ${token.name} prevents clients from using it. This cannot be undone.`)}</p>
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="personal-tokens-actions">
        <Button type="button" className="secondary-button" data-initial-focus disabled={pending} onClick={close}>{t('取消', 'Cancel')}</Button>
        <Button type="button" className="secondary-button team-danger" disabled={pending} onClick={() => void run(async () => { await api.workspaceCommand({ type: 'personalToken.revoke', id: token.id }); close() })}>{t('确认撤销', 'Confirm revoke')}</Button>
      </div>
    </div>
  </Modal>
}
