import type { Snapshot } from '../../shared/application-api'
import { localDate } from '../../shared/local-date'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui-kit/Collapsible'
import { Fragment, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, LocateFixed } from './ui-kit/icons'
import { taskDisplayPropertyLabel } from '../../shared/project'
import type { ProjectTask, ProjectView, TaskDisplaySettings } from '../../shared/project'
import { groupOf, statusColor } from './project-ui'
import { taskPropertyValue, visibleSubtaskCounts } from './task-display-data'
import { useTaskStatusLanguage } from './task-status-language'
import { useUiLanguage } from './ui-language'
import './task-timeline.css'
import { DateField } from './ui-kit/DateField'

type Scale = NonNullable<TaskDisplaySettings['timelineScale']>
const dayMs = 86400000
const englishMonth = new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' })
const settings = { day: { days: 91, pixels: 38, step: 7 }, week: { days: 183, pixels: 14, step: 28 }, month: { days: 731, pixels: 4, step: 91 } } as const
function ordinal(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN
  const n = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(n) && new Date(n).toISOString().slice(0, 10) === value ? Math.floor(n / dayMs) : NaN
}
function iso(day: number): string { return new Date(day * dayMs).toISOString().slice(0, 10) }
const timelineStart = ordinal('0000-01-01')
const earliestInput = ordinal('0001-01-01')
const timelineEnd = ordinal('9999-12-31')

type PlannedTask = { task: ProjectTask; from: number; to: number }
type TimelineGroup = { id: string; label?: string; tasks: ProjectTask[] }

function scrollToDay(scroller: HTMLDivElement | null, corner: HTMLDivElement | null, offset: number) {
  if (scroller && corner) scroller.scrollLeft = Math.max(0, offset - Math.max(0, scroller.clientWidth - corner.offsetWidth) / 2)
}

