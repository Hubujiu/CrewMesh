import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Check, Search, X } from './ui-kit/icons'
import { taskRelationDefinitionConflict, taskRelationLabels, taskRevisionConflict } from '../../shared/project'
import type { ProjectCommand, ProjectTask, ProjectView } from '../../shared/project'
import { taskLinkId } from './ConversationPickers'
import { Modal } from './Modal'
import { assigneeName, configFor, groupOf, spaceWritable, statusColor, statusName } from './project-ui'
import { useTaskStatusLanguage } from './task-status-language'
import { useUiLanguage } from './ui-language'
import { Button } from './ui-kit/Button'
import { Command, CommandInput, CommandItem, CommandList } from './ui-kit/Command'
import { Select } from './ui-kit/Select'
import { TaskTypeIconMark } from './TaskTypeIconPicker'
import { formatError, useWorkspaceAction } from './workspace-ui'
import './task-relation-picker.css'

type Choice = { value: string; label: string } &
  ({ kind: 'parent' } | { kind: 'child' } | { kind: 'outgoing'; relationId: string } | { kind: 'incoming'; relationId: string; inverseName: string })
const limit = 60

function ancestorIds(task: ProjectTask, tasks: ReadonlyMap<string, ProjectTask>) {
  const ids = new Set<string>()
  let parentId = task.parentId
  while (parentId && !ids.has(parentId)) {
    ids.add(parentId)
    parentId = tasks.get(parentId)?.parentId
  }
  return ids
}

