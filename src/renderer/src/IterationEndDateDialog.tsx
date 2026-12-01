import { localDate } from '../../shared/local-date'
import { useUiLanguage } from './ui-language'
import { useEffect, useState } from 'react'
import { DayButton } from 'react-day-picker'
import type { DayButtonProps } from 'react-day-picker'
import { enUS, zhCN } from 'react-day-picker/locale'
import { hasIterationSchedule } from '../../shared/project'
import type { Iteration } from '../../shared/project'
import { Button } from './ui-kit/Button'
import { Calendar } from './ui-kit/Calendar'
import { Modal } from './Modal'
import './iteration-end-date.css'

function parseDate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, month - 1, day, 12)
}
function nextDate(value: string): string { const date = parseDate(value); date.setDate(date.getDate() + 1); return localDate(date) }
function EndDateDay(props: DayButtonProps) {
  const { selected, disabled, outside } = props.modifiers
  return <DayButton {...props} data-initial-focus={selected && !disabled && !outside ? '' : undefined} />
}

export function IterationEndDateDialog({ iteration, iterations, today, pending, error, close, apply }: {
  iteration: Iteration; iterations: readonly Iteration[]; today: string; pending: boolean; error: string
  close: () => void; apply: (endDate: string) => void
}) {
  const { t, language } = useUiLanguage()
  const [selected, setSelected] = useState(iteration.endDate)
  const [month, setMonth] = useState(() => parseDate(iteration.endDate))
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 800px)').matches)
  useEffect(() => {
    const media = window.matchMedia('(max-width: 800px)')
    const change = () => setNarrow(media.matches)
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, [])
  const minimum = today > iteration.startDate ? today : iteration.startDate
  const planned = iterations.filter(item => item.spaceId === iteration.spaceId && item.status === 'planned' &&
    hasIterationSchedule(item) && item.startDate > iteration.startDate).sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id))
  const first = planned[0], second = planned[1]
  const upper = first ? (second && second.startDate <= first.endDate ? nextDateBefore(second.startDate) : nextDateBefore(first.endDate)) : undefined
  const compress = first && selected >= first.startDate
  const invalid = selected < minimum || (!!upper && selected > upper)
  return <Modal title={t('移动结束日期', 'Move end date')} onClose={() => { if (!pending) close() }} className="iteration-end-dialog">
    <div className="iteration-end-content"><p>{t(`为「${iteration.name}」选择结束日期。延伸到下一次迭代时，将压缩其开始日期。`, `Choose an end date for ${iteration.name}. Extending into the next iteration adjusts its start date.`)}</p>
      <Calendar mode="single" locale={language === 'en' ? enUS : zhCN} month={month} onMonthChange={setMonth} numberOfMonths={narrow ? 1 : 2} selected={parseDate(selected)} components={{ DayButton: EndDateDay }}
        onSelect={date => { if (date) setSelected(localDate(date)) }} disabled={[{ before: parseDate(minimum) }, ...(upper ? [{ after: parseDate(upper) }] : [])]} autoFocus />
      <p className="iteration-end-bounds">{t(`可用结束日期：${minimum} 至 ${upper ?? '无上限'}。`, `Available end dates: ${minimum} to ${upper ?? 'no limit'}.`)}{compress && first ? t(`「${first.name}」的开始日期将调整为 ${nextDate(selected)}。`, ` ${first.name} will start on ${nextDate(selected)}.`) : ''}</p>
      {invalid && <p className="team-error" role="alert" data-feedback="error">{t('请选择可用范围内的日期。', 'Choose a date in the available range.')}</p>}{error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <div className="team-actions"><Button type="button" variant="ghost" disabled={pending} onClick={() => setMonth(parseDate(today))}>{t('跳到今天', 'Go to today')}</Button><Button type="button" variant="outline" disabled={pending} onClick={close}>{t('取消', 'Cancel')}</Button><Button type="button" variant="primary" disabled={pending || invalid || selected === iteration.endDate} onClick={() => apply(selected)}>{t('应用', 'Apply')}</Button></div>
    </div>
  </Modal>
}
function nextDateBefore(value: string): string { const date = parseDate(value); date.setDate(date.getDate() - 1); return localDate(date) }
