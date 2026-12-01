import { useEffect, useRef, useState } from 'react'
import { CalendarDays, ExternalLink } from './ui-kit/icons'
import { zhCN } from 'react-day-picker/locale'
import { Calendar } from './ui-kit/Calendar'
import { formatDateInput, parseDateInput } from '../../shared/local-date'
import { normalizeTaskWebUrl, taskWebUrlLimit } from '../../shared/project'
import type { TaskField, TaskFieldValue } from '../../shared/project'
import { taskTypeSwatch } from '../../shared/task-type-appearance'
import { TaskFieldInput } from './TaskFieldInput'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Input } from './ui-kit/Input'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { useUiLanguage } from './ui-language'
import './task-inline-properties.css'

type Choice = { id: string; name: string; private?: boolean }

export function TaskInlineField({ field, value, revision, pending, error, members, agents, crews, save, openLink, openInitially = false }: {
  field: TaskField; value?: TaskFieldValue; revision: number; pending: boolean; error: string
  members: Choice[]; agents: Choice[]; crews: Choice[]; openLink: (url: string) => void
  openInitially?: boolean
  save?: (value: TaskFieldValue | undefined, revision: number, done: () => void) => void
}) {
  const { language, t } = useUiLanguage()
  const [open, setOpen] = useState(openInitially)
  const [edit, setEdit] = useState<{ value?: TaskFieldValue; revision: number }>({ value, revision })
  const [submitted, setSubmitted] = useState(false)
  const [inlineError, setInlineError] = useState('')
  const textTrigger = useRef<HTMLButtonElement>(null)
  const [dateMonth, setDateMonth] = useState<Date>(() => parseDateInput(value) ?? new Date())
  const [multiCommit, setMultiCommit] = useState<{ value?: TaskFieldValue; revision: number; succeeded: boolean }>()
  const changed = JSON.stringify(edit.value) !== JSON.stringify(value)
  const stale = edit.revision !== revision
  const editLabel = t(`编辑${field.name}`, `Edit ${field.name}`)
  const reloadLabel = t('重新载入', 'Reload')
  const savingLabel = t('正在保存…', 'Saving…')
  const staleMessage = t('任务已有更新，重新载入后可继续编辑。', 'The task changed. Reload to continue editing.')
  const yesLabel = t('是', 'Yes')
  const noLabel = t('否', 'No')
  const unsetLabel = t('未设置', 'Not set')

  useEffect(() => {
    if (!multiCommit?.succeeded || revision === multiCommit.revision) return
    if (JSON.stringify(value) === JSON.stringify(multiCommit.value)) {
      setEdit({ value, revision })
      setMultiCommit(undefined)
      setSubmitted(false)
    } else {
      setMultiCommit(undefined)
    }
  }, [multiCommit, revision, value])

  function changeOpen(next: boolean) {
    if (!next && pending && field.kind !== 'boolean') return
    if (next) {
      setEdit({ value, revision })
      setSubmitted(false)
      setMultiCommit(undefined)
      if (field.kind === 'date') setDateMonth(parseDateInput(value) ?? new Date())
    }
    setOpen(next)
  }

  function label(item: string | number | boolean) {
    if (typeof item === 'boolean') return item ? yesLabel : noLabel
    if (typeof item !== 'string' || field.kind !== 'member') return item
    if (item.startsWith('agent:')) return agents.find(choice => choice.id === item.slice(6))?.name ?? t('Agent 不可用', 'Agent unavailable')
    if (item.startsWith('crew:')) return crews.find(choice => choice.id === item.slice(5))?.name ?? t('小队不可用', 'Crew unavailable')
    return members.find(choice => choice.id === item)?.name ?? t('已离开成员', 'Former member')
  }

  const values = Array.isArray(value) ? value : value === undefined || value === '' ? [] : [value]
  const formatted = values.length ? <span className="task-inline-field-values">{values.map(item => {
    const tone = typeof item === 'string' && Object.hasOwn(field.optionColors ?? {}, item) ? field.optionColors?.[item] : undefined
    return <span className="task-inline-field-value" key={String(item)}>
      {tone && taskTypeSwatch[tone] && <span className="task-inline-field-dot" aria-hidden="true" style={{ backgroundColor: taskTypeSwatch[tone].color }} />}
      {label(item)}
    </span>
  })}</span> : <span className="team-muted">{unsetLabel}</span>

  if (save && (field.kind === 'text' || field.kind === 'url')) {
    const isUrl = field.kind === 'url'
    const draft = typeof edit.value === 'string' ? edit.value : ''
    function resetDraft() {
      setEdit({ value, revision })
      setSubmitted(false)
      setInlineError('')
    }
    function closeEditor() {
      setSubmitted(false)
      setOpen(false)
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) textTrigger.current?.focus()
      })
    }
    function cancel() {
      if (pending) return
      resetDraft()
      closeEditor()
    }
    function submit() {
      if (!save || pending || stale || !changed) return
      const next = draft.trim() || undefined
      if (isUrl && next && !normalizeTaskWebUrl(next)) {
        setInlineError(t('请输入有效的 http 或 https 网页链接。', 'Enter a valid HTTP or HTTPS link.'))
        return
      }
      setInlineError('')
      setSubmitted(true)
      save(next, edit.revision, closeEditor)
    }
    return <div><span title={field.description}>{field.name}</span><div className="task-inline-field-actions">
      {open ? <form className="task-inline-text-editor" onSubmit={event => { event.preventDefault(); submit() }}>
        <Input autoFocus aria-label={t(`${field.name}的值`, `${field.name} value`)} type="text" inputMode={isUrl ? 'url' : 'text'} placeholder={isUrl ? 'https://…' : t('输入文本', 'Enter text')}
          maxLength={isUrl ? taskWebUrlLimit : 2000} value={draft} disabled={pending} onChange={event => {
            setEdit(previous => ({ ...previous, value: event.target.value || undefined }))
            setInlineError('')
          }} onKeyDown={event => {
            if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault()
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); cancel() }
          }} />
        {changed && <span className="team-muted" role="status" data-feedback="warning">{pending && submitted ? savingLabel : t('未保存', 'Unsaved')}</span>}
        {stale && <p className="team-error" role="alert" data-feedback="error">{t('任务已有更新，草稿已保留。重新载入会丢弃草稿。', 'The task changed. Reloading will discard your draft.')}</p>}
        {inlineError && <p className="team-error" role="alert" data-feedback="error">{inlineError}</p>}
        {submitted && !stale && error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
        <div className="task-inline-field-footer">{stale && <Button type="button" size="sm" variant="outline" disabled={pending} onClick={resetDraft}>{reloadLabel}</Button>}
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={cancel}>{t('取消', 'Cancel')}</Button><Button type="submit" size="sm" variant="primary" disabled={pending || stale || !changed}>{t('保存', 'Save')}</Button></div>
      </form> : <Button ref={textTrigger} type="button" variant="ghost" size="sm" className="task-inline-field-trigger" aria-label={editLabel} disabled={pending} onClick={() => { resetDraft(); setOpen(true) }}>{formatted}</Button>}
      {isUrl && typeof value === 'string' && !!value && !open && <Button type="button" className="icon-button" aria-label={t(`打开${field.name}链接`, `Open ${field.name} link`)} title={t('打开链接', 'Open link')} onClick={() => openLink(value)}><ExternalLink size={14} /></Button>}
    </div></div>
  }

  if (save && field.kind === 'date') {
    const selected = parseDateInput(edit.value)
    function submitDate(next: string | undefined) {
      if (pending || stale || next === edit.value) return
      setSubmitted(true)
      save?.(next, edit.revision, () => setOpen(false))
    }
    return <div><span title={field.description}>{field.name}</span><div className="task-inline-field-actions">
      <Popover open={open} onOpenChange={changeOpen}><PopoverTrigger asChild><Button type="button" variant="ghost" size="sm" className="task-inline-field-trigger" aria-label={editLabel} disabled={pending}><CalendarDays size={14} aria-hidden="true" />{formatted}</Button></PopoverTrigger>
        <PopoverContent align="start" collisionPadding={8} className="task-inline-field-popover task-inline-date-popover" aria-label={editLabel} onOpenAutoFocus={event => event.preventDefault()}>
          <Calendar mode="single" locale={language === 'zh-CN' ? zhCN : undefined} month={dateMonth} onMonthChange={setDateMonth} selected={selected} autoFocus disabled={pending || stale} onSelect={date => { if (date) submitDate(formatDateInput(date)) }} />
          {stale && <p className="team-error" role="alert" data-feedback="error">{staleMessage}</p>}
          {submitted && !stale && error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
          <div className="task-inline-field-footer">{stale ? <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => { setEdit({ value, revision }); setDateMonth(parseDateInput(value) ?? new Date()); setSubmitted(false) }}>{reloadLabel}</Button> : <Button type="button" size="sm" variant="ghost" disabled={pending || edit.value === undefined} onClick={() => submitDate(undefined)}>{t('清除日期', 'Clear date')}</Button>}</div>
        </PopoverContent>
      </Popover>
    </div></div>
  }

  if (save && field.kind === 'multiselect') {
    const selected = Array.isArray(edit.value) ? edit.value : []
    const failed = submitted && !pending && !multiCommit?.succeeded && !!error
    const awaitingSnapshot = !!multiCommit?.succeeded
    const blocked = pending || stale || awaitingSnapshot || failed
    const reload = () => { setEdit({ value, revision }); setSubmitted(false); setMultiCommit(undefined) }
    return <div><span title={field.description}>{field.name}</span><div className="task-inline-field-actions">
      <Popover open={open} onOpenChange={changeOpen}><PopoverTrigger asChild><Button type="button" variant="ghost" size="sm" className="task-inline-field-trigger" aria-label={editLabel} disabled={pending}>{formatted}</Button></PopoverTrigger>
        <PopoverContent align="start" collisionPadding={8} className="task-inline-field-popover" aria-label={editLabel}>
          <strong>{field.name}</strong>{field.description && <small>{field.description}</small>}
          <div className="task-inline-multiselect" role="group" aria-label={t(`${field.name}选项`, `${field.name} options`)}>{(field.options ?? []).map(option => {
            const tone = field.optionColors?.[option]
            return <label className="team-checkbox" key={option}><Checkbox checked={selected.includes(option)} disabled={blocked} onCheckedChange={checked => {
              if (blocked) return
              const next = checked === true ? [...selected, option] : selected.filter(item => item !== option)
              const nextValue = next.length ? next : undefined
              setEdit({ value: nextValue, revision: edit.revision }); setSubmitted(true)
              setMultiCommit({ value: nextValue, revision: edit.revision, succeeded: false })
              save(nextValue, edit.revision, () => setMultiCommit(current => current && ({ ...current, succeeded: true })))
            }} />{tone && taskTypeSwatch[tone] && <span className="task-inline-field-dot" aria-hidden="true" style={{ backgroundColor: taskTypeSwatch[tone].color }} />}{option}</label>
          })}</div>
          {pending || awaitingSnapshot ? <p role="status" className="team-muted">{savingLabel}</p> : null}
          {stale && !awaitingSnapshot && <p className="team-error" role="alert" data-feedback="error">{staleMessage}</p>}
          {failed && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
          {(stale && !awaitingSnapshot || failed) && <Button type="button" size="sm" variant="outline" disabled={pending} onClick={reload}>{reloadLabel}</Button>}
        </PopoverContent>
      </Popover>
    </div></div>
  }

  if (save && field.kind === 'member') {
    const failed = submitted && !pending && !!error
    return <div><span title={field.description}>{field.name}</span><div className="task-inline-field-actions">
      <TaskFieldInput field={field} value={value} members={members} agents={agents} crews={crews}
        memberPicker={{ open, onOpenChange: changeOpen, disabled: pending || stale || failed, footer: <>
          {pending && <p role="status" className="team-muted">{savingLabel}</p>}
          {stale && <p className="team-error" role="alert" data-feedback="error">{staleMessage}</p>}
          {failed && !stale && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
          {(stale || failed) && <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => { setEdit({ value, revision }); setSubmitted(false) }}>{reloadLabel}</Button>}
        </> }} onChange={next => {
          if (pending || stale || failed) return
          if (next === value) { setOpen(false); return }
          setSubmitted(true)
          save(next, edit.revision, () => setOpen(false))
        }} />
    </div></div>
  }

  if (save && field.kind === 'boolean') return <div><span title={field.description}>{field.name}</span>
    <DropdownMenu open={open} onOpenChange={changeOpen} modal={false}>
      <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="sm" className="task-inline-field-trigger" aria-label={editLabel} disabled={pending}>{formatted}</Button></DropdownMenuTrigger>
      <DropdownMenuContent align="start" aria-label={t(`设置${field.name}`, `Set ${field.name}`)}>
        <DropdownMenuRadioGroup value={typeof value === 'boolean' ? String(value) : 'unset'} onValueChange={next => {
          if (!pending && !stale) save(next === 'unset' ? undefined : next === 'true', edit.revision, () => setOpen(false))
        }}>
          <DropdownMenuRadioItem disabled={pending || stale} value="true">{yesLabel}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem disabled={pending || stale} value="false">{noLabel}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem disabled={pending || stale} value="unset">{unsetLabel}</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        {stale && <p role="status" data-feedback="warning">{t('任务已更新，请重新打开选项。', 'The task changed. Reopen this menu to continue.')}</p>}
      </DropdownMenuContent>
    </DropdownMenu>
  </div>

  return <div><span title={field.description}>{field.name}</span>
    <div className="task-inline-field-actions">
      {save ? <Popover open={open} onOpenChange={changeOpen}><PopoverTrigger asChild><Button type="button" variant="ghost" size="sm" className="task-inline-field-trigger" aria-label={editLabel} disabled={pending}>
        {formatted}
      </Button></PopoverTrigger>
        <PopoverContent align="start" className="task-inline-field-popover" aria-label={editLabel} onOpenAutoFocus={event => {
          const element = event.currentTarget as HTMLElement
          const input = element.querySelector<HTMLElement>('input:not([type="hidden"]):not([tabindex="-1"]), textarea, [role="combobox"]')
          if (input) { event.preventDefault(); input.focus() }
        }}>
          <form onSubmit={event => {
            event.preventDefault()
            if (!changed || stale || pending) return
            setSubmitted(true)
            save(edit.value, edit.revision, () => setOpen(false))
          }}>
            <strong>{field.name}</strong>{field.description && <small>{field.description}</small>}
            <TaskFieldInput field={field} value={edit.value} onChange={next => setEdit(previous => ({ ...previous, value: next }))} members={members} agents={agents} crews={crews} />
            {stale && <p className="team-error" role="alert" data-feedback="error">{staleMessage}</p>}
            {submitted && !stale && error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
            <div className="task-inline-field-footer">
              {stale ? <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => { setEdit({ value, revision }); setSubmitted(false) }}>{reloadLabel}</Button>
                : <Button type="button" size="sm" variant="ghost" disabled={pending || edit.value === undefined} onClick={() => setEdit(previous => ({ ...previous, value: undefined }))}>{t('清除值', 'Clear value')}</Button>}
              <Button type="submit" variant="primary" size="sm" disabled={!changed || stale || pending}>{t('保存字段', 'Save field')}</Button>
            </div>
          </form>
        </PopoverContent>
      </Popover> : formatted}
      {field.kind === 'url' && typeof value === 'string' && value && <Button type="button" className="icon-button" aria-label={t(`打开${field.name}链接`, `Open ${field.name} link`)} title={t('打开链接', 'Open link')} onClick={() => openLink(value)}><ExternalLink size={14} /></Button>}
    </div>
  </div>
}
