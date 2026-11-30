import { useUiLanguage } from './ui-language'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Input } from './ui-kit/Input'
import { Switch } from './ui-kit/Switch'
import { Select } from './ui-kit/Select'
import { DateField } from './ui-kit/DateField'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui-kit/Collapsible'
import { useId, useRef, useState } from 'react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { Archive, Bell, Bot, Boxes, Braces, CalendarDays, CalendarRange, ChevronLeft, ChevronRight, CircleDot, Flag, GitFork, Plus, Search, SlidersHorizontal, Star, Tag, Type, UserRound, Users, X } from './ui-kit/icons'
import { taskFilterChoices } from '../../shared/project'
import type { TaskChoiceFilter, TaskDateFilter, TaskField, TaskFilters as Filters } from '../../shared/project'
import { assigneeFacetContains, replaceAssigneeFacet } from './task-filter-assignees'
import { taskTypeSwatch } from '../../shared/task-type-appearance'
import { maxTriageSubscribers } from './TriageDisplayOptions'
import type { TaskFilterOption } from './task-filter-options'
import './task-filters.css'

type Category = TaskChoiceFilter | 'query' | 'date' | 'field' | 'visibility' | 'agent' | 'crew' | 'subscriber'

const categories = [
  { key: 'status', label: '状态', Icon: CircleDot },
  { key: 'priority', label: '优先级', Icon: Flag },
  { key: 'typeId', label: '任务类型', Icon: Type },
  { key: 'assignee', label: '处理人', Icon: UserRound },
  { key: 'agent', label: 'Agent', Icon: Bot },
  { key: 'crew', label: '小队', Icon: Users },
  { key: 'subscriber', label: '订阅者', Icon: Bell },
  { key: 'labelId', label: '标签', Icon: Tag },
  { key: 'query', label: '内容', Icon: Search },
  { key: 'relationTypeId', label: '关联关系', Icon: GitFork },
  { key: 'date', label: '日期', Icon: CalendarDays },
  { key: 'creatorId', label: '创建者', Icon: UserRound },
  { key: 'epicId', label: '专项', Icon: Boxes },
  { key: 'iterationId', label: '迭代', Icon: CalendarRange },
  { key: 'field', label: '自定义字段', Icon: Braces },
  { key: 'visibility', label: '显示范围', Icon: Archive },
] as const satisfies { key: Category; label: string; Icon: typeof CircleDot }[]
const triageCategories = [...categories.slice(1), categories[0]]

export function TaskAssigneeScope({ filters, options, change, label, className }: {
  filters: Filters; options: TaskFilterOption[]; change: (next: Filters) => void; label: string; className?: string
}) {
  const { t } = useUiLanguage()
  const selected = taskFilterChoices(filters, 'assignee')
  const value = selected.length > 1 ? '__multiple' : selected[0] ?? ''
  const unavailable = selected.length === 1 && !options.some(option => option.id === value)
  return <Select className={className} aria-label={label} value={value} onChange={event => {
    const next = event.target.value
    change({ ...filters, assignee: undefined, choices: { ...filters.choices, assignee: next ? [next] : [] } })
  }}>
    <option value="">{t('所有人', 'Everyone')}</option>
    {selected.length > 1 && <option value="__multiple" disabled>{t(`${selected.length} 个处理人选项`, `${selected.length} assignee options`)}</option>}
    {unavailable && <option value={value} disabled>{t('处理人不可用', 'Assignee unavailable')}</option>}
    {options.map(option => <option value={option.id} key={option.id}>{option.name}</option>)}
  </Select>
}

