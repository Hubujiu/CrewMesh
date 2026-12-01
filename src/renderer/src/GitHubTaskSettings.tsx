import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { formatError } from './workspace-ui'
import { useState } from 'react'
import { ArrowLeft, Clipboard, GitFork } from './ui-kit/icons'
import { branchFormats } from '../../shared/git-branch'
import type { GitBranchFormat } from '../../shared/git-branch'
import { githubTaskWebhookPath } from '../../shared/github-tasks'
import { GitHubAccount } from './GitHubAccount'
import { GitHubIdentity } from './GitHubIdentity'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Input } from './ui-kit/Input'
import { Select } from './ui-kit/Select'
import { Switch } from './ui-kit/Switch'
import './GitHubTaskSettings.css'

export function GitHubTaskSettings({ api, snapshot, back, openConnector }: { api: AssistantApi; snapshot: Snapshot; back: () => void; openConnector: () => void }) {
  const saved = snapshot.workspace.githubTasks
  const organization = snapshot.workspace.organizations.find(item => item.id === snapshot.workspace.organizationId)
  const writable = organization?.role === 'owner' || organization?.role === 'admin'
  const taskIntegrationAvailable = !!snapshot.workspace.supportsGitHubTaskIntegration
  const branchAvailable = taskIntegrationAvailable || !snapshot.account.server
  const backlinkUnavailable = !saved?.app?.configured
    ? '请先由服务管理员配置并安装 GitHub App，授予目标仓库所需的评论权限。'
    : !saved.app.verifiedRepositories.length
      ? '请先验证至少一个目标仓库的 GitHub App 安装及访问权限，并确认 App 已获评论权限。'
      : '请由服务管理员配置可公开访问的 HTTPS 团队地址，并确认 GitHub App 已获目标仓库的评论权限。'
  const [org, setOrg] = useState(saved?.organization ?? '')
  const [repos, setRepos] = useState(saved?.repositories.join(', ') ?? '')
  const [spaceIds, setSpaceIds] = useState<string[]>(saved?.spaceIds ?? [])
  const [pullRequests, setPullRequests] = useState(saved?.linkPullRequests ?? true)
  const [commits, setCommits] = useState(saved?.linkCommits ?? false)
  const [format, setFormat] = useState<GitBranchFormat>(saved?.branchFormat ?? branchFormats[0])
  const [secret, setSecret] = useState<string>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [verifyRepository, setVerifyRepository] = useState(saved?.repositories[0] ?? '')
  const [ruleEditor, setRuleEditor] = useState<{ id?: string; repository: string; spaceId: string; enabled: boolean; exportTasks: boolean; exportComments?: boolean; includePublic: boolean; importHistory: boolean }>()
  const [confirmation, setConfirmation] = useState<'rotate' | 'disconnect'>()
  const endpoint = saved?.webhookId && snapshot.account.server ? `${snapshot.account.server.replace(/\/$/, '')}${githubTaskWebhookPath}${saved.webhookId}` : ''
  const spaces = snapshot.workspace.spaces.filter(space => !space.archived && space.role === 'admin')
  async function run(action: () => Promise<void>, success: string) {
    setPending(true); setError(''); setNotice('')
    try { await action(); setNotice(success) } catch (reason) { setError(formatError(reason)) } finally { setPending(false) }
  }
  function configure() {
    const repositories = repos.split(/[\n,]/).map(value => value.trim()).filter(Boolean)
    void run(async () => { await api.workspaceCommand({ type: 'githubTasks.configure', organization: org.trim(), repositories, spaceIds, linkPullRequests: pullRequests, linkCommits: commits, branchFormat: format }) }, '设置已保存。')
  }
  return <div className="github-task-page">
    <Button type="button" className="github-task-back" onClick={back}><ArrowLeft size={15} />外部应用集成</Button>
    <div className="github-task-content">
      {(error || notice) && <div className="github-task-feedback">{error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}{notice && <FeedbackNotice message={notice} />}</div>}
      <header className="github-task-heading"><span className="github-task-icon"><GitFork size={25} /></span><div><h1>GitHub</h1><p>将 Pull Request 和提交关联到任务，跟踪开发进展。</p></div></header>
      <h2 className="github-task-section-title">连接</h2>
      {!writable && <p className="github-task-note">只有组织所有者或管理员可以管理 GitHub 任务集成。</p>}
      {writable && taskIntegrationAvailable && <section className="github-task-card github-task-form">
        <h3>绑定 GitHub 组织与仓库</h3>
        <p>手动指定允许接收事件的组织和仓库，签名验证通过的事件才会被处理。仓库填写 owner/repo，多个用逗号分隔。</p>
        <label>GitHub 组织<Input aria-label="GitHub 组织" value={org} disabled={pending} placeholder="例如 crewmesh" onChange={event => { setSecret(undefined); setOrg(event.target.value) }} /></label>
        <label>仓库<Input aria-label="GitHub 仓库" value={repos} disabled={pending} placeholder="例如 crewmesh/app, crewmesh/docs" onChange={event => { setSecret(undefined); setRepos(event.target.value) }} /></label>
        <fieldset><legend>允许关联的空间</legend><p>有任务阅读权限的成员可看到关联中的仓库名和标题。</p>{spaces.map(space => <label className="github-task-space" key={space.id}><Checkbox checked={spaceIds.includes(space.id)} disabled={pending} onCheckedChange={checked => { setSecret(undefined); setSpaceIds(current => checked === true ? [...current, space.id] : current.filter(id => id !== space.id)) }} />{space.name}</label>)}{!spaces.length && <p>没有可管理的活跃空间。</p>}</fieldset>
        <div className="github-task-actions"><Button className="agent-primary" type="button" disabled={pending} onClick={configure}>保存设置</Button>{saved?.organization && <Button className="secondary-button" type="button" disabled={pending} onClick={() => setConfirmation('disconnect')}>断开 Webhook</Button>}</div>
      </section>}
      <GitHubIdentity key={`${snapshot.account.current?.id ?? 'anonymous'}:${snapshot.workspace.organizationId ?? 'none'}`} api={api} snapshot={snapshot} />
      <section className="github-task-card"><GitHubAccount api={api} snapshot={snapshot} /></section>
      <h2 className="github-task-section-title">同步 Issue 数据</h2>
      {!taskIntegrationAvailable && <p className="github-task-note" data-feedback="warning">{snapshot.account.server ? '当前团队服务版本不支持 GitHub Issue 同步。' : '连接支持 GitHub 任务集成的团队服务后可配置同步。'}</p>}
      {taskIntegrationAvailable && <>
        <section className="github-task-card github-task-form">
          <div className="github-task-card-head"><div><h3>同步链路</h3><p>让 GitHub 仓库和空间保持同步。开启后处理新的 Issue 变更；也可导入历史 Issue。</p></div>{writable && <Button type="button" className="secondary-button" disabled={pending || !saved?.repositories.length || !saved?.spaceIds.length} onClick={() => setRuleEditor({ repository: saved?.repositories[0] ?? '', spaceId: saved?.spaceIds[0] ?? '', enabled: false, exportTasks: false, exportComments: false, includePublic: false, importHistory: false })}>＋ 新建同步</Button>}</div>
          {!saved?.app?.configured && <p data-feedback="warning">尚未配置 GitHub App。请先由服务管理员配置并安装 App，再验证仓库权限。</p>}
          {writable && saved?.repositories.length ? <div className="github-task-actions"><Select aria-label="验证仓库" value={verifyRepository || saved.repositories[0]} disabled={pending} onChange={event => setVerifyRepository(event.target.value)}>{saved.repositories.map(repo => <option key={repo} value={repo}>{repo}</option>)}</Select><Button type="button" className="secondary-button" disabled={pending || !saved.app?.configured} onClick={() => void run(() => api.workspaceCommand({ type: 'githubTasks.verifyApp', repository: verifyRepository || saved.repositories[0] }).then(() => {}), '仓库访问权限验证成功。')}>验证仓库权限</Button><span>{saved.app?.verifiedRepositories.includes(verifyRepository || saved.repositories[0]) ? '已验证' : '尚未验证'}</span></div> : null}
          {saved?.app?.installUrl && <div><Button type="button" className="secondary-button" onClick={() => void run(() => api.openLink(saved.app!.installUrl!), '')}>安装 GitHub App ↗</Button></div>}
          {(!saved?.repositories.length || !saved?.spaceIds.length) && <p data-feedback="warning">请先保存允许同步的仓库和空间。</p>}
          {saved?.issueRules?.map(rule => <div className="github-issue-rule" key={rule.id}><div><strong>{rule.repository}</strong> → {snapshot.workspace.spaces.find(space => space.id === rule.spaceId)?.name ?? rule.spaceId}<p>{rule.enabled ? '已开启' : '已关闭'} · {rule.exportTasks ? '允许任务同步到 GitHub' : '仅从 GitHub 导入'}{rule.exportComments ? ' · 同步评论' : ''}{rule.includePublic ? ' · 包含公开仓库' : ''}</p><p data-feedback={rule.error || rule.history === 'failed' ? 'error' : undefined}>历史数据：{({ idle: '未导入', queued: '排队中', running: '导入中', complete: '已完成', failed: '导入失败' } as const)[rule.history]}{rule.lastSyncedAt ? ` · 最近同步 ${new Date(rule.lastSyncedAt).toLocaleString()}` : ''}{rule.error ? ` · ${rule.error}` : ''}</p></div>{writable && <div className="github-task-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={() => setRuleEditor({ ...rule, importHistory: false })}>编辑</Button><Button type="button" className="secondary-button" disabled={pending || !rule.enabled || rule.history === 'queued' || rule.history === 'running'} onClick={() => void run(() => api.workspaceCommand({ type: 'githubTasks.importIssueHistory', id: rule.id }).then(() => {}), '历史导入已排队。')}>导入历史</Button><Button type="button" className="secondary-button" disabled={pending} onClick={() => void run(() => api.workspaceCommand({ type: 'githubTasks.removeIssueRule', id: rule.id }).then(() => {}), '同步链路已删除。')}>删除</Button></div>}</div>)}
        </section>
        <BacklinkCard title="Issue 回链" description="在同步成任务的 GitHub Issue 下评论一条任务链接。" target="issue" value={saved?.issueBacklinks} available={!!saved?.canPostBacklinks} unavailableReason={backlinkUnavailable} writable={writable} pending={pending} save={(target, value) => void run(() => api.workspaceCommand({ type: 'githubTasks.backlinks', target, ...value }).then(() => {}), '回链设置已保存。')} />
      </>}
      <h2 className="github-task-section-title">Git PR &amp; Commit 关联到 CrewMesh 任务</h2>
      {!taskIntegrationAvailable && <p className="github-task-note">{snapshot.account.server ? '当前团队服务版本不支持 GitHub 任务集成和分支格式设置。' : '本地模式不提供 HTTP Webhook；分支格式仍可配置。'}</p>}
      {writable && taskIntegrationAvailable && <section className="github-task-card github-task-form">
        <div className="github-task-card-head"><div><h3>Webhook</h3><p>在 GitHub 组织或仓库中配置 Webhook，以接收事件。</p></div><span className="ecosystem-tag">{saved?.lastDeliveryAt ? '已收到事件' : saved?.webhookId ? '等待事件' : '尚未配置'}</span></div>
        <p>将服务部署到可从 GitHub 访问的 HTTPS 地址，在 GitHub Webhook 中将 Content type 设为 <code>application/json</code>，选择 <code>Issues</code>、<code>Pull requests</code> 和 <code>Pushes</code> 事件。</p>
        <div><Button type="button" className="secondary-button" onClick={() => void run(() => api.openLink('https://docs.github.com/en/webhooks/using-webhooks/creating-webhooks'), '')}>GitHub Webhook 配置文档 ↗</Button></div>
        {!snapshot.account.server && <p>连接团队服务后可获取 Webhook URL。</p>}
        {endpoint && <div className="github-task-copy"><Input aria-label="Webhook URL" readOnly value={endpoint} /><Button type="button" className="secondary-button" onClick={() => void run(() => api.copyText(endpoint), 'Webhook URL 已复制。')}><Clipboard size={15} />复制</Button></div>}
        {secret && <><div className="github-task-copy"><Input aria-label="Webhook 签名密钥" readOnly value={secret} /><Button type="button" className="secondary-button" onClick={() => void run(() => api.copyText(secret), '签名密钥已复制。')}><Clipboard size={15} />复制密钥</Button></div><p>密钥仅在本次显示，请立即保存。离开页面后无法再次查看。</p></>}
        <div><Button type="button" className="secondary-button" disabled={pending || !snapshot.account.server || !saved?.organization || !saved.repositories.length || !saved.spaceIds.length} onClick={() => setConfirmation('rotate')}>{saved?.webhookId ? '轮换签名密钥' : '生成 Webhook 密钥'}</Button></div>
        {saved?.lastDeliveryAt && <p>最近接收：{new Date(saved.lastDeliveryAt).toLocaleString()}</p>}
      </section>}
      {taskIntegrationAvailable && <section className="github-task-card github-task-form"><h3>通过任务编号关联</h3><p>在 Pull Request 标题、描述或来源分支名以及提交信息中写入任务编号，例如 ID-123。</p><div className="github-task-tip">可在 AGENTS.md 或 CLAUDE.md 中写入规则，例如：提交信息和 Pull Request 标题请包含任务编号，示例：<code>修复登录问题 ID-123</code>。请将 ID-123 换成实际任务编号。</div>
        <div className="github-task-toggle"><label htmlFor="github-link-pr">关联 Pull Request</label><Switch id="github-link-pr" checked={pullRequests} disabled={!writable || pending} onCheckedChange={setPullRequests} /></div>
        <div className="github-task-toggle"><label htmlFor="github-link-commit">关联 Git Commit</label><Switch id="github-link-commit" checked={commits} disabled={!writable || pending} onCheckedChange={setCommits} /></div>
        {writable && <div><Button type="button" className="agent-primary" disabled={pending} onClick={configure}>保存关联设置</Button></div>}
      </section>}
      {taskIntegrationAvailable && <BacklinkCard title="Pull Request 回链" description="在关联的 Pull Request 下评论一条任务链接。" target="pull_request" value={saved?.pullRequestBacklinks} available={!!saved?.canPostBacklinks} unavailableReason={backlinkUnavailable} writable={writable} pending={pending} save={(target, value) => void run(() => api.workspaceCommand({ type: 'githubTasks.backlinks', target, ...value }).then(() => {}), '回链设置已保存。')} />}
      <h2 className="github-task-section-title">更多设置</h2>
      <section className="github-task-card github-task-branch"><div><h3>分支格式</h3><p>从任务复制 Git 分支名时使用的命名格式。</p></div><Select aria-label="分支格式" className="github-branch-select" value={format} disabled={!writable || pending || !branchAvailable} onChange={event => setFormat(event.target.value as GitBranchFormat)}>{branchFormats.map(value => <option key={value} value={value}>{value}{value === branchFormats[0] ? ' · 默认' : ''}</option>)}</Select>{writable && <Button type="button" className="secondary-button" disabled={pending || !branchAvailable} onClick={configure}>保存</Button>}</section>
      <section className="github-task-card github-task-form"><h3>Agent 连接器</h3><p>配置只读 GitHub MCP 连接并绑定到 Agent。</p><div><Button type="button" className="secondary-button" onClick={openConnector}>管理 Agent 连接器</Button></div></section>
      {ruleEditor && <Modal title={ruleEditor.id ? '编辑同步链路' : '新建同步链路'} onClose={() => { if (!pending) setRuleEditor(undefined) }}>
        <div className="github-task-form github-issue-editor"><p>选择一个已配置的仓库和空间，并验证 GitHub App 对该仓库的访问权限。</p>
          <label>GitHub 仓库<Select aria-label="同步仓库" value={ruleEditor.repository} disabled={pending || !!ruleEditor.id} onChange={event => setRuleEditor({ ...ruleEditor, repository: event.target.value })}>{saved?.repositories.map(repo => <option key={repo} value={repo}>{repo}</option>)}</Select></label>
          <label>空间<Select aria-label="同步空间" value={ruleEditor.spaceId} disabled={pending || !!ruleEditor.id} onChange={event => setRuleEditor({ ...ruleEditor, spaceId: event.target.value })}>{saved?.spaceIds.map(id => <option key={id} value={id}>{snapshot.workspace.spaces.find(space => space.id === id)?.name ?? id}</option>)}</Select></label>
          <div className="github-task-actions"><Button type="button" className="secondary-button" disabled={pending || !saved?.app?.configured || !ruleEditor.repository} onClick={() => void run(() => api.workspaceCommand({ type: 'githubTasks.verifyApp', repository: ruleEditor.repository }).then(() => {}), '仓库访问权限验证成功。')}>验证仓库权限</Button><span>{saved?.app?.verifiedRepositories.includes(ruleEditor.repository) ? '已验证' : '尚未验证'}</span></div>
          <label className="github-task-space"><Checkbox checked={ruleEditor.enabled} disabled={pending} onCheckedChange={checked => setRuleEditor({ ...ruleEditor, enabled: checked === true })} />开启同步</label>
          <label className="github-task-space"><Checkbox checked={ruleEditor.exportTasks} disabled={pending} onCheckedChange={checked => setRuleEditor({ ...ruleEditor, exportTasks: checked === true, exportComments: checked === true && ruleEditor.exportComments, includePublic: checked === true && ruleEditor.includePublic })} />允许将空间任务同步到 GitHub</label>
          <label className="github-task-space"><Checkbox checked={!!ruleEditor.exportComments} disabled={pending || !ruleEditor.exportTasks} onCheckedChange={checked => setRuleEditor({ ...ruleEditor, exportComments: checked === true })} />允许将任务评论同步到 GitHub（评论作者须连接个人 GitHub 账号）</label>
          <label className="github-task-space"><Checkbox checked={ruleEditor.includePublic} disabled={pending || !ruleEditor.exportTasks} onCheckedChange={checked => setRuleEditor({ ...ruleEditor, includePublic: checked === true })} />允许向公开仓库同步任务（任务标题、描述和状态等字段将公开）</label>
          <label className="github-task-space"><Checkbox checked={ruleEditor.importHistory} disabled={pending} onCheckedChange={checked => setRuleEditor({ ...ruleEditor, importHistory: checked === true })} />导入历史 Issue</label>
          {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
          <div className="github-task-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={() => setRuleEditor(undefined)}>取消</Button><Button type="button" className="agent-primary" disabled={pending || !ruleEditor.repository || !ruleEditor.spaceId || !saved?.app?.verifiedRepositories.includes(ruleEditor.repository)} onClick={() => void run(async () => { await api.workspaceCommand({ type: 'githubTasks.saveIssueRule', ...ruleEditor }); setRuleEditor(undefined) }, '同步链路已保存。')}>保存同步</Button></div>
        </div></Modal>}
      {confirmation && <Modal title={confirmation === 'disconnect' ? '断开 GitHub Webhook' : saved?.webhookId ? '轮换签名密钥' : '生成 Webhook 密钥'} onClose={() => { if (!pending) setConfirmation(undefined) }}><p>{confirmation === 'disconnect' ? '断开后将停止接收 GitHub 任务事件，现有任务关联会保留。' : saved?.webhookId ? '当前密钥将立即失效，请在 GitHub 更新密钥。' : '生成后请立即复制密钥并配置到 GitHub。'}</p>{error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}<div className="github-task-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={() => setConfirmation(undefined)}>取消</Button><Button type="button" className="agent-primary" disabled={pending} onClick={() => void run(async () => { if (confirmation === 'disconnect') { await api.workspaceCommand({ type: 'githubTasks.disconnect' }); setSecret(undefined); setOrg(''); setRepos(''); setSpaceIds([]) } else { const result = await api.workspaceCommand({ type: 'githubTasks.rotateWebhook' }); setSecret(result.githubTaskWebhook?.secret) } setConfirmation(undefined) }, confirmation === 'disconnect' ? 'GitHub 任务 Webhook 已断开。' : '已生成签名密钥，请更新 GitHub 中的 Webhook。')}>{confirmation === 'disconnect' ? '确认断开' : '确认轮换'}</Button></div></Modal>}
    </div>
  </div>
}

function BacklinkCard({ title, description, target, value, available, unavailableReason, writable, pending, save }: { title: string; description: string; target: 'issue' | 'pull_request'; value?: { private: boolean; public: boolean }; available: boolean; unavailableReason: string; writable: boolean; pending: boolean; save: (target: 'issue' | 'pull_request', value: { private: boolean; public: boolean }) => void }) {
  const current = value ?? { private: false, public: false }
  return <section className="github-task-card github-task-form"><div><h3>{title}</h3><p>{description}</p>{!available && <p>{unavailableReason}</p>}</div>{(['private', 'public'] as const).map(visibility => <div className="github-task-toggle" key={visibility}><label htmlFor={`github-${target}-${visibility}`}>{visibility === 'private' ? '私有仓库' : '公开仓库'}</label><Switch id={`github-${target}-${visibility}`} checked={current[visibility]} disabled={!writable || pending || !available} onCheckedChange={checked => save(target, { ...current, [visibility]: checked })} /></div>)}</section>
}
