import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { AssistantApi } from '../../shared/application-api'
import type { AgentRepository } from '../../shared/agent-repositories'
import { agentRepositoryKey, maxAgentRepositories, maxRepositoryDescription, parseAgentRepository } from '../../shared/agent-repositories'
import type { Space } from '../../shared/workspace'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Input } from './ui-kit/Input'
import { SelectField } from './ui-kit/Select'
import { FolderGit2, Info, Plus, X } from './ui-kit/icons'
import { formatError } from './workspace-ui'

export function AgentRepositoryEditor({ api, space, repositories, canShare, change }: {
  api: AssistantApi; space?: Space; repositories: AgentRepository[]; canShare: boolean; change: (repositories: AgentRepository[]) => void
}) {
  const [editing, setEditing] = useState<number>()
  const addButton = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef<HTMLButtonElement>(null)
  function close() {
    setEditing(undefined)
    requestAnimationFrame(() => (returnFocus.current?.isConnected ? returnFocus.current : addButton.current)?.focus())
  }
  return <div className="agent-create-repository">
    {!!repositories.length && <ul className="agent-repository-list" aria-label="Git 仓库">
      {repositories.map((repository, index) => <li key={repository.url}>
        <Button type="button" variant="ghost" className="agent-repository-row" onClick={event => { returnFocus.current = event.currentTarget; setEditing(index) }}>
          <FolderGit2 size={16} aria-hidden="true" />
          <span><strong>{repository.url}</strong><small>{repository.branch || '仓库默认分支'}{repository.description && ` · ${repository.description}`}</small></span>
        </Button>
        <Button type="button" variant="ghost" mode="icon" size="sm" aria-label={`移除仓库 ${repository.url}`} onClick={() => change(repositories.filter((_, i) => i !== index))}><X size={14} /></Button>
      </li>)}
    </ul>}
    <Button ref={addButton} type="button" variant="outline" size="sm" disabled={repositories.length >= maxAgentRepositories}
      onClick={event => { returnFocus.current = event.currentTarget; setEditing(repositories.length) }}>
      <Plus size={13} aria-hidden="true" />添加 Git 仓库
    </Button>
    {editing !== undefined && <RepositoryDialog api={api} space={space} canShare={canShare} initial={repositories[editing]}
      existing={repositories.filter((_, i) => i !== editing)} close={close} save={repository => {
        const next = repositories.slice()
        next[editing] = repository
        change(next)
        close()
      }} />}
  </div>
}

function RepositoryDialog({ api, space, initial, existing, canShare, close, save }: {
  api: AssistantApi; space?: Space; initial?: AgentRepository; existing: AgentRepository[]; canShare: boolean
  close: () => void; save: (repository: AgentRepository) => void
}) {
  const shareAvailable = !!space && canShare
  const [url, setUrl] = useState(initial?.url ?? '')
  const [branchMode, setBranchMode] = useState(initial?.branch ? 'custom' : 'default')
  const [branch, setBranch] = useState(initial?.branch ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [share, setShare] = useState(shareAvailable && !initial)
  const [sharedUrl, setSharedUrl] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const saving = useRef(false)
  const shared = (space?.gitRepositories ?? []).filter(repository => !existing.some(item => agentRepositoryKey(item.url) === agentRepositoryKey(repository.url)))
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (saving.current) return
    setError('')
    try {
      const repository = parseAgentRepository({ url, branch: branchMode === 'custom' ? branch : undefined, description })
      if (existing.some(item => agentRepositoryKey(item.url) === agentRepositoryKey(repository.url))) throw new Error('已添加此仓库。')
      saving.current = true
      setPending(true)
      if (share && shareAvailable) await api.workspaceCommand({ type: 'git.shareRepository', spaceId: space.id, repository })
      save(repository)
    } catch (cause) { setError(formatError(cause)) }
    finally { saving.current = false; setPending(false) }
  }
  const closeWhenIdle = () => { if (!saving.current) close() }
  return <Modal title={initial ? '编辑仓库' : '添加仓库'} className="agent-repository-dialog" onClose={closeWhenIdle}>
    <form className="agent-repository-form" onSubmit={submit}>
      <fieldset className="agent-fields" disabled={pending}>
        {!!shared.length && <div className="agent-field">空间 Git 仓库<SelectField aria-label="选择空间 Git 仓库" value={sharedUrl} placeholder="从空间添加仓库"
          options={shared.map(repository => ({ value: repository.url, label: repository.url, description: repository.description }))} onValueChange={value => {
            const repository = shared.find(item => item.url === value)
            if (!repository) return
            setSharedUrl(value); setUrl(repository.url); setBranchMode(repository.branch ? 'custom' : 'default')
            setBranch(repository.branch ?? ''); setDescription(repository.description ?? ''); setShare(false); setError('')
          }} /></div>}
        <label className="agent-field">仓库 URL<Input required data-initial-focus maxLength={2048} value={url}
          placeholder="https://git.example.com/org/repo.git" onChange={event => { setUrl(event.target.value); setSharedUrl(''); setError('') }} /></label>
        <div className="agent-repository-branch">
          <span>基线分支 <span title="Agent 将从这个分支开始工作。"><Info size={14} aria-hidden="true" /></span></span>
          <SelectField aria-label="基线分支" value={branchMode} onValueChange={setBranchMode} options={[
            { value: 'default', label: '使用仓库默认分支' }, { value: 'custom', label: '指定基线分支' },
          ]} />
        </div>
        {branchMode === 'custom' && <Input aria-label="分支名称" placeholder="例如 main" required maxLength={250} value={branch} onChange={event => setBranch(event.target.value)} />}
        <label className="agent-field">描述<Input placeholder="告诉 Agent 这个仓库是做什么的" maxLength={maxRepositoryDescription}
          value={description} onChange={event => setDescription(event.target.value)} /></label>
        <div className="agent-field">访问凭证<p>请确保 Agent 所在的机器能够访问该仓库。GitHub 私有仓库使用本机已连接的 GitHub 账号。</p></div>
        {space && <label className="agent-repository-share">
          <Checkbox size="sm" checked={shareAvailable && share} disabled={!shareAvailable} onCheckedChange={checked => setShare(checked === true)} />
          <span>同时共享到空间（{space.name}）<small>{shareAvailable
            ? '保存后仓库会加入空间的 Git 仓库列表，空间内其他 Agent 也可以使用。'
            : '当前团队服务需升级后才能共享仓库。'}</small></span>
        </label>}
      </fieldset>
      {error && <p className="agent-form-error" role="alert" data-feedback="error">{error}</p>}
      <footer className="agent-dialog-actions">
        <Button type="button" variant="ghost" onClick={closeWhenIdle} disabled={pending}>取消</Button>
        <Button type="submit" variant="mono" disabled={pending || !url.trim() || branchMode === 'custom' && !branch.trim()}>{pending ? '保存中…' : '保存'}</Button>
      </footer>
    </form>
  </Modal>
}
