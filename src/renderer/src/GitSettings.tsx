import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { Select } from './ui-kit/Select'
import { Input } from './ui-kit/Input'
import { Button } from './ui-kit/Button'
import { Modal } from './Modal'
import { useState } from 'react'
import { FolderGit2, Plus, Trash2 } from './ui-kit/icons'
import { emptyGitAuthor } from '../../shared/git-author'
import { gitRegistryKey, readGitRegistry, saveGitRegistry } from './git-registry'
import type { GitRegistry, RegisteredRepository } from './git-registry'
import type { GitAuthorSettings } from '../../shared/assistant'
import { formatError } from './workspace-ui'
import { GitAuthorPolicyEditor } from './GitAuthorPolicyEditor'
import { useUiLanguage } from './ui-language'
import './GitSettings.css'

/** Local directory registry only; does not alter Git configuration or execute commits. */
export function GitSettings({ api, snapshot, spaceId, openSpace, useRepository, back }: {
  api: AssistantApi; snapshot: Snapshot; spaceId?: string; openSpace?: (id: string) => void; useRepository?: (path: string) => void; back?: () => void
}) {
  const { t } = useUiLanguage()
  const account = snapshot.account.current?.id
  const organization = snapshot.workspace.organizationId
  if (!account || !organization) return <p className="team-muted">{t('登录并选择组织后，可管理本机仓库登记。', 'Sign in and select an organization to manage local repositories.')}</p>
  const storageKey = gitRegistryKey(account, organization)
  return <GitSettingsContent key={`${storageKey}:${spaceId ?? ''}`} api={api} snapshot={snapshot} storageKey={storageKey} spaceId={spaceId} openSpace={openSpace} useRepository={useRepository} back={back} />
}

