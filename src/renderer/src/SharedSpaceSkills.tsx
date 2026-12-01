import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useState } from 'react'
import { maxAgentSkills } from '../../shared/assistant'
import { maxSkillBytes } from '../../shared/ecosystem'
import { formatSkillMarkdown, maxPackageBytes } from '../../shared/skill-package'
import type { SharedSkillBinding, SharedSpaceSkillDetail } from '../../shared/space-skills'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Textarea } from './ui-kit/Textarea'
import { Checkbox } from './ui-kit/Checkbox'
import { Modal } from './Modal'
import { useWorkspaceAction } from './workspace-ui'

type Props = { api: AssistantApi; spaceId: string; item?: SharedSpaceSkillDetail; allowed: boolean; reload?: () => void; reloadError?: string; close: () => void; saved: (item: SharedSpaceSkillDetail) => void }
export function SharedSkillEditor({ api, spaceId, item, allowed, reload, reloadError, close, saved }: Props) {
  const [name, setName] = useState(item?.name ?? '')
  const [description, setDescription] = useState(item?.description ?? '')
  const [body, setBody] = useState(item?.body ?? '')
  const { pending, error, run } = useWorkspaceAction()
  const markdown = item?.fileCount ? formatSkillMarkdown({ name, description, body }) : body.trim()
  const mainSize = new TextEncoder().encode(markdown).byteLength
  const tooLong = mainSize > maxSkillBytes
  const packageTooLarge = item?.supportFiles && mainSize + item.supportFiles.reduce((total, file) => total + file.size, 0) > maxPackageBytes
  const canSave = allowed && !!name.trim() && !!body.trim() && !tooLong && !packageTooLarge

  function save() {
    if (pending || !canSave) return
    void run(async () => {
      const input = { name, description, body }
      const result = await api.workspaceCommand(item
        ? { type: 'spaceSkill.update', spaceId, id: item.id, ifRevision: item.revision, input }
        : { type: 'spaceSkill.create', spaceId, input })
      if (!result.sharedSpaceSkill) throw new Error('无法确认共享技能已保存。')
      saved(result.sharedSpaceSkill)
    })
  }

  return <Modal title={item ? '编辑共享技能' : '创建共享技能'} onClose={() => { if (!pending) close() }}>
    <form className="team-form" onSubmit={event => { event.preventDefault(); event.stopPropagation(); save() }}>
      <p className="team-muted">空间成员可以查看技能，Agent 管理者可以将它绑定到 Agent。</p>
      {!allowed && <p role="alert" className="team-error" data-feedback="error">权限或技能版本已变更。{reload ? '重新载入会放弃当前草稿。' : '请关闭此窗口。'}</p>}
      {!allowed && reload && <Button type="button" variant="outline" disabled={pending} onClick={reload}>重新载入共享技能</Button>}
      <label>名称<Input aria-label="共享技能名称" data-initial-focus required maxLength={80} value={name} disabled={pending} onChange={event => setName(event.target.value)} /></label>
      <label>简介<Textarea aria-label="共享技能简介" maxLength={500} value={description} disabled={pending} onChange={event => setDescription(event.target.value)} /></label>
      <label>SKILL.md 正文<Textarea aria-label="共享技能正文" rows={9} required value={body} disabled={pending} onChange={event => setBody(event.target.value)} /></label>
      {tooLong && <p className="team-error" role="alert" data-feedback="error">{item?.fileCount ? 'SKILL.md 须在 16 KB 以内。' : '正文须在 16 KB 以内。'}</p>}
      {packageTooLarge && <p className="team-error" role="alert" data-feedback="error">正文和辅助文件合计须在 4 MB 以内。</p>}
      {(error || reloadError) && <p className="team-error" role="alert" data-feedback="error">{error || reloadError}</p>}
      <div className="team-actions">
        <Button type="button" variant="outline" disabled={pending} onClick={close}>取消</Button>
        <Button type="submit" variant="primary" disabled={pending || !canSave}>保存共享技能</Button>
      </div>
    </form>
  </Modal>
}

