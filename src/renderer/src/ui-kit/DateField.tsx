import { formatDateInput, parseDateInput } from '../../../shared/local-date'
import { forwardRef, useRef, useState } from 'react'
import type { ComponentPropsWithoutRef, Ref } from 'react'
import { CalendarDays } from './icons'
import { enUS, zhCN } from 'react-day-picker/locale'
import { useUiLanguage } from '../ui-language'
import { Button } from './Button'
import { Calendar } from './Calendar'
import { Input } from './Input'
import { Popover, PopoverContent, PopoverTrigger } from './Popover'
import './date-field.css'

type Props = Omit<ComponentPropsWithoutRef<'input'>, 'type'> & { type?: 'date'; showCalendar?: boolean }
function assignRef<T>(ref: Ref<T> | undefined, value: T | null) { if (typeof ref === 'function') ref(value); else if (ref) ref.current = value }

// ReUI's calendar popover composition: https://reui.io/components/calendar/c-calendar-24
// The input retains native date validation, keyboard editing and form submission.
export const DateField = forwardRef<HTMLInputElement, Props>(function DateField({ type: _type, min, max, disabled, readOnly, onChange, showCalendar = true, ...props }, forwardedRef) {
  const { language, t } = useUiLanguage()
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false); const [month, setMonth] = useState<Date>()
  const value = typeof props.value === 'string' ? props.value : input.current?.value ?? (typeof props.defaultValue === 'string' ? props.defaultValue : '')
  const selected = parseDateInput(value); const minimum = parseDateInput(min); const maximum = parseDateInput(max)
  function select(date: Date | undefined) {
    if (!date || !input.current) return
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input.current, formatDateInput(date))
    input.current.dispatchEvent(new Event('input', { bubbles: true }))
    input.current.dispatchEvent(new Event('change', { bubbles: true }))
    setOpen(false)
  }
  return <span className="reui-date-field">
    <Input {...props} type="date" variant="sm" min={min} max={max} disabled={disabled} readOnly={readOnly} onChange={onChange} ref={node => { input.current = node; assignRef(forwardedRef, node) }} />
    {showCalendar && <Popover open={open && !disabled && !readOnly} onOpenChange={next => { if (next) setMonth(selected ?? new Date()); setOpen(next) }}>
      <PopoverTrigger asChild><Button type="button" variant="ghost" size="sm" aria-label={t('打开日历', 'Open calendar')} disabled={disabled || readOnly}><CalendarDays size={16} /></Button></PopoverTrigger>
      <PopoverContent className="reui-date-popup" align="start" sideOffset={4} collisionPadding={8} onOpenAutoFocus={event => event.preventDefault()}>
        <Calendar mode="single" locale={language === 'en' ? enUS : zhCN} month={month} onMonthChange={setMonth} selected={selected} onSelect={select} autoFocus disabled={[...(minimum ? [{ before: minimum }] : []), ...(maximum ? [{ after: maximum }] : [])]} startMonth={minimum} endMonth={maximum} />
      </PopoverContent>
    </Popover>}
  </span>
})
