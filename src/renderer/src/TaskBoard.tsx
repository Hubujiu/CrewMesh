import { FeedbackNotice } from './Feedback'
import type { Snapshot } from '../../shared/application-api'
import { useUiLanguage } from './ui-language'
import { useTaskStatusLanguage } from './task-status-language'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from './ui-kit/DropdownMenu'
import { useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronDown, ChevronRight, ChevronUp, Ellipsis, Plus } from './ui-kit/icons'
import { taskDisplayPropertyLabel, taskAssignees, taskTriageSortTime } from '../../shared/project'
import type { ProjectTask, ProjectView, TaskDisplaySettings, TaskInput } from '../../shared/project'
import { configFor, groupOf, statusColor } from './project-ui'
import { TaskTypeIconMark } from './TaskTypeIconPicker'
import { formatRelativeTime } from './relative-time'
import { groupTasks, taskGroupIds, taskGroupPatch, taskListRows, taskPropertyValue, visibleSubtaskCounts } from './task-display-data'
import type { DisplayGroup } from './task-display-data'
import './task-board.css'

type Move = { anchor?: ProjectTask; place: 'before' | 'after'; patch?: Partial<TaskInput> }

type CommonProps = {
  tasks: ProjectTask[]; project: ProjectView; snapshot: Snapshot; display: TaskDisplaySettings; activeId?: string; selected: string[]
  openTask: (id: string) => void; choose?: (id: string) => void; chooseGroup?: (ids: string[]) => void
  moveTask?: (task: ProjectTask, move: Move) => void; emptyMessage: string; busy?: boolean; triageNow?: number
  taskActions?: (task: ProjectTask) => ReactNode
  canCreateInGroup?: (preset: Partial<TaskInput>) => boolean
}

function useTaskRows(props: CommonProps) {
  const { language, t } = useUiLanguage()
  const statusLocale = useTaskStatusLanguage()
  const { display, project, snapshot, selected, choose, activeId, openTask, moveTask } = props
  const checked = useMemo(() => new Set(selected), [selected])
  const subtasks = useMemo(() => visibleSubtaskCounts(project), [project])
  return {
    checked,
    checkbox: (task: ProjectTask) => choose && <Checkbox aria-label={t(`选择 ${task.key}`, `Select ${task.key}`)} checked={checked.has(task.id)} onCheckedChange={() => choose(task.id)} />,
    title: (task: ProjectTask, showTypeIcon = false) => {
      const type = showTypeIcon ? configFor(project, task.spaceId).types.find(item => item.id === task.typeId) : undefined
      return <Button type="button" className="project-task-title" aria-current={activeId === task.id ? 'true' : undefined}
        onClick={() => openTask(task.id)} title={task.title}>{display.properties.includes('key') && <span>{task.key}</span>}
        {type ? <span className="task-card-title-line"><span title={type.name}><TaskTypeIconMark {...type} /></span><strong>{task.title}</strong></span>
          : <strong>{task.title}</strong>}
      </Button>
    },
    properties: (task: ProjectTask) => display.properties.filter(item => item !== 'key').flatMap(property => {
      const value = taskPropertyValue(task, property, project, snapshot, subtasks, statusLocale)
      if (!value) return []
      if (property === 'status') return [<span key={property} className="project-status" data-group={groupOf(task, project)}><i style={{ backgroundColor: statusColor(task, project) }} />{value}</span>]
      if (property === 'createdAt') return [<span key={property}>{t('创建于', 'Created')} <time dateTime={value}>{value}</time></span>]
      return [<span key={property} data-property={property} title={`${taskDisplayPropertyLabel(property, language)} · ${value}`}>{value}</span>]
    }),
    reorder: (task: ProjectTask, items: ProjectTask[], index: number) => display.sortBy === 'manual' && moveTask && <div className="task-order-controls">
      <Button type="button" className="icon-button" aria-label={t(`上移 ${task.key}`, `Move ${task.key} up`)} title={t('上移', 'Move up')} disabled={index === 0 || props.busy} onClick={() => moveTask(task, { anchor: items[index - 1], place: 'before' })}><ChevronUp size={13} /></Button>
      <Button type="button" className="icon-button" aria-label={t(`下移 ${task.key}`, `Move ${task.key} down`)} title={t('下移', 'Move down')} disabled={index === items.length - 1 || props.busy} onClick={() => moveTask(task, { anchor: items[index + 1], place: 'after' })}><ChevronDown size={13} /></Button>
    </div>,
  }
}

