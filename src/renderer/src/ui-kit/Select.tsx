import { Children, forwardRef, isValidElement, useCallback, useEffect, useRef, useState } from 'react'
import type { ComponentPropsWithoutRef, ReactNode } from 'react'
import { Select as Primitive } from 'radix-ui'
import { Check, ChevronDown, ChevronUp } from './icons'
import './select.css'

// Adapted from ReUI's Select registry: https://v1.reui.io/r/select.json
// Radix renders the visible control; one native select owns form submission and validation.
type Props = Omit<ComponentPropsWithoutRef<'select'>, 'multiple' | 'size'>
type Choice = { value: string; label: ReactNode; text: string; disabled: boolean }
type Group = { label: string; disabled: boolean; options: Choice[] }
function optionText(label: ReactNode): string {
  return Children.toArray(label).map(item => typeof item === 'string' || typeof item === 'number' ? String(item) : '').join('')
}
function readOptions(children: ReactNode, groupDisabled = false): (Choice | Group)[] {
  const result: (Choice | Group)[] = []
  Children.forEach(children, child => {
    if (!isValidElement(child)) return
    const props = child.props as { children?: ReactNode; value?: string | number; disabled?: boolean; label?: string }
    if (child.type === 'option') {
      const label = props.children
      const text = optionText(label)
      result.push({ value: String(props.value ?? text), label, text, disabled: groupDisabled || !!props.disabled })
    } else if (child.type === 'optgroup') {
      const disabled = groupDisabled || !!props.disabled
      result.push({ label: String(props.label ?? ''), disabled, options: readOptions(props.children, disabled).filter((item): item is Choice => 'value' in item) })
    } else if (props.children) result.push(...readOptions(props.children, groupDisabled))
  })
  return result
}
const encode = (value: string) => `option:${value}`
const decode = (value: string) => value.slice('option:'.length)

export const Select = forwardRef<HTMLSelectElement, Props>(function Select({ children, value, defaultValue, onChange, disabled, name, required, form, id, className, style, onInvalid, ...rest }, forwardedRef) {
  const nativeRef = useRef<HTMLSelectElement | null>(null)
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null)
  const options = readOptions(children)
  const choices = options.flatMap(item => 'options' in item ? item.options : [item])
  const [uncontrolled, setUncontrolled] = useState(() => String(defaultValue ?? choices.find(item => !item.disabled)?.value ?? ''))
  const selected = value === undefined ? uncontrolled : String(value)
  const setNativeRef = useCallback((node: HTMLSelectElement | null) => {
    nativeRef.current = node
    if (typeof forwardedRef === 'function') forwardedRef(node)
    else if (forwardedRef) forwardedRef.current = node
  }, [forwardedRef])
  useEffect(() => {
    if (value === undefined && nativeRef.current && nativeRef.current.value !== uncontrolled) setUncontrolled(nativeRef.current.value)
  }, [children, value, uncontrolled])
  useEffect(() => {
    const element = nativeRef.current
    const owner = element?.form
    if (!element || !owner || value !== undefined) return
    const reset = () => { queueMicrotask(() => setUncontrolled(element.value)) }
    owner.addEventListener('reset', reset)
    return () => owner.removeEventListener('reset', reset)
  }, [value, form])
  const portal = trigger?.closest('dialog') ?? undefined
  function item(choice: Choice) {
    return <Primitive.Item data-slot="select-item" className="reui-select-item" key={choice.value} value={encode(choice.value)} disabled={choice.disabled} textValue={choice.text}>
      <Primitive.ItemText>{choice.label}</Primitive.ItemText><Primitive.ItemIndicator><Check size={15} /></Primitive.ItemIndicator>
    </Primitive.Item>
  }
  return <>
    <Primitive.Root value={encode(selected)} disabled={disabled} onValueChange={next => {
      const element = nativeRef.current
      if (!element) return
      const nextValue = decode(next)
      if (value === undefined) setUncontrolled(nextValue)
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set
      setter?.call(element, nextValue)
      element.dispatchEvent(new Event('change', { bubbles: true }))
    }}>
      <Primitive.Trigger id={id} ref={setTrigger} data-slot="select-trigger" className={['reui-select-trigger', className].filter(Boolean).join(' ')} style={style}
        aria-label={rest['aria-label']} aria-labelledby={rest['aria-labelledby']} aria-describedby={rest['aria-describedby']}
        aria-invalid={rest['aria-invalid']} aria-required={required || undefined} tabIndex={rest.tabIndex}
        data-initial-focus={rest['data-initial-focus' as keyof typeof rest] as string | undefined}
        data-filter-focus={rest['data-filter-focus' as keyof typeof rest] as string | undefined}>
        <Primitive.Value /><Primitive.Icon asChild><ChevronDown className="reui-select-arrow" size={14} /></Primitive.Icon>
      </Primitive.Trigger>
      <Primitive.Portal container={portal}><Primitive.Content position="popper" sideOffset={5} collisionPadding={8} align="start" data-slot="select-content" className="reui-select-content" onPointerDownOutside={() => { requestAnimationFrame(() => trigger?.blur()) }}>
        <Primitive.ScrollUpButton className="reui-select-scroll"><ChevronUp size={14} /></Primitive.ScrollUpButton><Primitive.Viewport className="reui-select-viewport">
          {options.map((entry, index) => 'options' in entry ? <Primitive.Group key={`${entry.label}-${index}`}><Primitive.Label className="reui-select-label">{entry.label}</Primitive.Label>{entry.options.map(item)}</Primitive.Group> : item(entry))}
        </Primitive.Viewport><Primitive.ScrollDownButton className="reui-select-scroll"><ChevronDown size={14} /></Primitive.ScrollDownButton>
      </Primitive.Content></Primitive.Portal>
    </Primitive.Root>
    <select {...rest} ref={setNativeRef} name={name} form={form} required={required} disabled={disabled} tabIndex={-1} aria-hidden="true" data-slot="select-form-value"
      value={value} defaultValue={defaultValue} onChange={event => { if (value === undefined) setUncontrolled(event.currentTarget.value); onChange?.(event) }}
      onInvalid={event => { onInvalid?.(event); trigger?.focus() }}
      className="reui-select-form-value">{options.map((entry, index) => 'options' in entry
        ? <optgroup key={`${entry.label}-${index}`} label={entry.label} disabled={entry.disabled}>{entry.options.map(choice => <option key={choice.value} value={choice.value} disabled={choice.disabled}>{choice.text}</option>)}</optgroup>
        : <option key={entry.value} value={entry.value} disabled={entry.disabled}>{entry.text}</option>)}</select>
  </>
})

