import { useUiLanguage } from './ui-language'
import { Button } from './ui-kit/Button'
import { Switch } from './ui-kit/Switch'
import { Select } from './ui-kit/Select'
import { useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { CalendarRange, Columns3, List, Settings2, Table2, X } from './ui-kit/icons'
import { taskDisplayProperties, taskDisplayPropertyLabel, taskGroupOptions, taskLayouts, taskSortOptions } from '../../shared/project'
import type { TaskDisplayProperty, TaskDisplaySettings, TaskGroupBy, TaskLayout, TaskSortBy } from '../../shared/project'
import './task-display-options.css'

export const taskLayoutIcons = { board: Columns3, list: List, table: Table2, gantt: CalendarRange }

export function TaskDisplayOptions({ layout, display, onLayout, onChange, onReset, onSaveDefault, pending, layouts, groupings, triggerLabel }: {
  layout: TaskLayout
  layouts?: readonly TaskLayout[]
  groupings?: readonly TaskGroupBy[]
  triggerLabel?: string
  display: TaskDisplaySettings
  onLayout: (layout: TaskLayout) => void
  onChange: (display: TaskDisplaySettings) => void
  onReset: () => void
  onSaveDefault?: () => void
  pending: boolean
}) {
  const { language, t } = useUiLanguage()
  const [open, setOpen] = useState(false)
  const layoutEntries = (Object.entries(taskLayouts) as [TaskLayout, string][]).filter(([key]) => !layouts || layouts.includes(key))
  const groupOptions = (Object.entries(taskGroupOptions) as [TaskGroupBy, string][]).filter(([key]) => !groupings || groupings.includes(key))
  const layoutEnglish: Record<TaskLayout, string> = { board: 'Board', list: 'List', table: 'Table', gantt: 'Gantt' }
  const groupEnglish: Record<TaskGroupBy, string> = { none: 'No grouping', status: 'Status', priority: 'Priority', assignee: 'Assignee', type: 'Type', epic: 'Epic', iteration: 'Iteration' }
  const sortEnglish: Record<TaskSortBy, string> = { manual: 'Manual', updatedAt: 'Updated', createdAt: 'Created', priority: 'Priority', dueDate: 'Due date', title: 'Title', status: 'Status', key: 'ID', assignee: 'Assignee', startDate: 'Start date' }
  const panelLabel = triggerLabel ?? t('任务显示设置', 'Task display settings')
  const isBoard = layout === 'board'
  const groupLabel = isBoard ? t('列分组', 'Columns') : t('分组', 'Group by')
  const subgroupLabel = isBoard ? t('行分组', 'Rows') : t('二级分组', 'Subgroup by')

  function toggleProperty(property: TaskDisplayProperty) {
    const properties = display.properties.includes(property)
      ? display.properties.filter(item => item !== property)
      : (Object.keys(taskDisplayProperties) as TaskDisplayProperty[]).filter(item => item === property || display.properties.includes(item))
    onChange({ ...display, properties })
  }

  return <div className="task-display-tools">
    <div className="project-view-toggle" aria-label={t('显示方式', 'Display mode')}>
      {layoutEntries.map(([key, name]) => {
        const Icon = taskLayoutIcons[key]
        return <Button type="button" key={key} aria-label={t(name, layoutEnglish[key])} title={t(name, layoutEnglish[key])} aria-pressed={layout === key} onClick={() => onLayout(key)}><Icon size={16} /></Button>
      })}
    </div>
    <Popover open={open} onOpenChange={setOpen}><PopoverTrigger asChild><Button type="button" className="secondary-button task-display-anchor" aria-label={panelLabel} title={triggerLabel ?? t('显示设置', 'Display settings')}>
      <Settings2 size={16} /><span>{t('显示', 'Display')}</span>
    </Button></PopoverTrigger>
    <PopoverContent align="end" collisionPadding={10} className="task-display-panel" style={{ background: 'var(--surface)', color: 'var(--ink)' }} aria-label={panelLabel}>
      <header><strong>{t('显示设置', 'Display settings')}</strong><Button type="button" className="icon-button" onClick={() => setOpen(false)} aria-label={t('关闭显示设置', 'Close display settings')}><X size={16} /></Button></header>
      <div className="task-display-fields">
        <div className="task-display-layouts" aria-label={t('选择布局', 'Choose layout')}>
          {layoutEntries.map(([key, name]) => {
            const Icon = taskLayoutIcons[key]
            return <Button key={key} type="button" aria-pressed={layout === key} onClick={() => onLayout(key)}><Icon size={15} />{t(name, layoutEnglish[key])}</Button>
          })}
        </div>
        <section aria-label={t('分组和排序', 'Grouping and sorting')}>
          <label><span>{groupLabel}</span><Select aria-label={groupLabel} value={display.groupBy} onChange={event => {
            const groupBy = event.target.value as TaskGroupBy
            onChange({ ...display, groupBy, subgroupBy: groupBy !== 'none' && display.subgroupBy === groupBy ? 'none' : display.subgroupBy })
          }}>{groupOptions.map(([key, label]) => <option key={key} value={key}>{t(label, groupEnglish[key])}</option>)}</Select></label>
          <label><span>{subgroupLabel}</span><Select aria-label={subgroupLabel} value={display.subgroupBy} onChange={event => onChange({ ...display, subgroupBy: event.target.value as TaskGroupBy })}>
            {groupOptions.filter(([key]) => key === 'none' || key !== display.groupBy).map(([key, label]) => <option key={key} value={key}>{t(label, groupEnglish[key])}</option>)}
          </Select></label>
          <div className="task-display-sort"><label><span>{t('排序', 'Sort by')}</span><Select aria-label={t('排序', 'Sort by')} value={display.sortBy} onChange={event => {
            const sortBy = event.target.value as TaskSortBy
            onChange({ ...display, sortBy, sortDirection: ['manual', 'title', 'key', 'status', 'assignee', 'startDate', 'dueDate'].includes(sortBy) ? 'asc' : 'desc' })
          }}>{(Object.entries(taskSortOptions) as [TaskSortBy, string][]).map(([key, label]) => <option key={key} value={key}>{t(label, sortEnglish[key])}</option>)}</Select></label>
          {display.sortBy !== 'manual' && <Select aria-label={t('排序方向', 'Sort direction')} value={display.sortDirection} onChange={event => onChange({ ...display, sortDirection: event.target.value === 'asc' ? 'asc' : 'desc' })}>
            <option value="asc">{t('升序', 'Ascending')}</option><option value="desc">{t('降序', 'Descending')}</option>
          </Select>}</div>
          <label className="task-display-check"><span>{t('已完成按完成时间排序', 'Sort completed by completion time')}</span>
            <Switch size="sm" aria-label={t('已完成按完成时间排序', 'Sort completed by completion time')} disabled={display.sortBy === 'manual'} checked={display.completedNewestFirst} onCheckedChange={checked => onChange({ ...display, completedNewestFirst: checked })} />
          </label>
          {display.sortBy === 'manual' && <p className="team-muted">{t('手动顺序在同一空间的各视图中共享。', 'Manual order is shared across views in this space.')}</p>}
        </section>
        <section aria-label={t('任务范围', 'Task scope')}>
          <label><span>{t('已完成任务', 'Completed tasks')}</span><Select aria-label={t('已完成任务', 'Completed tasks')} value={display.completion} onChange={event => onChange({ ...display, completion: event.target.value as TaskDisplaySettings['completion'] })}>
            <option value="all">{t('全部显示', 'Show all')}</option><option value="open">{t('隐藏已完成', 'Hide completed')}</option><option value="week">{t('显示近 7 天完成', 'Completed in last 7 days')}</option><option value="month">{t('显示近 30 天完成', 'Completed in last 30 days')}</option>
          </Select></label>
          <label className="task-display-check"><span>{t('显示子任务', 'Show subtasks')}</span><Switch size="sm" aria-label={t('显示子任务', 'Show subtasks')} checked={display.showSubtasks} onCheckedChange={checked => onChange({ ...display, showSubtasks: checked })} /></label>
        </section>
        {layout === 'list' && <section aria-label={t('列表选项', 'List options')}><strong>{t('列表选项', 'List options')}</strong>
          <label className="task-display-check"><span>{t('嵌套显示子任务', 'Nest subtasks')}</span><Switch size="sm" aria-label={t('嵌套显示子任务', 'Nest subtasks')} disabled={!display.showSubtasks} checked={display.nestSubtasks !== false} onCheckedChange={checked => onChange({ ...display, nestSubtasks: checked })} /></label>
          <label className="task-display-check"><span>{t('显示空分组', 'Show empty groups')}</span><Switch size="sm" aria-label={t('显示空分组', 'Show empty groups')} disabled={display.groupBy === 'none' && display.subgroupBy === 'none'} checked={display.showEmptyColumns || display.showEmptyRows} onCheckedChange={checked => onChange({ ...display, showEmptyColumns: checked, showEmptyRows: checked })} /></label>
        </section>}
        {isBoard && <section aria-label={t('看板选项', 'Board options')}><strong>{t('看板选项', 'Board options')}</strong>
          <label className="task-display-check"><span>{t('显示空列', 'Show empty columns')}</span><Switch size="sm" aria-label={t('显示空列', 'Show empty columns')} disabled={display.groupBy === 'none'} checked={display.showEmptyColumns} onCheckedChange={checked => onChange({ ...display, showEmptyColumns: checked })} /></label>
          <label className="task-display-check"><span>{t('显示空行', 'Show empty rows')}</span><Switch size="sm" aria-label={t('显示空行', 'Show empty rows')} disabled={display.subgroupBy === 'none'} checked={display.showEmptyRows} onCheckedChange={checked => onChange({ ...display, showEmptyRows: checked })} /></label>
        </section>}
        <section aria-label={t('显示的属性', 'Displayed properties')}>
          <strong>{t('显示的属性', 'Displayed properties')}</strong><div className="task-display-properties">
            {(Object.keys(taskDisplayProperties) as TaskDisplayProperty[]).map(key =>
              <Button type="button" key={key} aria-pressed={display.properties.includes(key)} onClick={() => toggleProperty(key)}>{taskDisplayPropertyLabel(key, language)}</Button>)}
          </div>
        </section>
      </div>
      <footer>
        <Button type="button" className="secondary-button" onClick={onReset}>{t('重置', 'Reset')}</Button>
        {onSaveDefault && <Button type="button" className="team-primary" disabled={pending} onClick={() => { setOpen(false); onSaveDefault() }}>{t('设为空间默认', 'Set as space default')}</Button>}
      </footer>
    </PopoverContent></Popover>
  </div>
}
