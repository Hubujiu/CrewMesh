import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useMemo, useRef, useState } from 'react'
import { ArrowUpRight, Ellipsis, Link2, Unlink } from './ui-kit/icons'
import { defaultTaskDisplay, defaultTaskType, enabledTaskTypes, isOpenIteration, taskStatusesForType } from '../../shared/project'
import type { Epic, ProjectTask, ProjectView, TaskChoiceFilter, TaskDisplaySettings, TaskFilters, TaskGroupBy, TaskInput, TaskLayout } from '../../shared/project'
import { formatTaskDeepLink } from '../../shared/task-deep-link'
import type { Space } from '../../shared/workspace'
import { configFor, matchesTask, matchesTaskChoice, spaceWritable, taskRelationsByTask } from './project-ui'
import { sortDisplayTasks, taskListGroups, taskMatchesDisplay } from './task-display-data'
import { taskFilterOptions, taskGroupingOptions } from './task-filter-options'
import type { TaskFilterOption } from './task-filter-options'
import { useTaskStatusLanguage } from './task-status-language'
import { useUiLanguage } from './ui-language'
import { useWorkspaceAction } from './workspace-ui'
import { Modal } from './Modal'
import { TaskBoard, TaskList } from './TaskBoard'
import { TaskDisplayOptions } from './TaskDisplayOptions'
import { TaskAssigneeScope, TaskFilterControls } from './TaskFilters'
import { Button } from './ui-kit/Button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui-kit/DropdownMenu'

const layouts = ['board', 'list'] as const
type EpicLayout = typeof layouts[number]
const groupings: readonly TaskGroupBy[] = ['none', 'status', 'priority', 'assignee', 'type', 'iteration']

function epicDisplay(layout: EpicLayout): TaskDisplaySettings {
  const display = defaultTaskDisplay(layout)
  return { ...display, properties: [...display.properties, 'createdAt'] }
}

function EpicTaskActions({ task, open, copy, remove }: {
  task: ProjectTask; open: () => void; copy?: () => void; remove?: (trigger: HTMLButtonElement | null) => void
}) {
  const { t } = useUiLanguage()
  const trigger = useRef<HTMLButtonElement>(null)
  const transferringFocus = useRef(false)
  const label = t(`${task.key}更多操作`, `More actions for ${task.key}`)
  return <DropdownMenu modal={false}>
    <DropdownMenuTrigger asChild><Button ref={trigger} type="button" variant="ghost" mode="icon" size="xs" aria-label={label} title={label}>
      <Ellipsis size={15} aria-hidden="true" />
    </Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end" aria-label={label} onCloseAutoFocus={event => {
      if (transferringFocus.current) { event.preventDefault(); transferringFocus.current = false }
    }}>
      <DropdownMenuItem onSelect={open}><ArrowUpRight size={15} aria-hidden="true" />{t('打开任务', 'Open task')}</DropdownMenuItem>
      <DropdownMenuItem disabled={!copy} onSelect={copy}><Link2 size={15} aria-hidden="true" />{t('复制链接', 'Copy link')}</DropdownMenuItem>
      {remove && <><DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => { transferringFocus.current = true; remove(trigger.current) }}>
          <Unlink size={15} aria-hidden="true" />{t('从专项移除', 'Remove from epic')}
        </DropdownMenuItem>
      </>}
    </DropdownMenuContent>
  </DropdownMenu>
}