export function TaskBoard(props: CommonProps & {
  columnOptions: readonly DisplayGroup[]; rowOptions: readonly DisplayGroup[]; collapsed: readonly string[]; toggleCollapse: (id: string) => void; collectFoldedStatuses?: boolean; create?: (preset: Partial<TaskInput>) => void
  canCreateInColumn?: (columnId: string) => boolean
}) {
  const { t } = useUiLanguage()
  const { tasks, display, project, snapshot, columnOptions, rowOptions, collapsed, toggleCollapse, chooseGroup, moveTask, create, activeId, emptyMessage } = props
  const statusLocale = useTaskStatusLanguage()
  const rows = useTaskRows(props)
  const transferColumnFocus = useRef(false)
  const columnFocus = useRef<{ id: string; folded: boolean } | undefined>(undefined)
  const [expandedEmpty, setExpandedEmpty] = useState<string[]>([])
  const [dragging, setDragging] = useState<{ id: string; columnId: string; laneId: string }>()
  const [dragNotice, setDragNotice] = useState('')
  const [dropMarker, setDropMarker] = useState<{ id: string; place: Move['place'] }>()
  const collectStatuses = !!props.collectFoldedStatuses && display.groupBy === 'status' && display.subgroupBy === 'none'
  const columns = groupTasks(tasks, display.groupBy, columnOptions, collectStatuses || display.showEmptyColumns, project, snapshot, statusLocale)
  const isCollected = (column: typeof columns[number]) => collectStatuses && (collapsed.includes(column.id) || (!display.showEmptyColumns && !column.tasks.length && !expandedEmpty.includes(column.id)))
  const visibleColumns = columns.filter(column => !isCollected(column))
  const collectedColumns = columns.filter(isCollected)
  const lanes = groupTasks(tasks, display.subgroupBy, rowOptions, display.showEmptyRows, project, snapshot, statusLocale)
  const draggingTask = tasks.find(task => task.id === dragging?.id)
  const manual = display.sortBy === 'manual'
  const draggable = !props.busy && !!moveTask && (manual || display.groupBy !== 'none' || display.subgroupBy !== 'none')

  function focusMovedColumn(node: HTMLButtonElement | null, id: string, folded: boolean) {
    if (!node || columnFocus.current?.id !== id || columnFocus.current.folded !== folded) return
    columnFocus.current = undefined
    node.focus()
  }

  function finishMove(columnId: string, laneId: string, anchor?: ProjectTask, place: Move['place'] = 'after') {
    if (!draggingTask || !moveTask) return
    const neighbor = draggingTask.id === anchor?.id ? undefined : anchor
    const changesColumn = dragging!.columnId !== columnId
    const changesLane = dragging!.laneId !== laneId
    const assigneeChange = display.groupBy === 'assignee' && changesColumn ? [dragging!.columnId, columnId] : display.subgroupBy === 'assignee' && changesLane ? [dragging!.laneId, laneId] : undefined
    if (assigneeChange && (assigneeChange.includes('hidden') || assigneeChange[1] === 'none' && (draggingTask.hasHiddenAssignees || taskAssignees(draggingTask).length > 1))) {
      setDragNotice(assigneeChange.includes('hidden') ? t('请通过任务详情调整处理人。', 'Change assignees in task details.') : t('此任务有其他处理人，请先在任务详情中调整后再移至未指派。', 'Change other assignees in task details before moving to unassigned.'))
      setDragging(undefined); setDropMarker(undefined); return
    }
    const multi = snapshot.workspace.supportsMultipleTaskAssignees && configFor(project, draggingTask.spaceId).allowMultipleAssignees
    const parse = (id: string) => {
      const [kind, value] = id.split(':')
      return kind === 'member' || kind === 'agent' || kind === 'crew' ? { kind, id: value } as const : undefined
    }
    if (changesColumn || changesLane || (manual && neighbor)) {
      const patch: Partial<TaskInput> = {
        ...(changesColumn && display.groupBy !== 'assignee' ? taskGroupPatch(display.groupBy, columnId) : {}),
        ...(changesLane && display.subgroupBy !== 'assignee' ? taskGroupPatch(display.subgroupBy, laneId) : {}),
      }
      if (assigneeChange) {
        const [from, to] = assigneeChange.map(parse)
        if (multi) patch.assignment = { mode: 'modify', ...(from ? { remove: [from] } : {}), ...(to ? { add: [to] } : {}) }
        else Object.assign(patch, taskGroupPatch('assignee', assigneeChange[1]))
      }
      setDragNotice('')
      moveTask(draggingTask, { anchor: neighbor, place, patch })
    }
    setDragging(undefined)
    setDropMarker(undefined)
  }

  if (!columns.length || !lanes.length) return <p className="project-empty">{emptyMessage}</p>
  return <div className="task-board" aria-label={t('任务看板', 'Task board')}>
    {dragNotice && <FeedbackNotice message={dragNotice} />}
    {lanes.map(lane => {
      const itemsByColumn = new Map<string, ProjectTask[]>()
      for (const task of lane.tasks) {
        for (const id of taskGroupIds(task, display.groupBy)) {
          const items = itemsByColumn.get(id) ?? []
          items.push(task)
          itemsByColumn.set(id, items)
        }
      }
      return <section className="task-board-row" key={lane.id} data-empty={lane.tasks.length === 0 || undefined} aria-label={display.subgroupBy === 'none' ? undefined : lane.label}>
        {display.subgroupBy !== 'none' && <h2><span>{lane.label}</span><small>{lane.tasks.length} {t('项', 'items')}</small></h2>}
        <div className="task-board-lane">{visibleColumns.map(column => {
          const items = itemsByColumn.get(column.id) ?? []
          const isCollapsed = collapsed.includes(column.id)
          const label = display.subgroupBy === 'none' ? column.label : `${lane.label} · ${column.label}`
          const preset = { ...taskGroupPatch(display.groupBy, column.id), ...taskGroupPatch(display.subgroupBy, lane.id) }
          const canCreate = create && !isCollapsed && !(display.groupBy === 'assignee' && column.id === 'hidden') && !(display.subgroupBy === 'assignee' && lane.id === 'hidden') && (props.canCreateInColumn?.(column.id) ?? true) && (props.canCreateInGroup?.(preset) ?? true)
          const createInColumn = () => create?.(preset)
          const toggleColumn = () => {
            if (collectStatuses) columnFocus.current = { id: column.id, folded: true }
            if (collectStatuses && !column.tasks.length) setExpandedEmpty(current => current.filter(id => id !== column.id))
            toggleCollapse(column.id)
          }
          return <section key={column.id} className={`project-column${isCollapsed ? ' project-column-collapsed' : ''}`}
            data-drop={!!draggingTask && draggable}
            onDragOver={event => { if (draggingTask && draggable) { event.preventDefault(); event.dataTransfer.dropEffect = 'move' } }}
            onDrop={event => {
              if (!draggingTask || !draggable) return
              event.preventDefault()
              finishMove(column.id, lane.id, manual ? items.filter(task => task.id !== dragging?.id).at(-1) : undefined)
            }}>
            <header>
              <Button ref={node => focusMovedColumn(node, column.id, false)} className="project-status" type="button" data-group={column.tone} aria-expanded={!isCollapsed} title={isCollapsed ? t('展开此列', 'Expand column') : t('折叠此列', 'Collapse column')}
                onClick={toggleColumn}>{isCollapsed ? <ChevronRight size={12} /> : column.tone && <i />}<strong>{column.label}</strong><small>{items.length}</small></Button>
              {!isCollapsed && <div className="task-board-column-actions">
                {chooseGroup && items.length > 0 && <Checkbox aria-label={t(`选择「${label}」中的全部任务`, `Select all tasks in ${label}`)} checked={items.every(task => rows.checked.has(task.id)) ? true : items.some(task => rows.checked.has(task.id)) ? 'indeterminate' : false} onCheckedChange={() => chooseGroup(items.map(task => task.id))} />}
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t(`${label}的操作`, `Actions for ${label}`)}><Ellipsis size={15} /></Button></DropdownMenuTrigger>
                  <DropdownMenuContent align="end" hideWhenDetached onCloseAutoFocus={event => { if (transferColumnFocus.current) event.preventDefault(); transferColumnFocus.current = false }}>
                    {canCreate && <DropdownMenuItem onSelect={() => { transferColumnFocus.current = true; createInColumn() }}>{t('在此列创建任务', 'Create task in column')}</DropdownMenuItem>}
                    {chooseGroup && items.length > 0 && <DropdownMenuItem onSelect={() => chooseGroup(items.map(task => task.id))}>{items.every(task => rows.checked.has(task.id)) ? t('取消选择本列', 'Deselect column') : t('选择本列', 'Select column')}</DropdownMenuItem>}
                    <DropdownMenuItem onSelect={toggleColumn}>{t('折叠此列', 'Collapse column')}</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                {canCreate && <Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t(`在${label}中创建任务`, `Create task in ${label}`)} onClick={createInColumn}><Plus size={16} /></Button>}
              </div>}
            </header>
            {!isCollapsed && (items.length ? items.map((task, index) => <article key={task.id} className="project-task-card" draggable={draggable}
              data-active={activeId === task.id} data-selected={rows.checked.has(task.id) || undefined} data-reorder={dropMarker?.id === task.id ? dropMarker.place : undefined}
              onDragStart={event => {
                if (!draggable) return
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData('text/plain', task.key)
                setDragging({ id: task.id, columnId: column.id, laneId: lane.id })
              }}
              onDragEnd={() => { setDragging(undefined); setDropMarker(undefined) }}
              onDragOver={event => {
                if (!manual || !draggingTask || draggingTask.id === task.id) return
                const rect = event.currentTarget.getBoundingClientRect()
                const place = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
                setDropMarker(previous => previous?.id === task.id && previous.place === place ? previous : { id: task.id, place })
              }}
              onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropMarker(undefined) }}
              onDrop={event => {
                if (!manual || !draggingTask) return
                event.preventDefault(); event.stopPropagation()
                finishMove(column.id, lane.id, task, dropMarker?.id === task.id ? dropMarker.place : 'after')
              }}>
              <div>{rows.checkbox(task)}{rows.title(task, true)}{rows.reorder(task, items, index)}</div>
              {props.taskActions ? <footer className="task-card-footer"><div className="task-display-property-values">{rows.properties(task)}</div><div className="task-card-actions">{props.taskActions(task)}</div></footer> : <footer className="task-display-property-values">{rows.properties(task)}</footer>}
            </article>) : <p className="project-column-empty">{t('暂无任务', 'No tasks')}</p>)}
          </section>
        })}{collectStatuses && !!collectedColumns.length && <aside className="task-board-folded" aria-label={t('折叠的列', 'Collapsed columns')}>
          <h3>{t('折叠的列', 'Collapsed columns')}</h3>{collectedColumns.map(column => {
            const manuallyFolded = collapsed.includes(column.id)
            const menuLabel = t(`${column.label}的折叠列操作`, `Actions for collapsed ${column.label}`)
            const expand = () => {
              columnFocus.current = { id: column.id, folded: false }
              if (manuallyFolded) toggleCollapse(column.id)
              if (!column.tasks.length) setExpandedEmpty(current => current.includes(column.id) ? current : [...current, column.id])
            }
            return <div className="task-board-folded-row" key={column.id}
              onDragOver={event => { if (draggingTask && draggable) { event.preventDefault(); event.dataTransfer.dropEffect = 'move' } }}
              onDrop={event => {
                if (!draggingTask || !draggable) return
                event.preventDefault()
                const items = column.tasks.filter(task => task.id !== draggingTask.id)
                finishMove(column.id, lane.id, manual ? items.at(-1) : undefined)
              }}>
              <Button ref={node => focusMovedColumn(node, column.id, true)} type="button" variant="ghost" className="task-board-folded-item"
                aria-label={t(`展开${column.label}，${column.tasks.length}项${manuallyFolded ? '，手动折叠' : '，空列自动折叠'}`, `Expand ${column.label}, ${column.tasks.length} tasks`)} onClick={expand}>
                <span className="project-status" data-group={column.tone}>{column.tone && <i />}<strong>{column.label}</strong></span><small>{column.tasks.length}</small>
                {!manuallyFolded && <ChevronRight size={14} aria-hidden="true" />}
              </Button>
              {manuallyFolded && <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="xs" mode="icon" aria-label={menuLabel}><Ellipsis size={15} aria-hidden="true" /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end" aria-label={menuLabel}><DropdownMenuItem onSelect={expand}>{t('取消折叠', 'Expand column')}</DropdownMenuItem></DropdownMenuContent>
              </DropdownMenu>}
            </div>
          })}
        </aside>}</div>
      </section>
    })}
  </div>
}