export function TaskRelationPicker({ api, task, project, snapshot, pending, close, saved }: {
  api: AssistantApi; task: ProjectTask; project: ProjectView; snapshot: Snapshot; pending: boolean
  close: () => void; saved: () => void
}) {
  const locale = useTaskStatusLanguage()
  const { t, language } = useUiLanguage()
  const hierarchy: Choice[] = [
    { kind: 'parent', value: 'parent', label: t('设为父任务', 'Set as parent task') },
    { kind: 'child', value: 'child', label: t('设为子任务', 'Set as subtask') },
  ]
  const config = useMemo(() => configFor(project, task.spaceId), [project, task.spaceId])
  const [way, setWay] = useState('outgoing:related')
  const [query, setQuery] = useState('')
  const [activeId, setActiveId] = useState('')
  const [selection, setSelection] = useState<{ id: string; choiceValue: string; targetRevision: number; currentRevision: number }>()
  const [parentConflict, setParentConflict] = useState(false)
  const action = useWorkspaceAction()
  const busy = pending || action.pending
  const searchId = useId()
  const searchInput = useRef<HTMLInputElement>(null)
  const restoreSearchFocus = useRef(false)
  useLayoutEffect(() => {
    if (busy || !restoreSearchFocus.current) return
    restoreSearchFocus.current = false
    searchInput.current?.focus({ preventScroll: true })
  }, [busy])
  const { tasks, candidates, sourceConfigs, outgoing, incoming } = useMemo(() => {
    const spaces = new Map(snapshot.workspace.spaces.map(item => [item.id, item]))
    const tasks = new Map(project.tasks.map(item => [item.id, item]))
    const candidates = project.tasks.filter(item => {
      const space = spaces.get(item.spaceId)
      return item.id !== task.id && !item.archived && space?.role && !space.archived
    })
    const writableSpaceIds = new Set(candidates.map(candidate => candidate.spaceId).filter(id => spaceWritable(spaces.get(id))))
    const sourceConfigs = new Map([...writableSpaceIds].map(id => [id, configFor(project, id)]))
    const incomingTypes = new Map<string, Extract<Choice, { kind: 'incoming' }>>()
    const localTypes = new Map(config.relationTypes.map(type => [type.id, type]))
    for (const source of [config, ...sourceConfigs.values()]) for (const type of source.relationTypes) {
      const label = taskRelationLabels(type, language).incoming
      const local = localTypes.get(type.id)
      if (type.symmetric && local?.symmetric && taskRelationLabels(local, language).outgoing === label) continue
      const value = `incoming:${JSON.stringify([type.id, type.inverseName])}`
      incomingTypes.set(value, { kind: 'incoming', value, label, relationId: type.id, inverseName: type.inverseName })
    }
    const outgoing: Choice[] = config.relationTypes.map(type => ({ kind: 'outgoing', relationId: type.id, value: `outgoing:${type.id}`, label: taskRelationLabels(type, language).outgoing }))
    const incoming = [...incomingTypes.values()]
    return { tasks, candidates, sourceConfigs, outgoing, incoming }
  }, [config, project, snapshot.workspace.spaces, task.id, language])
  const choice = [...hierarchy, ...outgoing, ...incoming].find(item => item.value === way) ?? outgoing[0] ?? hierarchy[0]
  const ancestors = useMemo(() => choice.kind === 'child' ? ancestorIds(task, tasks) : undefined, [choice.kind, task, tasks])

  const eligibility = useCallback((candidate: ProjectTask): string | undefined => {
    if (choice.kind === 'parent') {
      if (candidate.spaceId !== task.spaceId) return t('父子任务须在同一空间', 'Parent and subtask must be in the same space')
      if (task.parentId === candidate.id) return t('已是父任务', 'Already the parent task')
      return ancestorIds(candidate, tasks).has(task.id) ? t('此处会形成父子循环', 'This would create a task hierarchy cycle') : undefined
    }
    if (choice.kind === 'child') {
      if (candidate.spaceId !== task.spaceId) return t('父子任务须在同一空间', 'Parent and subtask must be in the same space')
      if (candidate.parentId === task.id) return t('已是子任务', 'Already a subtask')
      return ancestors?.has(candidate.id) ? t('此处会形成父子循环', 'This would create a task hierarchy cycle') : undefined
    }
    const source = choice.kind === 'incoming' ? candidate : task
    const target = choice.kind === 'incoming' ? task : candidate
    if (choice.kind === 'incoming' && !sourceConfigs.has(candidate.spaceId)) {
      return t('需要源任务空间的编辑权限', 'Editing access to the source task’s space is required')
    }
    const definition = (choice.kind === 'incoming' ? sourceConfigs.get(candidate.spaceId) : config)?.relationTypes.find(item => item.id === choice.relationId)
    if (!definition) return t('源任务空间不支持该关联方式', 'This relation type is unavailable in the source space')
    if (choice.kind === 'incoming' && choice.inverseName !== definition.inverseName) {
      return t('源任务空间使用另一条链入描述', 'The source space uses a different incoming description')
    }
    if (source.relations.some(item => item.taskId === target.id && item.typeId === definition.id) ||
      definition.symmetric && target.relations.some(item => item.taskId === source.id && item.typeId === definition.id)) return t('已有关联', 'Already linked')
  }, [ancestors, choice, config, sourceConfigs, task, tasks, t])

  const needle = query.trim().toLocaleLowerCase()
  const linkedId = taskLinkId(query, snapshot.workspace.organizationId)
  const isLinkQuery = /^crewmesh:/i.test(needle)
  const results = useMemo(() => candidates.filter(item => isLinkQuery ? item.id === linkedId : `${item.key} ${item.title}`.toLocaleLowerCase().includes(needle))
    .map(item => ({ item, reason: eligibility(item), exactKey: item.key.toLocaleLowerCase() === needle }))
    .sort((a, b) => Number(!!a.reason) - Number(!!b.reason) ||
      Number(b.exactKey) - Number(a.exactKey) ||
      Number(b.item.spaceId === task.spaceId) - Number(a.item.spaceId === task.spaceId) ||
      b.item.updatedAt - a.item.updatedAt || a.item.key.localeCompare(b.item.key)), [candidates, eligibility, isLinkQuery, linkedId, needle, task.spaceId])
  const visibleResults = results.slice(0, limit)
  const activeResult = visibleResults.find(result => result.item.id === activeId && !result.reason)
    ?? visibleResults.find(result => !result.reason)
  const selected = selection?.choiceValue === choice.value ? candidates.find(candidate => candidate.id === selection.id && !eligibility(candidate)) : undefined
  const child = choice.kind === 'parent' ? task : choice.kind === 'child' ? selected : undefined
  const replacingParent = !!child?.parentId
  const oldParent = child?.parentId ? tasks.get(child.parentId) : undefined
  const stale = !!selection && (choice.kind === 'parent' && task.updatedAt > selection.currentRevision ||
    choice.kind === 'child' && !!selected && selected.updatedAt > selection.targetRevision)
  const needsReview = !!api.refreshWorkspace && !!selection && (parentConflict || stale)

  function resetSelection() {
    setSelection(undefined)
    setActiveId('')
    setParentConflict(false)
    action.clearError()
  }

  function changeQuery(value: string) {
    setQuery(value)
    resetSelection()
  }

  function choose(candidate: ProjectTask) {
    action.clearError()
    setWay(choice.value)
    setSelection({ id: candidate.id, choiceValue: choice.value, targetRevision: candidate.updatedAt, currentRevision: task.updatedAt })
  }

  function refreshSelection() {
    const refresh = api.refreshWorkspace
    if (!refresh || !selection || busy) return
    restoreSearchFocus.current = true
    void action.run(async () => {
      const latest = await refresh(true)
      const current = latest.workspace.project?.tasks.find(item => item.id === task.id)
      const target = latest.workspace.project?.tasks.find(item => item.id === selection.id)
      setParentConflict(false)
      if (latest.account.current?.id !== snapshot.account.current?.id || latest.workspace.organizationId !== snapshot.workspace.organizationId ||
        !current || !target || current.archived || target.archived || current.spaceId !== target.spaceId) {
        resetSelection()
        throw new Error(t('所选任务已不可用，请重新选择。', 'The selected task is unavailable. Choose another task.'))
      }
      setSelection({ id: target.id, choiceValue: selection.choiceValue, targetRevision: target.updatedAt, currentRevision: current.updatedAt })
    })
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || needsReview || !selected || !selection) return
    let command: ProjectCommand
    if (choice.kind === 'parent') {
      command = { type: 'task.update', id: task.id, patch: { parentId: selected.id }, ifUpdatedAt: selection.currentRevision }
    } else if (choice.kind === 'child') {
      command = { type: 'task.update', id: selected.id, patch: { parentId: task.id }, ifUpdatedAt: selection.targetRevision }
    } else {
      const [from, to] = choice.kind === 'incoming' ? [selected.id, task.id] : [task.id, selected.id]
      command = { type: 'task.relate', id: from, taskId: to, relationType: choice.relationId,
        ...(choice.kind === 'incoming' ? { ifInverseName: choice.inverseName } : {}) }
    }
    void action.run(async () => {
      try { await api.workspaceCommand(command) }
      catch (error) {
        const message = formatError(error)
        if (command.type === 'task.relate' && message === taskRelationDefinitionConflict) {
          await api.refreshWorkspace?.(true).catch(() => undefined)
          resetSelection()
          throw new Error(t(taskRelationDefinitionConflict, 'The incoming description changed. Choose the relation and task again.'))
        }
        if (command.type !== 'task.update' || !api.refreshWorkspace || message !== taskRevisionConflict) throw error
        setParentConflict(true)
        return
      }
      saved()
    })
  }

  const relationshipLabel = t('关联方式', 'Relationship'), searchLabel = t('搜索目标任务', 'Search for a task to link')
  return <Modal title={t('关联任务', 'Link task')} className="task-relation-picker-dialog" onClose={() => { if (!busy) close() }}>
    <form className="team-form task-relation-picker-form" onSubmit={submit}>
      <label className="task-relation-picker-kind">{relationshipLabel}<Select aria-label={relationshipLabel} value={choice.value} disabled={busy} onChange={event => { setWay(event.target.value); resetSelection() }}>
          <optgroup label={t('父子任务', 'Parent and subtask')}>{hierarchy.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</optgroup>
          <optgroup label={t('链出关系', 'Outgoing relations')}>{outgoing.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</optgroup>
          {!!incoming.length && <optgroup label={t('链入关系', 'Incoming relations')}>{incoming.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</optgroup>}
      </Select></label>
      <Command label={searchLabel} shouldFilter={false} value={activeResult?.item.id ?? ''} onValueChange={setActiveId} className="task-relation-picker-command">
        <div className="task-relation-picker-query"><label htmlFor={searchId}>{t('目标任务', 'Task to link')}</label>
          <div className="search-field task-relation-picker-search"><Search size={15} aria-hidden="true" />
            <CommandInput id={searchId} ref={searchInput} data-initial-focus aria-label={searchLabel}
              placeholder={t('搜索标题、编号或粘贴任务链接', 'Search by title or ID, or paste a task link')} maxLength={500} value={query} disabled={busy} onValueChange={changeQuery}
              onKeyDownCapture={event => {
                if (event.key !== 'Enter') return
                if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) { event.stopPropagation(); return }
                if (!selected || selected.id !== activeResult?.item.id) return
                event.preventDefault()
                event.stopPropagation()
                if (!replacingParent && !needsReview) event.currentTarget.form?.requestSubmit()
              }} />
            {query && <Button type="button" variant="ghost" mode="icon" size="sm" aria-label={t('清除目标任务搜索', 'Clear task search')} disabled={busy}
              onClick={() => { changeQuery(''); searchInput.current?.focus() }}><X size={14} /></Button>}
          </div>
        </div>
        <CommandList aria-label={t('可关联的任务', 'Tasks available to link')} className="task-relation-picker-results">
          {visibleResults.map(({ item, reason }) => {
            const type = configFor(project, item.spaceId).types.find(type => type.id === item.typeId)
            const assignee = assigneeName(item, snapshot, language)
            return <CommandItem value={item.id} key={item.id} className="task-relation-option" data-picked={selected?.id === item.id}
              disabled={busy || !!reason} onSelect={() => choose(item)}>
              {type && <span className="task-relation-option-type" title={type.name}><TaskTypeIconMark {...type} compact /></span>}
              <span className="task-relation-option-name"><small>{item.key}</small><strong>{item.title}</strong></span>
              <span className="task-relation-option-meta">
                {reason ? <small className="task-relation-option-state">{reason}</small> : <>
                  <span className="project-status" data-group={groupOf(item, project)}><i aria-hidden="true" style={{ backgroundColor: statusColor(item, project) }} />{statusName(item, project, locale)}</span>
                  <small className="task-relation-assignee" title={assignee}>{assignee}</small>
                </>}
                {selected?.id === item.id && <Check size={15} aria-label={t('已选择', 'Selected')} />}
              </span>
            </CommandItem>
          })}
          {!results.length && <p className="team-muted task-relation-picker-empty" role="status" data-feedback="info">{needle ? t('没有找到可关联的任务。', 'No matching tasks.') : t('暂无可关联的任务。', 'No tasks available to link.')}</p>}
        </CommandList>
      </Command>
      {results.length > limit && <p className="team-muted task-relation-picker-more">{t(`显示前 ${limit} 项，可搜索定位其他任务。`, `Showing the first ${limit} results. Search to find more tasks.`)}</p>}
      {replacingParent && selected && !needsReview && <p className="team-muted task-relation-picker-replacement" role="status">{t(
        `将替换「${child?.title}」的父任务${oldParent ? `「${oldParent.title}」` : ''}。`,
        `This will replace ${oldParent ? `“${oldParent.title}”` : 'the current parent'} as the parent of “${child?.title}”.`,
      )}</p>}
      {needsReview && <div className="task-relation-picker-review">
        <p className="team-muted" role="alert" data-feedback="error">{t('任务已更新。刷新后核对父任务，再确认保存。', 'A task has changed. Refresh, review the parent task, and confirm again.')}</p>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={refreshSelection}>{t('刷新任务', 'Refresh tasks')}</Button>
      </div>}
      {!!selection && !selected && <p className="team-muted task-relation-picker-error" role="status" data-feedback="warning">{t('之前的选择已不可用，请重新选择目标任务。', 'The previous selection is no longer available. Choose a task again.')}</p>}
      {action.error && <p className="team-error task-relation-picker-error" role="alert" data-feedback="error">{action.error}</p>}
      <div className="team-actions task-relation-picker-footer">
        <span className="task-relation-picker-keyboard" role={selected ? 'status' : undefined}>
          {selected ? <>{t(`${selected.key} 已选择`, `${selected.key} selected`)}{!replacingParent && !needsReview && <>{t('，按 ', ' · Press ')}<kbd>Enter</kbd>{t(' 保存', ' to save')}</>}</>
            : <>{t('用 ', 'Use ')}<kbd>↑</kbd> <kbd>↓</kbd>{t(' 浏览，按 ', ' to navigate and ')}<kbd>Enter</kbd>{t(' 选择', ' to select')}</>}
        </span>
        <Button type="button" variant="outline" disabled={busy} onClick={close}>{t('取消', 'Cancel')}</Button>
        <Button type="submit" variant="primary" disabled={busy || needsReview || !selected}>{t('保存关联', 'Save relation')}</Button></div>
    </form>
  </Modal>
}
