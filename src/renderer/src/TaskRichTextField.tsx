import { FeedbackNotice } from './Feedback'
import type { AssistantApi } from '../../shared/application-api'
import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronDown, Pencil } from './ui-kit/icons'
import type { ProjectTask, TaskField } from '../../shared/project'
import { MarkdownEditor, MarkdownPreview } from './MarkdownEditor'
import type { TaskReferenceCandidate } from './VisualMarkdownEditor'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { useWorkspaceAction } from './workspace-ui'
import './task-rich-text.css'

export function TaskReferenceConfirmation({ title, pending, attach, onChange, confirm, cancel }: {
  title: string; pending: boolean; attach: boolean
  onChange: (value: string) => void; confirm: () => void; cancel: () => void
}) {
  const confirmation = useRef<HTMLFieldSetElement>(null)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    confirmation.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    input.current?.focus({ preventScroll: true })
  }, [])
  return <fieldset ref={confirmation} className="task-reference-confirmation">
    <legend>从选中文字创建子任务</legend>
    <label>子任务标题<Input ref={input} value={title} maxLength={200} disabled={pending}
      onChange={event => onChange(event.target.value)} onKeyDown={event => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); if (!pending && title.trim()) confirm() }
      }} /></label>
    {attach && <p className="team-muted">提交时保存此处的内容，并将选区替换为可打开的任务引用。</p>}
    <div className="team-actions">
      <Button type="button" variant="outline" size="sm" disabled={pending} onClick={cancel}>取消新建</Button>
      <Button type="button" variant="primary" size="sm" disabled={pending || !title.trim()} onClick={confirm}>
        {attach ? '创建子任务并替换引用' : '创建子任务'}
      </Button>
    </div>
  </fieldset>
}

export function TaskRichTextField({ api, task, field, canEdit, canCreateReference, pending, openWebLink, taskReference, openInitially = false }: {
  api: AssistantApi; task: ProjectTask; field: TaskField; canEdit: boolean; canCreateReference: boolean; pending: boolean; openInitially?: boolean
  openWebLink: (url: string) => void; taskReference: (url: string, label: ReactNode) => ReactNode
}) {
  const fieldValue = task.fields[field.id]
  const value = typeof fieldValue === 'string' ? fieldValue : ''
  const contentId = useId()
  const [expanded, setExpanded] = useState(true)
  const [draft, setDraft] = useState<{ value: string; base: string; revision: number } | undefined>(() => openInitially && canEdit ? { value, base: value, revision: task.updatedAt } : undefined)
  const section = useRef<HTMLElement>(null)
  const editor = useRef<HTMLDivElement>(null)
  const [selection, setSelection] = useState<{ candidate: TaskReferenceCandidate; title: string; revision: number }>()
  const [notice, setNotice] = useState('')
  const action = useWorkspaceAction()
  const busy = pending || action.pending
  const editing = canEdit && !!draft
  const conflicting = draft && value !== draft.base && task.updatedAt !== draft.revision
  useEffect(() => {
    if (!editing) return
    const frame = requestAnimationFrame(() => {
      const input = editor.current?.querySelector<HTMLElement>('[contenteditable="true"], textarea')
      if (!input) return
      section.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      input.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [editing])

  function load() {
    setExpanded(true)
    setDraft({ value, base: value, revision: task.updatedAt })
    setSelection(undefined)
    setNotice('')
  }

  function change(next: string) {
    setDraft(previous => previous && { ...previous, value: next })
    setSelection(undefined)
  }

  function save() {
    if (busy || !draft || !editing || conflicting) return
    void action.run(async () => {
      const fields = { ...task.fields }
      if (draft.value.trim()) fields[field.id] = draft.value
      else delete fields[field.id]
      await api.workspaceCommand({ type: 'task.update', id: task.id, patch: { fields }, ifUpdatedAt: task.updatedAt })
      setDraft(undefined)
      setSelection(undefined)
      setNotice('已保存富文本。')
    })
  }

  function createChild() {
    if (busy || !editing || !draft || !canCreateReference || !selection?.title.trim() || selection.candidate.original !== draft.value) return
    const { content, requestId } = selection.candidate
    const title = selection.title.trim()
    void action.run(async () => {
      await api.workspaceCommand({
        type: 'task.createFromSelection', id: task.id, ifUpdatedAt: selection.revision,
        source: { kind: 'richtext', fieldId: field.id }, content, title, requestId,
      })
      setDraft(undefined)
      setSelection(undefined)
      setNotice(`已创建子任务「${title}」并保存引用。`)
    })
  }

  return <section ref={section} className="project-rich-text" aria-label={field.name}>
    <div className="project-rich-text-heading">
      <h3><Button type="button" className="project-section-toggle" aria-expanded={expanded} aria-controls={contentId}
        disabled={editing} onClick={() => setExpanded(!expanded)}><ChevronDown size={14} aria-hidden="true" />{field.name}</Button></h3>
      {canEdit && !editing && <Button type="button" variant="outline" size="xs" onClick={load} disabled={busy}
        title={`编辑${field.name}`}><Pencil size={13} aria-hidden="true" />编辑富文本</Button>}
    </div>
    <div id={contentId} className="project-rich-text-content" hidden={!expanded}>
      {editing && draft ? <>
        <div ref={editor} inert={busy}><MarkdownEditor value={draft.value} onChange={change} label={field.name} placeholder={`添加${field.name}…`} maxLength={16000} rows={3}
          onCreateTaskReference={canCreateReference ? candidate => {
            setSelection({ candidate, title: candidate.text.trim().slice(0, 200), revision: conflicting ? draft.revision : task.updatedAt })
          } : undefined} /></div>
        {conflicting && <div className="team-inline">
          <p className="team-muted">此字段有更新。当前草稿仍在编辑器中。</p>
          <Button type="button" size="xs" variant="outline" disabled={busy} onClick={load}>载入最新内容</Button>
        </div>}
        {selection ? <TaskReferenceConfirmation title={selection.title} pending={busy} attach
          onChange={title => setSelection({ ...selection, title })} confirm={createChild} cancel={() => setSelection(undefined)} />
          : <div className="team-actions">
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setDraft(undefined)}>取消编辑</Button>
            <Button type="button" size="sm" variant="primary" disabled={busy || !!conflicting || draft.value === draft.base} onClick={save}>保存富文本</Button>
          </div>}
        {action.error && <p role="alert" className="team-error" data-feedback="error">{action.error}</p>}
      </> : <div className="markdown"><MarkdownPreview value={value} openLink={openWebLink} taskReference={taskReference} /></div>}
      {notice && <FeedbackNotice message={notice} />}
    </div>
  </section>
}
