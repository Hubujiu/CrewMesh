import { useRef, useState } from 'react'
import type { AriaAttributes, ReactNode } from 'react'
import { Command as CommandPrimitive } from 'cmdk'
import { Check, Search } from './icons'
import { useUiLanguage } from '../ui-language'
import { Button, ButtonArrow } from './Button'
import { Popover, PopoverContent, PopoverTrigger } from './Popover'
import './select.css'
import './combobox.css'

// Adapted from ReUI v1's grouped Combobox and Command registry components:
// https://v1.reui.io/r/combobox-group.json and https://v1.reui.io/r/command.json
export type ComboboxOption = { value: string; label: string; description?: string; keywords?: string[]; disabled?: boolean; leading?: ReactNode }
export type ComboboxGroup = { label?: string; options: ComboboxOption[] }
export interface ComboboxProps extends Pick<AriaAttributes, 'aria-describedby' | 'aria-invalid'> {
  label: string
  value: string
  onValueChange: (value: string) => void
  groups: ComboboxGroup[]
  id?: string
  placeholder?: string
  valueLabel?: string
  valueLeading?: ReactNode
  triggerVariant?: 'ghost' | 'outline'
  triggerLabel?: string
  description?: string
  searchPlaceholder?: string
  emptyText?: string
  toolbar?: ReactNode
  disabled?: boolean
  className?: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onCloseAutoFocus?: (event: Event) => void
  side?: 'top' | 'bottom'
  align?: 'start' | 'end'
  closeOnSelect?: boolean
  optionsDisabled?: boolean
  matchTriggerWidth?: boolean
  showCheck?: boolean
  trigger?: ReactNode
  footer?: (close: () => void) => ReactNode
}

export function Combobox({ label, value, onValueChange, groups, id, placeholder, valueLabel, valueLeading, triggerVariant = 'outline', triggerLabel, description, searchPlaceholder, emptyText, disabled, className, toolbar, footer, open: controlledOpen, onOpenChange, onCloseAutoFocus, side, align = 'start', closeOnSelect = true, optionsDisabled = false, matchTriggerWidth, showCheck = true, trigger,
  'aria-describedby': describedBy, 'aria-invalid': invalid }: ComboboxProps) {
  const { t } = useUiLanguage()
  const [internalOpen, setInternalOpen] = useState(false)
  const open = controlledOpen ?? internalOpen
  const setOpen = (next: boolean) => { if (controlledOpen === undefined) setInternalOpen(next); onOpenChange?.(next) }
  const transferFocus = useRef(false)
  const shouldMatchTriggerWidth = matchTriggerWidth ?? triggerVariant === 'outline'
  const populatedGroups = groups.filter(group => group.options.length > 0)
  const current = populatedGroups.flatMap(group => group.options).find(option => option.value === value)
  const selectedLabel = current?.label ?? valueLabel ?? (value ? value : placeholder ?? t('请选择', 'Select an option'))
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>{trigger ?? <Button id={id} type="button" variant={triggerVariant} size="sm" mode="input" className={[triggerVariant === 'outline' && 'reui-select-trigger', className].filter(Boolean).join(' ')}
      role="combobox" aria-label={label} aria-expanded={open} aria-describedby={describedBy} aria-invalid={invalid} disabled={disabled}
      onKeyDown={event => { if (event.key === 'ArrowDown' && !open) { event.preventDefault(); setOpen(true) } }}>
      <span className="reui-combobox-value">{valueLeading}<span>{triggerLabel ?? selectedLabel}</span></span><ButtonArrow aria-hidden="true" />
    </Button>}</PopoverTrigger>
    <PopoverContent className="reui-combobox-popover" data-match-trigger-width={shouldMatchTriggerWidth ? 'true' : 'false'} align={align} side={side} sideOffset={4} collisionPadding={8} aria-label={label}
      onCloseAutoFocus={event => {
        if (transferFocus.current) { event.preventDefault(); transferFocus.current = false }
        onCloseAutoFocus?.(event)
      }}>
      {description && <p className="reui-combobox-description">{description}</p>}
      <CommandPrimitive label={label} className="reui-command">
        <div className="reui-command-input" cmdk-input-wrapper="" data-slot="command-input"><Search size={16} aria-hidden="true" />
          <CommandPrimitive.Input aria-label={t(`${label}搜索`, `Search ${label}`)} placeholder={searchPlaceholder ?? t('搜索…', 'Search…')} />
        </div>
        {toolbar}
        <CommandPrimitive.List data-slot="command-list" className="reui-command-list">
          <CommandPrimitive.Empty data-slot="command-empty" className="reui-command-empty">{emptyText ?? t('没有匹配项', 'No matches')}</CommandPrimitive.Empty>
          {populatedGroups.map((group, groupIndex) => <CommandPrimitive.Group key={`${groupIndex}:${group.label ?? ''}`} heading={group.label || undefined} data-slot="command-group" className="reui-command-group">
            {group.options.map((option, index) => <CommandPrimitive.Item key={`${index}:${option.value}`} value={`option-${groupIndex}-${index}`}
              keywords={[option.label, option.description ?? '', ...(option.keywords ?? [])]} disabled={option.disabled || optionsDisabled} data-slot="command-item" className="reui-command-item"
              onSelect={() => { onValueChange(option.value); if (closeOnSelect) setOpen(false) }}>
              {option.leading}<span className="reui-command-label">{option.label}{option.description && <small>{option.description}</small>}</span>
              {showCheck && option.value === value && <Check data-slot="command-check" data-check="true" size={16} aria-label={t('已选择', 'Selected')} />}
            </CommandPrimitive.Item>)}
          </CommandPrimitive.Group>)}
        </CommandPrimitive.List>
      </CommandPrimitive>
      {footer && <div className="reui-combobox-footer">{footer(() => { transferFocus.current = true; setOpen(false) })}</div>}
    </PopoverContent>
  </Popover>
}
