import { FeedbackNotice } from './Feedback'
import { useEffect, useId, useRef, useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowUp, Ellipsis, Layers, Pencil, Plus, Search, X } from './ui-kit/icons'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Textarea } from './ui-kit/Textarea'
import { Select } from './ui-kit/Select'
import { Switch } from './ui-kit/Switch'
import { Checkbox } from './ui-kit/Checkbox'
import { Combobox } from './ui-kit/Combobox'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Sortable, SortableItem, SortableItemHandle } from './ui-kit/Sortable'
import { Modal } from './Modal'
import { TaskTypeIconPicker, TaskTypeIconMark, taskTypeIconDefaults } from './TaskTypeIconPicker'
import { defaultTaskStatus, defaultTaskType, taskFieldKindLabel, taskStatusAvailableToType, taskStatusesForType, taskStatusLabel, taskStatusGroups, taskTypeNameKey } from '../../shared/project'
import { TaskStatusMark } from './TaskStatusPicker'
import type { ProjectConfig, ProjectView, TaskStatusGroup, TaskType, TaskTypeIcon, TaskTypeColor } from '../../shared/project'
import type { ProjectMutation } from './project-ui'
import { useTaskStatusLanguage } from './task-status-language'
import { useUiLanguage } from './ui-language'
import './task-type-settings.css'

type Draft = {
  id?: string; name: string; description: string; gitCommitType: string
  icon: TaskTypeIcon; color: TaskTypeColor; emoji: string | null; image: string | null
  fieldIds: string[]; disabledFieldIds: string[]; statusIds: string[]; enabled: boolean; revision: number
}
function draftOf(item?: TaskType): Draft {
  const appearance = taskTypeIconDefaults(item?.id)
  return { id: item?.id, name: item?.name ?? '', description: item?.description ?? '', gitCommitType: item?.gitCommitType ?? '',
    icon: item?.icon ?? appearance.icon, color: item?.color ?? appearance.color, emoji: item?.emoji ?? null, image: item?.image ?? null,
    fieldIds: item?.fieldIds ?? [], disabledFieldIds: item?.disabledFieldIds ?? [], statusIds: item?.statusIds ?? [], enabled: item?.enabled !== false, revision: item?.revision ?? 0 }
}

function metadata({ fieldIds: _fields, disabledFieldIds: _disabled, statusIds: _statuses, revision: _revision, ...rest }: Draft) {
  return JSON.stringify(rest)
}

function mergeOrderedIds(before: string[], draft: string[], latest: string[], emptyMeansAll = false): string[] | undefined {
  if (JSON.stringify(before) === JSON.stringify(draft)) return latest
  if (JSON.stringify(before) === JSON.stringify(latest) || JSON.stringify(draft) === JSON.stringify(latest)) return draft
  if (!before.every((id, index) => latest[index] === id)) return undefined
  if (emptyMeansAll && !draft.length) return draft
  return [...new Set([...draft, ...latest.slice(before.length)])]
}

function moveId(ids: string[], source: string, target: string): string[] | undefined {
  const from = ids.indexOf(source), to = ids.indexOf(target)
  if (from < 0 || to < 0 || from === to) return undefined
  const ordered = [...ids]
  ordered.splice(from, 1)
  ordered.splice(to, 0, source)
  return ordered
}
const templates = [
  { name: '功能', categories: ['产品', '工程'], description: '规划并交付新的产品能力与增强。', icon: 'lightbulb' as const, color: 'teal' as const, gitCommitType: 'feat' },
  { name: 'Issue', categories: ['产品', '工程', 'IT'], description: '跟踪需要解决的问题、疑问或后续事项。', icon: 'issue' as const, color: 'orange' as const, gitCommitType: 'fix' },
  { name: '工单', categories: ['产品', '工程', 'IT'], description: '跟踪功能、缺陷、改进或其他工作项。', icon: 'archive' as const, color: 'blue' as const, gitCommitType: 'chore' },
  { name: '故事', categories: ['产品', '工程'], description: '从用户视角描述需求。', icon: 'bookmark' as const, color: 'purple' as const, gitCommitType: 'feat' },
  { name: '问题', categories: ['产品'], description: '跟踪待解决的问题。', icon: 'issue' as const, color: 'orange' as const, gitCommitType: 'fix' },
  { name: '测试', categories: ['工程'], description: '记录验证工作。', icon: 'test' as const, color: 'blue' as const, gitCommitType: 'test' },
  { name: '发布', categories: ['工程'], description: '跟踪发布准备与交付。', icon: 'rocket' as const, color: 'purple' as const, gitCommitType: 'chore' },
]

