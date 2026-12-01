import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { formatError } from './workspace-ui'
import { useState } from 'react'
import { ArrowLeft, GitFork, Plus, RefreshCw } from './ui-kit/icons'
import { fixedRepositoryOrigins, gitLabLabels, hasIndependentRepositoryAccount, isRepositoryV5, repositoryLabel } from '../../shared/gitlab'
import type { GitLabCommand, GitLabKind, GitLabRuleInput, GitLabRuleView } from '../../shared/gitlab'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Input } from './ui-kit/Input'
import { Select } from './ui-kit/Select'
import { Switch } from './ui-kit/Switch'
import './GitLabSettings.css'

type GitLabAction<T extends GitLabCommand = GitLabCommand> = T extends GitLabCommand ? Omit<T, 'kind'> : never
type Dialog = { type: 'connection' } | { type: 'account' } | { type: 'rule'; rule?: GitLabRuleView }
  | { type: 'disconnect' } | { type: 'unlinkAccount' } | { type: 'removeRule'; rule: GitLabRuleView }
const historyStates = { idle: '尚未导入历史数据', queued: '正在导入历史数据', complete: '已导入历史数据', failed: '历史导入失败' }
const visibilityLabels = { private: '私有项目', internal: '内部项目', public: '公开项目' }
const initialBacklinks = { private: true, public: false }