export function EpicTasks({ api, tasks, epic, project, snapshot, space, openTask, create }: {
  api: AssistantApi; tasks: ProjectTask[]; epic: Epic; project: ProjectView; snapshot: Snapshot; space: Space
  openTask: (id: string) => void; create?: (preset: Partial<TaskInput>) => void
}) {
  const { t } = useUiLanguage()
  const statusLocale = useTaskStatusLanguage()
  const [filters, setFilters] = useState<TaskFilters>({})
  const [layout, setLayout] = useState<EpicLayout>('board')
  const [displays, setDisplays] = useState(() => ({ board: epicDisplay('board'), list: epicDisplay('list') }))
  const [folded, setFolded] = useState<Partial<Record<TaskGroupBy, string[]>>>({})
  const [detachTarget, setDetachTarget] = useState<Pick<ProjectTask, 'id' | 'key' | 'title' | 'updatedAt'>>()
  const [notice, setNotice] = useState('')
  const surface = useRef<HTMLElement>(null)
  const detachTrigger = useRef<HTMLButtonElement | null>(null)
  const copy = useWorkspaceAction()
  const removal = useWorkspaceAction()

  const display = displays[layout]
  const actor = snapshot.account.current
  const ids = new Set([epic.spaceId, ...epic.additionalSpaceIds])
  const spaces = [space, ...snapshot.workspace.spaces.filter(item => item.id !== space.id)]
    .filter(item => !!item.role && ids.has(item.id))
  const config = configFor(project, space.id)
  const relations = useMemo(() => taskRelationsByTask(project.tasks), [project.tasks])
  const options = taskFilterOptions(project, snapshot, spaces, tasks, filters, statusLocale, t)
  const now = Date.now()
  const candidates = tasks.filter(task => taskMatchesDisplay(task, display, project, now))
  const matches = (task: ProjectTask, omit?: TaskChoiceFilter) => matchesTask(task, filters, actor?.id, relations.get(task.id), omit)
  const visible = sortDisplayTasks(candidates.filter(task => matches(task)), display, project, snapshot)
  const columnOptions = taskGroupingOptions(display.groupBy, options, filters, actor)
  const rowOptions = taskGroupingOptions(display.subgroupBy, options, filters, actor)
  const collapsed = folded[display.groupBy] ?? []

  function changeLayout(value: TaskLayout) {
    if (value === 'board' || value === 'list') setLayout(value)
  }

  function changeDisplay(value: TaskDisplaySettings) {
    setDisplays(previous => ({ ...previous, [layout]: value }))
  }

  function toggleCollapse(id: string) {
    setFolded(previous => {
      const group = previous[display.groupBy] ?? []
      return { ...previous, [display.groupBy]: group.includes(id) ? group.filter(item => item !== id) : [...group, id] }
    })
  }

  function countOptions(key: TaskChoiceFilter, choices: TaskFilterOption[]) {
    const matching = candidates.filter(task => matches(task, key))
    return Object.fromEntries(choices.map(({ id }) => [id, matching.reduce((count, task) =>
      count + Number(matchesTaskChoice(task, key, id, actor?.id, relations.get(task.id))), 0)]))
  }

  function canCreateInGroup(preset: Partial<TaskInput>) {
    if (preset.typeId) {
      if (!enabledTaskTypes(config).some(type => type.id === preset.typeId)) return false
      if (preset.status && !taskStatusesForType(config, preset.typeId).some(status => status.id === preset.status)) return false
    } else if (preset.status && !defaultTaskType(config, preset.status)) return false
    if (preset.iterationId && !project.iterations.some(item => item.id === preset.iterationId && item.spaceId === space.id && isOpenIteration(item))) return false
    const assignee = preset.assignee
    if (!assignee) return true
    if (assignee.kind === 'member') return !!space.members?.some(member => member.id === assignee.id)
    if (assignee.kind === 'agent') return snapshot.agents.some(agent => agent.id === assignee.id && agent.authorization.spaceId === space.id && agent.authorization.canStart)
    return !!snapshot.workspace.operations?.crews.some(crew => crew.id === assignee.id && crew.spaceId === space.id && !crew.archived)
  }

  function canDetach(task: ProjectTask) {
    return task.epicId === epic.id && !task.archived && task.deletedAt === undefined && spaceWritable(spaces.find(item => item.id === task.spaceId))
  }

  function copyLink(task: ProjectTask) {
    const organizationId = snapshot.workspace.organizationId
    if (!organizationId) return
    setNotice('')
    void copy.run(async () => {
      await api.copyText(formatTaskDeepLink({ taskId: task.id, organizationId }))
      setNotice(t(`已复制 ${task.key} 的链接`, `Copied link to ${task.key}`))
    })
  }

  function closeDetach(removed = false) {
    const trigger = detachTrigger.current
    detachTrigger.current = null
    setDetachTarget(undefined)
    removal.clearError()
    requestAnimationFrame(() => {
      const target = !removed && trigger?.isConnected ? trigger : surface.current
      target?.focus({ preventScroll: true })
    })
  }

  const currentTarget = detachTarget && project.tasks.find(task => task.id === detachTarget.id)
  const canConfirm = !!detachTarget && !!currentTarget && canDetach(currentTarget) && currentTarget.updatedAt === detachTarget.updatedAt

  function detach() {
    if (!detachTarget || !canConfirm) return
    void removal.run(async () => {
      await api.workspaceCommand({ type: 'task.update', id: detachTarget.id, ifUpdatedAt: detachTarget.updatedAt, patch: { epicId: null } })
      setNotice(t(`已将 ${detachTarget.key} 移出专项`, `Removed ${detachTarget.key} from this epic`))
      closeDetach(true)
    })
  }

  function taskActions(task: ProjectTask) {
    return <EpicTaskActions task={task} open={() => openTask(task.id)}
      copy={snapshot.workspace.organizationId && !copy.pending ? () => copyLink(task) : undefined}
      remove={canDetach(task) && !removal.pending ? trigger => {
        detachTrigger.current = trigger
        removal.clearError()
        const { id, key, title, updatedAt } = task
        setDetachTarget({ id, key, title, updatedAt })
      } : undefined} />
  }

  const emptyMessage = tasks.length ? t('没有符合当前筛选与显示设置的任务', 'No tasks match the current filters and display settings') : t('暂无任务', 'No tasks yet')
  const presentation = { tasks: visible, project, snapshot, display, selected: [], openTask, emptyMessage, collapsed, toggleCollapse, create, canCreateInGroup, taskActions }
  return <section ref={surface} className="epic-task-board" tabIndex={-1} aria-label={t('专项任务', 'Epic tasks')}>
    <div className="epic-task-toolbar">
      <TaskAssigneeScope className="epic-task-assignee" label={t('专项任务处理人', 'Epic task assignee')}
        filters={filters} options={options.assignee} change={setFilters} />
      <div className="epic-task-toolbar-actions">
        <TaskFilterControls filters={filters} options={options} align="end" triggerLabel={t('筛选专项任务', 'Filter epic tasks')}
          exclude={['epicId']} changeFilters={setFilters} countOptions={countOptions} clear={() => setFilters({})} />
        <TaskDisplayOptions layout={layout} display={display} layouts={layouts} groupings={groupings}
          triggerLabel={t('专项任务显示设置', 'Epic task display settings')} onLayout={changeLayout} onChange={changeDisplay}
          onReset={() => { changeDisplay(epicDisplay(layout)); setFolded({}) }} pending={false} />
      </div>
    </div>
    {notice && <FeedbackNotice message={notice} />}
    {copy.error && <p className="team-error" role="alert" data-feedback="error">{copy.error}</p>}
    {tasks.length > 0 && visible.length === 0 ? <p className="project-empty">{emptyMessage}</p> : layout === 'board' ?
      <TaskBoard key={`${display.groupBy}:${display.subgroupBy}`} {...presentation} columnOptions={columnOptions} rowOptions={rowOptions} collectFoldedStatuses /> :
      <TaskList {...presentation} groups={taskListGroups({ tasks: visible, layout, display, columnOptions, rowOptions, project, snapshot, statusLocale })} />}
    {detachTarget && <Modal title={t('从专项移除任务', 'Remove task from epic')} onClose={() => { if (!removal.pending) closeDetach() }}>
      <div className="team-form">
        <p>{t(`将「${detachTarget.key} ${detachTarget.title}」移出「${epic.name}」。`, `Remove “${detachTarget.key} ${detachTarget.title}” from “${epic.name}”.`)}</p>
        {removal.error ? <p className="team-error" role="alert" data-feedback="error">{removal.error}</p> : !canConfirm && !removal.pending &&
          <p className="team-error" role="alert" data-feedback="error">{t('任务已更新。请关闭后重新选择。', 'The task changed. Close this dialog and select it again.')}</p>}
        <div className="team-actions">
          <Button type="button" variant="outline" data-initial-focus disabled={removal.pending} onClick={() => closeDetach()}>{t('取消', 'Cancel')}</Button>
          <Button type="button" variant="destructive" disabled={removal.pending || !canConfirm} onClick={detach}>{t('移除', 'Remove')}</Button>
        </div>
      </div>
    </Modal>}
  </section>
}
