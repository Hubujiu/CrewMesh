import type { Snapshot } from '../../shared/application-api'
import { useTaskStatusLanguage } from './task-status-language'
import { useUiLanguage } from './ui-language'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui-kit/Table'
import { useMemo } from 'react'
import { ChevronDown, ChevronUp } from './ui-kit/icons'
import { taskDisplayPropertyLabel } from '../../shared/project'
import type { ProjectTask, ProjectView, TaskDisplayProperty, TaskSortBy } from '../../shared/project'
import { groupOf, statusColor } from './project-ui'
import { taskPropertyValue, visibleSubtaskCounts } from './task-display-data'
import './task-table.css'

export interface TaskTableProps {
  groups: { id: string; label?: string; tasks: ProjectTask[] }[]
  properties: TaskDisplayProperty[]
  project: ProjectView
  snapshot: Snapshot
  openTask: (id: string) => void
  choose?: (id: string) => void
  chooseGroup?: (ids: string[]) => void
  selected: string[]
  activeId?: string
  sortBy: TaskSortBy
  sortDirection: 'asc' | 'desc'
  onSort: (by: TaskSortBy) => void
  onMove?: (task: ProjectTask, anchor: ProjectTask, place: 'before' | 'after') => void
  busy?: boolean
}

const sortKeys: Partial<Record<TaskDisplayProperty, TaskSortBy>> = {
  key: 'key', status: 'status', assignee: 'assignee', priority: 'priority', dueDate: 'dueDate',
  createdAt: 'createdAt', updatedAt: 'updatedAt', startDate: 'startDate',
}
export function TaskTable({ groups, properties, project, snapshot, openTask, choose, chooseGroup, selected, activeId, sortBy, sortDirection, onSort, onMove, busy }: TaskTableProps) {
  const { language, t } = useUiLanguage()
  const statusLocale = useTaskStatusLanguage()
  const columns = properties.filter((property, index) => property !== 'key' && properties.indexOf(property) === index)
  const showKey = properties.includes('key')
  const selection = new Set(selected)
  const allTasks = groups.flatMap(group => group.tasks)
  const allIds = [...new Set(allTasks.map(task => task.id))]
  const subtasks = useMemo(() => visibleSubtaskCounts(project), [project])
  const tableColumns = columns.length + 1 + (showKey ? 1 : 0)
  function selectionState(ids: string[]) {
    const count = ids.filter(id => selection.has(id)).length
    return count === 0 ? false : count === ids.length ? true : 'indeterminate'
  }
  function sortButton(label: string, key: TaskSortBy) {
    const active = sortBy === key
    const sortLabel = !active ? t(`${label}，排序`, `Sort by ${label}`) : sortDirection === 'asc'
      ? t(`${label}，当前升序`, `${label}, sorted ascending`) : t(`${label}，当前降序`, `${label}, sorted descending`)
    return <Button type="button" className="task-table-sort" onClick={() => onSort(key)} aria-label={sortLabel}>
      {label}<span aria-hidden="true">{active ? (sortDirection === 'asc' ? '↑' : '↓') : '↕'}</span>
    </Button>
  }
  const value = (task: ProjectTask, property: TaskDisplayProperty) => taskPropertyValue(task, property, project, snapshot, subtasks, statusLocale) ?? '—'
  if (!allTasks.length && !groups.some(group => group.label)) return <p className="project-empty">{t('暂无任务', 'No tasks')}</p>
  const selectAll = t('选择全部任务', 'Select all tasks')
  return <Table className="task-table" wrapperProps={{ className: 'task-table-wrap', role: 'region', 'aria-label': t('任务表格，可横向滚动', 'Task table, scroll horizontally'), tabIndex: 0 }}>
      <TableHeader><TableRow>
        {showKey && <TableHead scope="col" className="task-table-key-column" aria-sort={sortBy === 'key' ? (sortDirection === 'asc' ? 'ascending' : 'descending') : 'none'}>
          <div className="task-table-identity-head">{chooseGroup && <Checkbox size="sm" aria-label={selectAll} disabled={!allIds.length} checked={selectionState(allIds)} onCheckedChange={() => chooseGroup(allIds)} />}{sortButton(taskDisplayPropertyLabel('key', language), 'key')}</div>
        </TableHead>}
        <TableHead scope="col" className={`task-table-identity${showKey ? ' task-table-after-key' : ''}`} aria-sort={sortBy === 'title' ? (sortDirection === 'asc' ? 'ascending' : 'descending') : 'none'}>
          <div className="task-table-identity-head">{!showKey && chooseGroup && <Checkbox size="sm" aria-label={selectAll} disabled={!allIds.length} checked={selectionState(allIds)} onCheckedChange={() => chooseGroup(allIds)} />}{sortButton(t('任务', 'Task'), 'title')}</div>
        </TableHead>
        {columns.map(property => {
          const key = sortKeys[property]
          const label = taskDisplayPropertyLabel(property, language)
          return <TableHead key={property} scope="col" aria-sort={key && sortBy === key ? (sortDirection === 'asc' ? 'ascending' : 'descending') : key ? 'none' : undefined}>
            {key ? sortButton(label, key) : label}
          </TableHead>
        })}
      </TableRow></TableHeader>
      {groups.filter(group => group.tasks.length || group.label).map(group => <TableBody key={group.id}>
        {group.label && <TableRow className="task-table-group"><TableHead colSpan={tableColumns} scope="rowgroup"><div>
          {chooseGroup && group.tasks.length > 0 && <Checkbox size="sm" aria-label={t(`选择「${group.label}」中的全部任务`, `Select all tasks in ${group.label}`)} checked={selectionState(group.tasks.map(task => task.id))} onCheckedChange={() => chooseGroup(group.tasks.map(task => task.id))} />}
          <strong>{group.label}</strong><small>{group.tasks.length}</small>
        </div></TableHead></TableRow>}
        {!group.tasks.length && <TableRow><TableCell colSpan={tableColumns} className="task-table-empty">{t('暂无任务', 'No tasks')}</TableCell></TableRow>}
        {group.tasks.map((task, index) => <TableRow key={task.id} data-active={activeId === task.id || undefined}>
          {showKey && <TableCell className="task-table-key-column"><div className="task-table-identity-cell">
            {choose && <Checkbox size="sm" aria-label={t(`选择 ${task.key}`, `Select ${task.key}`)} checked={selection.has(task.id)} onCheckedChange={() => choose(task.id)} />}
            <span className="task-table-key">{task.key}</span>
          </div></TableCell>}
          <TableCell className={`task-table-identity${showKey ? ' task-table-after-key' : ''}`}><div className="task-table-identity-cell">
            {!showKey && choose && <Checkbox size="sm" aria-label={t(`选择 ${task.key}`, `Select ${task.key}`)} checked={selection.has(task.id)} onCheckedChange={() => choose(task.id)} />}
            <Button type="button" className="task-table-title" aria-current={activeId === task.id ? 'true' : undefined} title={task.title} onClick={() => openTask(task.id)}>{task.title}</Button>
            {sortBy === 'manual' && onMove && <div className="task-order-controls">
              <Button type="button" className="icon-button" aria-label={t(`上移 ${task.key}`, `Move ${task.key} up`)} disabled={busy || index === 0} onClick={() => onMove(task, group.tasks[index - 1], 'before')}><ChevronUp size={13} /></Button>
              <Button type="button" className="icon-button" aria-label={t(`下移 ${task.key}`, `Move ${task.key} down`)} disabled={busy || index === group.tasks.length - 1} onClick={() => onMove(task, group.tasks[index + 1], 'after')}><ChevronDown size={13} /></Button>
            </div>}
          </div></TableCell>
          {columns.map(property => <TableCell key={property}>{property === 'status'
            ? <span className="project-status" data-group={groupOf(task, project)}><i style={{ backgroundColor: statusColor(task, project) }} />{value(task, property)}</span>
            : value(task, property)}</TableCell>)}
        </TableRow>)}
      </TableBody>)}
  </Table>
}