export type TaskTypeTab = 'info' | 'fields' | 'statuses'

export function TaskTypeSettings({ config, project, spaceId, writable, pending, error, mutate, supportsManagement, supportsWorkflow, supportsStatusOrdering, createField, openField, createStatus, initialTypeId, initialTab }: {
  config: ProjectConfig; project: ProjectView; spaceId: string; writable: boolean; pending: boolean; error: string
  mutate: ProjectMutation; supportsManagement: boolean; supportsWorkflow?: boolean; supportsStatusOrdering?: boolean
  createField?: (typeId: string) => void; openField?: (fieldId: string) => void
  createStatus?: (typeId: string, added: (id: string) => void) => void; initialTypeId?: string; initialTab?: TaskTypeTab
}) {
  const locale = useTaskStatusLanguage()
  const { t, language } = useUiLanguage()
  const formId = useId()
  const [initial, setInitial] = useState<Draft | undefined>(() => {
    const linkedType = initialTypeId ? config.types.find(type => type.id === initialTypeId) : undefined
    return linkedType && draftOf(linkedType)
  })
  const [draft, setDraft] = useState(initial)
  const [creating, setCreating] = useState(false)
  const [tab, setTab] = useState<TaskTypeTab>(initial ? initialTab ?? 'fields' : 'info')
  const [query, setQuery] = useState('')
  const [fieldMenu, setFieldMenu] = useState(false)
  const [statusToAdd, setStatusToAdd] = useState<string | null>(null)
  const [category, setCategory] = useState('全部')
  const [templateQuery, setTemplateQuery] = useState('')
  const [notice, setNotice] = useState(initialTypeId && !initial ? '该任务类型已不可用。' : '')
  const fieldDialogTransfer = useRef(false)
  const persisted = draft?.id ? config.types.find(type => type.id === draft.id) : undefined
  const stale = supportsManagement && !!draft?.id && (!persisted || (persisted.revision ?? 0) !== initial?.revision)
  useEffect(() => {
    if (!stale || !persisted || !initial || !draft) return
    const current = draftOf(persisted)
    if (metadata(current) !== metadata(initial)) return
    const fieldIds = mergeOrderedIds(initial.fieldIds, draft.fieldIds, current.fieldIds)
    const statusIds = mergeOrderedIds(initial.statusIds, draft.statusIds, current.statusIds, true)
    const disabledFieldIds = mergeOrderedIds(initial.disabledFieldIds, draft.disabledFieldIds, current.disabledFieldIds)
    if (!fieldIds || !statusIds || !disabledFieldIds) return
    setDraft({ ...draft, revision: current.revision, fieldIds, statusIds, disabledFieldIds: disabledFieldIds.filter(id => fieldIds.includes(id)) })
    setInitial(current)
  }, [stale, persisted, initial, draft])
  function edit(item?: TaskType) {
    const next = draftOf(item)
    setInitial(next); setDraft(next); setCreating(!item); setTab('info'); setQuery(''); setNotice('')
  }
  function close() {
    if (pending) return
    if (draft && JSON.stringify(draft) !== JSON.stringify(initial) && !window.confirm('放弃尚未保存的任务类型修改？')) return
    setDraft(undefined); setCreating(false)
  }
  const matchingTemplates = templates.filter(template => (category === '全部' || template.categories.includes(category)) && `${template.name} ${template.description}`.toLocaleLowerCase().includes(templateQuery.trim().toLocaleLowerCase()))
  const gitPrefix = draft?.gitCommitType.trim() ?? ''
  const validPrefix = !gitPrefix || /^[a-z][a-z0-9-]{0,31}$/.test(gitPrefix)
  function save(value = draft) {
    if (!value || !value.name.trim() || !validPrefix || pending || !writable || stale) return
    mutate({ type: 'project.type', spaceId, id: value.id, name: value.name.trim(), fieldIds: value.fieldIds,
      statusIds: value.statusIds, icon: value.icon, color: value.color,
      ...(supportsManagement ? { description: value.description.trim(), gitCommitType: value.gitCommitType.trim(), enabled: value.enabled,
        emoji: value.emoji, image: value.image, ...(supportsWorkflow ? {disabledFieldIds: value.disabledFieldIds} : {}), ifRevision: value.id ? value.revision : undefined } : {}) }, () => { setDraft(undefined); setCreating(false); setNotice(`已保存任务类型「${value.name.trim()}」。`) })
  }
  const typeIds = config.types.map(type => type.id)
  function reorderType(source: string, target: string) {
    const orderedIds = moveId(typeIds, source, target)
    if (orderedIds) mutate({ type: 'project.typeReorder', spaceId, expectedIds: typeIds, orderedIds })
  }
  function reorderField(source: string, target: string) {
    setDraft(current => {
      const fieldIds = current && moveId(current.fieldIds, source, target)
      return current && fieldIds ? { ...current, fieldIds } : current
    })
  }
  function reorderStatus(group: TaskStatusGroup, expectedIds: string[], source: string, target: string) {
    const orderedIds = moveId(expectedIds, source, target)
    if (orderedIds) mutate({ type: 'project.statusReorder', spaceId, group, expectedIds, orderedIds })
  }
  function toggle(key: 'fieldIds' | 'statusIds', id: string) {
    setDraft(value => value && ({ ...value, [key]: value[key].includes(id) ? value[key].filter(item => item !== id) : [...value[key], id], ...(key === 'fieldIds' && value.fieldIds.includes(id) ? {disabledFieldIds: value.disabledFieldIds.filter(item => item !== id)} : {}) }))
  }
  const permittedStatus = (status: ProjectConfig['statuses'][number]) => taskStatusAvailableToType(status, draft?.id)
  const allowedToAdd = (status: ProjectConfig['statuses'][number]) =>
    permittedStatus(status) && !!draft?.statusIds.length && !draft.statusIds.includes(status.id)
  const statusChoice = statusToAdd ? config.statuses.find(status => status.id === statusToAdd && allowedToAdd(status)) : undefined
  const fieldSearch = query.trim().toLocaleLowerCase()
  const matchedFields = config.fields.filter(field => field.name.toLocaleLowerCase().includes(fieldSearch))
  const information = draft && <div className="task-type-information team-form">
    <div className="task-type-info-row"><div><label htmlFor={`${formId}-name`}><strong>名称</strong></label><small>点击图标可以更改外观。</small></div>
      <div className="task-type-name-row"><TaskTypeIconPicker icon={draft.icon} color={draft.color} emoji={draft.emoji} image={draft.image}
        disabled={!writable || pending} enhanced={supportsManagement} onChange={value => setDraft(current => current && ({ ...current, ...value }))} />
        <Input id={`${formId}-name`} data-initial-focus value={draft.name} disabled={!writable || pending} maxLength={80} onChange={event => setDraft({ ...draft, name: event.target.value })} /></div></div>
    {supportsManagement ? <><div className="task-type-info-row"><div><label htmlFor={`${formId}-description`}><strong>描述（可选）</strong></label><small>展示在任务类型列表和选择器中。</small></div>
      <Textarea id={`${formId}-description`} value={draft.description} disabled={!writable || pending} maxLength={1000} onChange={event => setDraft({ ...draft, description: event.target.value })} /></div>
      <div className="task-type-info-row"><div><label htmlFor={`${formId}-commit`}><strong>Git 提交类型</strong></label><small>复制 Git 提交信息时使用，留空默认使用 feat。</small></div>
        <Input id={`${formId}-commit`} value={draft.gitCommitType} disabled={!writable || pending} maxLength={32} placeholder="feat" onChange={event => setDraft({ ...draft, gitCommitType: event.target.value })} /></div>
      {!validPrefix && <p className="team-error" role="alert" data-feedback="error">以小写字母开头，只能包含小写字母、数字和连字符，最多 32 字符。</p>}</> : <p>升级团队服务后可设置描述及管理类型。</p>}
  </div>
  const defaultStatus = draft?.id ? defaultTaskStatus({ ...config, types: config.types.map(type => type.id === draft.id ? { ...type, statusIds: draft.statusIds } : type) }, draft.id)?.id : undefined
  const fieldPicker = draft && writable && <Popover open={fieldMenu} onOpenChange={open => { if (open) setQuery(''); setFieldMenu(open) }}>
    <PopoverTrigger asChild><Button type="button" variant="outline" size="sm" disabled={pending || stale}><Plus size={14} />{t('添加自定义字段', 'Add custom field')}</Button></PopoverTrigger>
    <PopoverContent className="task-type-field-menu" align="start" aria-label={t('添加自定义字段', 'Add custom field')} onCloseAutoFocus={event => { if (fieldDialogTransfer.current) event.preventDefault(); fieldDialogTransfer.current = false }}>
      <Input aria-label={t('搜索自定义字段', 'Search custom fields')} value={query} onChange={event => setQuery(event.target.value)} placeholder={t('搜索自定义字段', 'Search custom fields')} />
      {matchedFields.map(field => <label key={field.id}><Checkbox checked={draft.fieldIds.includes(field.id)} onCheckedChange={() => toggle('fieldIds', field.id)} />{field.name}</label>)}
      {!matchedFields.length && <p className="team-muted">{fieldSearch ? t('没有匹配的字段。', 'No matching fields.') : t('暂无自定义字段。', 'No custom fields.')}</p>}
      {draft.id && createField && <Button type="button" onClick={() => { fieldDialogTransfer.current = true; setFieldMenu(false); createField(draft.id!) }}>{t('创建自定义字段', 'Create custom field')}</Button>}
    </PopoverContent>
  </Popover>
  if (draft && !creating) return <section className="task-type-settings"><header className="task-type-detail-heading">
    <Button type="button" size="sm" variant="ghost" onClick={close}><ArrowLeft size={15} />{t('返回任务类型', 'Back to task types')}</Button>
    <div><TaskTypeIconMark {...draft} /><h2>{draft.name}</h2></div>
  </header>
    <div className="project-tabs" role="tablist" aria-label={t('任务类型详情', 'Task type details')}>{([['info', t('基本信息', 'Basic information')], ['fields', t('自定义字段', 'Custom fields')], ['statuses', t('状态', 'Statuses')]] as const).map(([id, label]) => <Button type="button" role="tab" aria-label={label} aria-selected={tab === id} key={id} onClick={() => setTab(id)}>{label}
      {id === 'fields' && draft.fieldIds.length > 0 && <span aria-hidden="true">{draft.fieldIds.length}</span>}
      {id === 'statuses' && <span aria-hidden="true">{draft.statusIds.length || config.statuses.filter(permittedStatus).length}</span>}</Button>)}</div>
    {tab === 'info' && information}
    {tab === 'fields' && <><p>{t('此类型任务需要记录的字段。停用字段会保留已有值。', 'Fields recorded for this task type. Disabling a field preserves existing values.')}</p>
      <div className={draft.fieldIds.length ? 'task-type-field-block' : 'task-type-empty'}>
        {draft.fieldIds.length > 0 ? <Sortable ids={draft.fieldIds} move={reorderField}><div className="task-type-choices">
      {draft.fieldIds.map((id, index) => { const field = config.fields.find(item => item.id === id); if (!field) return null
        return <SortableItem id={id} key={id} className="task-type-field-row" disabled={!writable || pending || stale || draft.fieldIds.length < 2}>
          {writable && draft.fieldIds.length > 1 && <SortableItemHandle label={t('调整字段顺序 ' + field.name, 'Reorder field ' + field.name)} />}
          <strong>{field.name}</strong><small>{taskFieldKindLabel(field.kind, language)}</small>
          {supportsWorkflow && writable && <Switch size="sm" aria-label={t(`启用字段 ${field.name}`, `Enable field ${field.name}`)} checked={!draft.disabledFieldIds.includes(id)} disabled={pending} onCheckedChange={checked => setDraft({ ...draft, disabledFieldIds: checked ? draft.disabledFieldIds.filter(value => value !== id) : [...draft.disabledFieldIds, id] })} />}
          {writable && <div className="task-type-row-actions">
            <Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t(`上移字段 ${field.name}`, `Move field up ${field.name}`)} disabled={pending || index === 0} onClick={() => reorderField(id, draft.fieldIds[index - 1])}><ArrowUp size={14}/></Button>
            <Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t(`下移字段 ${field.name}`, `Move field down ${field.name}`)} disabled={pending || index === draft.fieldIds.length - 1} onClick={() => reorderField(id, draft.fieldIds[index + 1])}><ArrowDown size={14}/></Button>
            {openField && !field.shared && <Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t(`编辑 ${field.name}`, `Edit ${field.name}`)} title={t('编辑字段', 'Edit field')} disabled={pending} onClick={() => openField(id)}><Pencil size={14} /></Button>}
            <Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t(`移除 ${field.name}`, `Remove ${field.name}`)} title={t('解除关联', 'Unlink')} disabled={pending} onClick={() => setDraft({ ...draft, fieldIds: draft.fieldIds.filter(value => value !== id), disabledFieldIds: draft.disabledFieldIds.filter(value => value !== id) })}><X size={14} /></Button>
          </div>}</SortableItem> })}
        </div></Sortable> : <>
          <Layers size={20} aria-hidden="true" />
          <strong>{t('暂无自定义字段', 'No custom fields')}</strong>
          {writable && <p>{t('添加字段，为此类任务记录额外信息。', 'Add a field to record more information for this task type.')}</p>}
        </>}
        {fieldPicker}
      </div></>}
    {tab === 'statuses' && !supportsWorkflow && <><label>{t('状态范围', 'Status scope')}<Select aria-label={t('状态范围', 'Status scope')} value={draft.statusIds.length ? 'custom' : 'all'} disabled={!writable || pending} onChange={event => setDraft({ ...draft, statusIds: event.target.value === 'all' ? [] : config.statuses.filter(permittedStatus).map(status => status.id) })}><option value="all">{t('全部状态', 'All statuses')}</option><option value="custom">{t('指定状态', 'Selected statuses')}</option></Select></label>{!!draft.statusIds.length && <div className="task-type-choices">{config.statuses.filter(permittedStatus).map(status => <label key={status.id}><Checkbox checked={draft.statusIds.includes(status.id)} disabled={!writable || pending || (draft.statusIds.length === 1 && draft.statusIds.includes(status.id))} onCheckedChange={() => toggle('statusIds', status.id)} />{taskStatusLabel(status, locale)}</label>)}</div>}</>}
    {tab === 'statuses' && supportsWorkflow && <><div className="task-type-status-toolbar">
      <label>{t('状态范围', 'Status scope')}<Select aria-label={t('状态范围', 'Status scope')} value={draft.statusIds.length ? 'custom' : 'all'} disabled={!writable || pending} onChange={event => setDraft({ ...draft, statusIds: event.target.value === 'all' ? [] : config.statuses.filter(permittedStatus).map(status => status.id) })}><option value="all">{t('全部状态', 'All statuses')}</option><option value="custom">{t('指定状态', 'Selected statuses')}</option></Select></label>
      {writable && <Button type="button" variant="outline" size="sm" disabled={pending || stale} onClick={() => setStatusToAdd('')}><Plus size={14}/>{t('添加状态', 'Add status')}</Button>}
    </div>
      <p>{t('状态顺序与空间的其他任务类型共享。组织状态仅对已绑定的类型可用；要增加绑定，请联系组织管理员。', 'Status order is shared with other task types in this space. Organization statuses are available only to bound types; contact an administrator to add bindings.')}</p>
      {Object.entries(taskStatusGroups).map(([group, label]) => { const groupStatuses = config.statuses.filter(status => status.group === group); const shown = groupStatuses.filter(status => permittedStatus(status) && (!draft.statusIds.length || draft.statusIds.includes(status.id))); if (!shown.length) return null
        const ids = shown.map(status => status.id), groupIds = groupStatuses.map(status => status.id)
        const move = (source: string, target: string) => reorderStatus(shown[0].group, groupIds, source, target)
        return <section key={group} className="task-type-status-group"><h3>{t(label, ({ triage: 'Triage', backlog: 'Backlog', todo: 'To do', doing: 'In progress', done: 'Done', canceled: 'Canceled', duplicate: 'Duplicate' } as Record<string, string>)[group] ?? label)}</h3>
          <Sortable ids={ids} move={move}>{shown.map((status, index) => {
          const name = taskStatusLabel(status, locale)
          const count = project.tasks.filter(task => task.spaceId === spaceId && task.typeId === draft.id && task.status === status.id && !task.archived).length
          return <SortableItem id={status.id} key={status.id} className="task-type-field-row"
            disabled={!writable || !supportsStatusOrdering || pending || shown.length < 2}>
            {writable && supportsStatusOrdering && shown.length > 1 && <SortableItemHandle label={t('调整状态顺序 ' + name, 'Reorder status ' + name)} />}
            <TaskStatusMark status={status} /><strong>{name}{defaultStatus === status.id && <small className="task-type-default-tag">{t('默认', 'Default')}</small>}</strong><small>{t(`${count} 个未归档任务`, `${count} active tasks`)}</small>
            {writable && <div className="task-type-row-actions">
              {supportsStatusOrdering && <><Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t(`上移状态 ${name}`, `Move status up ${name}`)} disabled={pending || index === 0} onClick={() => move(status.id, ids[index - 1])}><ArrowUp size={14}/></Button>
              <Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t(`下移状态 ${name}`, `Move status down ${name}`)} disabled={pending || index === shown.length - 1} onClick={() => move(status.id, ids[index + 1])}><ArrowDown size={14}/></Button></>}
              {draft.statusIds.length > 0 && <Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t(`移除 ${name}`, `Remove ${name}`)} title={t('移出任务类型', 'Remove from task type')} disabled={pending || draft.statusIds.length === 1} onClick={() => toggle('statusIds', status.id)}><X size={14} /></Button>}
            </div>}
          </SortableItem> })}</Sortable></section> })}
      {writable && statusToAdd !== null && <Modal title={t('添加状态', 'Add status')} className="task-type-add-status" onClose={() => setStatusToAdd(null)}>
        <form className="team-form" onSubmit={event => {
          event.preventDefault()
          if (!statusChoice || pending || stale) return
          toggle('statusIds', statusChoice.id)
          setStatusToAdd(null)
        }}>
          <p className="team-muted">{draft.statusIds.length ? t('选择空间中可用的状态。已添加的状态不可再次选择。', 'Choose an available space status. Added statuses cannot be selected again.') : t('此类型已包含全部可用状态。可以在这里新建状态。', 'This type already includes all available statuses. You can create one here.')}</p>
          <Combobox label={t('选择状态', 'Select status')} value={statusToAdd} onValueChange={setStatusToAdd} placeholder={t('选择状态', 'Select status')} searchPlaceholder={t('搜索状态', 'Search statuses')}
            groups={Object.entries(taskStatusGroups).map(([group, label]) => ({
              label: t(label, ({ triage: 'Triage', backlog: 'Backlog', todo: 'To do', doing: 'In progress', done: 'Done', canceled: 'Canceled', duplicate: 'Duplicate' } as Record<string, string>)[group] ?? label),
              options: config.statuses.filter(status => status.group === group && permittedStatus(status)).map(status => ({
                value: status.id, label: taskStatusLabel(status, locale), leading: <TaskStatusMark status={status} />, disabled: !allowedToAdd(status),
              })),
            }))}
            footer={draft.id && createStatus ? closePicker => <Button type="button" variant="ghost" size="sm" onClick={() => {
              closePicker()
              setStatusToAdd(null)
              createStatus(draft.id!, id => setDraft(value => value?.statusIds.length ? { ...value, statusIds: [...new Set([...value.statusIds, id])] } : value))
            }}><Plus size={14} />{t('新建状态', 'Create status')}</Button> : undefined} />
          <div className="team-actions">
            <Button type="button" variant="outline" onClick={() => setStatusToAdd(null)}>{t('取消', 'Cancel')}</Button>
            <Button type="submit" variant="primary" disabled={!statusChoice || pending || stale}>{t('添加状态', 'Add status')}</Button>
          </div>
        </form></Modal>}</>}
    {stale && <p className="team-error" role="alert" data-feedback="error">{t('任务类型已有新修改，返回列表重新打开后可继续编辑。', 'This task type has changed. Return to the list and reopen it to continue.')}</p>}
    {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}{writable && <div className="team-actions"><Button type="button" disabled={pending} onClick={close}>{t('取消', 'Cancel')}</Button><Button type="button" className="team-primary" disabled={pending || stale || !draft.name.trim() || !validPrefix} onClick={() => save()}>{t('保存类型', 'Save type')}</Button></div>}</section>
  return <section className="task-type-settings"><div className="task-type-heading"><div><h2>任务类型</h2><p>管理此空间的任务类型及可用状态。</p></div>{writable && <Button type="button" className="team-primary" onClick={() => edit()}><Plus size={15} />添加任务类型</Button>}</div>
    {!supportsManagement && <p className="team-muted" data-feedback="warning">升级团队服务后可设置默认类型、启用状态和顺序。</p>}{notice && <FeedbackNotice message={notice} />}{error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
    <Sortable ids={typeIds} move={reorderType}><ul className="project-config-list task-type-list">{config.types.map((item, index) => {
      const count = project.tasks.filter(task => task.spaceId === spaceId && task.typeId === item.id && !task.archived).length
      const isDefault = defaultTaskType(config)?.id === item.id
      return <SortableItem key={item.id} id={item.id} asChild disabled={!supportsManagement || !writable || pending || typeIds.length < 2}>
      <li><div className="task-type-row-heading">
        {supportsManagement && writable && typeIds.length > 1 && <SortableItemHandle label={'调整任务类型顺序 ' + item.name} />}
        <TaskTypeIconMark {...item} /><div>
        <strong>{item.name}{isDefault && <small className="task-type-default-tag">{config.defaultTypeId ? '默认' : '默认（自动）'}</small>}</strong>
        {item.description && <small>{item.description}</small>}
        <small>{taskStatusesForType(config, item.id).length} 个状态 · {item.fieldIds.length} 个自定义字段 · {count} 个未归档任务</small>
      </div></div><div className="task-type-actions">
        {supportsManagement && writable && <><Switch size="sm" aria-label={`启用 ${item.name}`} checked={item.enabled !== false} disabled={pending || (item.enabled !== false && (defaultTaskType(config)?.id === item.id || config.types.filter(type => type.enabled !== false).length === 1))} onCheckedChange={enabled => mutate({ type: 'project.type', spaceId, id: item.id, name: item.name, fieldIds: item.fieldIds, statusIds: item.statusIds ?? [], enabled, ifRevision: item.revision ?? 0 })} />
          <DropdownMenu modal={false}><DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="sm" mode="icon" aria-label={`${item.name}更多操作`} disabled={pending}><Ellipsis size={16} /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" aria-label={`${item.name}操作`}>
              <DropdownMenuItem disabled={pending || index === 0} onSelect={() => reorderType(item.id, typeIds[index - 1])}><ArrowUp size={14} />上移</DropdownMenuItem>
              <DropdownMenuItem disabled={pending || index === config.types.length - 1} onSelect={() => reorderType(item.id, typeIds[index + 1])}><ArrowDown size={14} />下移</DropdownMenuItem>
              <DropdownMenuItem disabled={pending || item.enabled === false || config.defaultTypeId === item.id} onSelect={() => mutate({ type: 'project.typeDefault', spaceId, typeId: item.id })}>设为默认</DropdownMenuItem>
            </DropdownMenuContent></DropdownMenu></>}
        <Button type="button" size="sm" variant="outline" aria-label={writable ? t(`编辑任务类型 ${item.name}`, `Edit task type ${item.name}`) : t(`查看任务类型 ${item.name}`, `View task type ${item.name}`)}
          onClick={() => edit(item)}>{writable ? t('编辑', 'Edit') : t('查看', 'View')}</Button></div></li></SortableItem> })}</ul></Sortable>
    {writable && <section className="task-type-recommendations"><div className="task-type-heading"><div><h3>推荐任务类型</h3><p>选择适合此空间的类型，一键添加。</p></div><div className="task-type-template-filters"><label className="task-type-template-search"><Search size={14} aria-hidden="true" /><Input type="search" aria-label="搜索推荐任务类型" placeholder="搜索推荐类型" value={templateQuery} onChange={event => setTemplateQuery(event.target.value)} /></label><Select aria-label="推荐类型分类" value={category} onChange={event => setCategory(event.target.value)}><option>全部</option><option>产品</option><option>工程</option><option>IT</option></Select></div></div>
      {matchingTemplates.length === 0 && <p className="team-muted">没有符合条件的推荐类型。</p>}
      {matchingTemplates.map(template => {
        const exists = config.types.some(type => taskTypeNameKey(type.name) === taskTypeNameKey(template.name))
        return <div className="task-type-template" key={template.name}><TaskTypeIconMark icon={template.icon} color={template.color} /><div><strong>{template.name}</strong><small>{template.description}</small></div><small>{template.categories.join(' / ')}</small><Button type="button" size="sm" disabled={pending || exists} aria-label={exists ? `${template.name}已添加` : `添加 ${template.name}`} onClick={() => {
          mutate({ type: 'project.type', spaceId, name: template.name, fieldIds: [], statusIds: [], createIfAbsent: true, icon: supportsManagement ? template.icon : 'box', color: template.color,
            ...(supportsManagement ? { description: template.description, gitCommitType: template.gitCommitType, enabled: true } : {}) }, result => setNotice(result.updated === 0
            ? `任务类型「${template.name}」已存在。` : `已添加任务类型「${template.name}」。`))
        }}>{exists ? '已添加' : '添加'}</Button></div>
      })}</section>}
    {creating && draft && <Modal title="新增任务类型" onClose={close}><form className="team-form" onSubmit={event => { event.preventDefault(); save() }}>
      {information}{error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="team-actions"><Button type="button" disabled={pending} variant="outline" onClick={close}>取消</Button>
        <Button type="submit" className="team-primary" disabled={pending || !draft.name.trim() || !validPrefix}>保存类型</Button></div>
    </form></Modal>}
  </section>
}
