import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useUiLanguage } from './ui-language'
import { iterationStatusLabel } from './planning-language'
import { ArrowLeft, CalendarRange, ChevronDown, ListFilter, Plus, Search, X } from './ui-kit/icons'
import { useRef, useState } from 'react'
import { isOpenIteration, taskBulkUpdateLimit, taskStatusLabel } from '../../shared/project'
import type { Iteration, ProjectTask, ProjectView } from '../../shared/project'
import type { Space } from '../../shared/workspace'
import { IterationIndex, IterationMenu } from './IterationIndex'
import type { RunIterationAction } from './IterationIndex'
import type { IterationFilterValue } from './IterationFilter'
import { assigneeName, configFor, groupOf, statusColor, statusName } from './project-ui'
import { TaskTypeIconMark } from './TaskTypeIconPicker'
import { TaskCardMenu } from './TaskMoreMenu'
import type { ProjectMutation } from './project-ui'
import { useTaskStatusLanguage } from './task-status-language'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Input } from './ui-kit/Input'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { Select } from './ui-kit/Select'
import { Progress } from './ui-kit/Progress'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui-kit/Collapsible'
import './iteration-workspace.css'

type IterationView = 'list' | 'planning'
type TaskRevisions = Record<string, number>

export function IterationWorkspace({ api, view, setView, iterations, tasks, project, snapshot, space, favorites, toggleFavorite, error, notice, viewUnplanned, writable,
  pending, bulkSupported, actionIteration, management, mutate, openTask, openIteration, createIteration, createTask, filter, changeFilter }: {
  api: AssistantApi
  view: IterationView
  setView: (view: IterationView) => void
  iterations: Iteration[]
  tasks: ProjectTask[]
  project: ProjectView
  snapshot: Snapshot
  space: Space
  favorites: string[]
  toggleFavorite: (id: string) => void
  error: string
  notice?: string
  viewUnplanned?: () => void
  writable: boolean
  pending: boolean
  bulkSupported: boolean
  management: boolean
  actionIteration: RunIterationAction
  mutate: ProjectMutation
  openTask: (id: string) => void
  openIteration: (id: string, tab: 'tasks' | 'summary') => void
  createIteration: () => void
  createTask: (iterationId?: string) => void
  filter: IterationFilterValue
  changeFilter: (next: IterationFilterValue) => void
}) {
  const { t, language } = useUiLanguage()
  const [query, setQuery] = useState('')
  const searchInput = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState('')
  const [selection, setSelection] = useState<TaskRevisions>({})
  const [target, setTarget] = useState('')
  const [dragging, setDragging] = useState<{ id: string; revision: number }>()
  const [dropTarget, setDropTarget] = useState<string>()
  const locale = useTaskStatusLanguage()
  const available = iterations.filter(isOpenIteration)
  const statuses = configFor(project, space.id).statuses
  const canAssign = writable && bulkSupported
  const canDrag = canAssign && available.length > 0 && !pending
  const needle = query.trim().toLocaleLowerCase()
  const availableTaskIds = new Set(tasks.map(task => task.id))
  const visible = tasks.filter(task => (!status || task.status === status) && `${task.key} ${task.title}`.toLocaleLowerCase().includes(needle))
  const selectedIds = Object.keys(selection)
  const missingSelection = selectedIds.some(id => !availableTaskIds.has(id))
  const visibleSelected = visible.filter(task => selection[task.id] !== undefined).length
  const allVisibleSelected = visibleSelected > 0 && visibleSelected === visible.length
  const selectionLimit = selectedIds.length >= taskBulkUpdateLimit
  const tasksByIteration = new Map<string, ProjectTask[]>()
  for (const task of project.tasks) {
    if (task.spaceId !== space.id || !task.iterationId || task.archived || task.deletedAt !== undefined) continue
    const current = tasksByIteration.get(task.iterationId) ?? []
    current.push(task)
    tasksByIteration.set(task.iterationId, current)
  }

  function taskLink(task: ProjectTask) {
    const type = configFor(project, task.spaceId).types.find(item => item.id === task.typeId)
    const status = statusName(task, project, locale)
    const assignees = assigneeName(task, snapshot, language)
    return <Button type="button" variant="ghost" className="iteration-planning-task-link" onClick={() => openTask(task.id)} title={task.title}>
      <span className="iteration-planning-task-main"><span className="iteration-planning-task-key">{task.key}</span>
        <span className="project-status iteration-planning-task-status" data-group={groupOf(task, project)} title={t(`状态：${status}`, `Status: ${status}`)}><i style={{ backgroundColor: statusColor(task, project) }} /><span>{status}</span></span>
        {type && <span className="iteration-planning-task-type" title={t(`类型：${type.name}`, `Type: ${type.name}`)} aria-label={t(`类型：${type.name}`, `Type: ${type.name}`)}><TaskTypeIconMark {...type} compact /></span>}
        <strong>{task.title}</strong></span><span className="iteration-planning-task-assignee" title={t(`处理人：${assignees}`, `Assignee: ${assignees}`)}>{assignees}</span>
    </Button>
  }

  function taskMenu(task: ProjectTask) {
    const favorite = snapshot.workspace.supportsTaskFavorites
      ? () => mutate({ type: 'task.favorite', id: task.id, favorite: !snapshot.workspace.favoriteTaskIds?.includes(task.id) }) : undefined
    return <TaskCardMenu api={api} task={task} snapshot={snapshot} project={project} pending={pending} favorite={favorite} open={() => openTask(task.id)}
      change={writable ? patch => mutate({ type: 'task.update', id: task.id, patch, ifUpdatedAt: task.updatedAt }, () => select([task], false)) : undefined}>
      {writable && available.length > 0 && <DropdownMenuSub>
        <DropdownMenuSubTrigger disabled={pending}><CalendarRange size={14} aria-hidden="true" />{t('迭代', 'Iteration')}</DropdownMenuSubTrigger>
        <DropdownMenuSubContent aria-label={t('更改任务迭代', 'Change task iteration')}>
          <DropdownMenuRadioGroup value={task.iterationId ?? 'unplanned'} onValueChange={value => {
            const iterationId = value === 'unplanned' ? null : value
            if (iterationId === (task.iterationId ?? null)) return
            mutate({ type: 'task.update', id: task.id, patch: { iterationId }, ifUpdatedAt: task.updatedAt }, () => select([task], false))
          }}>
            <DropdownMenuRadioItem value="unplanned">{t('不设迭代', 'No iteration')}</DropdownMenuRadioItem>
            {available.map(item => <DropdownMenuRadioItem key={item.id} value={item.id}>{item.name}</DropdownMenuRadioItem>)}
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>}
    </TaskCardMenu>
  }

  function endDrag() {
    setDragging(undefined)
    setDropTarget(undefined)
  }

  function select(rows: ProjectTask[], checked: boolean) {
    setSelection(current => {
      const next = { ...current }
      if (checked) {
        const remaining = taskBulkUpdateLimit - Object.keys(current).length
        for (const task of rows.filter(task => next[task.id] === undefined).slice(0, remaining)) next[task.id] = task.updatedAt
      } else {
        for (const task of rows) delete next[task.id]
      }
      return next
    })
  }

  function assign(ids: string[], expectedUpdatedAt: TaskRevisions, iterationId: string) {
    if (!canAssign || pending || !ids.length || ids.some(id => !availableTaskIds.has(id)) || !available.some(item => item.id === iterationId)) return
    mutate({ type: 'task.bulkUpdate', ids, expectedUpdatedAt, patch: { iterationId } }, () => setSelection(current => {
      const next = { ...current }
      for (const id of ids) delete next[id]
      return next
    }))
  }

  return <section className="iteration-workspace" data-view={view} aria-label={t('迭代工作区', 'Iteration workspace')}>
    <div className="iteration-workspace-toolbar">
      {view === 'planning' && <div className="iteration-planning-title"><Button type="button" variant="ghost" size="sm" aria-label={t('返回迭代列表', 'Back to iterations')} onClick={() => setView('list')}><ArrowLeft size={16} /></Button><h2>{t('迭代规划', 'Iteration planning')}</h2></div>}
      {view === 'list' && <Button type="button" variant="outline" size="sm" onClick={() => setView('planning')}>{t('规划迭代', 'Plan iterations')}</Button>}
      {writable && <Button type="button" variant="primary" disabled={pending} onClick={createIteration}><Plus size={15} />{t('新建迭代', 'New iteration')}</Button>}
    </div>
    {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
    {notice && <div className="project-iteration-feedback"><FeedbackNotice message={notice} />
      {viewUnplanned && <Button type="button" variant="outline" size="sm" onClick={viewUnplanned}>{t('查看待规划任务', 'View unplanned tasks')}</Button>}</div>}
    {view === 'list' ? <IterationIndex iterations={iterations} project={project} space={space} favorites={favorites} openIteration={openIteration} toggleFavorite={toggleFavorite}
      actionIteration={actionIteration} writable={writable} management={management} pending={pending} filter={filter} changeFilter={changeFilter}
      actorId={snapshot.account.current?.id} capabilities={snapshot.workspace} createIteration={createIteration} planIterations={() => setView('planning')} /> :
      <div className="iteration-planning-columns">
        <section className="iteration-planning-column" aria-label={t('待规划任务', 'Unplanned tasks')}>
          <header>
            <div className="team-inline">
              {canAssign && <Checkbox size="sm" aria-label={t('选择全部待规划任务', 'Select all unplanned tasks')} checked={allVisibleSelected ? true : visibleSelected ? 'indeterminate' : false}
                disabled={pending || !visible.length || (selectionLimit && !visibleSelected)} onCheckedChange={() => select(visible, !allVisibleSelected && !selectionLimit)} />}
              <strong>{t('待规划任务', 'Unplanned tasks')} · {visible.length}{visible.length !== tasks.length ? ` / ${tasks.length}` : ''}</strong>
              {canAssign && available.length > 0 && visible.length > 0 && <small className="iteration-planning-drag-hint">{t('可拖入迭代', 'Drag into an iteration')}</small>}
            </div>
            <div className="team-inline iteration-planning-search">
              <Popover>
                <PopoverTrigger asChild><Button type="button" variant="outline" mode="icon" size="sm" data-filter-active={!!needle || undefined}
                  aria-label={t('搜索待规划任务', 'Search unplanned tasks')} title={needle ? t(`当前搜索：${query}`, `Current search: ${query}`) : t('搜索待规划任务', 'Search unplanned tasks')}><Search size={15} aria-hidden="true" /></Button></PopoverTrigger>
                <PopoverContent align="end" className="iteration-search-popover" aria-label={t('搜索待规划任务', 'Search unplanned tasks')}>
                  <Input ref={searchInput} type="search" aria-label={t('搜索标题或编号', 'Search title or number')} placeholder={t('搜索标题或编号', 'Search title or number')} maxLength={200}
                    value={query} onChange={event => setQuery(event.target.value)} />
                  {query && <Button type="button" variant="ghost" mode="icon" size="sm" aria-label={t('清除搜索', 'Clear search')} onClick={() => { setQuery(''); searchInput.current?.focus() }}><X size={15} aria-hidden="true" /></Button>}
                </PopoverContent>
              </Popover>
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild><Button type="button" variant="outline" mode="icon" size="sm" data-filter-active={!!status || undefined}
                  aria-label={t('待规划任务状态筛选', 'Filter unplanned task status')} title={t('待规划任务状态筛选', 'Filter unplanned task status')}><ListFilter size={15} aria-hidden="true" /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end" aria-label={t('待规划任务状态筛选', 'Filter unplanned task status')}>
                  <DropdownMenuRadioGroup value={status} onValueChange={setStatus}>
                    <DropdownMenuRadioItem value="">{t('所有状态', 'All statuses')}</DropdownMenuRadioItem>
                    {statuses.map(item => <DropdownMenuRadioItem key={item.id} value={item.id}>{taskStatusLabel(item, locale)}</DropdownMenuRadioItem>)}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </header>
          {visible.length ? visible.map(task => {
            const checked = selection[task.id] !== undefined
            return <div className="iteration-planning-task" key={task.id} draggable={canDrag} onDragStart={event => {
              if (!canDrag) { event.preventDefault(); return }
              event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData('text/plain', task.id)
              setDragging({ id: task.id, revision: task.updatedAt })
            }} onDragEnd={endDrag}>
              {canAssign && <Checkbox size="sm" aria-label={t(`选择 ${task.key}`, `Select ${task.key}`)} checked={checked} disabled={pending || (!checked && selectionLimit)}
                onCheckedChange={next => select([task], next === true)} />}
              {taskMenu(task)}
              {taskLink(task)}
            </div>
          }) : <p className="project-empty">{tasks.length ? t('没有匹配的任务', 'No matching tasks') : t('暂无待规划任务', 'No unplanned tasks')}</p>}
          {writable && <Button type="button" variant="ghost" disabled={pending} onClick={() => createTask()}><Plus size={15} />{t('添加任务', 'Add task')}</Button>}
          {canAssign && selectedIds.length > 0 && <div className="iteration-planning-bulk" role="group" aria-label={t('规划所选任务', 'Plan selected tasks')}>
            <span role="status">{t(`已选择 ${selectedIds.length} 项`, `${selectedIds.length} selected`)}</span>
            <Select aria-label={t('目标迭代', 'Target iteration')} value={target} disabled={pending} onChange={event => setTarget(event.target.value)}>
              <option value="">{t('选择目标迭代', 'Choose iteration')}</option>{available.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </Select>
            <Button type="button" variant="primary" disabled={pending || missingSelection || !available.some(item => item.id === target)} onClick={() => assign(selectedIds, selection, target)}>{t('加入迭代', 'Add to iteration')}</Button>
            <Button type="button" variant="outline" disabled={pending} onClick={() => setSelection({})}>{t('清空选择', 'Clear selection')}</Button>
            {missingSelection && <p className="team-error" role="alert" data-feedback="error">{t('部分任务已离开待规划列表。请清空后重新选择。', 'Some tasks are no longer available. Clear and select again.')}</p>}
            {selectionLimit && <p className="team-muted">{t(`一次可规划 ${taskBulkUpdateLimit} 项任务。`, `Plan up to ${taskBulkUpdateLimit} tasks at once.`)}</p>}
          </div>}
        </section>
        <section className="iteration-planning-destinations" aria-label={t('可规划迭代', 'Iterations available for planning')}>
          {available.length ? available.map(iteration => {
            const assigned = tasksByIteration.get(iteration.id) ?? []
            const done = assigned.filter(task => groupOf(task, project) === 'done').length
            return <Collapsible defaultOpen key={iteration.id} className="iteration-planning-column iteration-planning-destination"
              data-drop-target={dragging && dropTarget === iteration.id || undefined} onDragOver={event => {
              if (dragging && canDrag) {
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                setDropTarget(iteration.id)
              }
            }} onDragLeave={event => {
              if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDropTarget(undefined)
            }} onDrop={event => {
              if (!dragging) return
              event.preventDefault()
              assign([dragging.id], { [dragging.id]: dragging.revision }, iteration.id)
              endDrag()
            }}>
              <header>
                <div className="iteration-destination-heading"><CollapsibleTrigger aria-label={t(`展开或收起 ${iteration.name}`, `Expand or collapse ${iteration.name}`)}><ChevronDown size={15} aria-hidden="true" /></CollapsibleTrigger>
                  <Button type="button" variant="ghost" className="iteration-destination-name" onClick={() => openIteration(iteration.id, 'tasks')}><CalendarRange size={15} />{iteration.name}</Button>
                  <span className="team-tag">{iterationStatusLabel(iteration.status, language)}</span></div>
                <div className="iteration-destination-actions"><div className="iteration-destination-progress"><Progress aria-label={t(`${iteration.name}完成进度`, `${iteration.name} progress`)} max={Math.max(1, assigned.length)} value={done}
                  getValueLabel={() => assigned.length ? t(`完成 ${done} 项，共 ${assigned.length} 项`, `${done} of ${assigned.length} tasks complete`) : t('无任务', 'No tasks')} /><span>{done}/{assigned.length}</span></div>
                  <IterationMenu iteration={iteration} favorite={favorites.includes(iteration.id)} openIteration={openIteration} toggleFavorite={toggleFavorite} actionIteration={actionIteration} writable={writable} management={management} pending={pending} capabilities={snapshot.workspace} /></div>
              </header>
              <CollapsibleContent className="iteration-planning-destination-tasks">{assigned.length ? assigned.map(task => <div className="iteration-planning-task" key={task.id}>
                {taskMenu(task)}
                {taskLink(task)}
              </div>) : <p className="project-empty">{t('暂无已规划任务', 'No planned tasks')}</p>}
              {writable && <Button type="button" variant="ghost" disabled={pending} aria-label={t(`为${iteration.name}添加任务`, `Add task to ${iteration.name}`)} onClick={() => createTask(iteration.id)}><Plus size={15} />{t('添加任务', 'Add task')}</Button>}</CollapsibleContent>
            </Collapsible>
          }) : <p className="project-empty">{t('暂无未完成迭代', 'No open iterations')}</p>}
        </section>
      </div>}
  </section>
}
