import type { Snapshot } from '../../shared/application-api'
import { useId, useRef, useState } from 'react'
import { ChevronDown, CircleUserRound, MoreHorizontal, Plus, Unlink } from './ui-kit/icons'
import { taskStatusesForType, taskStatusLabel } from '../../shared/project'
import type { ProjectConfig, ProjectTask } from '../../shared/project'
import { assigneeName } from './project-ui'
import type { ProjectMutation } from './project-ui'
import { useTaskStatusLanguage } from './task-status-language'
import { useUiLanguage } from './ui-language'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { Select } from './ui-kit/Select'
import { TaskTypeIconMark } from './TaskTypeIconPicker'
import { TaskStatusMark } from './TaskStatusPicker'
import './task-detail-subtasks.css'

const maxSelection = 250

export function TaskSubtasks({ tasks, config, snapshot, canCreate, writable, pending, mutate, open, create }: {
  tasks: ProjectTask[]; config: ProjectConfig; snapshot: Snapshot
  canCreate: boolean; writable: boolean; pending: boolean; mutate: ProjectMutation
  open: (id: string) => void; create: () => void
}) {
  const locale = useTaskStatusLanguage()
  const { language, t } = useUiLanguage()
  const listId = useId()
  const listToggle = useRef<HTMLButtonElement>(null)
  const [expanded, setExpanded] = useState(true)
  const [selected, setSelected] = useState<string[]>([])
  const [menuId, setMenuId] = useState<string>()
  const chosen = writable ? tasks.filter(task => selected.includes(task.id)) : []
  const statusById = new Map(config.statuses.map(item => [item.id, item]))
  const completed = tasks.filter(task => statusById.get(task.status)?.group === 'done').length
  const allowedByType = new Map(config.types.map(type => [type.id, taskStatusesForType(config, type.id)]))
  const bulkStatuses = chosen.length > 0 ? config.statuses.filter(status =>
    chosen.every(task => allowedByType.get(task.typeId)?.some(allowed => allowed.id === status.id))) : []
  function clearSelection() {
    setSelected([])
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) listToggle.current?.focus({ preventScroll: true })
    })
  }

  return <section className="project-detail-section">
    <div className="project-relation-heading">
      <h3>{tasks.length ? <Button ref={listToggle} type="button" className="project-section-toggle" aria-expanded={expanded} aria-controls={listId} onClick={() => setExpanded(!expanded)}>
        <ChevronDown size={14} aria-hidden="true" />{t('子任务', 'Subtasks')}<span className="team-muted">{completed}/{tasks.length}</span>
      </Button> : t('子任务', 'Subtasks')}</h3>
      {canCreate && <Button type="button" variant="outline" size="xs" aria-label={t('新建子任务', 'New subtask')} disabled={pending} onClick={create}>
        <Plus size={13} aria-hidden="true" />{t('新建子任务', 'New subtask')}
      </Button>}
    </div>
    <div id={listId} hidden={!expanded || !tasks.length} className="project-relation-list">
      {chosen.length > 0 && <div className="project-subtask-bulk">
        <span className="team-muted">{t(`已选 ${chosen.length} 项`, `${chosen.length} selected`)}</span>
        <Select aria-label={t('批量更改子任务状态', 'Change selected subtasks’ status')} value="" disabled={pending || !bulkStatuses.length} onChange={event => {
          if (!event.target.value) return
          mutate({ type: 'task.bulkUpdate', ids: chosen.map(child => child.id), patch: { status: event.target.value } }, clearSelection)
        }}>
          <option value="" disabled>{bulkStatuses.length ? t('批量更改状态', 'Change status') : t('无共同可用状态', 'No shared status')}</option>
          {bulkStatuses.map(status => <option value={status.id} key={status.id}>{taskStatusLabel(status, locale)}</option>)}
        </Select>
        <Button type="button" variant="ghost" size="xs" disabled={pending} onClick={clearSelection}>{t('清除选择', 'Clear selection')}</Button>
      </div>}
      {tasks.map(child => {
        const status = statusById.get(child.status)
        const type = config.types.find(item => item.id === child.typeId)
        const statuses = allowedByType.get(child.typeId) ?? []
        const assignee = assigneeName(child, snapshot, language)
        const checked = selected.includes(child.id)
        return <div className="project-relation project-subtask-row" key={child.id} data-selected={checked}>
          {writable && <Checkbox aria-label={t(`选择子任务 ${child.key}`, `Select subtask ${child.key}`)} checked={checked}
            disabled={pending || !checked && chosen.length >= maxSelection} onCheckedChange={state => {
              setSelected(previous => state === true ? [...previous, child.id] : previous.filter(id => id !== child.id))
            }} />}
          <Button type="button" className="project-detail-row" onClick={() => open(child.id)}>
            <span>{child.key}</span>{type && <TaskTypeIconMark {...type} compact />}<strong>{child.title}</strong><small className="task-subtask-status">{status && <TaskStatusMark status={status} />}{status ? taskStatusLabel(status, locale) : child.status}</small>
            <span role="img" className="project-relation-status" aria-label={t(`处理人：${assignee}`, `Assignee: ${assignee}`)} title={assignee}><CircleUserRound size={14} aria-hidden="true" /></span>
          </Button>
          {writable && <Popover open={menuId === child.id} onOpenChange={opened => setMenuId(opened ? child.id : undefined)}>
            <PopoverTrigger asChild><Button type="button" className="icon-button" aria-label={t(`子任务 ${child.key} 的更多操作`, `Actions for subtask ${child.key}`)} disabled={pending}><MoreHorizontal size={16} /></Button></PopoverTrigger>
            <PopoverContent align="end" className="project-subtask-menu" aria-label={t(`${child.key} 操作`, `Actions for ${child.key}`)}>
              <Select aria-label={t('子任务状态', 'Subtask status')} value={child.status} disabled={pending || !statuses.length} onChange={event => {
                mutate({ type: 'task.update', id: child.id, patch: { status: event.target.value }, ifUpdatedAt: child.updatedAt }, () => setMenuId(undefined))
              }}>
                {!statuses.some(item => item.id === child.status) && <option value={child.status} disabled>{status ? taskStatusLabel(status, locale) : child.status}</option>}
                {statuses.map(item => <option value={item.id} key={item.id}>{taskStatusLabel(item, locale)}</option>)}
              </Select>
              <Button type="button" variant="ghost" size="sm" aria-label={t(`解除子任务 ${child.key}`, `Unlink subtask ${child.key}`)} disabled={pending}
                onClick={() => mutate({ type: 'task.update', id: child.id, patch: { parentId: null }, ifUpdatedAt: child.updatedAt }, () => {
                  setMenuId(undefined)
                  setSelected(previous => previous.filter(id => id !== child.id))
                })}><Unlink size={14} />{t('解除父子关系', 'Unlink subtask')}</Button>
            </PopoverContent>
          </Popover>}
        </div>
      })}
    </div>
  </section>
}
