import type { Snapshot } from '../../shared/application-api'
import { useRef, useState } from 'react'
import { ArrowDown, ArrowUp, CalendarDays, Check, FileText, Hash, Link2, List, ListChecks, Plus, SquareCheck, Trash2, Type, UserRound } from './ui-kit/icons'
import type { FormEvent } from 'react'
import { taskFieldKindLabel, taskFieldKinds, taskMemberScopeAllows, taskTypeColors } from '../../shared/project'
import type { TaskField, TaskFieldKind, TaskFieldValue, TaskMemberScope, TaskTypeColor } from '../../shared/project'
import { taskTypeSwatch } from '../../shared/task-type-appearance'
import type { Space } from '../../shared/workspace'
import { Modal } from './Modal'
import { TaskFieldInput } from './TaskFieldInput'
import { taskMemberFieldChoices } from './project-ui'
import type { ProjectMutation } from './project-ui'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Input } from './ui-kit/Input'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { Select } from './ui-kit/Select'
import { Sortable, SortableItem, SortableItemHandle } from './ui-kit/Sortable'
import { Textarea } from './ui-kit/Textarea'
import { useUiLanguage } from './ui-language'
import './task-field-settings.css'

const kinds = { text: Type, number: Hash, select: List, multiselect: ListChecks, boolean: SquareCheck, date: CalendarDays, member: UserRound, url: Link2, richtext: FileText }
type Option = { id: number; label: string; color?: TaskTypeColor }

