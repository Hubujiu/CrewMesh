import type { Snapshot } from '../../shared/application-api'
import { useUiLanguage } from './ui-language'
import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Plus } from './ui-kit/icons'
import { Button } from './ui-kit/Button'
import { taskStatusLabel } from '../../shared/project'
import type { ProjectTask, ProjectView, TaskInput } from '../../shared/project'
import { configFor, statusName } from './project-ui'
import { useTaskStatusLanguage } from './task-status-language'
import { TaskTypeIconMark } from './TaskTypeIconPicker'
import { taskPropertyValue, visibleSubtaskCounts } from './task-display-data'
import './iteration-task-list.css'

export const iterationTaskProperties = {
  key: ['任务编号', 'Task key'], assignee: ['处理人', 'Assignee'], epic: ['专项', 'Epic'],
  dueDate: ['截止日期', 'Due date'], createdAt: ['创建日期', 'Created date'], subtaskProgress: ['子任务进度', 'Subtask progress'],
} as const
export type IterationTaskProperty = keyof typeof iterationTaskProperties
export type IterationTaskProperties = Record<IterationTaskProperty, boolean>

export function IterationTaskList({ tasks, contextTasks, project, snapshot, spaceId, open, onDrag, create, properties }: {
  tasks: ProjectTask[]; project: ProjectView; spaceId: string; open: (id: string) => void
  contextTasks: ProjectTask[]; snapshot: Snapshot; properties: IterationTaskProperties
  onDrag?: (id: string) => void; create?: (preset: Partial<TaskInput>) => void
}) {
  const { t } = useUiLanguage()
  const locale = useTaskStatusLanguage()
  const [folded, setFolded] = useState<string[]>([])
  const [foldedParents, setFoldedParents] = useState<string[]>([])
  const config = configFor(project, spaceId)
  const visible = new Map(contextTasks.map(task => [task.id, task]))
  const subtasks = useMemo(() => visibleSubtaskCounts(project), [project])
  const columns = (Object.keys(iterationTaskProperties) as IterationTaskProperty[]).filter(property => property !== 'key' && properties[property])
  const statusIds = [...new Set([...config.statuses.map(status => status.id), ...tasks.map(task => task.status)])]
  return <div className="iteration-task-list">{statusIds.map(statusId => {
    const items = tasks.filter(task => task.status === statusId)
    if (!items.length) return null
    const status = config.statuses.find(value => value.id === statusId)
    const label = status ? taskStatusLabel(status, locale) : statusName(items[0], project, locale)
    const groupIds = new Set(items.map(task => task.id))
    const children = new Map<string, ProjectTask[]>()
    for (const task of items) if (task.parentId && groupIds.has(task.parentId) && task.parentId !== task.id) {
      const list = children.get(task.parentId) ?? []; list.push(task); children.set(task.parentId, list)
    }
    const visited = new Set<string>(), hidden = new Set<string>(), contexts = new Set<string>()
    const rows: {task: ProjectTask; depth: number; context?: boolean}[] = []
    function hide(id: string) { for (const child of children.get(id) ?? []) if (!hidden.has(child.id)) { hidden.add(child.id); hide(child.id) } }
    function visit(task: ProjectTask, depth: number) {
      if (visited.has(task.id)) return
      visited.add(task.id); rows.push({task, depth})
      if (foldedParents.includes(task.id)) hide(task.id); else for (const child of children.get(task.id) ?? []) visit(child, depth + 1)
    }
    for (const task of items) if (!task.parentId || !groupIds.has(task.parentId)) {
      const parent = task.parentId && visible.get(task.parentId)
      if (parent && parent.id !== task.id) {
        if (!contexts.has(parent.id)) { contexts.add(parent.id); rows.push({task: parent, depth: 0, context: true}); for (const child of items) if (child.parentId === parent.id) visit(child, 1) }
      } else visit(task, 0)
    }
    for (const task of items) if (!visited.has(task.id) && !hidden.has(task.id)) visit(task, 0)
    const closed = folded.includes(statusId)
    return <section key={statusId} className="iteration-task-group" aria-label={t(`${label}任务`, `${label} tasks`)}><header>
      <Button type="button" variant="ghost" aria-label={t(`${closed ? '展开' : '折叠'} ${label}`, `${closed ? 'Expand' : 'Collapse'} ${label}`)} aria-expanded={!closed} onClick={() => setFolded(current => closed ? current.filter(id => id !== statusId) : [...current, statusId])}>{closed ? <ChevronRight size={14}/> : <ChevronDown size={14}/>}<strong>{label}</strong><small>{t(`${items.length} 项`, `${items.length} items`)}</small></Button>
      {create && <Button type="button" variant="ghost" aria-label={t(`在${label}中新建任务`, `Create task in ${label}`)} onClick={() => create({status:statusId})}><Plus size={15}/></Button>}
    </header>{!closed && <ul>{rows.map(({task, depth, context}) => {
      const taskType = config.types.find(type => type.id === task.typeId)
      return <li key={`${context ? 'context:' : ''}${task.id}`} style={{paddingInlineStart:`${Math.min(depth,5)*20 + 8}px`}}
      draggable={!context && !!onDrag} onDragStart={event => { if (!onDrag || context) return; event.dataTransfer.effectAllowed='move'; event.dataTransfer.setData('text/plain',task.id); onDrag(task.id) }} onDragEnd={() => onDrag?.('')}>
      {!context && !!children.get(task.id)?.length && <Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t(`${foldedParents.includes(task.id) ? '展开' : '折叠'} ${task.key} 的子任务`, `${foldedParents.includes(task.id) ? 'Expand' : 'Collapse'} subtasks of ${task.key}`)} aria-expanded={!foldedParents.includes(task.id)} onClick={() => setFoldedParents(current => current.includes(task.id) ? current.filter(id => id !== task.id) : [...current, task.id])}>{foldedParents.includes(task.id) ? <ChevronRight size={14}/> : <ChevronDown size={14}/>}</Button>}
      <Button type="button" variant="ghost" className="iteration-task-open" onClick={() => open(task.id)}>
        {properties.key && <span className="iteration-task-key">{task.key}</span>}
        {taskType && <span className="iteration-task-type" title={taskType.name}><TaskTypeIconMark {...taskType} compact /></span>}
        <strong>{task.title}</strong>{context && <small>{t('上级任务', 'Parent task')}</small>}
      </Button>
      {!context && columns.length > 0 && <div className="iteration-task-properties">{columns.map(property => {
        const value = taskPropertyValue(task, property, project, snapshot, subtasks, locale)
        if (!value) return null
        const [zh, en] = iterationTaskProperties[property]
        const date = property === 'dueDate' || property === 'createdAt'
        return <span key={property} data-property={property} title={`${t(zh, en)} · ${value}`}>{date ? <time dateTime={value}>{value}</time> : value}</span>
      })}</div>}
    </li>})}</ul>}</section>
  })}</div>
}
