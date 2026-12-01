import { localDate } from '../../shared/local-date'
import { useRef, useState } from 'react'
import { CalendarDays, ChevronRight, Clock, RotateCcw } from './ui-kit/icons'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { DateField } from './ui-kit/DateField'
import { Input } from './ui-kit/Input'
import { TimeField } from './ui-kit/TimeField'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { useUiLanguage } from './ui-language'
import { formatError } from './workspace-ui'
import { customSnoozeTime, isSnoozeTime, parseSnoozeTime, snoozeClockValue, snoozePresets } from './triage-snooze'
import './task-snooze.css'

export function TaskSnoozeMenu({ until, revision, pending, error, change, refreshTask }: {
  until?: number
  revision: number
  pending: boolean
  error: string
  change: (until: number | null, revision: number, done: () => void) => void
  refreshTask: () => Promise<number | undefined>
}) {
  const { language, t } = useUiLanguage()
  const shownDate = new Intl.DateTimeFormat(language, { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' })
  const shortDate = new Intl.DateTimeFormat(language, { month: 'numeric', day: 'numeric' })
  const [open, setOpen] = useState(false)
  const [openedAt, setOpenedAt] = useState(Date.now)
  const [baseRevision, setBaseRevision] = useState(revision)
  const [query, setQuery] = useState('')
  const [custom, setCustom] = useState(false)
  const [day, setDay] = useState('')
  const [time, setTime] = useState('08:00')
  const [localError, setLocalError] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const queryInput = useRef<HTMLInputElement>(null)
  const customSubmit = useRef<HTMLButtonElement>(null)
  const transferFocus = useRef(false)
  const match = parseSnoozeTime(query, openedAt)
  const customTime = customSnoozeTime(day, time, openedAt)
  const snoozed = until !== undefined && until > Date.now()
  const stale = revision !== baseRevision
  const failure = localError || (submitted && error)
  const busy = pending || refreshing
  const needsRefresh = stale || Boolean(submitted && error)
  const blocked = busy || needsRefresh
  const invalidTime = t('请选择未来一年内的有效时间。', 'Choose a valid time within the next year.')
  const menuName = t('稍后处理', 'Snooze')
  const optionsName = t('稍后处理选项', 'Snooze options')

  function openChange(next: boolean) {
    if (!next && busy) return
    setOpen(next)
    if (next) {
      setOpenedAt(Date.now())
      setBaseRevision(revision)
      setQuery('')
      setLocalError('')
      setSubmitted(false)
    }
  }

  function submit(value: number | null) {
    if (blocked) return
    if (value !== null && !isSnoozeTime(value, Date.now())) {
      setLocalError(invalidTime)
      return
    }
    setLocalError('')
    setSubmitted(true)
    change(value, baseRevision, () => {
      setOpen(false)
      if (custom) closeCustom()
    })
  }

  function closeCustom() {
    setCustom(false)
    requestAnimationFrame(() => trigger.current?.focus())
  }

  async function reload() {
    if (busy) return
    setRefreshing(true)
    setLocalError('')
    try {
      const latest = await refreshTask()
      if (latest === undefined) throw new Error(t('任务已离开分拣台或不可访问。', 'The task has left triage or is unavailable.'))
      setBaseRevision(latest)
      setSubmitted(false)
      requestAnimationFrame(() => (custom ? customSubmit.current : queryInput.current)?.focus())
    } catch (error) {
      setLocalError(formatError(error))
    } finally {
      setRefreshing(false)
    }
  }

  const recovery = needsRefresh && <div className="task-snooze-recovery">
    <p role="status">{t('刷新任务后可保留时间并重新提交。', 'Refresh the task to keep your time and submit again.')}</p>
    {snoozed && <small>{t(`当前暂缓至 ${shownDate.format(until)}`, `Currently snoozed until ${shownDate.format(until)}`)}</small>}
    <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void reload()}>{refreshing ? t('正在刷新…', 'Refreshing…') : t('刷新任务', 'Refresh task')}</Button>
  </div>

  function openCustom() {
    const initial = new Date(snoozed ? until : snoozePresets(openedAt)[1].until)
    setDay(localDate(initial))
    setTime(snoozeClockValue(initial))
    setLocalError('')
    setSubmitted(false)
    transferFocus.current = true
    setOpen(false)
    setCustom(true)
  }

  return <>
    <Popover open={open} onOpenChange={openChange}>
      <PopoverTrigger asChild><Button ref={trigger} type="button" variant="outline" size="sm" aria-label={menuName} aria-expanded={open} disabled={busy}>
        <Clock size={14} />{snoozed ? t(`稍后至 ${shortDate.format(until)}`, `Snoozed until ${shortDate.format(until)}`) : menuName}
      </Button></PopoverTrigger>
      <PopoverContent align="end" collisionPadding={8} className="task-snooze-popover" aria-label={optionsName}
        onCloseAutoFocus={event => { if (transferFocus.current) { event.preventDefault(); transferFocus.current = false } }}>
        <form className="task-snooze-query" onSubmit={event => { event.preventDefault(); if (match !== undefined) submit(match) }}>
          <Input ref={queryInput} type="search" aria-label={t('输入稍后时间', 'Enter a snooze time')}
            placeholder={t('例如下午 4 点、2 天后、5 周后', 'For example, in 2 hours or tomorrow')} value={query} maxLength={36} disabled={busy}
            onChange={event => { setQuery(event.target.value); setOpenedAt(Date.now()); setLocalError('') }} />
          {query.trim() && (match !== undefined
            ? <Button type="submit" variant="ghost" size="sm" disabled={blocked}><Clock size={14} />{shownDate.format(match)}<span>{t('设为稍后', 'Snooze')}</span></Button>
            : <p className="task-snooze-help" role="status">{t('可输入相对时间，或选择自定义日期。', 'Enter a relative time or choose a custom date.')}</p>)}
        </form>
        <div className="task-snooze-choices">
          {snoozePresets(openedAt).map(choice => <Button key={choice.label} type="button" variant="ghost" size="sm" disabled={blocked} onClick={() => submit(choice.until)}>
            <Clock size={14} /><strong>{t(choice.label, choice.english)}</strong><span>{shownDate.format(choice.until)}</span>
          </Button>)}
          <Button type="button" variant="ghost" size="sm" disabled={blocked} onClick={openCustom}>
            <CalendarDays size={14} /><strong>{t('自定义日期与时间', 'Custom date and time')}</strong><span><ChevronRight size={14} /></span>
          </Button>
          {snoozed && <Button type="button" variant="ghost" size="sm" className="task-snooze-reset" disabled={blocked} onClick={() => submit(null)}>
            <RotateCcw size={14} /><strong>{t('取消稍后处理', 'Unsnooze')}</strong>
          </Button>}
        </div>
        {failure && <p className="team-error task-snooze-help" role="alert" data-feedback="error">{failure}</p>}
        {recovery}
      </PopoverContent>
    </Popover>
    {custom && <Modal title={t('自定义稍后时间', 'Custom snooze time')} onClose={() => { if (!busy) closeCustom() }}>
      <form className="team-form" onSubmit={event => { event.preventDefault(); if (customTime !== undefined) submit(customTime) }}>
        <div className="task-snooze-custom-fields">
          <label>{t('日期', 'Date')}<DateField aria-label={t('稍后处理日期', 'Snooze date')} data-initial-focus value={day} onChange={event => { setDay(event.target.value); setLocalError('') }}
            min={localDate(new Date(openedAt))} max={localDate(new Date(openedAt + 366 * 86_400_000))} disabled={busy} required /></label>
          <label>{t('本地时间', 'Local time')}<TimeField label={t('稍后处理时间', 'Snooze time')} value={time} onValueChange={value => { setTime(value); setLocalError('') }} required disabled={busy} /></label>
        </div>
        {failure || (day && time && customTime === undefined)
          ? <p className="team-error" role="alert" data-feedback="error">{failure || invalidTime}</p> : null}
        {recovery}
        <div className="team-actions"><Button type="button" variant="outline" size="sm" disabled={busy} onClick={closeCustom}>{t('取消', 'Cancel')}</Button>
          <Button ref={customSubmit} type="submit" variant="primary" size="sm" disabled={blocked || customTime === undefined}>{t('设为稍后处理', 'Snooze task')}</Button></div>
      </form>
    </Modal>}
  </>
}