export function TaskFieldSettingsDialog({ field, attachToTypeId, space, snapshot, sharedDefaults, defaultShared, enhanced, pending, error, mutate, close, created }: {
  field?: TaskField; attachToTypeId?: string; space: Space; snapshot: Snapshot; sharedDefaults?: boolean; defaultShared?: boolean; enhanced: boolean
  pending: boolean; error: string; mutate: ProjectMutation; close: () => void; created?: (id:string, shared:boolean) => void
}) {
  const { t, language } = useUiLanguage()
  const [initialField] = useState(() => field && { id: field.id, revision: field.revision ?? 0 })
  const stale = !!initialField && snapshot.workspace.supportsTaskFieldRevisions === true && (!field || field.id !== initialField.id || (field.revision ?? 0) !== initialField.revision)
  const [name, setName] = useState(field?.name ?? '')
  const [kind, setKind] = useState<TaskFieldKind>(field?.kind ?? 'text')
  const [description, setDescription] = useState(field?.description ?? '')
  const [value, setValue] = useState<TaskFieldValue | undefined>(field?.defaultValue)
  const [valueTouched, setValueTouched] = useState(false)
  const [memberScope, setMemberScope] = useState<TaskMemberScope>(field?.memberScope ??
    (!field && snapshot.workspace.supportsTaskFieldLibrary ? 'all' : 'members'))
  const [shared, setShared] = useState(field ? field.shared === true : defaultShared === true)
  const [rows, setRows] = useState<Option[]>(() => field?.options?.map((label, id) => ({ id, label, color: Object.hasOwn(field.optionColors ?? {}, label) ? field.optionColors?.[label] : undefined })) ?? [])
  const nextId = useRef(rows.length)
  const optionInputs = useRef(new Map<number, HTMLInputElement>())
  const choiceKind = kind === 'select' || kind === 'multiselect'
  const options = choiceKind ? rows.map(row => row.label.trim()).filter(Boolean) : undefined
  const duplicates = !!options && new Set(options).size !== options.length
  const defaultMembersOnly = sharedDefaults && !snapshot.workspace.supportsTaskFieldLibrary && kind === 'member' && memberScope !== 'members'
  const optionColors = enhanced && options ? Object.fromEntries(rows.flatMap(row => row.color && row.label.trim() ? [[row.label.trim(), row.color]] : [])) : undefined
  const members = sharedDefaults && snapshot.workspace.supportsTaskFieldLibrary ? snapshot.workspace.members : space.members ?? []
  const fieldChoices = taskMemberFieldChoices(snapshot, sharedDefaults ? undefined : space.id)
  const draft: TaskField = { id: field?.id ?? '', name: t('字段默认值', 'Field default value'), kind, options: options && [...new Set(options)], memberScope, optionColors }
  const kindLabel = t('字段类型', 'Field type')
  const scopeLabel = t('可选择对象', 'Available entries')

  function selectKind(next: TaskFieldKind) {
    setKind(next)
    setValue(undefined); setValueTouched(true)
    if ((next === 'select' || next === 'multiselect') && !rows.length) setRows([0, 1].map(() => ({ id: nextId.current++, label: '' })))
  }

  function chooseMemberScope(next: TaskMemberScope) {
    setMemberScope(next)
    if (typeof value === 'string' && !taskMemberScopeAllows(next, value)) {
      setValue(undefined)
      setValueTouched(true)
    }
  }

  function updateOption(row: Option, label: string | null) {
    const oldLabel = row.label.trim(), newLabel = label?.trim() ?? ''
    setRows(current => label === null ? current.filter(option => option.id !== row.id) : current.map(option => option.id === row.id ? { ...option, label } : option))
    if (!oldLabel || oldLabel === newLabel) return
    if (value === oldLabel || Array.isArray(value) && value.includes(oldLabel)) setValueTouched(true)
    setValue(current => Array.isArray(current) ? [...new Set(current.flatMap(item => item !== oldLabel ? [item] : newLabel ? [newLabel] : []))]
      : current === oldLabel ? newLabel || undefined : current)
  }

  function move(id: number, to: number) {
    setRows(current => {
      const from = current.findIndex(row => row.id === id)
      if (from < 0 || to < 0 || to >= current.length || from === to) return current
      const next = current.slice()
      const [row] = next.splice(from, 1)
      next.splice(to, 0, row)
      return next
    })
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (pending || stale || !name.trim() || duplicates || (choiceKind && !options?.length)) return
    const clearsDefault = snapshot.workspace.supportsTaskFieldLibrary && field && valueTouched && value === undefined
    mutate({ type: 'project.field', spaceId: space.id, id: field?.id, ...(initialField && snapshot.workspace.supportsTaskFieldRevisions ? { ifRevision: initialField.revision } : {}), name, kind, options,
      ...(clearsDefault ? { clearDefaultValue: true } : { defaultValue: defaultMembersOnly ? undefined : value }),
      memberScope: kind === 'member' ? memberScope : undefined, syncExisting: sharedDefaults ? shared : undefined,
      ...(enhanced ? { description, optionColors, attachToTypeId } : {}),
    }, result => { close(); if (!field && result.id) created?.(result.id, shared) })
  }

  return <Modal title={initialField ? t('编辑自定义字段', 'Edit custom field') : t('创建自定义字段', 'Create custom field')} onClose={() => { if (!pending) close() }} className="task-field-settings-dialog">
    <form className="team-form task-field-settings-form" onSubmit={submit}>
      <div className="task-field-settings-scroll"><fieldset className="task-field-settings-content" disabled={pending}>
        <label>{t('名称', 'Name')}<Input data-initial-focus required maxLength={80} value={name} onChange={event => setName(event.target.value)} /></label>
        <label>{kindLabel}<Select aria-label={kindLabel} value={kind} disabled={pending} onChange={event => selectKind(event.target.value as TaskFieldKind)}>
          {(Object.keys(taskFieldKinds) as TaskFieldKind[]).map(id => { const Icon = kinds[id]; return <option key={id} value={id}><Icon className="task-field-kind-icon" size={15} aria-hidden="true" />{taskFieldKindLabel(id, language)}</option> })}
        </Select></label>
        {kind === 'member' && <label>{scopeLabel}<Select aria-label={scopeLabel} value={memberScope} disabled={pending} onChange={event => chooseMemberScope(event.target.value as TaskMemberScope)}>
          <option value="all">{t('成员、Agent 和小队', 'Members, agents and crews')}</option><option value="members">{t('仅成员', 'Members only')}</option><option value="agents">{t('仅 Agent', 'Agents only')}</option><option value="crews">{t('仅小队', 'Crews only')}</option>
        </Select></label>}
        {choiceKind && <fieldset className="task-field-options"><legend>{t('选项', 'Options')}</legend>
          <Sortable ids={rows.map(row => String(row.id))} move={(from, to) => move(Number(from), rows.findIndex(row => String(row.id) === to))}>
          {rows.map((row, index) => <SortableItem className="task-field-option-row" key={row.id} id={String(row.id)} disabled={pending || rows.length < 2}>
            <SortableItemHandle label={t(`调整选项 ${index + 1} 顺序`, `Reorder option ${index + 1}`)} />
            {enhanced && <Popover><PopoverTrigger asChild><Button type="button" variant="ghost" size="icon" aria-label={t(`选项 ${index + 1} 颜色`, `Color for option ${index + 1}`)} disabled={pending}>
              <span className="task-field-option-dot" style={{ background: row.color ? taskTypeSwatch[row.color].color : 'var(--line)' }} />
            </Button></PopoverTrigger><PopoverContent align="start" className="task-field-colors" aria-label={t('选项背景颜色', 'Option color')}>
              {[...taskTypeColors, undefined].map(color => {
                const colorLabel = color ? t(taskTypeSwatch[color].name, color[0].toUpperCase() + color.slice(1)) : t('无颜色', 'No color')
                return <Button type="button" variant="ghost" size="icon" key={color ?? 'none'} title={colorLabel}
                aria-label={colorLabel} aria-pressed={row.color === color} disabled={pending}
                onClick={() => setRows(current => current.map(option => option.id === row.id ? { ...option, color } : option))}>
                <span className="task-field-option-dot" style={{ background: color ? taskTypeSwatch[color].color : 'var(--line)' }}>{row.color === color && <Check size={11} />}</span>
              </Button>})}
            </PopoverContent></Popover>}
            <Input ref={element => { if (element) optionInputs.current.set(row.id, element); else optionInputs.current.delete(row.id) }} variant="sm" aria-label={t(`选项 ${index + 1}`, `Option ${index + 1}`)} placeholder={t('选项名称', 'Option name')} maxLength={80} value={row.label} onChange={event => updateOption(row, event.target.value)} />
            <Button type="button" variant="ghost" size="icon" disabled={!index} aria-label={t(`上移选项 ${index + 1}`, `Move option ${index + 1} up`)} onClick={() => move(row.id, index - 1)}><ArrowUp size={14} /></Button>
            <Button type="button" variant="ghost" size="icon" disabled={index === rows.length - 1} aria-label={t(`下移选项 ${index + 1}`, `Move option ${index + 1} down`)} onClick={() => move(row.id, index + 1)}><ArrowDown size={14} /></Button>
            <Button type="button" variant="ghost" size="icon" aria-label={t(`删除选项 ${index + 1}`, `Delete option ${index + 1}`)} onClick={() => updateOption(row, null)}><Trash2 size={14} /></Button>
          </SortableItem>)}</Sortable>
          <Button type="button" size="sm" variant="outline" disabled={rows.length >= 60} onClick={() => { const id = nextId.current++; setRows(current => [...current, { id, label: '' }]); requestAnimationFrame(() => optionInputs.current.get(id)?.focus()) }}><Plus size={14} />{t('添加选项', 'Add option')}</Button>
          {duplicates && <p className="team-error" role="alert" data-feedback="error">{t('选项名称需唯一。', 'Use a unique name for each option.')}</p>}
        </fieldset>}
        {snapshot.workspace.supportsTaskFieldLibrary && field?.hasHiddenDefault && !valueTouched && <p className="team-muted">{t('默认值已隐藏。留空可保留现有值。', 'The current default is hidden. Leave the input blank to keep it.')}</p>}
        {!defaultMembersOnly && <fieldset><legend>{t('默认值（选填）', 'Default value (optional)')}</legend>{!choiceKind || options?.length
          ? <TaskFieldInput field={draft} value={value} onChange={next => { setValue(next); setValueTouched(true) }} members={members} {...fieldChoices} />
          : <p className="team-muted">{t('先添加可选项。', 'Add an option first.')}</p>}{snapshot.workspace.supportsTaskFieldLibrary && field && <Button type="button" variant="outline" onClick={() => { setValue(undefined); setValueTouched(true) }}>{t('清除默认值', 'Clear default')}</Button>}</fieldset>}
        {enhanced && <label>{t('描述（选填）', 'Description (optional)')}<Textarea value={description} rows={3} maxLength={1000} onChange={event => setDescription(event.target.value)} /></label>}
        {sharedDefaults && <><label className="task-field-settings-share"><Checkbox checked={shared} onCheckedChange={next => setShared(next === true)} />{t('同步到现有和新建空间', 'Sync to existing and new spaces')}</label>{initialField && field?.shared !== true && shared && <p className="team-muted">{t('恢复同步时会检查空间中的字段定义。', 'Resuming sync checks existing field definitions in each space.')}</p>}</>}
      </fieldset></div>
      {stale && <p className="team-error" role="alert" data-feedback="error">{t('字段已有新修改，请关闭后重新打开。', 'The field was updated. Open the editor again to load the latest values.')}</p>}
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="team-actions task-field-settings-actions"><Button type="button" variant="outline" disabled={pending} onClick={close}>{t('取消', 'Cancel')}</Button>
        <Button type="submit" variant="primary" disabled={pending || stale || !name.trim() || duplicates || (choiceKind && !options?.length)}>{t('保存', 'Save')}</Button></div>
    </form>
  </Modal>
}
