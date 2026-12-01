import { activeLocalKind } from '../../shared/application-api'
import type { Snapshot } from '../../shared/application-api'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui-kit/Collapsible'
import { Button } from './ui-kit/Button'
import { ChevronRight, ClipboardList, Monitor, RotateCcw } from './ui-kit/icons'
import type { Conversation, RuntimeOptions, Turn } from '../../shared/assistant'
import type { ProjectTask, TaskInput } from '../../shared/project'
import type { TaskDraftSession } from '../../shared/task-draft'
import { defaultTaskStatus, defaultTaskType, taskStatusLabel } from '../../shared/project'
import { configFor } from './project-ui'
import { useTaskStatusLanguage } from './task-status-language'
import './agent-task-draft.css'

export type AgentTaskDraftSubmission = {
  requirement: string; input: TaskInput; agentId?: string; runtime?: RuntimeOptions; autoCreate: boolean; attachmentIds: string[]
}

export function AgentTaskDraftRequestContext({ session, snapshot }: { session: TaskDraftSession; snapshot: Snapshot }) {
  const language = useTaskStatusLanguage()
  const space = snapshot.workspace.spaces.find(item => item.id === session.spaceId && item.role)
  const project = snapshot.workspace.project
  if (!space || !project) return null
  const { attributes } = session
  const config = configFor(project, space.id)
  const type = attributes.typeId ? config.types.find(item => item.id === attributes.typeId) : defaultTaskType(config)
  const status = attributes.status ? config.statuses.find(item => item.id === attributes.status) : type && defaultTaskStatus(config, type.id)
  const epic = project.epics.find(item => item.id === attributes.epicId)
  const iteration = project.iterations.find(item => item.id === attributes.iterationId)
  const source = snapshot.workspace.documents?.find(item => item.id === session.sourceDocumentId)
  return <dl className="agent-task-draft-request-context" aria-label="起草任务属性">
    <div><dt>空间</dt><dd>{space.name}</dd></div>
    <div><dt>类型</dt><dd>{type?.name ?? '已不可用'}</dd></div>
    <div><dt>状态</dt><dd>{status ? taskStatusLabel(status, language) : '已不可用'}</dd></div>
    {epic && <div><dt>专项</dt><dd>{epic.name}</dd></div>}
    {iteration && <div><dt>迭代</dt><dd>{iteration.name}</dd></div>}
    {source && <div><dt>来源文档</dt><dd>{source.title}</dd></div>}
  </dl>
}

export function AgentTaskDraftOutcome({ session, chat, turn, snapshot, task, review, retry, openTask, openBoard, returnsToTriage }: {
  session: TaskDraftSession; chat: Conversation; turn: Turn; snapshot: Snapshot; task?: ProjectTask
  review?: () => void; retry?: () => void; openTask: () => void; openBoard: () => void; returnsToTriage: boolean
}) {
  const current = chat.turns.at(-1)?.id === turn.id
  const running = turn.state === 'starting' || turn.state === 'running' || turn.state === 'stopping' || (current && !!activeLocalKind(snapshot, chat.id))
  const label = session.createdTaskId ? '任务已创建' : running ? '正在生成任务' : turn.state === 'completed' ? '等待审核' : turn.state === 'stopped' ? '生成已停止' : '生成失败'
  return <section className="agent-task-draft" aria-label="Agent 创建任务">
    <div className="agent-task-draft-header">
      <ClipboardList size={17} /><strong role="status">{label}</strong>
    </div>
    {session.failure && !running && <p className="team-muted">{session.failure}</p>}
    {task && <Button type="button" variant="outline" className="agent-task-draft-task-link" aria-label="打开创建的任务" onClick={openTask}>
      <span>{task.key}</span><strong title={task.title}>{task.title}</strong><ChevronRight size={15} aria-hidden="true" />
    </Button>}
    {session.createdTaskId && !task && <p className="team-muted" data-feedback="warning">当前账号无法打开已创建的任务。</p>}
    <Collapsible className="agent-task-draft-environment">
      <CollapsibleTrigger><Monitor size={15} />运行环境</CollapsibleTrigger><CollapsibleContent>
      <dl>
        <div><dt>Runtime</dt><dd>本机 Codex</dd></div>
        <div><dt>机器</dt><dd title={snapshot.runtime.machine}>{snapshot.runtime.machine}</dd></div>
        <div><dt>模型</dt><dd title={chat.model ?? chat.runtime.modelId}>{chat.model ?? chat.runtime.modelId ?? 'Codex 默认'}</dd></div>
        <div><dt>权限</dt><dd>只读</dd></div>
        <div><dt>工作目录</dt><dd title={chat.cwd || undefined}>任务草稿临时目录</dd></div>
      </dl>
    </CollapsibleContent></Collapsible>
    {!running && <div className="team-inline agent-task-draft-actions">
      {review && <Button type="button" className="team-primary" onClick={review}>审核任务草稿</Button>}
      {retry && <Button type="button" className="secondary-button" onClick={retry}><RotateCcw size={14} />重新生成</Button>}
      <Button type="button" className="secondary-button" onClick={openBoard}>{returnsToTriage ? '回到分拣台' : '回到空间任务'}</Button>
    </div>}
  </section>
}

