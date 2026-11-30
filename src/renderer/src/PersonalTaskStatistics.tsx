import type { Snapshot } from '../../shared/application-api'
import { useState } from 'react'
import { isClosedTaskStatusGroup, taskAssigneeKey, taskAssignees, taskPriorityOptions } from '../../shared/project'
import type { ProjectTask, ProjectView, TaskStatusGroup } from '../../shared/project'
import { Modal } from './Modal'
import { localDate } from '../../shared/local-date'
import { assigneeDisplayName, groupOf, statusName } from './project-ui'
import { useTaskStatusLanguage } from './task-status-language'
import { useUiLanguage } from './ui-language'
import { Button } from './ui-kit/Button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui-kit/Collapsible'
import { Progress } from './ui-kit/Progress'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui-kit/Table'
import './personal-task-statistics.css'

type Bucket = { id: string; label: string; tasks: ProjectTask[]; tone?: TaskStatusGroup }
const bucket = (id: string, label: string, tone?: TaskStatusGroup): Bucket => ({ id, label, tasks: [], tone })

function addTask(groups: Map<string, Bucket>, id: string, label: string, task: ProjectTask, tone?: TaskStatusGroup) {
  let group = groups.get(id)
  if (!group) {
    group = bucket(id, label, tone)
    groups.set(id, group)
  }
  group.tasks.push(task)
}