export function TaskFilterControls({
  filters, options, fields = [], fieldMembers = [], fieldChoice = '', multiFieldChoices, changeFieldChoice, changeFilters, countOptions, archived = false, setArchived, triage, subscriber, clear, saveView, exclude = [], triggerLabel, align,
}: {
  filters: Filters
  options: Record<TaskChoiceFilter, TaskFilterOption[]>
  fields?: TaskField[]
  fieldMembers?: TaskFilterOption[]
  fieldChoice?: string
  multiFieldChoices?: boolean
  changeFieldChoice?: (id: string) => void
  changeFilters: (filters: Filters) => void
  countOptions: (key: TaskChoiceFilter, choices: TaskFilterOption[]) => Record<string, number>
  archived?: boolean
  setArchived?: (value: boolean) => void
  exclude?: readonly TaskChoiceFilter[]
  triggerLabel?: string
  align?: 'start' | 'end'
  triage?: boolean
  subscriber?: {
    onlyMine: boolean
    memberIds: readonly string[]
    members?: readonly TaskFilterOption[]
    change: (onlyMine: boolean, memberIds: string[]) => void
  }
  clear: () => void
  saveView?: () => void
}) {
  const { t } = useUiLanguage()
  const details = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const editorOrigin = useRef<HTMLElement | null>(null)
  const openingEditor = useRef(false)
  const openingView = useRef(false)
  const [open, setOpen] = useState(false)
  const [categoryMenuOpen, setCategoryMenuOpen] = useState(false)
  const [category, setCategory] = useState<Category>('status')
  const [search, setSearch] = useState('')
  const [zeroStatusesOpen, setZeroStatusesOpen] = useState(false)
  const optionCountId = useId()
  const [dateField, setDateField] = useState<TaskDateFilter['field']>('due')
  const date = filters.date ?? { field: dateField }
  const field = fields.find(item => item.id === fieldChoice)
  const fieldValue = filters.field?.id === field?.id ? filters.field?.value : undefined
  const chosenFieldOptions = Array.isArray(fieldValue) ? fieldValue : typeof fieldValue === 'string' ? [fieldValue] : []
  const matchingFieldOptions = field?.options?.filter(option => option.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())) ?? []
  const selectedSubscribers = subscriber?.memberIds ?? []
  const subscriberNames = new Map(subscriber?.members?.map(member => [member.id, member.name]))
  const missingSubscribers = selectedSubscribers.filter(id => !subscriberNames.has(id))
  const subscriberSearch = search.trim().toLocaleLowerCase()
  const matchingSubscribers = subscriber?.members?.filter(member => member.name.toLocaleLowerCase().includes(subscriberSearch)) ?? []
  const choiceKey = (key: Category) => key === 'agent' || key === 'crew' ? 'assignee' : key
  function belongs(key: Category, id: string) {
    if (key === 'assignee' || key === 'agent' || key === 'crew') return assigneeFacetContains(key, id)
    return true
  }

  const categoryLabel = (label: string) => ({ '状态': t('状态', 'Status'), '优先级': t('优先级', 'Priority'), '任务类型': t('任务类型', 'Task type'), '处理人': t('处理人', 'Assignee'), '小队': t('小队', 'Crew'), '订阅者': t('订阅者', 'Subscriber'), '标签': t('标签', 'Labels'), '内容': t('内容', 'Content'), '关联关系': t('关联关系', 'Relations'), '日期': t('日期', 'Date'), '创建者': t('创建者', 'Creator'), '专项': t('专项', 'Epic'), '迭代': t('迭代', 'Iteration'), '自定义字段': t('自定义字段', 'Custom field'), '显示范围': t('显示范围', 'Visibility') } as Record<string, string>)[label] ?? label
  const active = (triage ? triageCategories : categories).filter(item => item.key !== 'field' || fields.length > 0 || fieldChoice)
    .filter(item => item.key !== 'subscriber' || !!subscriber)
    .filter(item => item.key !== 'visibility' || !!setArchived)
    .filter(item => { const key = choiceKey(item.key); return !(key in options) || !exclude.includes(key as TaskChoiceFilter) })
    .map(item => {
      let labels: string[]
      switch (item.key) {
        case 'query': labels = filters.query?.trim() ? [filters.query.trim()] : []; break
        case 'date': labels = filters.date ? [`${({ created: t('创建日期', 'Created date'), start: t('开始日期', 'Start date'), due: t('截止日期', 'Due date') })[date.field]} ${date.from ?? t('不限', 'Any')} – ${date.to ?? t('不限', 'Any')}`] : []; break
        case 'field': labels = filters.field ? [`${field?.name ?? t('字段已不可用', 'Field unavailable')} · ${Array.isArray(filters.field.value) ? filters.field.value.join('、') : String(filters.field.value)}`] : []; break
        case 'visibility': labels = archived ? [t('仅已归档', 'Archived only')] : []; break
        case 'subscriber': labels = [...(subscriber?.onlyMine ? [t('我订阅的任务', 'Tasks I subscribe to')] : []), ...selectedSubscribers.map(id => subscriberNames.get(id) ?? t('订阅者已不可用', 'Subscriber unavailable'))]; break
        default: {
          const key = choiceKey(item.key) as TaskChoiceFilter
          labels = taskFilterChoices(filters, key).filter(id => belongs(item.key, id)).map(id => options[key].find(option => option.id === id)?.name ?? t('选项已不可用', 'Option unavailable'))
        }
      }
      return { ...item, label: categoryLabel(item.label), labels }
    })
  const chips = active.filter(item => item.labels.length > 0)
  const panel = active.find(item => item.key === category) ?? active[0]

  function pick(category: Category, selected: string[]) {
    if (category === 'assignee' || category === 'agent' || category === 'crew') {
      changeFilters(replaceAssigneeFacet(filters, category, selected))
      return
    }
    const key = choiceKey(category) as TaskChoiceFilter
    const values = [...taskFilterChoices(filters, key).filter(id => !belongs(category, id)), ...selected].slice(0, 100)
    const choices = { ...filters.choices }
    if (values.length) choices[key] = values
    else delete choices[key]
    changeFilters({ ...filters, [key]: undefined, choices: Object.keys(choices).length ? choices : undefined })
  }

  function remove(key: Category) {
    switch (key) {
      case 'query': changeFilters({ ...filters, query: undefined }); break
      case 'date': changeFilters({ ...filters, date: undefined }); break
      case 'field': changeFieldChoice?.(''); break
      case 'visibility': setArchived?.(false); break
      case 'subscriber': subscriber?.change(false, []); break
      default: pick(key, [])
    }
  }

  function openCategory(key: Category, opener?: HTMLElement | null) {
    if (opener || triage) editorOrigin.current = opener ?? trigger.current
    setSearch('')
    setCategory(key)
    setOpen(true)
    requestAnimationFrame(focusFilterInput)
  }

  function focusFilterInput() {
    const target = details.current?.querySelector<HTMLElement>('[data-filter-focus]')
    const visible = target instanceof HTMLSelectElement ? target.parentElement?.querySelector<HTMLElement>('[data-slot=select-trigger]') : target
    visible?.focus()
    return !!visible
  }

  function setRange(next: TaskDateFilter) {
    setDateField(next.field)
    changeFilters({ ...filters, date: next.from || next.to ? next : undefined })
  }

  const optionKey = choiceKey(panel.key)
  const choice = optionKey in options ? optionKey as TaskChoiceFilter : undefined
  const allSelected = choice ? taskFilterChoices(filters, choice) : []
  const selected = allSelected.filter(id => belongs(panel.key, id))
  const candidates = choice ? options[choice].filter(item => belongs(panel.key, item.id)) : []
  const orphaned: TaskFilterOption[] = selected.filter(value => !candidates.some(item => item.id === value)).map(value => ({ id: value, name: t('选项已不可用', 'Option unavailable') }))
  const matches = [...candidates, ...orphaned].filter(item => item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  const counts = open && choice ? countOptions(choice, matches) : {}
  const statusWithoutMatches = choice === 'status' && !search.trim() ? matches.filter(item => !counts[item.id]) : []
  const visibleChoices = statusWithoutMatches.length
    ? matches.filter(item => counts[item.id] || !zeroStatusesOpen && selected.includes(item.id))
    : matches

  function renderChoice(item: TaskFilterOption, inZeroGroup = false) {
    const count = counts[item.id] ?? 0
    const countId = `${optionCountId}-${inZeroGroup ? 'zero-' : ''}${item.id}`
    return <label className="task-filter-choice" key={item.id}>
      <Checkbox size="sm" aria-label={item.name} aria-describedby={countId} checked={selected.includes(item.id)} disabled={!selected.includes(item.id) && allSelected.length >= 100}
        onCheckedChange={checked => pick(panel.key, checked === true ? [...selected, item.id] : selected.filter(value => value !== item.id))} />
      {item.marker && <i aria-hidden="true" data-group={item.marker} />}
      <span title={item.name}>{item.name}</span><small id={countId}>{choice === 'status'
        ? t(`${count} 个任务`, `${count} ${count === 1 ? 'task' : 'tasks'}`)
        : t(`${count} 项`, `${count} ${count === 1 ? 'item' : 'items'}`)}</small>
    </label>
  }

  function openTriageCategory(key: Category) {
    openingEditor.current = true
    setCategoryMenuOpen(false)
    openCategory(key)
  }

  return <Popover open={open} onOpenChange={next => { setOpen(next); if (!next) setSearch('') }}>
    {triage ? <DropdownMenu modal={false} open={categoryMenuOpen} onOpenChange={next => {
      if (next) { editorOrigin.current = null; setOpen(false) }
      setCategoryMenuOpen(next)
    }}>
      <PopoverAnchor asChild><DropdownMenuTrigger asChild>
        <Button ref={trigger} type="button" variant="outline" size="sm" mode="icon" className="task-filter-trigger triage-filter-trigger"
          aria-label={triggerLabel ?? t('筛选', 'Filter')} title={t('筛选', 'Filter')} data-filtered={chips.length > 0 || open}>
          <SlidersHorizontal size={15} aria-hidden="true" />{chips.length > 0 && <span aria-hidden="true">{chips.length}</span>}
        </Button>
      </DropdownMenuTrigger></PopoverAnchor>
      <DropdownMenuContent align="start" className="triage-filter-categories" aria-label={t('分拣筛选类别', 'Triage filter categories')}
        onCloseAutoFocus={event => { if (openingEditor.current) { event.preventDefault(); openingEditor.current = false } }}>
        {active.map(({ key, Icon, label, labels }) => <DropdownMenuItem key={key} textValue={label} aria-haspopup="dialog"
          onSelect={() => openTriageCategory(key)} onKeyDown={event => {
            if (event.key === 'ArrowRight') { event.preventDefault(); openTriageCategory(key) }
          }}>
          <Icon size={15} aria-hidden="true" /><span>{label}</span>{labels.length > 0 && <small>{labels.length}</small>}
          <ChevronRight size={13} className="reui-dropdown-menu-indicator" aria-hidden="true" />
        </DropdownMenuItem>)}
        {chips.length > 0 && <><DropdownMenuSeparator /><DropdownMenuItem onSelect={clear}>{t('清除筛选', 'Clear filters')}</DropdownMenuItem></>}
      </DropdownMenuContent>
    </DropdownMenu> : <PopoverTrigger asChild><Button ref={trigger} type="button" className="secondary-button task-filter-trigger" aria-label={triggerLabel ?? t('筛选', 'Filter')}>
      <SlidersHorizontal size={15} />{t('筛选', 'Filter')}{chips.length > 0 && <span aria-hidden="true">{chips.length}</span>}
    </Button></PopoverTrigger>}
    <PopoverContent align={triage ? 'start' : align ?? 'start'} collisionPadding={10} className={`task-filter-popover${triage ? ' triage-filter-editor' : ''}`} aria-label={triage ? t(`${panel.label}筛选`, `${panel.label} filter`) : t('任务筛选', 'Task filters')}
      onOpenAutoFocus={event => { if (focusFilterInput()) event.preventDefault() }}
      onInteractOutside={() => { editorOrigin.current = null }}
      onCloseAutoFocus={event => {
        const opener = editorOrigin.current
        editorOrigin.current = null
        if (openingView.current) { openingView.current = false; event.preventDefault(); return }
        if (!triage && !opener) return
        event.preventDefault()
        if (opener) (opener.isConnected ? opener : trigger.current)?.focus({ preventScroll: true })
      }}>
      <div className="task-filter-heading">{triage ? <Button type="button" variant="ghost" size="sm" className="triage-filter-back" aria-label={t('返回筛选类别', 'Back to filter categories')} onClick={() => {
        editorOrigin.current = null
        setOpen(false)
        setCategoryMenuOpen(true)
      }}><ChevronLeft size={15} aria-hidden="true" />{panel.label}</Button> : <strong>{t('任务筛选', 'Task filters')}</strong>}
        <Button type="button" className="icon-button" aria-label={t('关闭筛选', 'Close filters')} onClick={() => setOpen(false)}><X size={15} /></Button>
      </div>
      <div className="task-filter-body">
        {!triage && <nav aria-label={t('筛选类别', 'Filter categories')} className="task-filter-categories">
          {active.map(({ key, Icon, label, labels }) =>
            <Button type="button" key={key} aria-pressed={panel.key === key} onClick={() => openCategory(key)}>
              <Icon size={15} /><span>{label}</span>{labels.length > 0 && <small>{labels.length}</small>}<ChevronRight size={13} className="task-filter-chevron" />
            </Button>)}
        </nav>}
        <section ref={details} className="task-filter-options" key={panel.key} aria-label={t(`${panel.label}筛选`, `${panel.label} filter`)}>
          {!triage && <header><strong>{panel.label}</strong>{panel.labels.length > 0 && <Button type="button" className="project-text-button" onClick={() => remove(panel.key)}>{t('清除', 'Clear')}</Button>}</header>}
          {panel.key === 'query' ? <label>{t('关键字', 'Keyword')}<Input type="search" data-filter-focus aria-label={t('内容关键字', 'Content keyword')} placeholder={t('搜索标题、编号或描述', 'Search title, ID or description')} maxLength={200}
            value={filters.query ?? ''} onChange={event => changeFilters({ ...filters, query: event.target.value })} /></label>
          : panel.key === 'date' ? <>
            <label>{t('使用日期', 'Date field')}<Select data-filter-focus value={date.field} onChange={event => setRange({ ...date, field: event.target.value as TaskDateFilter['field'] })}>
              {Object.entries({ created: t('创建日期', 'Created date'), start: t('开始日期', 'Start date'), due: t('截止日期', 'Due date') }).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </Select></label>
            <label>{t('起始日期', 'Start date')}<DateField type="date" value={date.from ?? ''} max={date.to} onChange={event => {
              const from = event.target.value || undefined
              setRange({ ...date, from, to: from && date.to && from > date.to ? undefined : date.to })
            }} /></label>
            <label>{t('结束日期', 'End date')}<DateField type="date" value={date.to ?? ''} min={date.from} onChange={event => {
              const to = event.target.value || undefined
              setRange({ ...date, to, from: to && date.from && to < date.from ? undefined : date.from })
            }} /></label>
          </> : panel.key === 'field' ? <>
            <label>{t('字段', 'Field')}<Select data-filter-focus value={fieldChoice} onChange={event => { setSearch(''); changeFieldChoice?.(event.target.value) }}>
              <option value="">{t('选择字段', 'Select field')}</option>{fields.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              {!field && fieldChoice && <option value={fieldChoice} disabled>{t('字段已不可用', 'Field unavailable')}</option>}
            </Select></label>
            {fieldChoice && !field && <p className="team-muted">{t('清除或重新选择字段。', 'Clear or select a field again.')}</p>}
            {field && (multiFieldChoices && (field.kind === 'select' || field.kind === 'multiselect') ? <>
              <label className="task-filter-search"><Search size={14} aria-hidden="true" /><Input type="search" aria-label={t('搜索字段值', 'Search field values')} placeholder={t('搜索字段值', 'Search field values')}
                value={search} onChange={event => setSearch(event.target.value)} /></label>
              <div className="task-filter-choice-list" role="group" aria-label={t('字段值', 'Field value')}>
                {!matchingFieldOptions.length && <p className="team-muted">{t('没有匹配的字段值。', 'No matching field values.')}</p>}
                {matchingFieldOptions.map(option => {
                const tone = field.optionColors?.[option]
                const color = tone ? taskTypeSwatch[tone]?.color : undefined
                return <label className="task-filter-choice" key={option}>
                  <Checkbox size="sm" aria-label={option} checked={chosenFieldOptions.includes(option)} onCheckedChange={checked => {
                    const values = checked === true ? [...chosenFieldOptions, option] : chosenFieldOptions.filter(value => value !== option)
                    changeFilters({ ...filters, field: values.length ? { id: field.id, value: values.length === 1 ? values[0] : values } : undefined })
                  }} />
                  {color && <i aria-hidden="true" style={{ color, background: color }} />}
                  <span title={option}>{option}</span>
                </label>
              })}</div>
            </> : <label>字段值{['select', 'multiselect', 'boolean', 'member'].includes(field.kind) ?
              <Select value={String(fieldValue ?? '')} onChange={event => changeFilters({ ...filters, field: event.target.value === '' ? undefined : { id: field.id, value: field.kind === 'boolean' ? event.target.value === 'true' : event.target.value } })}>
                <option value="">{t('选择值', 'Select value')}</option>{(field.kind === 'boolean' ? [{ id: 'true', name: t('是', 'Yes') }, { id: 'false', name: t('否', 'No') }]
                  : field.kind === 'member' ? fieldMembers.filter(item => field.memberScope === 'all' || (field.memberScope ?? 'members') === item.marker)
                  : (field.options ?? []).map(value => ({ id: value, name: value }))).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </Select> : field.kind === 'date' ? <DateField value={String(fieldValue ?? '')} onChange={event => changeFilters({ ...filters, field: event.target.value ? { id: field.id, value: event.target.value } : undefined })} /> :
              <Input type={field.kind === 'number' ? 'number' : 'text'} step={field.kind === 'number' ? 'any' : undefined}
                value={String(fieldValue ?? '')} onChange={event => {
                  const value = field.kind === 'number' ? event.target.valueAsNumber : event.target.value
                  changeFilters({ ...filters, field: value === '' || (typeof value === 'number' && !Number.isFinite(value)) ? undefined : { id: field.id, value } })
                }} />}</label>)}
          </> : panel.key === 'visibility' && setArchived ? <label className="team-checkbox"><Checkbox data-filter-focus checked={archived} onCheckedChange={value => setArchived(value === true)} />{t('仅显示已归档', 'Show archived only')}</label>
          : panel.key === 'subscriber' && subscriber ? <>
            <label className="team-checkbox"><Switch data-filter-focus={subscriber.members?.length ? undefined : true} size="sm"
              aria-label={subscriber.members ? t('我订阅的任务', 'Tasks I subscribe to') : t('仅我订阅的任务', 'Only tasks I subscribe to')} checked={subscriber.onlyMine}
              onCheckedChange={value => subscriber.change(value, [...selectedSubscribers])} />{subscriber.members ? t('我订阅的任务', 'Tasks I subscribe to') : t('仅我订阅的任务', 'Only tasks I subscribe to')}</label>
            {!!subscriber.members?.length && <label className="task-filter-search"><Search size={14} aria-hidden="true" />
              <Input data-filter-focus type="search" aria-label={t('搜索订阅者', 'Search subscribers')} placeholder={t('搜索空间成员', 'Search space members')} value={search} onChange={event => setSearch(event.target.value)} />
            </label>}
            {subscriber.members && <div className="task-filter-choice-list" role="group" aria-label={t('订阅者选项', 'Subscriber options')}>
              {matchingSubscribers.map(member => <label className="task-filter-choice" key={member.id}>
                <Checkbox size="sm" aria-label={member.name} checked={selectedSubscribers.includes(member.id)}
                  disabled={!selectedSubscribers.includes(member.id) && selectedSubscribers.length >= maxTriageSubscribers} onCheckedChange={checked => {
                    const next = checked === true ? [...selectedSubscribers, member.id] : selectedSubscribers.filter(id => id !== member.id)
                    subscriber.change(subscriber.onlyMine, next)
                  }} />
                <span title={member.name}>{member.name}</span>
              </label>)}
              {missingSubscribers.length > 0 && <Button type="button" size="sm" variant="ghost" onClick={() => {
                subscriber.change(subscriber.onlyMine, selectedSubscribers.filter(id => subscriberNames.has(id)))
              }}>{t(`移除已不可用的订阅者（${missingSubscribers.length}）`, `Remove unavailable subscribers (${missingSubscribers.length})`)}</Button>}
              {subscriber.members.length > 0 && !matchingSubscribers.length && <p className="team-muted">{t('没有匹配的成员。', 'No matching members.')}</p>}
            </div>}
            {(subscriber.onlyMine && selectedSubscribers.length > 0) || selectedSubscribers.length > 1
              ? <small className="team-muted">{t('匹配任一所选订阅者。', 'Match any selected subscriber.')}</small> : null}
          </> : <>
            <label className="task-filter-search"><Search size={14} /><Input data-filter-focus type="search" aria-label={t(`搜索${panel.label}选项`, `Search ${panel.label} options`)} placeholder={t('查找选项', 'Find options')}
              value={search} onChange={event => setSearch(event.target.value)} /></label>
            <div className="task-filter-choice-list">
              {matches.length === 0 && <p className="team-muted" role="status">{t('没有匹配的选项。', 'No matching options.')}</p>}
              {visibleChoices.map(item => renderChoice(item))}
            </div>
            {statusWithoutMatches.length > 0 && <Collapsible className="task-filter-zero-group" open={zeroStatusesOpen} onOpenChange={setZeroStatusesOpen}>
              <CollapsibleTrigger className="task-filter-zero-summary">
                <ChevronRight size={13} aria-hidden="true" />
                {t(`${statusWithoutMatches.length} 个状态没有匹配任务`,
                  `${statusWithoutMatches.length} ${statusWithoutMatches.length === 1 ? 'status has' : 'statuses have'} no matching tasks`)}
              </CollapsibleTrigger>
              <CollapsibleContent className="task-filter-choice-list">
                {statusWithoutMatches.map(item => renderChoice(item, true))}
              </CollapsibleContent>
            </Collapsible>}
          </>}
        </section>
      </div>
      <footer>
        <Button type="button" className="secondary-button" onClick={clear} disabled={!chips.length}>{t('清除筛选', 'Clear filters')}</Button>
        {triage && panel.labels.length > 0 && chips.length > 1 && <Button type="button" variant="ghost" size="sm" onClick={() => remove(panel.key)}>{t(`清除${panel.label}`, `Clear ${panel.label}`)}</Button>}
        {saveView && <Button type="button" className="secondary-button" onClick={() => { openingView.current = true; setOpen(false); saveView() }}><Star size={14} />{t('保存为视图', 'Save as view')}</Button>}
      </footer>
    </PopoverContent>
    {chips.length > 0 && <div className="task-filter-chips" aria-label={t('已应用筛选', 'Applied filters')}>
      {chips.map(({ key, label, labels, Icon }) => <span className="task-filter-chip" key={key}>
        <Button type="button" className="task-filter-chip-value" title={`${label} · ${labels.join('、')}`} onClick={event => openCategory(key, event.currentTarget)}>
          <Icon size={13} /><span>{label} · {labels.join('、')}</span>
        </Button>
        <Button type="button" className="task-filter-chip-remove" aria-label={t(`移除${label}筛选`, `Remove ${label} filter`)} onClick={() => remove(key)}><X size={13} /></Button>
      </span>)}
      {!triage && <Button type="button" variant="ghost" size="xs" mode="icon" aria-label={t('添加筛选', 'Add filter')} title={t('添加筛选', 'Add filter')}
        onClick={event => openCategory(panel.key, event.currentTarget)}><Plus size={14} aria-hidden="true" /></Button>}
    </div>}
  </Popover>
}
