import type { AssistantApi } from '../../shared/application-api'
import { useUiLanguage } from './ui-language'
import { useMemo, useState } from 'react'
import { Search } from './ui-kit/icons'
import { taskBulkUpdateLimit } from '../../shared/project'
import type { Epic, ProjectTask, ProjectView } from '../../shared/project'
import type { Space } from '../../shared/workspace'
import { Modal } from './Modal'
import { TaskStatusMark } from './TaskStatusPicker'
import { useTaskStatusLanguage } from './task-status-language'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Input } from './ui-kit/Input'
import { statusName } from './project-ui'
import { useWorkspaceAction } from './workspace-ui'

const resultPageSize = 50

export function EpicTaskLinkDialog({ api, epic, project, candidates, spaces, close, linked }: {
  api: AssistantApi; epic: Epic; project: ProjectView; candidates: ProjectTask[]; spaces: Space[]
  close: () => void; linked: (count: number) => void
}) {
  const { t } = useUiLanguage()
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(resultPageSize)
  const [selected, setSelected] = useState<Map<string, number>>(() => new Map())
  const locale = useTaskStatusLanguage()
  const { pending, error, run } = useWorkspaceAction()
  const spacesById = useMemo(() => new Map(spaces.map(space => [space.id, space.name])), [spaces])
  const statuses = useMemo(() => new Map(project.configs.map(config => [config.spaceId,
    new Map(config.statuses.map(status => [status.id, status]))])), [project.configs])
  const available = new Map(candidates.map(task => [task.id, task.updatedAt]))
  const stale = [...selected].some(([id, updatedAt]) => available.get(id) !== updatedAt)
  const normalized = query.trim().toLocaleLowerCase()
  const visible = candidates.filter(task => `${task.key} ${task.title}`.toLocaleLowerCase().includes(normalized))

  function select(task: ProjectTask, checked: boolean) {
    setSelected(previous => {
      const next = new Map(previous)
      if (!checked) next.delete(task.id)
      else if (next.size < taskBulkUpdateLimit) next.set(task.id, task.updatedAt)
      return next
    })
  }

  function submit() {
    if (!selected.size || pending || stale) return
    void run(async () => {
      const result = await api.workspaceCommand({
        type: 'task.bulkUpdate',
        ids: [...selected.keys()],
        expectedUpdatedAt: Object.fromEntries(selected),
        patch: { epicId: epic.id },
      })
      if (typeof result.updated !== 'number') throw new Error(t('未收到关联结果，请刷新后重试。', 'Linking was not confirmed. Refresh and try again.'))
      linked(result.updated)
    })
  }

  return <Modal title={t('关联已有任务', 'Link existing tasks')} className="epic-link-dialog" onClose={() => { if (!pending) close() }}>
    <form className="epic-link-form" onSubmit={event => { event.preventDefault(); submit() }}>
      <div className="epic-link-search"><Search size={16} aria-hidden="true" />
        <Input type="search" aria-label={t('搜索任务', 'Search tasks')} placeholder={t('按标题或编号搜索', 'Search by title or ID')} data-initial-focus value={query} readOnly={pending}
          onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }}
          onChange={event => { setQuery(event.target.value); setLimit(resultPageSize) }} />
      </div>
      <div className="epic-link-results">
        {visible.length ? <ul aria-label={t('可关联的任务', 'Tasks available to link')}>{visible.slice(0, limit).map(task => {
          const status = statuses.get(task.spaceId)?.get(task.status)
          const checked = selected.has(task.id)
          return <li key={task.id}><label className="epic-link-row">
            <Checkbox size="sm" checked={checked} disabled={pending || (!checked && selected.size >= taskBulkUpdateLimit)}
              aria-label={`${task.key} ${task.title}`} onCheckedChange={value => select(task, value === true)} />
            {status && <TaskStatusMark status={status} />}
            <span className="epic-link-task"><span><small>{task.key}</small><strong>{task.title}</strong></span>
              <small>{spacesById.get(task.spaceId)} · {statusName(task, project, locale)}</small></span>
          </label></li>
        })}</ul> : <p className="team-muted" role="status">{normalized ? t('没有符合搜索条件的任务。', 'No matching tasks.') : t('已关联空间内没有可关联的任务。', 'No tasks available to link in the associated spaces.')}</p>}
        {visible.length > limit && <Button type="button" variant="ghost" size="sm" onClick={() => setLimit(current => current + resultPageSize)}>
          {t('显示更多任务', 'Show more tasks')}
        </Button>}
      </div>
      {stale && <p className="team-error" role="alert" data-feedback="error">{t('部分任务已变更或不可用，请重新选择。', 'Some tasks changed or are unavailable. Please select them again.')}</p>}
      {error && !stale && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="epic-link-actions">
        <span className="team-muted" role="status" data-feedback="warning">{t(`已选 ${selected.size} 项`, `${selected.size} selected`)}{selected.size === taskBulkUpdateLimit && t('，已达上限', ', limit reached')}</span>
        {stale && <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(new Map())}>{t('清除选择', 'Clear selection')}</Button>}
        <Button type="button" variant="outline" size="sm" disabled={pending} onClick={close}>{t('取消', 'Cancel')}</Button>
        <Button type="submit" variant="primary" size="sm" disabled={pending || !selected.size || stale}>{pending ? t('正在关联…', 'Linking…') : t('关联', 'Link')}</Button>
      </div>
    </form>
  </Modal>
}
