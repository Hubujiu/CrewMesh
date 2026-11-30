import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight } from './ui-kit/icons'
import type { ProjectConfig, TaskLabel } from '../../shared/project'
import { LabelColor } from './TaskLabelSettings'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Checkbox } from './ui-kit/Checkbox'
import { RadioGroup, RadioGroupItem } from './ui-kit/RadioGroup'
import { useUiLanguage } from './ui-language'

export function TaskLabelPicker({ config, value, onChange, disabled, menu = false }: {
  config: ProjectConfig; value: string[]; onChange: (ids: string[]) => void; disabled: boolean; menu?: boolean
}) {
  const { t } = useUiLanguage()
  const [query, setQuery] = useState('')
  const [groupQuery, setGroupQuery] = useState('')
  const [groupId, setGroupId] = useState<string>()
  const groups = config.labelGroups ?? []
  const group = menu ? groups.find(item => item.id === groupId) : undefined
  const search = useRef<HTMLInputElement>(null)
  const returnGroupId = useRef<string>(undefined)
  const returnGroup = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (group) search.current?.focus()
    else if (returnGroupId.current) {
      (returnGroup.current ?? search.current)?.focus()
      returnGroupId.current = undefined
    }
  }, [group?.id])
  const grouped = new Set(groups.map(group => group.id))
  const independent = config.labels.filter(label => !label.groupId || !grouped.has(label.groupId))
  function checkboxes(labels: TaskLabel[]) {
    return <div className="project-tag-picker">{labels.map(label => <label key={label.id} className="team-checkbox">
      <Checkbox checked={value.includes(label.id)} disabled={disabled} onCheckedChange={checked => {
        onChange(checked === true ? [...value, label.id] : value.filter(id => id !== label.id))
      }} />{label.color && <LabelColor color={label.color} />}{label.group && <span className="team-muted">{label.group} /</span>}{label.name}
    </label>)}</div>
  }
  if (menu) {
    const currentQuery = group ? groupQuery : query
    const needle = currentQuery.trim().toLocaleLowerCase()
    const matches = (text?: string) => !!text && text.toLocaleLowerCase().includes(needle)
    const groupMatches = (item: typeof groups[number]) => !needle || matches(item.name) || matches(item.description)
    const labelMatches = (label: TaskLabel) => !needle || matches(label.name) || matches(label.description) || matches(label.group)
    const groupLabels = group ? config.labels.filter(label => label.groupId === group.id) : []
    const groupIds = new Set(groupLabels.map(label => label.id))
    const groupVisible = groupLabels.filter(label => groupMatches(group!) || labelMatches(label))
    function toggle(label: TaskLabel, checked: boolean) {
      if (group?.mode === 'single') onChange([...value.filter(id => !groupIds.has(id)), ...(checked ? [label.id] : [])])
      else onChange(checked ? [...value.filter(id => id !== label.id), label.id] : value.filter(id => id !== label.id))
    }
    function labelRow(label: TaskLabel) {
      return <label className="task-label-menu-option" key={label.id}><Checkbox checked={value.includes(label.id)} disabled={disabled} onCheckedChange={checked => toggle(label, checked === true)} />
        {label.color && <LabelColor color={label.color} />}<span><strong>{label.name}</strong>{label.description && <small>{label.description}</small>}</span></label>
    }
    const visibleGroups = groups.filter(item => groupMatches(item) || config.labels.some(label => label.groupId === item.id && labelMatches(label)))
    const visibleIndependent = independent.filter(labelMatches)
    return <div className="task-label-quick-menu">
      {group && <Button type="button" variant="ghost" size="sm" className="task-label-quick-back" onClick={() => setGroupId(undefined)}><ArrowLeft size={15} aria-hidden="true" />{t('返回', 'Back')} · {group.name}</Button>}
      <Input ref={search} type="search" aria-label={t('搜索标签', 'Search labels')} placeholder={group ? t('在分组中搜索标签…', 'Search labels in this group…') : t('搜索标签或分组…', 'Search labels or groups…')}
        value={currentQuery} onChange={event => (group ? setGroupQuery : setQuery)(event.target.value)} />
      <div className="task-label-quick-list">{group ? <>
        {group.mode === 'single' ? <><Button type="button" variant="ghost" size="sm" className="task-label-quick-clear" disabled={disabled || !value.some(id => groupIds.has(id))} onClick={() => onChange(value.filter(id => !groupIds.has(id)))}>{t('清除该分组选择', 'Clear group selection')}</Button>
          <RadioGroup aria-label={t(`${group.name}单选标签`, `Choose one label in ${group.name}`)} value={value.find(id => groupIds.has(id)) ?? ''} disabled={disabled} onValueChange={id => onChange([...value.filter(selected => !groupIds.has(selected)), id])}>
            {groupVisible.map(label => <label className="task-label-menu-option" key={label.id}><RadioGroupItem value={label.id} />{label.color && <LabelColor color={label.color} />}<span><strong>{label.name}</strong>{label.description && <small>{label.description}</small>}</span></label>)}
          </RadioGroup></> : groupVisible.map(labelRow)}{!groupVisible.length && <p className="team-muted" role="status">{t('没有匹配的标签', 'No matching labels')}</p>}
      </> : <>
        {visibleGroups.map(item => <Button ref={returnGroupId.current === item.id ? returnGroup : undefined} type="button" variant="ghost" size="sm" className="task-label-quick-group" key={item.id} onClick={() => {
          returnGroupId.current = item.id
          setGroupQuery(query)
          setGroupId(item.id)
        }}>
          <span><strong>{item.name}</strong><small>{item.mode === 'single' ? t('单选', 'Single select') : t('多选', 'Multiple select')}{config.labels.some(label => label.groupId === item.id && value.includes(label.id)) ? t(' · 已选择', ' · Selected') : ''}</small></span><ChevronRight size={15} aria-hidden="true" />
        </Button>)}
        {visibleIndependent.map(labelRow)}{!visibleGroups.length && !visibleIndependent.length && <p className="team-muted" role="status">{t('没有匹配的标签或分组', 'No matching labels or groups')}</p>}
      </>}</div>
    </div>
  }
  return <div className="task-label-picker">
    {groups.map(group => {
      const labels = config.labels.filter(label => label.groupId === group.id)
      if (!labels.length) return null
      const ids = new Set(labels.map(label => label.id))
      return <section key={group.id} aria-label={group.name}>
        <span className="task-label-picker-title">{group.name}<small>{group.mode === 'single' ? t('单选', 'Single select') : t('多选', 'Multiple select')}</small></span>
        {group.mode === 'single' ? <RadioGroup className="project-tag-picker" aria-label={t(`${group.name}单选标签`, `Choose one label in ${group.name}`)} value={value.find(id => ids.has(id)) ?? 'none'} disabled={disabled}
          onValueChange={id => onChange([...value.filter(selected => !ids.has(selected)), ...(ids.has(id) ? [id] : [])])}>
          <label className="team-checkbox"><RadioGroupItem value="none" />{t('无', 'None')}</label>
          {labels.map(label => <label key={label.id} className="team-checkbox"><RadioGroupItem value={label.id} />{label.color && <LabelColor color={label.color} />}{label.name}</label>)}
        </RadioGroup> : checkboxes(labels)}
      </section>
    })}
    {!!independent.length && checkboxes(independent)}
  </div>
}