export function GitLabSettings({ api, snapshot, kind, back }: { api: AssistantApi; snapshot: Snapshot; kind: GitLabKind; back: () => void }) {
  const title = gitLabLabels[kind]
  const provider = repositoryLabel(kind)
  const v5 = isRepositoryV5(kind)
  const independentAccount = hasIndependentRepositoryAccount(kind)
  const setting = snapshot.workspace.gitlab?.[kind]
  const connection = setting?.connection
  const organization = snapshot.workspace.organizations.find(org => org.id === snapshot.workspace.organizationId)
  const admin = organization?.role === 'owner' || organization?.role === 'admin'
  const canBind = admin && !!setting?.configured && !!setting.instances.length
  const canLink = (independentAccount || !!connection) && !!setting?.configured && !!organization && organization.role !== 'guest'
  const spaces = snapshot.workspace.spaces.filter(space => space.role === 'admin' && !space.archived)
  const canSync = canBind && !!connection && !!setting?.routable && spaces.length > 0
  const [dialog, setDialog] = useState<Dialog>()
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const openDialog = (value: Dialog) => { setMessage(''); setError(''); setDialog(value) }
  const closeDialog = () => { if (!pending) { setError(''); setDialog(undefined) } }

  async function run(action: GitLabAction, success: string, dismiss = false) {
    if (pending) return
    setPending(true); setError(''); setMessage('')
    try {
      const result = await api.workspaceCommand({ ...action, kind } as GitLabCommand)
      setMessage(result.gitLabCleanup ? `${success} 请在 ${provider} 项目中移除 ${result.gitLabCleanup} 条未能自动清理的 Webhook。` : success)
      if (dismiss) setDialog(undefined)
    } catch (reason) { setError(formatError(reason)) }
    finally { setPending(false) }
  }

  function keys(role: 'issue' | 'merge', saved: { private: boolean; public: boolean }, visibility: 'private' | 'public', checked: boolean) {
    void run({ type: 'gitlab.backlinks', target: role, ...saved, [visibility]: checked }, '回链设置已保存。')
  }

  const orgMessage = !snapshot.account.server ? `连接团队服务后可绑定 ${provider}。`
    : !admin ? `请由组织管理员绑定 ${provider}。`
      : !setting?.configured ? '团队服务需配置凭据加密密钥。'
        : !setting.instances.length ? `请由服务管理员添加可用的 ${provider} 实例地址。` : '绑定后可关联项目、合并请求和提交。'
  const rules = setting?.rules ?? []

  return <section className="gitlab-page" aria-label={title}>
    <Button type="button" size="sm" variant="ghost" className="gitlab-back" onClick={back}><ArrowLeft size={15} aria-hidden="true" />外部应用集成</Button>
    <div className="gitlab-content">
      <header className="gitlab-heading">
        <span className={`gitlab-icon gitlab-icon-${kind}`} aria-hidden="true"><GitFork size={24} /></span>
        <div><h1>{title}</h1><p>{kind === 'gongfeng' ? '把腾讯工蜂的合并请求和提交关联到任务，同步 Issue 并发送任务回链。' : v5 ? `把 ${provider} 的 Pull Request 和提交关联到任务，双向同步 Issue 与评论。${kind === 'gitcode' ? 'AtomGit 与 GitCode 使用同一连接。' : ''}` : kind === 'jihu' ? '把极狐的合并请求和提交关联到任务，双向同步 Issue 与评论。'
          : '用访问令牌连接自部署实例，关联代码并同步 Issue。内网实例可由团队服务通过已配置的代理访问。'}</p></div>
      </header>
      {!dialog && (error || message) && <div className="gitlab-feedback">
        {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}{message && <FeedbackNotice message={message} />}
      </div>}
      <section aria-labelledby="gitlab-connect-heading" className="gitlab-section">
        <h2 id="gitlab-connect-heading">连接</h2>
        <div className="gitlab-card">
          <h3 className="gitlab-card-title">绑定 {provider} 应用</h3>
          <div className="gitlab-card-row">
            <div>{connection ? <><strong>{connection.instance}</strong>{connection.identity && <p>@{connection.identity.username}{connection.identity.expiresAt ? ` · 令牌到期 ${connection.identity.expiresAt}` : ''}</p>}</>
              : <p>{orgMessage}</p>}</div>
            <div className="gitlab-actions">
              {connection && admin && <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => openDialog({ type: 'disconnect' })}>断开</Button>}
              {admin && <Button type="button" variant="mono" size="sm" disabled={!canBind || pending} onClick={() => openDialog({ type: 'connection' })}>{connection ? '更换令牌' : '绑定'}</Button>}
            </div>
          </div>
        </div>
        <div className="gitlab-card gitlab-card-row">
          <div><h3>{kind === 'jihu' ? '个人极狐 GitLab 账号' : `个人 ${provider} 账号`}</h3><p>{setting?.personal
            ? `@${setting.personal.username}${setting.personal.expiresAt ? ` · 令牌到期 ${setting.personal.expiresAt}` : ''}`
            : `关联后，评论可用你的 ${provider} 身份发送，处理人按已关联的账号双向匹配。`}</p></div>
          <div className="gitlab-actions">
            {setting?.personal && <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => openDialog({ type: 'unlinkAccount' })}>解除关联</Button>}
            <Button type="button" variant="mono" size="sm" disabled={!canLink || pending} onClick={() => openDialog({ type: 'account' })}>{setting?.personal ? '更换个人令牌' : '关联'}</Button>
          </div>
        </div>
      </section>
      <section aria-labelledby="gitlab-sync-heading" className="gitlab-section">
        <h2 id="gitlab-sync-heading">同步 Issue 数据</h2>
        <div className="gitlab-card">
          <div className="gitlab-card-row">
            <div><h3>同步链路</h3><p>将项目和空间绑定后，后续 Issue 变动会持续同步。可在新建链路时导入历史数据，也可以稍后补导。</p>
              {!!connection && !setting?.routable && <p>配置团队服务的公网 HTTPS 地址后可添加项目 Webhook。</p>}</div>
            <Button type="button" variant="outline" size="sm" disabled={!canSync || pending} onClick={() => openDialog({ type: 'rule' })}><Plus size={14} aria-hidden="true" />新建同步</Button>
          </div>
          {rules.map(rule => {
            const space = snapshot.workspace.spaces.find(item => item.id === rule.spaceId)
            const manage = admin && space?.role === 'admin' && !pending
            return <div className="gitlab-card-row gitlab-rule" key={rule.id}>
              <div><strong>{rule.project}</strong><p>{space?.name} · {visibilityLabels[rule.visibility]} · {rule.exportTasks ? '双向任务同步' : `从 ${provider} 同步`}</p>
                <p>{historyStates[rule.history]}{rule.lastDeliveryAt ? ` · 最近投递 ${new Date(rule.lastDeliveryAt).toLocaleString()}` : ''}</p>
                {rule.syncError && <p className="team-error" role="status" data-feedback="error">{rule.syncError}</p>}</div>
              <div className="gitlab-actions">
                <Button type="button" variant="outline" size="sm" disabled={!manage} onClick={() => openDialog({ type: 'rule', rule })}>编辑</Button>
                <Button type="button" variant="outline" size="sm" disabled={!manage || rule.history === 'queued'} onClick={() => void run({ type: 'gitlab.importHistory', id: rule.id }, '历史导入已排队。')}>导入历史</Button>
                {rule.syncError && <Button type="button" variant="outline" size="sm" disabled={!manage} onClick={() => void run({ type: 'gitlab.retry', id: rule.id }, '同步已加入重试队列。')}><RefreshCw size={13} aria-hidden="true" />重试</Button>}
                <Button type="button" variant="ghost" size="sm" disabled={!manage} onClick={() => openDialog({ type: 'removeRule', rule })}>移除</Button>
              </div>
            </div>
          })}
        </div>
        <Backlinks title="Issue 回链" text={`在同步到空间的 ${provider} Issue 中评论任务链接。`} value={setting?.issueBacklinks ?? initialBacklinks}
          disabled={!canBind || !connection || !setting?.routable || pending} update={(name, checked) => keys('issue', setting?.issueBacklinks ?? initialBacklinks, name, checked)} />
        <Backlinks title={v5 ? "Pull Request 回链" : "合并请求回链"} text={`在关联任务的${v5 ? " Pull Request" : "合并请求"}下评论任务链接。`} value={setting?.mergeBacklinks ?? initialBacklinks}
          disabled={!canBind || !connection || !setting?.routable || pending} update={(name, checked) => keys('merge', setting?.mergeBacklinks ?? initialBacklinks, name, checked)} />
      </section>
    </div>
    {(dialog?.type === 'connection' || dialog?.type === 'account') && <TokenForm
      personal={dialog.type === 'account'} kind={kind} instances={setting?.instances ?? []} current={connection?.instance} pending={pending} error={error} close={closeDialog}
      save={(instance, token) => void (dialog.type === 'account' ? run({ type: 'gitlab.linkAccount', token }, `个人 ${provider} 账号已关联。`, true)
        : run({ type: 'gitlab.connect', instance, token }, `组织 ${provider} 已绑定。`, true))} />}
    {dialog?.type === 'rule' && <RuleForm provider={provider} v5={v5} inboundDefault={independentAccount} rule={dialog.rule} spaces={spaces} pending={pending} error={error} close={closeDialog}
      save={rule => void run({ type: 'gitlab.saveRule', ...rule }, '同步链路已保存。', true)} />}
    {(dialog?.type === 'disconnect' || dialog?.type === 'unlinkAccount' || dialog?.type === 'removeRule') && <Modal
      title={dialog.type === 'disconnect' ? `断开 ${provider}` : dialog.type === 'unlinkAccount' ? `解除个人 ${provider} 关联` : `移除 ${provider} 同步链路`} className="gitlab-dialog" onClose={closeDialog}>
      <p>{dialog.type === 'disconnect' ? independentAccount ? '断开会停止同步并清除组织令牌。成员可以在本页管理个人授权。' : '断开会停止此实例的同步并清除令牌。已有任务和代码关联会保留。'
        : dialog.type === 'unlinkAccount' ? `后续评论将使用组织 ${provider} 账号。既有评论保留原作者。`
          : `移除后将停止同步 ${dialog.rule.project}，已创建的任务会保留。`}</p>
      <FormActions label="确认" pending={pending} error={error} close={closeDialog} confirm={() => {
        if (dialog.type === 'removeRule') void run({ type: 'gitlab.removeRule', id: dialog.rule.id }, '同步链路已移除。', true)
        else if (dialog.type === 'disconnect') void run({ type: 'gitlab.disconnect' }, `${provider} 已断开。`, true)
        else void run({ type: 'gitlab.unlinkAccount' }, '个人账号已解除关联。', true)
      }} />
    </Modal>}
  </section>
}

