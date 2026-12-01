import { useState } from 'react'
import { Search } from './ui-kit/icons'
import { taskBulkUpdateLimit } from '../../shared/project'
import type { ProjectConfig, ProjectTask, TaskLabel } from '../../shared/project'
import { LabelColor } from './TaskLabelSettings'
import { Checkbox } from './ui-kit/Checkbox'
import { Input } from './ui-kit/Input'
import { useUiLanguage } from './ui-language'

type LabelGroup = { name: string; single: boolean; labels: TaskLabel[] }

export function BulkTaskLabels({ config, tasks, pending, error, canRemove, canReplace, change }: {
  config: ProjectConfig; tasks: ProjectTask[]; pending: boolean; error: string
  canRemove: boolean; canReplace: boolean
  change: (labelId: string, selected: boolean, replace: boolean) => void
}) {
  const { t } = useUiLanguage()
  const [query, setQuery] = useState('')
  const exceedsLimit = tasks.length > taskBulkUpdateLimit
  const counts = new Map<string, number>()
  for (const task of tasks) for (const id of new Set(task.labels)) counts.set(id, (counts.get(id) ?? 0) + 1)

  const definitions = new Map((config.labelGroups ?? []).map(group => [group.id, group]))
  const groups = new Map<string, LabelGroup>()
  for (const label of config.labels) {
    const definition = label.groupId ? definitions.get(label.groupId) : undefined
    const key = definition ? `group:${definition.id}` : label.group ? `legacy:${label.group}` : ''
    const group: LabelGroup = groups.get(key) ?? { name: definition?.name ?? label.group ?? t('未分组', 'Ungrouped'), single: definition?.mode === 'single', labels: [] }
    group.labels.push(label)
    groups.set(key, group)
  }

  const needle = query.trim().toLocaleLowerCase()
  const visible = [...groups].flatMap(([id, group]) => {
    const labels = group.name.toLocaleLowerCase().includes(needle) ? group.labels :
      group.labels.filter(label => `${label.name} ${label.description ?? ''}`.toLocaleLowerCase().includes(needle))
    return labels.length ? [{ id, group, labels }] : []
  })

  return <div className="bulk-task-labels" aria-busy={pending}>
    <label className="bulk-task-label-search">
      <Search size={15} aria-hidden="true" />
      <Input type="search" aria-label={t('搜索批量标签', 'Search bulk labels')} placeholder={t('搜索标签或分组…', 'Search labels or groups…')}
        value={query} onChange={event => setQuery(event.target.value)} />
    </label>
    <p className="team-muted bulk-task-label-count">{t(`${tasks.length} 个任务`, `${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'}`)}</p>
    {visible.length ? <div className="bulk-task-label-groups">{visible.map(({ id, group, labels }) => <fieldset key={id} className="bulk-task-label-group">
      <legend>{group.name}{group.single && <small>{t('单选', 'Single select')}</small>}</legend>
      {labels.map(label => {
        const count = counts.get(label.id) ?? 0
        const applied = count === tasks.length
        const conflicts = group.single && group.labels.some(other => other.id !== label.id && counts.has(other.id))
        const unavailable = applied && !canRemove ? t('当前服务暂不支持批量移除标签。', 'Bulk removal is unavailable on this server.')
          : conflicts && !canReplace ? t('请先移除此组其他标签。', 'Remove the other labels in this group first.') : undefined
        return <label className="bulk-task-label-option" key={label.id} title={unavailable ?? label.description}>
          <Checkbox size="sm" aria-label={label.name} checked={applied ? true : count ? 'indeterminate' : false}
            disabled={pending || exceedsLimit || !!unavailable} onCheckedChange={value => change(label.id, value === true, group.single && canReplace)} />
          <LabelColor color={label.color} />
          <span>{label.name}</span>
          {count > 0 && !applied && <small className="team-muted">{count}/{tasks.length}</small>}
        </label>
      })}
    </fieldset>)}</div> : <p className="team-muted bulk-task-label-count">{needle ? t('没有匹配的标签。', 'No matching labels.') : t('此空间还没有标签。', 'This space has no labels yet.')}</p>}
    {exceedsLimit && <p role="status" className="team-muted bulk-task-label-count">{t(`每次最多更新 ${taskBulkUpdateLimit} 个任务。`, `Select up to ${taskBulkUpdateLimit} tasks per update.`)}</p>}
    {error && <p role="alert" className="team-error bulk-task-label-count" data-feedback="error">{error}</p>}
  </div>
}