export interface SelectFieldOption {
  value: string
  label: string
  description?: string
  leading?: ReactNode
  disabled?: boolean
}

export function SelectField({
  value,
  onValueChange,
  options,
  placeholder,
  disabled,
  className,
  'aria-label': ariaLabel,
}: {
  value: string
  onValueChange: (value: string) => void
  options: readonly SelectFieldOption[]
  placeholder?: string
  disabled?: boolean
  className?: string
  'aria-label'?: string
}) {
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null)
  const portal = trigger?.closest('dialog') ?? undefined
  const selected = options.find(option => option.value === value)
  const hasRichOption = options.some(option => Boolean(option.description))

  return (
    <Primitive.Root value={encode(value)} disabled={disabled} onValueChange={next => onValueChange(decode(next))}>
      <Primitive.Trigger
        ref={setTrigger}
        data-slot="select-trigger"
        className={['reui-select-trigger', className].filter(Boolean).join(' ')}
        aria-label={ariaLabel}
      >
        <span className="reui-select-trigger-value">
          {selected?.leading}
          <span>{selected?.label ?? placeholder ?? ''}</span>
        </span>
        <Primitive.Icon asChild><ChevronDown className="reui-select-arrow" size={14} /></Primitive.Icon>
      </Primitive.Trigger>
      <Primitive.Portal container={portal}>
        <Primitive.Content position="popper" sideOffset={5} collisionPadding={8} align="start" data-slot="select-content" className="reui-select-content" onPointerDownOutside={() => { requestAnimationFrame(() => trigger?.blur()) }}>
          <Primitive.ScrollUpButton className="reui-select-scroll"><ChevronUp size={14} /></Primitive.ScrollUpButton>
          <Primitive.Viewport className="reui-select-viewport">
            {options.map(option => (
              <Primitive.Item
                key={option.value}
                value={encode(option.value)}
                disabled={option.disabled}
                textValue={option.label}
                data-slot="select-item"
                className={['reui-select-item', (hasRichOption || option.description) && 'reui-select-item-rich'].filter(Boolean).join(' ')}
              >
                <span className="reui-select-item-main">
                  {option.leading && <span className="reui-select-item-leading" aria-hidden="true">{option.leading}</span>}
                  <span className="reui-select-item-copy">
                    <Primitive.ItemText>{option.label}</Primitive.ItemText>
                    {option.description && <small>{option.description}</small>}
                  </span>
                </span>
                <Primitive.ItemIndicator data-slot="select-indicator"><Check size={15} /></Primitive.ItemIndicator>
              </Primitive.Item>
            ))}
          </Primitive.Viewport>
          <Primitive.ScrollDownButton className="reui-select-scroll"><ChevronDown size={14} /></Primitive.ScrollDownButton>
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  )
}

export default Select
