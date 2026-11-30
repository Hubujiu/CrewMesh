import { useUiLanguage } from './ui-language'
import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronDown, Plus, X } from './ui-kit/icons'
import { Button } from './ui-kit/Button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import './task-draft-properties.css'

export type TaskDraftProperty = { id: string; label: string; control: ReactNode; kind?: 'date' | 'field' | 'estimate'; summary?: ReactNode }

export function TaskDraftProperties({ properties, initialVisible = [], disabled = false }: {
  properties: TaskDraftProperty[]; initialVisible?: string[]; disabled?: boolean
}) {
  const { t } = useUiLanguage()
  const [visible, setVisible] = useState<string[]>(initialVisible)
  const cards = useRef(new Map<string, HTMLElement>())
  const trigger = useRef<HTMLButtonElement>(null)
  const focusAfterMenu = useRef<string>(undefined)

  function focusProperty(id: string) {
    const control = cards.current.get(id)?.querySelector('.task-draft-property-control')
    if (!control) return false
    const selectors = ['input:not([type="hidden"]), textarea, [contenteditable="true"]', 'button[role="combobox"], button[role="checkbox"]']
    for (const selector of selectors) {
      const target = Array.from(control.querySelectorAll<HTMLElement>(selector)).find(element =>
        element.tabIndex >= 0 && element.getClientRects().length > 0 && !element.matches(':disabled, [aria-disabled="true"]'))
      if (target) {
        target.focus()
        if (document.activeElement === target) return true
      }
    }
    return false
  }

  return <div className="task-draft-properties" onInvalidCapture={event => {
    const target = event.target
    const id = target instanceof HTMLElement ? target.closest<HTMLElement>('[data-draft-property]')?.dataset.draftProperty : undefined
    if (id && !visible.includes(id)) {
      setVisible(current => [...current, id])
      requestAnimationFrame(() => focusProperty(id))
    }
  }}>
    <DropdownMenu modal={false}><DropdownMenuTrigger asChild>
      <Button ref={trigger} type="button" variant="outline" size="sm" aria-label={t('更多属性', 'More properties')} disabled={disabled}><ChevronDown size={14} />{t('更多属性', 'More properties')}</Button>
    </DropdownMenuTrigger><DropdownMenuContent align="start" aria-label={t('添加任务属性', 'Add task property')} onCloseAutoFocus={event => {
      const id = focusAfterMenu.current
      focusAfterMenu.current = undefined
      if (id && focusProperty(id)) event.preventDefault()
    }}>
      {properties.length ? properties.map(property => <DropdownMenuItem key={property.id} disabled={disabled} textValue={property.label}
        onSelect={() => {
          focusAfterMenu.current = property.id
          setVisible(current => current.includes(property.id) ? current : [...current, property.id])
        }}>
        <Plus size={14} />{property.label}{visible.includes(property.id) && <span className="task-draft-property-added">{t('已显示', 'Shown')}</span>}
      </DropdownMenuItem>) : <DropdownMenuLabel>{t('没有可添加的属性。', 'No properties to add.')}</DropdownMenuLabel>}
    </DropdownMenuContent></DropdownMenu>
    <div className="task-draft-properties-list" role="group" aria-label={t('已显示的任务属性', 'Shown task properties')}>
      {properties.map(property => <section key={property.id} ref={node => { if (node) cards.current.set(property.id, node); else cards.current.delete(property.id) }}
        data-draft-property={property.id} className="task-draft-property-card" hidden={!visible.includes(property.id)} aria-label={property.label}>
        <div className="task-draft-property-heading"><strong>{property.label}</strong>{property.summary && <span>{property.summary}</span>}
          <Button type="button" variant="ghost" size="sm" mode="icon" aria-label={t(`收起 ${property.label}`, `Hide ${property.label}`)} disabled={disabled} onClick={() => {
            trigger.current?.focus()
            setVisible(current => current.filter(id => id !== property.id))
          }}><X size={14} /></Button></div>
        <div className="task-draft-property-control">{property.control}</div>
      </section>)}
    </div>
  </div>
}