export function PersonalTaskStatistics({ tasks, project, snapshot, now, openTask }: {
  tasks: ProjectTask[]; project: ProjectView; snapshot: Snapshot; now: number; openTask: (id: string) => void
}) {
  const statusLocale = useTaskStatusLanguage()
  const { t, language } = useUiLanguage()
  const [drill, setDrill] = useState<Pick<Bucket, 'id' | 'label'>>()
  const today = localDate(now)
  const horizon = new Date(now)
  horizon.setDate(horizon.getDate() + 7)
  const end = localDate(horizon.getTime())
  const complete = bucket('complete', t('已完成', 'Completed'), 'done')
  const unfinished = bucket('unfinished', t('未完成', 'Open'))
  const closed = bucket('closed', t('已关闭', 'Closed'), 'canceled')
  const overdue = bucket('overdue', t('已逾期', 'Overdue'), 'triage')
  const dueSoon = bucket('due-soon', t('未来 7 天内到期', 'Due within 7 days'))
  const dueLater = bucket('due-later', t('更晚到期', 'Due later'))
  const noDate = bucket('no-date', t('无截止日期', 'No due date'))
  const statuses = new Map<string, Bucket>()
  const assignees = new Map<string, Bucket>()
  const priorities = new Map(taskPriorityOptions(snapshot.workspace.organizationTaskDefaults?.priorityLevels,
    tasks.some(task => task.priority === 'lowest') ? 'lowest' : undefined, language).map(([id, label]) => [id, bucket(`priority:${id}`, label)]))
  const completedByDay = new Map<string, number>()
  let missingCompletionDate = 0

  for (const task of tasks) {
    const statusGroup = groupOf(task, project)
    const status = statusName(task, project, statusLocale)
    addTask(statuses, `status:${statusGroup}:${status}`, status, task, statusGroup)
    priorities.get(task.priority)?.tasks.push(task)

    if (statusGroup === 'done') {
      complete.tasks.push(task)
      if (task.completedAt === undefined || !Number.isFinite(new Date(task.completedAt).getTime())) {
        missingCompletionDate++
      } else {
        const day = localDate(task.completedAt)
        completedByDay.set(day, (completedByDay.get(day) ?? 0) + 1)
      }
      continue
    }
    if (isClosedTaskStatusGroup(statusGroup)) {
      closed.tasks.push(task)
      continue
    }

    unfinished.tasks.push(task)
    const due = task.dueDate
    const risk = !due ? noDate : due < today ? overdue : due <= end ? dueSoon : dueLater
    risk.tasks.push(task)
    const assigned = taskAssignees(task)
    for (const assignee of assigned) {
      addTask(assignees, `assignee:${taskAssigneeKey(assignee)}`, assigneeDisplayName(assignee, snapshot, language, task), task)
    }
    if (task.hasHiddenAssignees) addTask(assignees, 'hidden', t('其他处理人', 'Other assignees'), task)
    else if (!assigned.length) addTask(assignees, 'unassigned', t('未指派', 'Unassigned'), task)
  }

  const completion = [complete, unfinished, closed]
  const risk = [overdue, dueSoon, dueLater, noDate]
  const sortedAssignees = [...assignees.values()].sort((first, second) =>
    second.tasks.length - first.tasks.length || first.label.localeCompare(second.label, language) || first.id.localeCompare(second.id))
  const assigneeLabelCounts = new Map<string, number>()
  for (const group of sortedAssignees) assigneeLabelCounts.set(group.label, (assigneeLabelCounts.get(group.label) ?? 0) + 1)
  const duplicateOrdinals = new Map<string, number>()
  for (const group of sortedAssignees) {
    if (assigneeLabelCounts.get(group.label) === 1) continue
    const original = group.label
    const ordinal = (duplicateOrdinals.get(original) ?? 0) + 1
    duplicateOrdinals.set(original, ordinal)
    group.label = t(`${original}（${ordinal}）`, `${original} (${ordinal})`)
  }

  const shortDate = new Intl.DateTimeFormat(language, { month: 'numeric', day: 'numeric' })
  const trend = Array.from({ length: 30 }, (_, index) => {
    const day = new Date(now)
    day.setDate(day.getDate() + index - 29)
    const date = localDate(day.getTime())
    return { date, day, count: completedByDay.get(date) ?? 0 }
  })
  const peak = Math.max(...trend.map(day => day.count), 1)
  const recentCompletions = trend.reduce((total, day) => total + day.count, 0)
  const dueTasks = [...overdue.tasks, ...dueSoon.tasks].sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''))
  const completePercent = tasks.length ? complete.tasks.length / tasks.length * 100 : 0
  const openPercent = tasks.length ? (complete.tasks.length + unfinished.tasks.length) / tasks.length * 100 : 0
  const drillTasks = drill ? [...completion, ...risk, ...statuses.values(), ...priorities.values(), ...sortedAssignees]
    .find(group => group.id === drill.id)?.tasks ?? [] : []
  const number = new Intl.NumberFormat(language)
  const percent = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 })
  const taskCount = (count: number) => t(`${number.format(count)} 项`, count === 1 ? '1 task' : `${number.format(count)} tasks`)
  const empty = t('当前范围没有任务', 'No tasks in the selected scope')
  const dailyData = t('每日完成数', 'Daily completions')
  const recentTotal = t(`最近 30 天完成 ${number.format(recentCompletions)} 项任务`, `${taskCount(recentCompletions)} completed in the last 30 days`)
  const metrics = [
    [t('总任务', 'Total tasks'), number.format(tasks.length)],
    [complete.label, number.format(complete.tasks.length)],
    [unfinished.label, number.format(unfinished.tasks.length)],
    [t('逾期', 'Overdue'), number.format(overdue.tasks.length)],
    [t('完成率', 'Completion rate'), percent.format(completePercent / 100)],
  ]

  function distribution(groups: Iterable<Bucket>, total: number) {
    return [...groups].map(group => <Button key={group.id} type="button" variant="ghost" data-group={group.tone}
      className="project-breakdown-row personal-stat-drill" disabled={!group.tasks.length}
      aria-label={t(`${group.label}，${taskCount(group.tasks.length)}`, `${group.label}, ${taskCount(group.tasks.length)}`)}
      onClick={() => setDrill({ id: group.id, label: group.label })}>
      <span>{group.label}</span><Progress value={group.tasks.length} max={Math.max(1, total)} aria-hidden="true" />
      <span className="personal-stat-distribution-value"><strong>{number.format(group.tasks.length)}</strong><small>{percent.format(total ? group.tasks.length / total : 0)}</small></span>
    </Button>)
  }

  return <section className="project-statistics" aria-label={t('任务统计', 'Task statistics')}>
    <div className="project-metrics">
      {metrics.map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}
    </div>
    <p className="team-muted">{t('按所选空间、个人范围及任务筛选统计。未完成与逾期按未关闭任务计算，完成率以筛选结果总数为分母。',
      'Statistics follow your selected spaces, personal scope, and filters. Open and overdue exclude closed tasks. Completion rate uses all matching tasks.')}</p>
    <section className="project-stat-trend">
      <h2>{t('最近 30 天完成趋势', 'Completion trend for the last 30 days')}</h2>
      <div className="personal-stat-chart personal-stat-line" role="img" aria-label={recentTotal}>
        <svg viewBox="0 0 580 150" preserveAspectRatio="none" aria-hidden="true">
          {[20, 75, 130].map(y => <line key={y} x1="10" y1={y} x2="570" y2={y} />)}
          <polyline points={trend.map((day, index) => `${10 + index * 560 / 29},${130 - day.count / peak * 110}`).join(' ')} />
        </svg>
        <div className="personal-stat-yaxis"><span>{number.format(peak)}</span><span>0</span></div>
        <div className="personal-stat-axis">{[0, 14, 29].map(index => <span key={index}>{shortDate.format(trend[index].day)}</span>)}</div>
        {recentCompletions === 0 && <span className="personal-stat-zero">{recentTotal}</span>}
      </div>
      {missingCompletionDate > 0 && <p className="team-muted">{t(`${number.format(missingCompletionDate)} 个旧任务缺少完成时间，未计入趋势。`,
        `${taskCount(missingCompletionDate)} without a completion date are excluded from the trend.`)}</p>}
      <Collapsible className="personal-stat-trend-data">
        <CollapsibleTrigger>{t('查看每日完成数', 'Show daily completions')}</CollapsibleTrigger>
        <CollapsibleContent>
          <Table aria-label={dailyData} wrapperProps={{ className: 'personal-stat-daily-scroll', tabIndex: 0, role: 'region', 'aria-label': dailyData }}>
            <TableHeader><TableRow><TableHead scope="col">{t('日期', 'Date')}</TableHead><TableHead scope="col">{complete.label}</TableHead></TableRow></TableHeader>
            <TableBody>{trend.toReversed().map(({ date, count }) => <TableRow key={date}>
              <TableCell><time dateTime={date}>{date}</time></TableCell><TableCell>{number.format(count)}</TableCell>
            </TableRow>)}</TableBody>
          </Table>
        </CollapsibleContent>
      </Collapsible>
    </section>
    <div className="project-stat-grid">
      <section data-stat-section="status"><h2>{t('状态分布', 'Tasks by status')}</h2>{tasks.length ? distribution(statuses.values(), tasks.length) : <p className="team-muted">{empty}</p>}</section>
      <section><h2>{t('完成情况', 'Completion breakdown')}</h2>{tasks.length ? <div className="personal-stat-completion">
        <div className="personal-stat-donut" role="img" aria-label={t(`总任务 ${taskCount(tasks.length)}，已完成 ${taskCount(complete.tasks.length)}`, `${taskCount(complete.tasks.length)} completed out of ${taskCount(tasks.length)}`)}
          style={{ background: `conic-gradient(var(--stat-done) 0 ${completePercent}%, var(--stat-open) ${completePercent}% ${openPercent}%, var(--line) ${openPercent}% 100%)` }}>
          <span><strong>{number.format(tasks.length)}</strong>{t('任务', 'Tasks')}</span>
        </div>
        <div>{distribution(completion, tasks.length)}</div>
      </div> : <p className="team-muted">{empty}</p>}</section>
      <section data-stat-section="risk"><h2>{t('逾期风险', 'Due date risk')}</h2>{unfinished.tasks.length ? distribution(risk, unfinished.tasks.length) : <p className="team-muted">{t('没有未完成任务', 'No open tasks')}</p>}</section>
      <section><h2>{t('优先级分布', 'Tasks by priority')}</h2>{tasks.length ? distribution(priorities.values(), tasks.length) : <p className="team-muted">{empty}</p>}</section>
      <section data-stat-section="assignees"><h2>{t('按处理人查看待处理工作', 'Open work by assignee')}</h2>{sortedAssignees.length ? distribution(sortedAssignees, unfinished.tasks.length) : <p className="team-muted">{t('没有待处理工作', 'No open work')}</p>}</section>
    </div>
    {drill && <Modal title={`${drill.label} · ${taskCount(drillTasks.length)}`} onClose={() => setDrill(undefined)} className="personal-stat-detail-dialog">
      <div className="personal-stat-detail-list" aria-label={t('统计明细', 'Statistics detail')}>{drillTasks.map((task, index) => <Button key={task.id} type="button" variant="ghost"
        data-initial-focus={index === 0 ? true : undefined}
        className="project-detail-row" onClick={() => { setDrill(undefined); openTask(task.id) }}>
        <span>{task.key}</span><strong>{task.title}</strong>
      </Button>)}{!drillTasks.length && <p className="team-muted">{empty}</p>}</div>
    </Modal>}
    <section className="project-stat-trend">
      <h2>{t('逾期与未来 7 天内到期', 'Overdue and due within 7 days')}</h2>
      {dueTasks.length ? dueTasks.map(task => <Button type="button" variant="ghost" className="project-detail-row" key={task.id} onClick={() => openTask(task.id)}>
        <span>{task.key}</span><strong>{task.title}</strong><small><time dateTime={task.dueDate}>{task.dueDate}</time>{task.dueDate! < today ? t(' · 逾期', ' · Overdue') : ''}</small>
      </Button>) : <p className="team-muted">{t('没有逾期或未来 7 天内到期的任务', 'No tasks overdue or due within 7 days')}</p>}
    </section>
  </section>
}
