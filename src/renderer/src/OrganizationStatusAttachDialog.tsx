import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useMemo, useState } from 'react'
import { defaultProjectConfig, taskStatusDefinitionKey } from '../../shared/project'
import type { ProjectView, TaskStatus } from '../../shared/project'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Input } from './ui-kit/Input'
import { TaskTypeIconMark } from './TaskTypeIconPicker'
import { formatError } from './workspace-ui'
import './organization-field-attach.css'

type Target = { spaceId: string; typeId: string; ifRevision: number; ifBindingRevision: number | null }
const targetKey = (spaceId: string, typeId: string) => JSON.stringify([spaceId, typeId])

export function OrganizationStatusAttachDialog({ api, snapshot, project, status, created, mode = 'attach', close, attached }: {
  api: AssistantApi; snapshot: Snapshot; project: ProjectView; status: TaskStatus; created?: boolean; mode?: 'attach' | 'detach'
  close: () => void; attached?: (count: number) => void
}) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Record<string, Target>>({})
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [sourceRevision] = useState(status.revision ?? 0)
  const groups = useMemo(() => snapshot.workspace.spaces.filter(space => !space.archived && space.role === 'admin').flatMap(space => {
    const config = project.configs.find(item => item.spaceId === space.id) ?? defaultProjectConfig(space.id)
    const existing = config.statuses.find(item => item.id === status.id)
    if (mode === 'detach') {
      if (!existing || existing.organizationStatusId !== status.id || existing.allowedTypeIds === undefined) return []
      const types = config.types.filter(type => existing.allowedTypeIds!.includes(type.id))
      return types.length ? [{space, types, binding: existing.bindingRevision ?? 0}] : []
    }
    const compatible = !existing || (existing.organizationStatusId === status.id && existing.allowedTypeIds !== undefined && taskStatusDefinitionKey(existing) === taskStatusDefinitionKey(status))
    if (!compatible || (!existing && config.statuses.length >= 100)) return []
    const types = config.types.filter(type => !(existing?.allowedTypeIds?.includes(type.id) && (!type.statusIds?.length || type.statusIds.includes(status.id))) && (!type.statusIds?.length || type.statusIds.includes(status.id) || type.statusIds.length < 100))
    return types.length ? [{space, types, binding: existing?.bindingRevision ?? (existing ? 0 : null)}] : []
  }), [snapshot.workspace.spaces, project.configs, status, mode])
  const needle = query.trim().toLocaleLowerCase()
  const matching = groups.flatMap(group => {
    const spaceMatch = group.space.name.toLocaleLowerCase().includes(needle)
    const types = group.types.filter(type => spaceMatch || type.name.toLocaleLowerCase().includes(needle))
    return types.length ? [{...group, types}] : []
  })
  const current = new Map(groups.flatMap(group => group.types.map(type => [targetKey(group.space.id, type.id), [type.revision ?? 0, group.binding]] as const)))
  const stale = Object.entries(selected).some(([key, value]) => JSON.stringify(current.get(key)) !== JSON.stringify([value.ifRevision, value.ifBindingRevision]))
  const sourceChanged = mode === 'attach' && (status.revision ?? 0) !== sourceRevision
  const count = Object.keys(selected).length
  function update(spaceId: string, types: typeof groups[number]['types'], binding: number | null, checked: boolean) {
    setSelected(previous => {
      const next = {...previous}
      for (const type of types) {
        const key = targetKey(spaceId, type.id)
        if (checked) next[key] = {spaceId,typeId:type.id,ifRevision:type.revision ?? 0, ifBindingRevision:binding}; else delete next[key]
      }
      return next
    })
  }
  async function submit() {
    if (pending || !count || count > 100 || stale || sourceChanged) return
    setPending(true); setError('')
    try {
      const targets = Object.values(selected)
      const result = mode === 'detach' ? await api.workspaceCommand({ type: 'organization.statusDetach', statusId: status.id, targets: targets.map(target => ({ ...target, ifBindingRevision: target.ifBindingRevision! })) })
        : await api.workspaceCommand({ type: 'organization.statusAttach', statusId: status.id, ifSourceRevision: sourceRevision, targets })
      if (mode === 'attach' && typeof result.attached !== 'number') throw new Error('服务未返回添加数量，请刷新后检查任务类型。')
      attached?.(mode === 'detach' ? targets.length : result.attached!); close()
    } catch (reason) { setError(formatError(reason)) }
    finally { setPending(false) }
  }
  return <Modal title={mode === 'detach' ? `移除 ${status.name} 的类型绑定` : created ? `${status.name} 已创建` : `添加 ${status.name} 到任务类型`} className="organization-field-attach-dialog" onClose={() => { if (!pending) close() }}>
    <div className="organization-field-attach"><p>{mode === 'detach' ? '选择要解除绑定的类型。仍被任务、默认状态或视图使用时，服务会拒绝整个操作。' : '选择可管理空间及其任务类型；定义不兼容的空间不会显示。已绑定但被类型范围排除的状态可重新加入。'}</p>
      <Input data-initial-focus type="search" aria-label="搜索空间或任务类型" placeholder="搜索空间或任务类型" value={query} onChange={event => setQuery(event.target.value)} />
      <div className="organization-field-attach-list">{matching.map(group => {
        const checked = group.types.filter(type => !!selected[targetKey(group.space.id,type.id)]).length
        return <fieldset key={group.space.id}><legend><label><Checkbox aria-label={`选择 ${group.space.name} 中的类型`} checked={checked === group.types.length ? true : checked ? 'indeterminate' : false} disabled={pending} onCheckedChange={value => update(group.space.id,group.types,group.binding,value === true)} />{group.space.name}</label></legend>
          {group.types.map(type => <label key={type.id}><Checkbox aria-label={`${group.space.name} · ${type.name}`} checked={!!selected[targetKey(group.space.id,type.id)]} disabled={pending} onCheckedChange={value => update(group.space.id,[type],group.binding,value === true)} /><TaskTypeIconMark {...type}/><span>{type.name}</span></label>)}
        </fieldset>
      })}{!matching.length && <p className="team-muted">{groups.length ? '没有匹配的空间或任务类型。' : mode === 'detach' ? '没有可解除的类型绑定。' : '没有可添加的任务类型。请确认空间管理权限与状态定义兼容。'}</p>}</div>
      {count > 100 && <p role="alert" className="team-error" data-feedback="error">一次最多选择 100 个任务类型，请减少选择。</p>}
      {sourceChanged && <p role="alert" className="team-error" data-feedback="error">组织状态已更新。请关闭后重新打开。</p>}
      {stale && <p role="alert" className="team-error" data-feedback="error">所选任务类型已有变化。请清空选择后重新选择。</p>}{error && <p role="alert" className="team-error" data-feedback="error">{error}</p>}
      <div className="team-actions">{stale && <Button type="button" disabled={pending} onClick={() => setSelected({})}>清空选择</Button>}<Button type="button" variant="outline" disabled={pending} onClick={close}>{mode === 'detach' ? '取消' : '暂不添加'}</Button><Button type="button" variant="primary" disabled={pending || !count || count > 100 || stale || sourceChanged} onClick={() => void submit()}>{mode === 'detach' ? '移除绑定' : '添加'}{count ? `（${count}）` : ''}</Button></div>
    </div>
  </Modal>
}
