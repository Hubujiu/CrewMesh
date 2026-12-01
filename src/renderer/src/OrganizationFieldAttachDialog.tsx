import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useMemo, useState } from 'react'
import type { ProjectView, TaskField } from '../../shared/project'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Input } from './ui-kit/Input'
import { TaskTypeIconMark } from './TaskTypeIconPicker'
import { formatError } from './workspace-ui'
import { useUiLanguage } from './ui-language'
import './organization-field-attach.css'

type Target = { spaceId: string; typeId: string; ifRevision: number }
const targetKey = (spaceId: string, typeId: string) => JSON.stringify([spaceId, typeId])

export function OrganizationFieldAttachDialog({ api, snapshot, project, field, created, close, attached }: {
  api: AssistantApi; snapshot: Snapshot; project: ProjectView; field: TaskField; created?: boolean
  close: () => void; attached?: (count: number) => void
}) {
  const { t } = useUiLanguage()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Record<string, Target>>({})
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const groups = useMemo(() => snapshot.workspace.spaces.filter(space => !space.archived && space.role === 'admin').flatMap(space => {
    const config = project.configs.find(item => item.spaceId === space.id)
    if (!config?.fields.some(item => item.id === field.id && item.shared && item.kind === field.kind
      && (item.memberScope ?? 'members') === (field.memberScope ?? 'members')
      && JSON.stringify(item.options ?? []) === JSON.stringify(field.options ?? []))) return []
    const types = config.types.filter(type => !type.fieldIds.includes(field.id))
    return types.length ? [{space, types}] : []
  }), [snapshot.workspace.spaces, project.configs, field])
  const needle = query.trim().toLocaleLowerCase()
  const matching = groups.flatMap(group => {
    const spaceMatch = `${group.space.name} ${group.space.key}`.toLocaleLowerCase().includes(needle)
    const types = group.types.filter(type => spaceMatch || type.name.toLocaleLowerCase().includes(needle))
    return types.length ? [{...group, types}] : []
  })
  const current = new Map(groups.flatMap(group => group.types.map(type => [targetKey(group.space.id, type.id), type.revision ?? 0] as const)))
  const stale = Object.entries(selected).some(([key, value]) => current.get(key) !== value.ifRevision)
  const count = Object.keys(selected).length
  function update(spaceId: string, types: typeof groups[number]['types'], checked: boolean) {
    setSelected(previous => {
      const next = {...previous}
      for (const type of types) {
        const key = targetKey(spaceId, type.id)
        if (checked) next[key] = {spaceId,typeId:type.id,ifRevision:type.revision ?? 0}; else delete next[key]
      }
      return next
    })
  }
  async function submit() {
    if (pending || !count || count > 100 || stale) return
    setPending(true); setError('')
    try {
      const result = await api.workspaceCommand({type:'organization.fieldAttach', fieldId:field.id, targets:Object.values(selected)})
      if (typeof result.attached !== 'number') throw new Error(t('请刷新任务类型以确认绑定结果。', 'Refresh the task types to confirm the result.'))
      attached?.(result.attached); close()
    } catch (reason) { setError(formatError(reason)) }
    finally { setPending(false) }
  }
  const searchLabel = t('搜索空间或任务类型', 'Search spaces or task types')
  return <Modal title={created ? t(`${field.name} 已创建`, `${field.name} created`) : t(`添加 ${field.name} 到任务类型`, `Add ${field.name} to task types`)} className="organization-field-attach-dialog" onClose={() => { if (!pending) close() }}>
    <div className="organization-field-attach"><p>{t('选择要添加此字段的任务类型。列表显示已同步字段且你有管理权限的空间。', 'Choose task types from spaces where the field is synced and you can manage task types.')}</p>
      <Input data-initial-focus type="search" aria-label={searchLabel} placeholder={searchLabel} value={query} onChange={event => setQuery(event.target.value)} />
      <div className="organization-field-attach-list">{matching.map(group => {
        const checked = group.types.filter(type => !!selected[targetKey(group.space.id,type.id)]).length
        return <fieldset key={group.space.id}><legend><label><Checkbox aria-label={t(`选择 ${group.space.name} 中的类型`, `Select task types in ${group.space.name}`)} checked={checked === group.types.length ? true : checked ? 'indeterminate' : false} disabled={pending} onCheckedChange={value => update(group.space.id,group.types,value === true)} />{group.space.name}{group.space.key && <small className="team-muted">{group.space.key}</small>}</label></legend>
          {group.types.map(type => <label key={type.id}><Checkbox aria-label={`${group.space.name} · ${type.name}`} checked={!!selected[targetKey(group.space.id,type.id)]} disabled={pending} onCheckedChange={value => update(group.space.id,[type],value === true)} /><TaskTypeIconMark {...type}/><span>{type.name}</span></label>)}
        </fieldset>
      })}{!matching.length && <p className="team-muted">{groups.length ? t('没有匹配的空间或任务类型。', 'No spaces or task types match your search.') : t('请同步字段并确认空间管理权限。', 'Sync the field and check your space permissions to add it to task types.')}</p>}</div>
      {count > 100 && <p role="alert" className="team-error" data-feedback="error">{t('一次最多选择 100 个任务类型。', 'Select up to 100 task types at a time.')}</p>}
      {stale && <p role="alert" className="team-error" data-feedback="error">{t('所选任务类型已有变化。请清空后重新选择。', 'The selected task types changed. Clear your selection and choose again.')}</p>}{error && <p role="alert" className="team-error" data-feedback="error">{error}</p>}
      <div className="team-actions">
        {stale && <Button type="button" disabled={pending} onClick={() => setSelected({})}>{t('清空选择', 'Clear selection')}</Button>}
        <Button type="button" variant="outline" disabled={pending} onClick={close}>{t('暂不添加', 'Skip for now')}</Button>
        <Button type="button" variant="primary" disabled={pending || !count || count > 100 || stale} onClick={() => void submit()}>{count ? t(`添加（${count}）`, `Add (${count})`) : t('添加', 'Add')}</Button>
      </div>
    </div>
  </Modal>
}
