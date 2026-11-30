// Adapted from ReUI v1 Calendar: https://v1.reui.io/r/calendar.json
// DayPicker behavior is retained; registry Tailwind utilities are translated to scoped CSS.
import type { ComponentProps } from 'react'
import { ChevronLeft, ChevronRight } from './icons'
import { DayPicker } from 'react-day-picker'
import './calendar.css'

export function Calendar({ className, classNames, showOutsideDays = true, components, ...props }: ComponentProps<typeof DayPicker>) {
  return <DayPicker showOutsideDays={showOutsideDays} className={['reui-calendar', className].filter(Boolean).join(' ')}
    classNames={{
      months: 'reui-calendar-months', month: 'reui-calendar-month', month_caption: 'reui-calendar-caption',
      caption_label: 'reui-calendar-caption-label', nav: 'reui-calendar-nav', button_previous: 'reui-calendar-nav-button',
      button_next: 'reui-calendar-nav-button', weekday: 'reui-calendar-weekday', day: 'reui-calendar-day', day_button: 'reui-calendar-day-button',
      range_start: 'reui-calendar-range-start', range_end: 'reui-calendar-range-end', range_middle: 'reui-calendar-range-middle',
      today: 'reui-calendar-today', outside: 'reui-calendar-outside', hidden: 'reui-calendar-hidden', week_number: 'reui-calendar-week-number', ...classNames,
    }}
    components={{ Chevron: ({ orientation }) => orientation === 'left' ? <ChevronLeft size={16} /> : <ChevronRight size={16} />, ...components }} {...props} />
}