function Backlinks({ title, text, value, disabled, update }: { title: string; text: string; value: typeof initialBacklinks; disabled: boolean; update: (name: 'private' | 'public', checked: boolean) => void }) {
  return <section className="gitlab-card" aria-label={title}>
    <header className="gitlab-card-title"><h3>{title}</h3><p>{text}</p></header>
    {(['private', 'public'] as const).map(name => <div className="gitlab-card-row gitlab-toggle" key={name}>
      <span>{name === 'private' ? '私有项目' : '公开项目'}</span>
      <Switch aria-label={`${title} · ${name === 'private' ? '私有项目' : '公开项目'}`} checked={value[name]} disabled={disabled} onCheckedChange={checked => update(name, checked)} />
    </div>)}
  </section>
}

function TokenForm({ personal, kind, instances, current, pending, error, close, save }: {
  personal: boolean; kind: GitLabKind; instances: string[]; current?: string; pending: boolean; error: string; close: () => void; save: (origin: string, token: string) => void
}) {
  const provider = repositoryLabel(kind)
  const [instance, setInstance] = useState(current ?? (kind === 'selfHosted' ? instances[0] ?? '' : fixedRepositoryOrigins[kind]))
  const [token, setToken] = useState('')
  return <Modal title={personal ? `关联个人 ${provider} 账号` : `绑定 ${provider} 应用`} className="gitlab-dialog" onClose={close}>
    <form className="gitlab-form" onSubmit={event => { event.preventDefault(); save(instance, token.trim()) }}>
      {kind === 'selfHosted' && !current ? <label>GitLab 实例<Select value={instance} aria-label="GitLab 实例" disabled={pending} onChange={event => setInstance(event.target.value)}>
        {instances.map(address => <option key={address} value={address}>{address}</option>)}
      </Select></label> : <p>{instance}</p>}
      <label>{personal ? '个人访问令牌' : '组织访问令牌'}<Input data-initial-focus type="password" maxLength={512} autoComplete="new-password" value={token} disabled={pending}
        onChange={event => setToken(event.target.value)} /></label>
      <p>{kind === 'gongfeng' ? '在腾讯工蜂创建个人访问令牌，授予项目、Issue、合并请求和 Webhook 所需权限。组织令牌所属账号需能管理目标项目。' : isRepositoryV5(kind) ? `在 ${provider} 的个人设置中创建访问令牌，并授予仓库、Issue、Pull Request 和 Webhook 所需权限。组织令牌所属账号需能管理目标仓库。` : <>为令牌启用 GitLab <code>api</code> 权限。组织令牌所属账号需能管理所绑定的项目。</>}</p>
      <FormActions label={personal ? '关联账号' : '绑定应用'} pending={pending} error={error} close={close} disabled={!instance || token.trim().length < 8} />
    </form>
  </Modal>
}

