import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { taskAssignees } from '../../shared/project'
import type { ProjectTask } from '../../shared/project'
import { Modal } from './Modal'
import { spaceWritable } from './project-ui'
import { Button } from './ui-kit/Button'
import { Combobox } from './ui-kit/Combobox'
import { formatError } from './workspace-ui'

export function captureBulkMove(ids: string[], tasks: ProjectTask[]) {
  const selected = new Set(ids), byId = new Map(tasks.map(task => [task.id, task]))
  const children = new Map<string, ProjectTask[]>()
  for (const task of tasks) if (task.parentId) children.set(task.parentId, [...(children.get(task.parentId) ?? []), task])
  const seen = new Set<string>(), pending = ids.flatMap(id => byId.get(id) ?? [])
  while (pending.length && seen.size <= 5000) {
    const task = pending.pop()!
    if (seen.has(task.id)) continue
    seen.add(task.id); pending.push(...(children.get(task.id) ?? []))
  }
  const expectedUpdatedAt = Object.fromEntries([...seen].map(id => [id, byId.get(id)!.updatedAt]))
  return { ids: [...selected], expectedUpdatedAt, additionalCount: [...seen].filter(id => !selected.has(id)).length, tooLarge: seen.size > 5000 }
}

export function BulkTaskMoveDialog({ api, snapshot, ids, close, moved }: {
  api: AssistantApi; snapshot: Snapshot; ids: string[]; close: () => void; moved: () => void
}) {
  const [selection] = useState(() => captureBulkMove(ids, snapshot.workspace.project?.tasks ?? []))
  const [sourceId] = useState(() => snapshot.workspace.project?.tasks.find(task => task.id === ids[0])?.spaceId)
  const [to, setTo] = useState(''), [pending, setPending] = useState(false), [error, setError] = useState('')
  const source = snapshot.workspace.spaces.find(space => space.id === sourceId)
  const targets = snapshot.workspace.spaces.filter(space => space.id !== sourceId && spaceWritable(space))
  const destination = targets.find(space => space.id === to)
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!destination || source?.role !== 'admin' || source.archived || pending || selection.tooLarge) return
    setPending(true); setError('')
    try { await api.workspaceCommand({ type: 'task.bulkMoveSpace', ids: selection.ids, spaceId: destination.id, expectedUpdatedAt: selection.expectedUpdatedAt }); moved() }
    catch (error) { setError(formatError(error)) }
    finally { setPending(false) }
  }
  return <Modal title="将任务移动到空间" className="project-modal" onClose={() => { if (!pending) close() }}>
    <form className="team-form" onSubmit={submit}>
      <p>已选择 {selection.ids.length} 项任务{selection.additionalCount ? `，另有 ${selection.additionalCount} 项子任务会一起移动` : ''}。</p>
      <p className="team-muted">任务及子任务将使用目标空间的新编号；迭代及目标空间不支持的属性会清除。任务发生变化时请重新选择。</p>
      {(snapshot.workspace.project?.tasks ?? []).some(task => selection.expectedUpdatedAt[task.id] !== undefined && (taskAssignees(task).length > 1 || task.hasHiddenAssignees)) && <p className="team-muted">仅保留目标空间可指派的处理人；不可见处理人由服务端核对。目标空间未启用多人指派且仍有多人可保留时，整个操作会被拒绝。</p>}
      <label>目标空间<Combobox label="目标空间" value={to} groups={[{ options: targets.map(space => ({ value: space.id, label: space.name, description: space.key })) }]}
        searchPlaceholder="按名称和标识搜索" emptyText="没有可写的目标空间" onValueChange={id => { setTo(id); setError('') }} disabled={pending} /></label>
      {selection.tooLarge && <p className="team-error" role="alert" data-feedback="error">子任务数量过多，请缩小选择范围。</p>}
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="team-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={close}>取消</Button>
        <Button type="submit" className="team-primary" disabled={!destination || source?.role !== 'admin' || source.archived || pending || selection.tooLarge}>{pending ? '正在移动…' : '移动任务'}</Button></div>
    </form>
  </Modal>
}
