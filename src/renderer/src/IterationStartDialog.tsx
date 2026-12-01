import type { AssistantApi } from '../../shared/application-api'
import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { hasIterationSchedule, iterationScheduleFrom, iterationStartScheduleConflict } from '../../shared/project'
import type { Iteration, IterationSchedule } from '../../shared/project'
import { Modal } from './Modal'
import { iterationScheduleLabel } from './planning-language'
import { localDate } from '../../shared/local-date'
import { Button } from './ui-kit/Button'
import { DateField } from './ui-kit/DateField'
import { useUiLanguage } from './ui-language'
import { formatError, useWorkspaceAction } from './workspace-ui'

export function IterationStartDialog({ api, iteration, activeIteration, durationWeeks, writable, pending, close, started }: {
  api: AssistantApi
  iteration?: Iteration
  activeIteration?: Iteration
  durationWeeks: number
  writable: boolean
  pending: boolean
  close: () => void
  started: (iteration: Iteration) => void
}) {
  const { language, t } = useUiLanguage()
  const [expectedSchedule, setExpectedSchedule] = useState<IterationSchedule | undefined>(() =>
    iteration && { startDate: iteration.startDate, endDate: iteration.endDate })
  const suggestedSchedule = () => iterationScheduleFrom(localDate(Date.now()), durationWeeks)
  const [draft, setDraft] = useState(() => expectedSchedule && !hasIterationSchedule(expectedSchedule)
    ? suggestedSchedule() : { startDate: '', endDate: '' })
  const [conflict, setConflict] = useState(false)
  const summary = useRef<HTMLParagraphElement>(null)
  const action = useWorkspaceAction()
  const busy = pending || action.pending
  const needsDates = !!expectedSchedule && !hasIterationSchedule(expectedSchedule)
  const datesValid = hasIterationSchedule(draft) && draft.startDate <= draft.endDate
  const scheduleChanged = !!iteration && (iteration.startDate !== expectedSchedule?.startDate || iteration.endDate !== expectedSchedule?.endDate)
  const needsReview = conflict || scheduleChanged
  const unavailable = !writable || iteration?.status !== 'planned'
  const disabled = busy || unavailable || !!activeIteration || needsReview || (needsDates && !datesValid)
  const title = t('启动迭代', 'Start iteration')

  function reviewSchedule() {
    if (!iteration || busy) return
    void action.run(async () => {
      const latest = api.refreshWorkspace ? (await api.refreshWorkspace(true)).workspace.project?.iterations
        .find(item => item.id === iteration.id && item.spaceId === iteration.spaceId) : iteration
      if (!latest || latest.status !== 'planned') {
        throw new Error(t('此迭代已不可启动。', 'This iteration can no longer be started.'))
      }
      setExpectedSchedule({ startDate: latest.startDate, endDate: latest.endDate })
      if (!needsDates && !hasIterationSchedule(latest)) setDraft(suggestedSchedule())
      setConflict(false)
      requestAnimationFrame(() => summary.current?.focus({ preventScroll: true }))
    })
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (disabled || !iteration || !expectedSchedule) return
    void action.run(async () => {
      try {
        await api.workspaceCommand({ type: 'iteration.start', id: iteration.id, expectedSchedule, ...(needsDates ? draft : {}) })
      } catch (error) {
        if (formatError(error) !== iterationStartScheduleConflict) throw error
        setConflict(true)
        return
      }
      started(iteration)
    })
  }

  return <Modal title={title} className="team-dialog-wide project-modal iteration-start-dialog" onClose={() => { if (!busy) close() }}>
    <form className="team-form" onSubmit={submit}>
      {iteration && expectedSchedule && <>
        <p>{needsDates ? t('启动未排期迭代前，请确认开始和结束日期。', 'Choose start and end dates before starting this unscheduled iteration.') :
          t('此迭代将按已设置的开始和结束日期启动。', 'Start this iteration with its scheduled dates.')}</p>
        <p className="iteration-start-summary" ref={summary} tabIndex={-1}>
          <strong>{iteration.name}</strong>{iteration.sequence !== undefined && ` (#${iteration.sequence})`} · {iterationScheduleLabel(expectedSchedule, language)}
        </p>
        {needsDates && <div className="project-form-grid">
          <label>{t('开始日期', 'Start date')}<DateField aria-label={t('启动迭代开始日期', 'Iteration start date')} required
            value={draft.startDate} max={draft.endDate || undefined} disabled={busy || needsReview}
            onChange={event => setDraft({ ...draft, startDate: event.target.value })} /></label>
          <label>{t('结束日期', 'End date')}<DateField aria-label={t('启动迭代结束日期', 'Iteration end date')} required
            value={draft.endDate} min={draft.startDate || undefined} disabled={busy || needsReview}
            onChange={event => setDraft({ ...draft, endDate: event.target.value })} /></label>
        </div>}
      </>}
      {unavailable && <p className="project-error" role="alert" data-feedback="error">{t('此迭代已不可启动。', 'This iteration can no longer be started.')}</p>}
      {!unavailable && activeIteration && <p className="project-error" role="alert" data-feedback="error">{t(
        `请先完成此空间当前的迭代「${activeIteration.name}」。`,
        `Complete “${activeIteration.name}” before starting another iteration in this space.`,
      )}</p>}
      {!unavailable && needsReview && <div className="iteration-start-review">
        <p className="team-muted" role="alert" data-feedback="error">{t('迭代日期已变更。请查看最新日期，再确认启动。', 'The iteration dates changed. Review the latest dates before starting.')}</p>
        <Button type="button" variant="outline" size="sm" disabled={busy || (!api.refreshWorkspace && !scheduleChanged)}
          onClick={reviewSchedule}>{t('查看最新日期', 'Review latest dates')}</Button>
      </div>}
      {action.error && <p className="team-error" role="alert" data-feedback="error">{action.error}</p>}
      <div className="team-actions">
        <Button type="button" variant="outline" data-initial-focus disabled={busy} onClick={close}>{t('取消', 'Cancel')}</Button>
        <Button type="submit" variant="primary" disabled={disabled}>{title}</Button>
      </div>
    </form>
  </Modal>
}