export function TaskTimeline({ groups, openTask, project, snapshot, display, onDisplayChange }: {
  groups: TimelineGroup[]; openTask: (id: string) => void; project: ProjectView; snapshot: Snapshot
  display: TaskDisplaySettings; onDisplayChange: (display: TaskDisplaySettings) => void
}) {
  const scale: Scale = display.timelineScale ?? 'week'
  const showDone = display.completion !== 'open'
  const { language, t } = useUiLanguage()
  const statusLocale = useTaskStatusLanguage()
  const scaleLabels = { day: t('日', 'Day'), week: t('周', 'Week'), month: t('月', 'Month') }
  const subtasks = useMemo(() => visibleSubtaskCounts(project), [project])
  const [center, setCenter] = useState(() => ordinal(localDate(Date.now())))
  const [dateInput, setDateInput] = useState(() => localDate(Date.now()))
  const scroller = useRef<HTMLDivElement>(null)
  const corner = useRef<HTMLDivElement>(null)
  const current = settings[scale]
  const start = Math.max(timelineStart, Math.min(timelineEnd + 1 - current.days, center - Math.floor(current.days / 2)))
  const end = start + current.days
  const schedule = groups.map(({ tasks, ...group }) => {
    const planned: PlannedTask[] = []
    const unscheduled: ProjectTask[] = []
    for (const task of tasks) {
      const from = ordinal(task.startDate ?? task.dueDate ?? '')
      const to = ordinal(task.dueDate ?? task.startDate ?? '')
      if (Number.isFinite(from) && Number.isFinite(to) && from <= to) planned.push({ task, from, to })
      else unscheduled.push(task)
    }
    return { ...group, planned, unscheduled }
  })
  const hasPlanned = schedule.some(group => group.planned.length)
  const unscheduledCount = new Set(schedule.flatMap(group => group.unscheduled.map(task => task.id))).size
  const months: { key: string; left: number; width: number; label: string }[] = []
  for (let d = start; d < end;) {
    const date = new Date(d * dayMs)
    const boundary = new Date(date)
    const next = Math.floor(boundary.setUTCMonth(date.getUTCMonth() + 1, 1) / dayMs)
    const stop = Math.min(end, next)
    const label = t(`${date.getUTCFullYear()} 年 ${date.getUTCMonth() + 1} 月`, `${englishMonth.format(date)} ${date.getUTCFullYear()}`)
    months.push({ key: iso(d), left: (d - start) * current.pixels, width: (stop - d) * current.pixels, label })
    d = stop
  }
  const marks: { day: number; label: string }[] = []
  for (let d = start; d < end; d++) {
    const date = new Date(d * dayMs)
    if (scale === 'day' || (scale === 'week' && date.getUTCDay() === 1) || (scale === 'month' && date.getUTCDate() === 1)) {
      const label = scale === 'month' ? t(`${date.getUTCMonth() + 1}月`, englishMonth.format(date)) : `${date.getUTCMonth() + 1}/${date.getUTCDate()}`
      marks.push({ day: d, label })
    }
  }
  const gridlines = marks.flatMap(mark => {
    const left = (mark.day - start) * current.pixels
    return [`transparent ${left}px`, `var(--line) ${left}px ${left + 1}px`, `transparent ${left + 1}px`]
  }).join(', ')
  const gridStyle = { '--task-timeline-track-width': `${current.days * current.pixels}px`, '--task-timeline-gridlines': gridlines ? `linear-gradient(to right, ${gridlines})` : 'none' } as CSSProperties
  useLayoutEffect(() => {
    scrollToDay(scroller.current, corner.current, (center - start) * current.pixels)
  }, [center, start, current.pixels, hasPlanned])
  function navigate(day: number) {
    if (!Number.isFinite(day)) return
    const bounded = Math.max(earliestInput, Math.min(timelineEnd, day))
    if (bounded === center) scrollToDay(scroller.current, corner.current, (bounded - start) * current.pixels)
    else setCenter(bounded)
    setDateInput(iso(bounded))
  }
  const todayDay = ordinal(localDate(Date.now()))

  function taskName(task: ProjectTask) {
    const properties = display.properties.filter(key => key !== 'key').flatMap(key => {
      const value = taskPropertyValue(task, key, project, snapshot, subtasks, statusLocale)
      return value ? [{ key, value }] : []
    })
    return <Button type="button" variant="ghost" className="task-timeline-name" title={task.title} onClick={() => openTask(task.id)}>
      <span className="task-timeline-identity">{display.properties.includes('key') && <span>{task.key}</span>}<strong>{task.title}</strong></span>
      {!!properties.length && <span className="task-timeline-properties">{properties.map(({ key, value }) =>
        <span key={key} data-property={key} title={`${taskDisplayPropertyLabel(key, language)} · ${value}`}>
          {key === 'status' && <i style={{ backgroundColor: statusColor(task, project) }} aria-hidden="true" />}{value}
        </span>)}</span>}
    </Button>
  }

  return <section className="task-timeline" aria-label={t('任务甘特图', 'Task Gantt chart')}>
    <div className="task-timeline-toolbar">
      <div className="task-timeline-scales" role="group" aria-label={t('时间尺度', 'Time scale')}>{(['day', 'week', 'month'] as const).map(item => <Button type="button" key={item} aria-pressed={scale === item} onClick={() => onDisplayChange({ ...display, timelineScale: item })}>{scaleLabels[item]}</Button>)}</div>
      <div className="task-timeline-navigation"><Button type="button" aria-label={t('向前移动日期', 'Earlier dates')} onClick={() => navigate(center - current.step)}><ChevronLeft size={15} /></Button><Button type="button" onClick={() => navigate(todayDay)}>{t('今天', 'Today')}</Button><Button type="button" aria-label={t('向后移动日期', 'Later dates')} onClick={() => navigate(center + current.step)}><ChevronRight size={15} /></Button></div>
      <label className="task-timeline-date"><CalendarDays size={15} /><span>{t('定位日期', 'Jump to date')}</span><DateField type="date" min="0001-01-01" max="9999-12-31" aria-label={t('定位日期', 'Jump to date')} value={dateInput} onChange={event => { setDateInput(event.target.value); const value = ordinal(event.target.value); if (Number.isFinite(value)) setCenter(value) }} /></label>
      <label className="task-timeline-completed"><Checkbox size="sm" checked={showDone} onCheckedChange={checked => onDisplayChange({ ...display, completion: checked ? 'all' : 'open' })} />{t('显示已完成', 'Show completed')}</label>
    </div>
    {!hasPlanned && <p className="task-timeline-empty"><CalendarDays size={20} aria-hidden="true" />{t('当前没有已排期的任务。为任务设置开始日期或截止日期后会显示在这里。', 'No scheduled tasks. Add a start or due date to show a task on the timeline.')}</p>}
    {hasPlanned &&
      <div className="task-timeline-scroll" ref={scroller} tabIndex={0} role="region" aria-label={t('甘特图时间轴，可横向滚动', 'Gantt timeline, scroll horizontally')}>
        <div className="task-timeline-grid" style={gridStyle}>
          <div className="task-timeline-corner" ref={corner}>{t('任务', 'Task')}</div><div className="task-timeline-calendar">
            <div className="task-timeline-months">{months.map(month => <div key={month.key} style={{ left: month.left, width: month.width }}><span>{month.label}</span></div>)}</div>
            <div className="task-timeline-marks">{marks.map(mark => <time key={mark.day} dateTime={iso(mark.day)} style={{ left: (mark.day - start) * current.pixels }}>{mark.label}</time>)}</div>
          </div>
          {schedule.filter(group => group.planned.length).map(group => <Fragment key={group.id}>
            {group.label && <><div className="task-timeline-group" role="heading" aria-level={3}>{group.label}<small>{t(`${group.planned.length} 项`, `${group.planned.length} ${group.planned.length === 1 ? 'task' : 'tasks'}`)}</small></div><div className="task-timeline-group-track" aria-hidden="true" /></>}
            {group.planned.map(({ task, from, to }) => {
              const visible = from < end && to >= start
              const left = Math.max(from, start)
              const right = Math.min(to + 1, end)
              const width = Math.max(5, (right - left) * current.pixels)
              const compact = width < 36
              return <div className="task-timeline-line" key={task.id} data-task-id={task.id}>
                <div className="task-timeline-task">
                  {taskName(task)}
                  {!visible && <Button type="button" className="icon-button task-timeline-locate" aria-label={t(`定位任务：${task.title}`, `Locate task: ${task.title}`)}
                    title={t(`定位到 ${iso(from)}`, `Jump to ${iso(from)}`)} onClick={() => navigate(from)}><LocateFixed size={14} /></Button>}
                </div>
                <div className="task-timeline-track">
                  {todayDay >= start && todayDay < end && <i className="task-timeline-today" style={{ left: (todayDay - start) * current.pixels }} />}
                  {visible && <Button type="button" className="task-timeline-bar" data-status={groupOf(task, project)} data-compact={compact}
                    style={{ left: (left - start) * current.pixels, width }}
                    onClick={() => openTask(task.id)} aria-label={t(`${task.title}，${iso(from)} 至 ${iso(to)}`, `${task.title}, ${iso(from)} to ${iso(to)}`)}
                    title={t(`${iso(from)} 至 ${iso(to)}`, `${iso(from)} to ${iso(to)}`)}>{!compact && `${from < start ? '‹ ' : ''}${task.title}${to >= end ? ' ›' : ''}`}</Button>}
                </div>
              </div>
            })}
          </Fragment>)}
        </div>
      </div>}
    {unscheduledCount > 0 && <Collapsible className="task-timeline-unscheduled">
      <CollapsibleTrigger>{t(`未安排日期（${unscheduledCount}）`, `Unscheduled (${unscheduledCount})`)}</CollapsibleTrigger>
      <CollapsibleContent>{schedule.filter(group => group.unscheduled.length).map(group => <div className="task-timeline-unscheduled-group" key={group.id}>
        {group.label && <h3>{group.label}<small>{t(`${group.unscheduled.length} 项`, `${group.unscheduled.length} ${group.unscheduled.length === 1 ? 'task' : 'tasks'}`)}</small></h3>}
        {group.unscheduled.map(task => <div key={task.id} data-task-id={task.id}>{taskName(task)}</div>)}
      </div>)}</CollapsibleContent>
    </Collapsible>}
  </section>
}