function GitSettingsContent({ api, snapshot, storageKey, spaceId, openSpace, useRepository, back }: {
  api: AssistantApi; snapshot: Snapshot; storageKey: string; spaceId?: string; openSpace?: (id: string) => void; useRepository?: (path: string) => void; back?: () => void
}) {
  const { t } = useUiLanguage()
  const [registry, setRegistry] = useState(() => readGitRegistry(storageKey))
  const [scope, setScope] = useState(spaceId ?? '')
  const [savedAuthors, setSavedAuthors] = useState(snapshot.gitAuthors)
  const [draft, setDraft] = useState<RegisteredRepository>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [choosing, setChoosing] = useState(false)
  const [savingDefault, setSavingDefault] = useState(false)
  const [removing, setRemoving] = useState<RegisteredRepository>()
  const [removePending, setRemovePending] = useState(false)
  const defaults = snapshot.spaceGitRepositories ?? {}
  const [author, setAuthor] = useState<GitAuthorSettings>(() => spaceId ? snapshot.gitAuthors?.spaces[spaceId] ?? registry.spaceAuthors[spaceId] ?? emptyGitAuthor() : snapshot.gitAuthors?.global ?? registry.globalAuthor)
  const spaces = snapshot.workspace.spaces.filter(space => !!space.role && !space.archived)
  const visible = registry.repositories.filter(item => item.spaceId === scope)
  const selectedSpace = spaces.find(item => item.id === scope)
  const organization = snapshot.workspace.organizations.find(item => item.id === snapshot.workspace.organizationId)
  const writable = !scope || !!organization && organization.role !== 'guest' && !!selectedSpace && selectedSpace.role !== 'guest'
  const sharedAuthors = snapshot.workspace.supportsGitAuthorPolicies && organization?.role !== 'guest'
  const canEditPolicy = scope ? selectedSpace?.role === 'admin' : organization?.role === 'admin' || organization?.role === 'owner'
  const policy = scope ? snapshot.workspace.gitAuthorPolicies?.spaces[scope] : snapshot.workspace.gitAuthorPolicies?.organization
  const authorEditor = sharedAuthors && <GitAuthorPolicyEditor key={scope} api={api} policy={policy} local={author}
    spaceId={scope || undefined} editable={canEditPolicy} />
  function persist(next: GitRegistry) {
    try { saveGitRegistry(storageKey, next); setRegistry(next); setError(''); return true }
    catch (reason) { setError(formatError(reason)); return false }
  }
  function selectScope(next: string) {
    setScope(next); setDraft(undefined); setError(''); setNotice('')
    setAuthor(next ? savedAuthors?.spaces[next] ?? registry.spaceAuthors[next] ?? emptyGitAuthor() : savedAuthors?.global ?? registry.globalAuthor)
  }
  async function choose() {
    if (choosing) return
    setError('')
    setChoosing(true)
    try {
      const path = await api.chooseWorkspace('git')
      if (!path) return
      const root = await api.validateGitRepository(path)
      const label = root.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) || root
      setDraft(previous => ({ id: previous?.id ?? crypto.randomUUID(), label: previous?.label || label, path: root, spaceId: scope }))
    } catch (reason) { setError(formatError(reason)) }
    finally { setChoosing(false) }
  }
  async function saveRepository() {
    if (!draft || !draft.path || !draft.label.trim()) { setError(t('请输入仓库名称并选择目录。', 'Enter a repository name and choose a folder.')); return }
    if (registry.repositories.some(item => item.id !== draft.id && item.spaceId === scope && item.path.toLocaleLowerCase() === draft.path.toLocaleLowerCase())) { setError(t('当前范围已登记此目录。', 'This folder is already registered for this scope.')); return }
    const previous = registry.repositories.find(item => item.id === draft.id)
    if (scope && previous && previous.path !== draft.path && defaults[scope] === previous.path) {
      if (!await setDefault(null)) return
    }
    const next = { ...draft, label: draft.label.trim(), spaceId: scope }
    if (persist({ ...registry, repositories: [...registry.repositories.filter(item => item.id !== next.id), next] })) { setDraft(undefined); setNotice(t('仓库目录已登记。', 'Repository folder registered.')) }
  }
  async function setDefault(path: string | null): Promise<boolean> {
    if (!scope || savingDefault) return false
    setSavingDefault(true); setError(''); setNotice('')
    try {
      await api.setSpaceGitRepository(scope, path)
      setNotice(path ? t('已设置空间默认仓库。', 'Default repository set for this space.') : t('已清除空间默认仓库。', 'Default repository cleared for this space.'))
      return true
    } catch (reason) { setError(formatError(reason)); return false }
    finally { setSavingDefault(false) }
  }
  async function removeRepository(item: RegisteredRepository) {
    if (removePending) return
    setRemovePending(true)
    try {
      if (scope && defaults[scope] === item.path && !await setDefault(null)) return
      if (persist({ ...registry, repositories: registry.repositories.filter(repo => repo.id !== item.id) })) setRemoving(undefined)
    } finally { setRemovePending(false) }
  }
  async function saveAuthor() {
    if (author.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(author.email)) { setError(t('请输入有效的作者邮箱。', 'Enter a valid author email address.')); return }
    if (/[\r\n]/.test(author.name + author.email + author.coauthor)) { setError(t('作者设置不能包含换行。', 'Use a single line for each author setting.')); return }
    const next = scope ? { ...registry, spaceAuthors: { ...registry.spaceAuthors, [scope]: author } } : { ...registry, globalAuthor: author }
    try {
      await api.setGitAuthorSettings(scope || undefined, author)
      setSavedAuthors(previous => scope ? { global: previous?.global ?? registry.globalAuthor, spaces: { ...previous?.spaces, [scope]: author } } : { global: author, spaces: previous?.spaces ?? {} })
      if (persist(next)) setNotice(t('作者偏好已保存。', 'Author preferences saved.'))
    } catch (reason) { setError(formatError(reason)) }
  }
  const title = t('Git 仓库与设置', 'Git repositories and settings')
  const backButton = back && <Button type="button" variant="ghost" onClick={back}>{t('返回空间设置', 'Back to space settings')}</Button>
  if (spaceId && !selectedSpace) return <section className="git-settings" aria-label={title}>
    {backButton}<h1>{title}</h1><p role="status" data-feedback="warning">{t('空间不可用，或你已失去访问权限。', 'This space is unavailable or you no longer have access.')}</p>
  </section>
  return <section className="git-settings" aria-label={title}>
    {backButton}<h1>{title}</h1>
    {!spaceId && (!sharedAuthors || !openSpace) && <label>{t('设置范围', 'Settings scope')}<Select aria-label={t('设置范围', 'Settings scope')} value={scope} disabled={choosing || savingDefault || removePending} onChange={event => selectScope(event.target.value)}><option value="">{t('全局', 'Global')}</option>{spaces.map(space => <option key={space.id} value={space.id}>{space.name}</option>)}</Select></label>}
    {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}{notice && <FeedbackNotice message={notice} />}
    {!scope && authorEditor}
    <section className="git-settings-card"><div className="git-settings-heading"><h2>{selectedSpace ? t(`${selectedSpace.name}的目录`, `Folders in ${selectedSpace.name}`) : t('全局目录', 'Global folders')}</h2><Button type="button" className="secondary-button" onClick={() => { setDraft({ id: crypto.randomUUID(), label: '', path: '', spaceId: scope }); setError(''); setNotice('') }}><Plus size={15} />{t('登记目录', 'Register folder')}</Button></div>
      {scope && <><p className="team-muted">{t('空间默认仓库仅用于此设备上没有独立仓库配置的新 Agent 会话。', 'New Agent conversations use this repository on this device when the Agent has no repository of its own.')}</p>
        {defaults[scope] && <div className="git-default-repository"><span>{t('当前默认：', 'Current default: ')}{defaults[scope]}</span><Button type="button" variant="outline" disabled={!writable || savingDefault || removePending} onClick={() => void setDefault(null)}>{t('清除默认', 'Clear default')}</Button></div>}
      </>}
      {!visible.length && <p className="team-muted">{t('此范围尚未登记目录。', 'No folders registered for this scope.')}</p>}
      {visible.map(item => <div className="git-repo-row" key={item.id}><FolderGit2 size={17} /><div><strong>{item.label}</strong><small>{item.path}</small></div>
        {scope && <Button type="button" variant="outline" disabled={!writable || savingDefault || removePending || defaults[scope] === item.path} onClick={() => void setDefault(item.path)}>{defaults[scope] === item.path ? t('空间默认', 'Space default') : t('设为空间默认', 'Set as space default')}</Button>}
        {useRepository && <Button type="button" className="secondary-button" onClick={() => useRepository(item.path)}>{t('用作工作目录', 'Use as working folder')}</Button>}
        <Button type="button" className="secondary-button" disabled={savingDefault} onClick={() => { setDraft({ ...item }); setError(''); setNotice('') }}>{t('编辑', 'Edit')}</Button>
        <Button type="button" className="icon-button" aria-label={t(`移除 ${item.label}`, `Remove ${item.label}`)} disabled={savingDefault || removePending || (!writable && defaults[scope] === item.path)} onClick={() => setRemoving(item)}><Trash2 size={15} /></Button>
      </div>)}
      {draft && <div className="git-repo-draft"><label>{t('名称', 'Name')}<Input value={draft.label} maxLength={160} onChange={event => setDraft({ ...draft, label: event.target.value })} /></label>
        <div><span>{t('本机目录', 'Local folder')}</span><p>{choosing ? t('正在校验目录…', 'Checking folder…') : draft.path || t('尚未选择目录', 'No folder selected')}</p><Button type="button" className="secondary-button" disabled={choosing} onClick={() => void choose()}>{t('选择目录', 'Choose folder')}</Button></div>
        <div className="team-actions"><Button type="button" className="secondary-button" disabled={choosing} onClick={() => { setDraft(undefined); setError('') }}>{t('取消', 'Cancel')}</Button><Button type="button" className="team-primary" disabled={choosing || !draft.path || !draft.label.trim()} onClick={() => void saveRepository()}>{t('保存登记', 'Save registration')}</Button></div>
      </div>}
    </section>
    {scope && authorEditor}
    {!sharedAuthors && <section className="git-settings-card"><h2>{selectedSpace ? t(`${selectedSpace.name}作者偏好`, `Author preferences for ${selectedSpace.name}`) : t('全局作者偏好', 'Global author preferences')}</h2>
      <p className="team-muted">{scope ? t('留空表示使用全局偏好。', 'Leave a field blank to use the global preference.') : t('作为新建受管理克隆仓库的默认作者设置。', 'Defaults for newly managed repository clones.')}</p>
      <label>{t('提交者名称', 'Author name')}<Input disabled={!writable} maxLength={160} value={author.name} placeholder={scope ? registry.globalAuthor.name || t('继承全局设置', 'Inherit global setting') : t('未设置', 'Not set')} onChange={event => setAuthor({ ...author, name: event.target.value })} /></label>
      <label>{t('提交者邮箱', 'Author email')}<Input disabled={!writable} type="email" maxLength={254} value={author.email} placeholder={scope ? registry.globalAuthor.email || t('继承全局设置', 'Inherit global setting') : t('未设置', 'Not set')} onChange={event => setAuthor({ ...author, email: event.target.value })} /></label>
      <label>{t('Co-authored-by 签名', 'Co-authored-by signature')}<Input disabled={!writable} maxLength={300} value={author.coauthor} placeholder={scope ? registry.globalAuthor.coauthor || t('继承全局设置', 'Inherit global setting') : t('姓名 <邮箱>（可选）', 'Name <email> (optional)')} onChange={event => setAuthor({ ...author, coauthor: event.target.value })} /></label>
      <Button type="button" className="secondary-button" disabled={!writable} onClick={() => void saveAuthor()}>{t('保存作者偏好', 'Save author preferences')}</Button>
    </section>}
    {removing && <Modal title={t('移除仓库登记', 'Remove repository registration')} onClose={() => { if (!removePending) setRemoving(undefined) }}>
      <div className="team-form"><p>{t(`移除「${removing.label}」的本机登记？目录中的文件会保留。`, `Remove the local registration for “${removing.label}”? The folder and its files will stay on this device.`)}{scope && defaults[scope] === removing.path && t('该仓库的空间默认设置也会清除。', ' This also clears the space default.')}</p>
        <div className="team-actions"><Button type="button" variant="outline" data-initial-focus disabled={removePending} onClick={() => setRemoving(undefined)}>{t('取消', 'Cancel')}</Button>
        <Button type="button" variant="destructive" disabled={removePending} onClick={() => void removeRepository(removing)}>{removePending ? t('正在移除…', 'Removing…') : t('移除登记', 'Remove registration')}</Button></div>
      </div>
    </Modal>}
    {!scope && <section className="git-settings-card"><h2>{t('各空间 Git 仓库与设置', 'Space Git repositories and settings')}</h2>{spaces.length ? spaces.map(space => {
      const count = registry.repositories.filter(repo => repo.spaceId === space.id).length
      return <Button type="button" className="git-space-row" key={space.id} onClick={() => {
      if (openSpace) openSpace(space.id)
      else selectScope(space.id)
      }}><span>{space.name}</span><small>{t(`${count} 个登记目录`, `${count} registered ${count === 1 ? 'folder' : 'folders'}`)} ›</small></Button>
    }) : <p className="team-muted">{t('暂无可访问空间。', 'No accessible spaces.')}</p>}</section>}
  </section>
}