export function SharedSkillBindings({ api, snapshot, agentId, spaceId, binding, writable, canCreate }: {
  api: AssistantApi; snapshot: Snapshot; agentId: string; spaceId: string
  binding: SharedSkillBinding; writable: boolean; canCreate: boolean
}) {
  const choices = (snapshot.workspace.sharedSpaceSkills ?? []).filter(skill => skill.spaceId === spaceId)
  const [draft, setDraft] = useState<SharedSkillBinding>()
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const { pending, error, run, clearError } = useWorkspaceAction()
  const ids = writable ? draft?.skillIds ?? binding.skillIds : binding.skillIds
  const stale = writable && !!draft && draft.revision !== binding.revision
  const unavailable = ids.some(id => !choices.some(skill => skill.id === id))
  const needle = query.trim().toLocaleLowerCase()
  const available = writable ? choices : choices.filter(skill => ids.includes(skill.id))
  const visible = available.filter(skill => `${skill.name} ${skill.description}`.toLocaleLowerCase().includes(needle))

  function toggle(id: string, checked: boolean) {
    const next = checked ? [...ids, id] : ids.filter(skillId => skillId !== id)
    const bindingsMatch = next.length === binding.skillIds.length && next.every(skillId => binding.skillIds.includes(skillId))
    clearError()
    setDraft(bindingsMatch ? undefined : { skillIds: next, revision: binding.revision })
  }

  function save() {
    if (!draft || !writable || stale || unavailable) return
    void run(async () => {
      await api.workspaceCommand({ type: 'agent.sharedSkills', id: agentId, skillIds: draft.skillIds, ifRevision: draft.revision })
      const latest = (await api.snapshot()).agents.find(agent => agent.id === agentId)?.authorization.sharedSkills
      if (!latest || latest.revision <= draft.revision) throw new Error('无法确认共享技能绑定已保存。')
      setDraft(undefined)
    })
  }

  return <div className="team-form" aria-label="空间共享技能">
    <strong>空间共享技能</strong>
    {writable && available.length > 0 && <Input type="search" aria-label="搜索共享技能" placeholder="搜索共享技能" value={query} onChange={event => setQuery(event.target.value)} />}
    {visible.map(skill => <label key={skill.id} className="team-checkbox">
      <Checkbox aria-label={`选择共享技能 ${skill.name}`} checked={ids.includes(skill.id)}
        disabled={!writable || pending || stale || (ids.length >= maxAgentSkills && !ids.includes(skill.id))}
        onCheckedChange={checked => toggle(skill.id, checked === true)} />
      <span>{skill.name}</span>
    </label>)}
    {!available.length && <p className="team-muted">{writable ? '当前空间暂无共享技能。' : '此 Agent 还没有绑定空间共享技能。'}</p>}
    {canCreate && !choices.length && <Button type="button" variant="outline" onClick={() => setCreating(true)}>创建空间共享技能</Button>}
    {!!available.length && !visible.length && <p className="team-muted">没有匹配的共享技能。</p>}
    {writable && ids.length >= maxAgentSkills && <p className="team-muted">此 Agent 已达到 {maxAgentSkills} 项共享技能的绑定上限。</p>}
    {unavailable && <p role="alert" className="team-error" data-feedback="error">部分已选技能已不可访问。</p>}
    {stale && <p role="alert" className="team-error" data-feedback="error">共享技能绑定已更改，请重新载入。</p>}
    {error && <p role="alert" className="team-error" data-feedback="error">{error}</p>}
    {stale ? <Button type="button" variant="outline" onClick={() => { setDraft(undefined); clearError() }}>重新载入共享绑定</Button>
      : writable && choices.length > 0 && <Button type="button" variant="outline" disabled={pending || !draft || unavailable} onClick={save}>保存共享技能绑定</Button>}
    {creating && <SharedSkillEditor api={api} spaceId={spaceId} allowed={canCreate} close={() => setCreating(false)} saved={() => { setCreating(false); setQuery('') }} />}
  </div>
}
