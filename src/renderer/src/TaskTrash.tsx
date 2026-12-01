import type { AssistantApi } from '../../shared/application-api'
import { useState } from 'react'
import type { Space, TrashedTask } from '../../shared/workspace'
import { Modal } from './Modal'
import { shortDateTime } from './project-ui'
import { Button } from './ui-kit/Button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui-kit/Table'
import { useWorkspaceAction } from './workspace-ui'

export function TaskTrash({ api, spaces, tasks, scopeName, close }: {
  api: AssistantApi
  spaces: Space[]
  tasks: TrashedTask[]
  scopeName?: string
  close: () => void
}) {
  const { run, pending, error } = useWorkspaceAction()
  const [restored, setRestored] = useState('')
  const names = new Map(spaces.map(space => [space.id, space.name]))
  const entries = [...tasks].sort((first, second) => second.deletedAt - first.deletedAt)

  function restore(task: TrashedTask) {
    setRestored('')
    void run(async () => {
      await api.workspaceCommand({ type: 'task.restoreDeleted', id: task.id, ifUpdatedAt: task.updatedAt })
      setRestored(`${task.key} 已恢复${task.archived ? '到归档' : ''}。`)
    })
  }

  return <Modal title="任务回收站" onClose={() => { if (!pending) close() }} className="project-modal team-dialog-wide">
    {scopeName && <p className="team-muted">{scopeName}</p>}
    {entries.length ? <Table aria-label="已删除的任务" className="project-trash-table" wrapperProps={{ tabIndex: 0, 'aria-label': '任务回收站列表' }}>
      <TableHeader><TableRow><TableHead scope="col">任务</TableHead><TableHead scope="col">空间</TableHead>
        <TableHead scope="col">删除时间</TableHead><TableHead scope="col">操作</TableHead></TableRow></TableHeader>
      <TableBody>{entries.map(task => <TableRow key={task.id}>
        <TableHead scope="row"><strong>{task.title}</strong><small>{task.key}{task.archived ? ' · 已归档' : ''}</small></TableHead>
        <TableCell>{names.get(task.spaceId)}</TableCell>
        <TableCell><time dateTime={new Date(task.deletedAt).toISOString()}>{shortDateTime.format(task.deletedAt)}</time></TableCell>
        <TableCell><Button type="button" variant="outline" size="sm" disabled={pending} aria-label={`恢复任务 ${task.key}`}
          onClick={() => restore(task)}>恢复</Button></TableCell>
      </TableRow>)}</TableBody>
    </Table> : <p className="project-empty">没有已删除的任务。</p>}
    {restored && <p role="status" className="team-muted">{restored}</p>}
    {error && <p role="alert" className="team-error" data-feedback="error">{error}</p>}
  </Modal>
}
