import type { Snapshot } from '../../shared/application-api'
import { useState } from 'react'
import { ClipboardList, Filter, SlidersHorizontal, Plus } from './ui-kit/icons'
import type { ProjectTask, ProjectView, TaskInput } from '../../shared/project'
import { taskStatusLabel } from '../../shared/project'
import { configFor } from './project-ui'
import { useUiLanguage } from './ui-language'
import { useTaskStatusLanguage } from './task-status-language'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Select } from './ui-kit/Select'
import { Switch } from './ui-kit/Switch'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { IterationTaskList, iterationTaskProperties } from './IterationTaskList'
import type { IterationTaskProperties, IterationTaskProperty } from './IterationTaskList'

export function IterationTaskControls({ tasks, contextTasks, project, snapshot, spaceId, open, onDrag, create, unplanned }: {
  tasks: ProjectTask[]; contextTasks: ProjectTask[]; project: ProjectView; snapshot: Snapshot; spaceId: string; open: (id: string) => void
  onDrag?: (id: string) => void; create?: (preset: Partial<TaskInput>) => void; unplanned?: boolean
}) {
  const { t } = useUiLanguage(), statusLocale = useTaskStatusLanguage()
  const [query, setQuery] = useState(''), [status, setStatus] = useState(''), [type, setType] = useState('')
  const [sort, setSort] = useState<'manual' | 'title' | 'updated'>('manual')
  const [properties, setProperties] = useState<IterationTaskProperties>({ key: true, assignee: true, epic: true, dueDate: true, createdAt: false, subtaskProgress: true })
  const config = configFor(project, spaceId), needle = query.trim().toLocaleLowerCase()
  const visible = tasks.filter(task => (!status || task.status === status) && (!type || task.typeId === type) && `${task.title} ${task.key}`.toLocaleLowerCase().includes(needle))
  if (sort === 'title') visible.sort((a, b) => a.title.localeCompare(b.title))
  else if (sort === 'updated') visible.sort((a, b) => b.updatedAt - a.updatedAt)
  const active = [needle, status, type].filter(Boolean).length
  return <div className="iteration-task-surface">
    <div className="iteration-task-toolbar">
      <Popover><PopoverTrigger asChild><Button type="button" variant="outline" size="sm" aria-label={t('筛选迭代任务', 'Filter iteration tasks')}><Filter size={15} aria-hidden="true" />{t('筛选', 'Filter')}{active > 0 && <small>{active}</small>}</Button></PopoverTrigger>
        <PopoverContent align="end" className="iteration-task-options" aria-label={t('迭代任务筛选', 'Iteration task filters')}>
          <label>{t('搜索任务', 'Search tasks')}<Input type="search" maxLength={200} aria-label={t('搜索迭代任务', 'Search iteration tasks')} value={query} onChange={event => setQuery(event.target.value)} /></label>
          <label>{t('状态', 'Status')}<Select aria-label={t('筛选任务状态', 'Filter task status')} value={status} onChange={event => setStatus(event.target.value)}><option value="">{t('所有状态', 'All statuses')}</option>{config.statuses.map(item => <option key={item.id} value={item.id}>{taskStatusLabel(item, statusLocale)}</option>)}</Select></label>
          <label>{t('类型', 'Type')}<Select aria-label={t('筛选任务类型', 'Filter task type')} value={type} onChange={event => setType(event.target.value)}><option value="">{t('所有类型', 'All types')}</option>{config.types.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></label>
          <Button type="button" variant="outline" size="sm" disabled={!active} onClick={() => { setQuery(''); setStatus(''); setType('') }}>{t('清除筛选', 'Clear filters')}</Button>
        </PopoverContent></Popover>
      <Popover><PopoverTrigger asChild><Button type="button" variant="outline" size="sm" aria-label={t('迭代任务显示设置', 'Iteration task display settings')}><SlidersHorizontal size={15} aria-hidden="true" />{t('显示', 'Display')}</Button></PopoverTrigger>
        <PopoverContent align="end" className="iteration-task-options" aria-label={t('迭代任务显示选项', 'Iteration task display options')}>
          <label>{t('组内排序', 'Sort within groups')}<Select aria-label={t('迭代任务排序', 'Sort iteration tasks')} value={sort} onChange={event => setSort(event.target.value as typeof sort)}>
            <option value="manual">{t('原始顺序', 'Original order')}</option><option value="title">{t('标题', 'Title')}</option><option value="updated">{t('最近更新', 'Recently updated')}</option>
          </Select></label>
          {(Object.keys(iterationTaskProperties) as IterationTaskProperty[]).map(property => {
            const [zh, en] = iterationTaskProperties[property]
            return <label key={property} className="iteration-task-switch">{t(zh, en)}
              <Switch size="sm" aria-label={t(`显示${zh}`, `Show ${en.toLowerCase()}`)} checked={properties[property]}
                onCheckedChange={checked => setProperties(current => ({ ...current, [property]: checked }))} />
            </label>
          })}
        </PopoverContent></Popover>
    </div>
    {visible.length ? <IterationTaskList tasks={visible} contextTasks={contextTasks} project={project} snapshot={snapshot} spaceId={spaceId} open={open} onDrag={onDrag} create={create} properties={properties} /> :
      <div className="iteration-task-empty"><ClipboardList size={28} aria-hidden="true" /><p>{active || contextTasks.length ? t('没有符合筛选条件的任务', 'No tasks match the filters') :
        unplanned ? t('暂无待规划任务', 'No unplanned tasks') : t('此迭代暂无任务', 'No tasks in this iteration')}</p>{!active && !contextTasks.length && create && <Button type="button" variant="outline" onClick={() => create({})}><Plus size={15} />{t('新建任务', 'New task')}</Button>}</div>}
    {visible.length > 0 && create && <Button type="button" className="secondary-button" onClick={() => create({})}><Plus size={15} />{t('新建任务', 'New task')}</Button>}
  </div>
}