function RuleForm({ provider, v5, inboundDefault, rule, spaces, pending, error, close, save }: { provider: string; v5: boolean; inboundDefault: boolean; rule?: GitLabRuleView; spaces: Snapshot['workspace']['spaces']; pending: boolean; error: string; close: () => void;
  save: (input: GitLabRuleInput & { id?: string; project: string; spaceId: string; importHistory: boolean }) => void }) {
  const [project, setProject] = useState(rule?.project ?? '')
  const [spaceId, setSpace] = useState(rule?.spaceId ?? spaces[0]?.id ?? '')
  const [options, setOptions] = useState<GitLabRuleInput>({ exportTasks: rule?.exportTasks ?? !inboundDefault, exportComments: rule?.exportComments ?? !inboundDefault, includePublic: rule?.includePublic ?? false,
    linkMergeRequests: rule?.linkMergeRequests ?? true, linkCommits: rule?.linkCommits ?? true, closeOnMerge: rule?.closeOnMerge ?? false })
  const [history, setHistory] = useState(false)
  const labels = { exportTasks: `将新增任务和任务变更同步到 ${provider}`, exportComments: `将任务评论同步到 ${provider}`, includePublic: `允许将任务内容和评论写入公开 ${provider} 项目`, linkMergeRequests: `关联在标题、分支或描述中引用任务编号的${v5 ? ' Pull Request' : '合并请求'}`,
    linkCommits: '关联引用任务编号的提交', closeOnMerge: '合并后将关联任务设为完成' }
  return <Modal title={rule ? `编辑 ${provider} 同步` : `新建 ${provider} 同步`} className="gitlab-dialog" onClose={close}>
    <form className="gitlab-form" onSubmit={event => { event.preventDefault(); save({ id: rule?.id, project: project.trim(), spaceId, importHistory: history, ...options }) }}>
      <label>{provider} {v5 ? '仓库' : '项目'}<Input data-initial-focus disabled={pending || !!rule} maxLength={240} placeholder={v5 ? 'owner/repository' : '项目 ID 或 group/project'} value={project} onChange={event => setProject(event.target.value)} /></label>
      <label>目标空间<Select aria-label="目标空间" disabled={pending || !!rule} value={spaceId} onChange={event => setSpace(event.target.value)}>
        {spaces.map(space => <option value={space.id} key={space.id}>{space.name}</option>)}
      </Select></label>
      <div className="gitlab-rule-options">
        {(Object.keys(labels) as (keyof GitLabRuleInput)[]).map(key => <label className="gitlab-checkbox" key={key}>
          <Checkbox aria-label={labels[key]} checked={options[key]} disabled={pending || key === 'closeOnMerge' && !options.linkMergeRequests} onCheckedChange={checked => {
            setOptions(current => ({ ...current, [key]: checked === true, ...(key === 'linkMergeRequests' && checked !== true ? { closeOnMerge: false } : {}) }))
          }} />{labels[key]}
        </label>)}
        <label className="gitlab-checkbox"><Checkbox aria-label="导入历史数据" checked={history} disabled={pending || rule?.history === 'queued'} onCheckedChange={checked => setHistory(checked === true)} />导入历史数据</label>
      </div>
      <p>保存后会在 {provider} 项目中配置 Webhook。机密 Issue 和内部评论不参与同步。</p>
      <FormActions label="保存同步" pending={pending} error={error} close={close} disabled={!project.trim() || !spaceId} />
    </form>
  </Modal>
}

function FormActions({ label, pending, error, close, disabled, confirm }: {
  label: string; pending: boolean; error: string; close: () => void; disabled?: boolean; confirm?: () => void
}) {
  return <>{error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
    <div className="gitlab-actions gitlab-dialog-actions">
      <Button type="button" variant="outline" size="sm" disabled={pending} onClick={close}>取消</Button>
      <Button type={confirm ? 'button' : 'submit'} variant={confirm ? 'destructive' : 'mono'} size="sm" disabled={pending || disabled} onClick={confirm}>{pending ? '处理中…' : label}</Button>
    </div>
  </>
}
