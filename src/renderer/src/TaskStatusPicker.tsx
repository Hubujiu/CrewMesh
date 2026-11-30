import { Settings } from './ui-kit/icons'
import { taskStatusGroupLabel, taskStatusGroups, taskStatusLabel } from '../../shared/project'
import type { TaskStatus, TaskStatusGroup } from '../../shared/project'
import { Button } from './ui-kit/Button'
import { Combobox } from './ui-kit/Combobox'
import { useTaskStatusLanguage } from './task-status-language'
import { useUiLanguage } from './ui-language'
import './task-inline-properties.css'

export function TaskStatusMark({ status }: { status: TaskStatus }) {
  return <span className="task-status-mark" data-group={status.group} aria-hidden="true"
    style={{ borderColor: status.color || 'var(--status-tone, var(--muted))' }} />
}

export function TaskStatusPicker({ value, statuses, current, disabled, choose, manage }: {
  value: string; statuses: TaskStatus[]; current?: TaskStatus; disabled?: boolean; choose: (id: string) => void; manage?: () => void
}) {
  const locale = useTaskStatusLanguage()
  const { t } = useUiLanguage()
  const groups = (Object.keys(taskStatusGroups) as TaskStatusGroup[]).flatMap(group => {
    const options = statuses.filter(status => status.group === group).map(status => ({
      value: status.id, label: taskStatusLabel(status, locale), leading: <TaskStatusMark status={status} />,
    }))
    return options.length ? [{ label: taskStatusGroupLabel(group, locale), options }] : []
  })
  return <Combobox label={t('任务状态', 'Task status')} value={value} disabled={disabled || !groups.length} groups={groups} onValueChange={choose} searchPlaceholder={t('搜索状态', 'Search statuses')}
    placeholder={t('该类型没有可用状态', 'No statuses available for this task type')} valueLabel={current ? taskStatusLabel(current, locale) : value || undefined} valueLeading={current && <TaskStatusMark status={current} />}
    footer={manage && (close => <Button type="button" variant="outline" size="sm" onClick={() => { close(); manage() }}><Settings size={14} />{t('管理任务状态', 'Manage task statuses')}</Button>)} />
}
