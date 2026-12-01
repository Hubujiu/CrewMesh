import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useState } from 'react'
import type { ProjectView, TaskStatus } from '../../shared/project'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Input } from './ui-kit/Input'
import { formatError } from './workspace-ui'
import './organization-field-attach.css'
import './organization-status-sync.css'

type Target = { spaceId: string; ifStatusRevision: number; ifBindingRevision: number }
export function OrganizationStatusSyncDialog({ api, snapshot, project, status, close, synced }: { api: AssistantApi; snapshot: Snapshot; project: ProjectView; status: TaskStatus; close: () => void; synced: (count: number) => void }) {
  const [sourceRevision] = useState(status.revision ?? 0)
  const [selected, setSelected] = useState<Record<string, Target>>({})
  const [query, setQuery] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const spaces = snapshot.workspace.spaces.filter(space => !space.archived && space.role === 'admin').flatMap(space => {
    const local = project.configs.find(config => config.spaceId === space.id)?.statuses.find(item => item.id === status.id)
    return local?.organizationStatusId === status.id && local.allowedTypeIds !== undefined ? [{ space, bindingCount: local.allowedTypeIds.length, visibleTasks: project.tasks.filter(task => task.spaceId === space.id && task.status === local.id).length, target: {spaceId:space.id, ifStatusRevision:local.revision ?? 0, ifBindingRevision:local.bindingRevision ?? 0} }] : []
  })
  const stale = (status.revision ?? 0) !== sourceRevision || Object.values(selected).some(target => JSON.stringify(spaces.find(item => item.space.id === target.spaceId)?.target) !== JSON.stringify(target))
  const values = Object.values(selected)
  async function submit() {
    if (pending || stale || !values.length || values.length > 100) return
    setPending(true); setError('')
    try { await api.workspaceCommand({type:'organization.statusSync', statusId:status.id, ifSourceRevision:sourceRevision, targets:values}); synced(values.length); close() }
    catch (reason) { setError(formatError(reason)) } finally { setPending(false) }
  }
  return <Modal title={`同步 ${status.name} 到空间`} className="organization-field-attach-dialog" onClose={() => { if (!pending) close() }}>
    <div className="organization-field-attach"><p>列出由你管理、仍保留此组织状态引用的空间，包括已解除所有类型绑定的空间。空间状态被独立修改或分组变更仍被任务使用时，整批同步会被拒绝。</p>
      <Input data-initial-focus type="search" aria-label="搜索空间" placeholder="搜索空间" value={query} onChange={event => setQuery(event.target.value)} />
      <div className="organization-field-attach-list organization-status-sync-list">{spaces.filter(item => item.space.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).map(({space,target,bindingCount,visibleTasks}) => <label key={space.id}><Checkbox aria-label={`选择 ${space.name}`} checked={!!selected[space.id]} disabled={pending} onCheckedChange={checked => setSelected(previous => { const next = {...previous}; if (checked === true) next[space.id] = target; else delete next[space.id]; return next })} /><span>{space.name}<small>{bindingCount ? `${bindingCount} 个类型绑定` : '无类型绑定'} · {visibleTasks} 个可见任务使用</small></span></label>)}{!spaces.some(item => item.space.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) && <p className="team-muted">{spaces.length ? '没有匹配的空间。' : '没有可同步的组织状态引用。'}</p>}</div>
      {stale && <p role="alert" className="team-error" data-feedback="error">组织状态或所选空间已变化，请关闭后重新打开。</p>}{values.length > 100 && <p role="alert" className="team-error" data-feedback="error">一次最多选择 100 个空间。</p>}{error && <p role="alert" className="team-error" data-feedback="error">{error}</p>}
      <div className="team-actions"><Button type="button" variant="outline" disabled={pending} onClick={close}>取消</Button><Button type="button" variant="primary" disabled={pending || stale || !values.length || values.length > 100} onClick={() => void submit()}>同步{values.length ? `（${values.length}）` : ''}</Button></div>
    </div>
  </Modal>
}
