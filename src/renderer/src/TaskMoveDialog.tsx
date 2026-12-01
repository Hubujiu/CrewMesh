import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { taskAssignees } from '../../shared/project'
import { Modal } from './Modal'
import { spaceWritable } from './project-ui'
import { Button } from './ui-kit/Button'
import { Combobox } from './ui-kit/Combobox'
import { useUiLanguage } from './ui-language'
import { formatError } from './workspace-ui'

export function TaskMoveDialog({ api, snapshot, selected, close, moved }: {
  api: AssistantApi; snapshot: Snapshot; selected: string | null; close: () => void; moved: (taskId: string, spaceId: string) => void
}) {
  const { t } = useUiLanguage()
  const spaces = snapshot.workspace.spaces
  const project = snapshot.workspace.project
  const [taskId, setTaskId] = useState(selected ?? '')
  const [revision, setRevision] = useState(project?.tasks.find(task => task.id === selected)?.updatedAt)
  const [to, setTo] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const sourceGroups = spaces.filter(space => space.role === 'admin' && !space.archived).map(space => ({ label: space.name,
    options: (project?.tasks ?? []).filter(task => task.spaceId === space.id && !task.archived).map(task => ({ value: task.id, label: `${task.key} · ${task.title}` })),
  })).filter(group => group.options.length)
  const task = sourceGroups.some(group => group.options.some(option => option.value === taskId)) ? project?.tasks.find(task => task.id === taskId) : undefined
  const targets = task ? spaces.filter(space => space.id !== task.spaceId && spaceWritable(space)) : []
  const destination = targets.find(space => space.id === to)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!task || !destination || pending) return
    setPending(true)
    setError('')
    try {
      const result = await api.workspaceCommand({ type: 'task.moveSpace', id: task.id, spaceId: destination.id, ifUpdatedAt: revision })
      moved(result.id ?? task.id, destination.id)
    } catch (error) { setError(formatError(error)) }
    finally { setPending(false) }
  }

  return <Modal title={t('将任务移动到空间', 'Move task to space')} className="project-modal" onClose={() => { if (!pending) close() }}>
    <form className="team-form" onSubmit={submit}>
      {!sourceGroups.length ? <p className="team-muted">{t('暂无可移动的任务。移动需要来源空间的管理员权限。', 'There are no tasks you can move. Moving tasks requires admin access to the source space.')}</p> : <>
        <label>{t('任务', 'Task')}<Combobox label={t('要移动的任务', 'Task to move')} value={task?.id ?? ''} groups={sourceGroups} searchPlaceholder={t('搜索标题或编号', 'Search title or number')} disabled={pending}
          onValueChange={id => { setTaskId(id); setRevision(project?.tasks.find(task => task.id === id)?.updatedAt); setTo(''); setError('') }} /></label>
        <label>{t('目标空间', 'Destination space')}<Combobox label={t('目标空间', 'Destination space')} value={to} groups={[{ options: targets.map(space => ({ value: space.id, label: space.name, description: space.key })) }]}
          searchPlaceholder={t('按名称和标识搜索', 'Search space name or key')} emptyText={t('没有可写的目标空间', 'No writable destination spaces')}
          onValueChange={id => { setTo(id); setError('') }} disabled={!task || pending} /></label>
        {task && <p className="team-muted">{t(
          '任务及其子任务将使用目标空间的新编号，保留正文、评论和历史。会话与文档仍使用原权限。迭代和目标空间不支持的属性将清除。',
          'The task and its subtasks get new numbers in the destination. Content, comments, and history are kept. Conversations and documents retain their permissions. The move clears iteration assignments and unsupported properties.',
        )}</p>}
        {task && (taskAssignees(task).length > 1 || task.hasHiddenAssignees) && <p className="team-muted">{t(
          '移动时只保留目标空间可指派的处理人；包含不可见处理人时由服务端核对。目标空间未启用多人指派且仍有多人可保留时，移动会被拒绝。',
          'The server keeps assignees eligible in the destination and checks any hidden assignees. If multiple eligible assignees remain, the destination must support multiple assignments.',
        )}</p>}
        {task?.parentId && <p className="team-muted">{t('这项任务将从原父任务分离。', 'The move detaches this task from its current parent.')}</p>}
      </>}
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="team-actions">
        <Button type="button" className="secondary-button" disabled={pending} onClick={close}>{t('取消', 'Cancel')}</Button>
        <Button type="submit" className="team-primary" disabled={!task || !destination || pending}>{pending ? t('正在移动…', 'Moving…') : t('移动任务', 'Move task')}</Button>
      </div>
    </form>
  </Modal>
}