export type TaskListGroup = { id: string; label?: string; tasks: ProjectTask[]; preset: Partial<TaskInput>; groupId: string; subgroupId?: string }

function TriageEntryTime({ task, now }: { task: ProjectTask; now: number }) {
  const { language, t } = useUiLanguage()
  const date = new Date(taskTriageSortTime(task))
  const age = formatRelativeTime(date.getTime(), language, now)
  if (!age) return null
  const label = Number.isFinite(task.triageEnteredAt) ? t('进入分拣台', 'Entered triage') : t('创建于', 'Created')
  return <time className="task-triage-entry-time" dateTime={date.toISOString()} title={`${label} · ${date.toLocaleString(language)}`}>{age}</time>
}

export function TaskList(props: CommonProps & {
  groups: TaskListGroup[]
  collapsed: readonly string[]
  toggleCollapse: (id: string) => void
  create?: (preset: Partial<TaskInput>) => void
  canCreateInColumn?: (id: string) => boolean
}) {
  const { language, t } = useUiLanguage()
  const { groups, tasks, activeId, emptyMessage, chooseGroup, create } = props
  const rows = useTaskRows(props)
  const [folded, setFolded] = useState<string[]>([])
  const [foldedParents, setFoldedParents] = useState<string[]>([])
  const transferGroupFocus = useRef(false)
  const statusGroups = props.display.groupBy === 'status'
  const nested = props.display.nestSubtasks !== false
  if (!tasks.length && !groups.some(group => group.label)) return <p className="project-empty">{emptyMessage}</p>
  const visibleTasks = new Map(tasks.map(task => [task.id, task]))
  const foldedParentIds = new Set(foldedParents)
  return <div className="task-list-groups">{groups.map(group => {
    const isFolded = statusGroups ? props.collapsed.includes(group.groupId) : folded.includes(group.id)
    const toggleGroup = () => {
      if (statusGroups) props.toggleCollapse(group.groupId)
      else setFolded(current => isFolded ? current.filter(id => id !== group.id) : [...current, group.id])
    }
    const { rows: ordered, children } = taskListRows(group.tasks, visibleTasks, foldedParentIds, nested)
    const hiddenAssignee = props.canCreateInGroup && (props.display.groupBy === 'assignee' && group.groupId === 'hidden' ||
      props.display.subgroupBy === 'assignee' && group.subgroupId === 'hidden')
    const canCreate = !!group.label && create && !hiddenAssignee && (props.canCreateInColumn?.(group.groupId) ?? true) && (props.canCreateInGroup?.(group.preset) ?? true)
    return <section key={group.id} className="task-list-group" aria-label={group.label}>
      {group.label && <h2>
        <Button type="button" variant="ghost" aria-label={`${isFolded ? '展开' : '折叠'} ${group.label}`} aria-expanded={!isFolded} onClick={toggleGroup}>{isFolded ? <ChevronRight size={14}/> : <ChevronDown size={14}/>}<span>{group.label}</span><small>{group.tasks.length} {t('项', 'items')}</small></Button>
        {chooseGroup && group.tasks.length > 0 && <Checkbox aria-label={t(`选择「${group.label}」中的全部任务`, `Select all tasks in ${group.label}`)} checked={group.tasks.every(task => rows.checked.has(task.id)) ? true : group.tasks.some(task => rows.checked.has(task.id)) ? 'indeterminate' : false} onCheckedChange={() => chooseGroup(group.tasks.map(task => task.id))} />}
        {((chooseGroup && group.tasks.length > 0) || canCreate) && <DropdownMenu modal={false}><DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t(`${group.label}的操作`, `Actions for ${group.label}`)}><Ellipsis size={15}/></Button></DropdownMenuTrigger><DropdownMenuContent align="end" hideWhenDetached onCloseAutoFocus={event => { if (transferGroupFocus.current) event.preventDefault(); transferGroupFocus.current = false }}>
          {chooseGroup && group.tasks.length > 0 && <DropdownMenuItem onSelect={() => chooseGroup(group.tasks.map(task => task.id))}>{group.tasks.every(task => rows.checked.has(task.id)) ? t('取消选择本组', 'Deselect group') : t('选择本组', 'Select group')}</DropdownMenuItem>}
          {canCreate && <DropdownMenuItem onSelect={() => { transferGroupFocus.current = true; create(group.preset) }}>{t('在本组创建任务', 'Create task in group')}</DropdownMenuItem>}
        </DropdownMenuContent></DropdownMenu>}
      </h2>}
      {!isFolded && <><ul className="project-list">{ordered.map(({task,depth,context}) => context ? <li key={`context:${task.id}`} className="task-list-parent-context"><Button type="button" variant="ghost" onClick={() => props.openTask(task.id)}><span className="task-list-context-title">{task.key} · {task.title}</span><span className="task-list-context-badge">{t('上级任务', 'Parent task')}</span></Button></li> : <li key={task.id} data-active={activeId === task.id} data-subtask-depth={depth} style={{ paddingInlineStart: `${Math.min(depth, 5) * 20 + 8}px` }}>
        {!!children.get(task.id)?.length && <Button type="button" variant="ghost" size="sm" mode="icon" aria-label={`${foldedParents.includes(task.id) ? '展开' : '折叠'} ${task.key} 的子任务`} aria-expanded={!foldedParents.includes(task.id)} onClick={() => setFoldedParents(current => current.includes(task.id) ? current.filter(id => id !== task.id) : [...current, task.id])}>{foldedParents.includes(task.id) ? <ChevronRight size={14}/> : <ChevronDown size={14}/>}</Button>}
        {rows.checkbox(task)}{rows.title(task)}{(() => {
          const parentId = task.parentId && visibleTasks.has(task.parentId) ? task.parentId : undefined
          const peers = group.tasks.filter(item => item.spaceId === task.spaceId &&
            (!nested || (item.parentId && visibleTasks.has(item.parentId) ? item.parentId : undefined) === parentId))
          return peers.length > 1 ? rows.reorder(task, peers, peers.indexOf(task)) : null
        })()}
        <div className="task-display-property-values">
          {rows.properties(task)}
          {props.triageNow !== undefined && <TriageEntryTime task={task} now={props.triageNow} />}
          {props.triageNow !== undefined && (task.triage?.snoozedUntil ?? 0) > props.triageNow && <span className="task-triage-snoozed">{t('稍后处理至', 'Snoozed until')} <time dateTime={new Date(task.triage!.snoozedUntil!).toISOString()}>{new Date(task.triage!.snoozedUntil!).toLocaleString(language, { dateStyle: 'short', timeStyle: 'short' })}</time></span>}
        </div>{props.taskActions && <div className="task-list-actions">{props.taskActions(task)}</div>}
      </li>)}</ul>{canCreate && <Button type="button" variant="ghost" className="task-list-add" aria-label={t(`在${group.label}中创建任务`, `Create task in ${group.label}`)} onClick={() => create(group.preset)}><Plus size={15} />{t('添加任务', 'Add task')}</Button>}</>}
    </section>
  })}</div>
}
