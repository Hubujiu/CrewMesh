import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Clock } from './icons'
import { useUiLanguage } from '../ui-language'
import { Button } from './Button'
import { Input } from './Input'
import { Popover, PopoverContent, PopoverTrigger } from './Popover'
import './time-field.css'

// Adapted from ReUI's free Radix Time Picker: typable input plus 24-hour listboxes.
// https://github.com/keenthemes/reui/blob/main/registry-reui/bases/radix/reui/time-picker.tsx
const pad = (value: number) => String(value).padStart(2, '0')
function parseTimeInput(text: string): string | undefined {
  let source = text.normalize('NFKC').replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x6f0)).trim().toLowerCase()
  const suffix = /\s*([ap])\.?\s*(?:m\.?)?$/.exec(source)
  if (suffix) source = source.slice(0, suffix.index)
  if (/[^\d\s:.h]/.test(source)) return undefined
  let parts = source.split(/[^\d]+/).filter(Boolean)
  if (parts.length === 1 && parts[0].length > 2) {
    const digits = parts[0]
    if (digits.length > 4) return undefined
    const hourLength = digits.length % 2 ? 1 : 2
    parts = [digits.slice(0, hourLength), digits.slice(hourLength)]
  }
  if (!parts.length || parts.length > 2 || (parts[1] && parts[1].length !== 2)) return undefined
  let hour = Number(parts[0]); const minute = Number(parts[1] ?? 0)
  if (suffix) { if (hour < 1 || hour > 12) return undefined; hour = hour % 12 + (suffix[1] === 'p' ? 12 : 0) }
  return hour < 24 && minute < 60 ? `${pad(hour)}:${pad(minute)}` : undefined
}

export function TimeField({ value, onValueChange, required, disabled, label, size = 'md' }: {
  value: string; onValueChange: (value: string) => void; required?: boolean; disabled?: boolean; label: string; size?: 'sm' | 'md'
}) {
  const { t } = useUiLanguage()
  const [draft, setDraft] = useState(value)
  const [open, setOpen] = useState(false)
  const focused = useRef(false)
  const hourList = useRef<HTMLDivElement>(null)
  const minuteList = useRef<HTMLDivElement>(null)
  const id = useId()
  useEffect(() => { if (!focused.current) setDraft(value) }, [value])
  const selected = parseTimeInput(value) ?? '00:00'
  const [hour, minute] = selected.split(':').map(Number)
  useEffect(() => {
    if (!open) return
    for (const list of [hourList.current, minuteList.current]) {
      const option = list?.querySelector<HTMLElement>('[aria-selected="true"]')
      if (list && option) list.scrollTop = Math.max(0, option.offsetTop - list.offsetTop - (list.clientHeight - option.offsetHeight) / 2)
    }
  }, [open, hour, minute])
  function choose(part: 'hour' | 'minute', number: number) {
    const next = part === 'hour' ? `${pad(number)}:${pad(minute)}` : `${pad(hour)}:${pad(number)}`
    setDraft(next); onValueChange(next)
  }
  function handleKey(event: KeyboardEvent<HTMLDivElement>, part: 'hour' | 'minute') {
    const current = part === 'hour' ? hour : minute; const max = part === 'hour' ? 23 : 59
    let next: number | undefined
    if (event.key === 'ArrowDown') next = Math.min(max, current + 1)
    else if (event.key === 'ArrowUp') next = Math.max(0, current - 1)
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = max
    else if (event.key === 'PageDown') next = Math.min(max, current + 5)
    else if (event.key === 'PageUp') next = Math.max(0, current - 5)
    else if (event.key === 'ArrowRight' && part === 'hour') { event.preventDefault(); minuteList.current?.focus() }
    else if (event.key === 'ArrowLeft' && part === 'minute') { event.preventDefault(); hourList.current?.focus() }
    else if (event.key === 'Enter') { event.preventDefault(); setOpen(false) }
    if (next !== undefined) { event.preventDefault(); choose(part, next) }
  }
  return <span className="reui-time-field">
    <Input type="text" variant={size} aria-label={label} inputMode="numeric" placeholder="HH:mm" value={draft} required={required} disabled={disabled}
      pattern="(?:[01][0-9]|2[0-3]):[0-5][0-9]" title={t('请输入 24 小时制时间，如 09:30', 'Enter a 24-hour time such as 09:30')}
      onFocus={() => { focused.current = true }} onChange={event => {
        const text = event.target.value; setDraft(text); onValueChange(parseTimeInput(text) ?? '')
      }} onBlur={() => { focused.current = false; const normalized = parseTimeInput(draft); if (normalized) { setDraft(normalized); onValueChange(normalized) } }}
      onKeyDown={event => { if (event.key === 'Enter') { const normalized = parseTimeInput(draft); if (normalized) { setDraft(normalized); onValueChange(normalized) } } }} />
    <Popover open={open && !disabled} onOpenChange={setOpen}>
      <PopoverTrigger asChild><Button type="button" variant="ghost" size="sm" aria-label={t(`选择${label}`, `Choose ${label.toLowerCase()}`)} disabled={disabled}><Clock size={16} /></Button></PopoverTrigger>
      <PopoverContent align="end" collisionPadding={8} className="reui-time-popup" aria-label={t(`${label}选择器`, `${label} picker`)}>
        <div className="reui-time-columns">{(['hour', 'minute'] as const).map(part => {
          const current = part === 'hour' ? hour : minute; const length = part === 'hour' ? 24 : 60
          return <div className="reui-time-column" key={part}><span>{part === 'hour' ? t('时', 'Hours') : t('分', 'Minutes')}</span>
            <div role="listbox" aria-label={part === 'hour' ? t('小时', 'Hours') : t('分钟', 'Minutes')} aria-activedescendant={`${id}-${part}-${current}`} tabIndex={0}
              ref={part === 'hour' ? hourList : minuteList} onKeyDown={event => handleKey(event, part)}>
              {Array.from({ length }, (_, number) => <div role="option" id={`${id}-${part}-${number}`} aria-selected={current === number} key={number}
                onMouseDown={event => event.preventDefault()} onClick={() => choose(part, number)}>{pad(number)}</div>)}
            </div></div>
        })}</div>
        <div className="reui-time-footer"><Button type="button" variant="ghost" size="sm" onClick={() => { const now = new Date(); const next = `${pad(now.getHours())}:${pad(now.getMinutes())}`; setDraft(next); onValueChange(next) }}>{t('现在', 'Now')}</Button>
          <Button type="button" variant="primary" size="sm" onClick={() => setOpen(false)}>{t('确定', 'Done')}</Button></div>
      </PopoverContent>
    </Popover>
  </span>
}
