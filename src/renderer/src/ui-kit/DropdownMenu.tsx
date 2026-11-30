import { createContext, useCallback, useContext, useState } from 'react'
import type { ComponentProps } from 'react'
import { Check, ChevronRight } from './icons'
import { DropdownMenu as Primitive } from 'radix-ui'
import './dropdown-menu.css'

// Adapted from ReUI v1's Dropdown Menu registry: https://v1.reui.io/r/dropdown-menu.json
const SetTrigger = createContext<(element: HTMLButtonElement | null) => void>(() => {})
const MenuContainer = createContext<HTMLElement | undefined>(undefined)

export function DropdownMenu(props: ComponentProps<typeof Primitive.Root>) {
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null)
  return <SetTrigger.Provider value={setTrigger}><MenuContainer.Provider value={trigger?.closest('dialog') ?? undefined}>
    <Primitive.Root {...props} />
  </MenuContainer.Provider></SetTrigger.Provider>
}

export function DropdownMenuTrigger({ ref, ...props }: ComponentProps<typeof Primitive.Trigger>) {
  const setTrigger = useContext(SetTrigger)
  const assignRef = useCallback((element: HTMLButtonElement | null) => {
    setTrigger(element)
    if (typeof ref === 'function') return ref(element)
    if (ref) ref.current = element
  }, [setTrigger, ref])
  return <Primitive.Trigger data-slot="dropdown-menu-trigger" {...props} ref={assignRef} />
}

export const DropdownMenuGroup = Primitive.Group
export const DropdownMenuSub = Primitive.Sub
export const DropdownMenuRadioGroup = Primitive.RadioGroup

export function DropdownMenuContent({ className, sideOffset = 5, collisionPadding = 8, matchTriggerWidth = false, ...props }: ComponentProps<typeof Primitive.Content> & { matchTriggerWidth?: boolean }) {
  const container = useContext(MenuContainer)
  return <Primitive.Portal container={container}><Primitive.Content data-slot="dropdown-menu-content" data-match-trigger-width={matchTriggerWidth ? 'true' : undefined} sideOffset={sideOffset} collisionPadding={collisionPadding}
    className={['reui-dropdown-menu', className].filter(Boolean).join(' ')} {...props} /></Primitive.Portal>
}

export function DropdownMenuItem({ className, ...props }: ComponentProps<typeof Primitive.Item>) {
  return <Primitive.Item data-slot="dropdown-menu-item" className={['reui-dropdown-menu-item', className].filter(Boolean).join(' ')} {...props} />
}

export function DropdownMenuSubTrigger({ children, ...props }: ComponentProps<typeof Primitive.SubTrigger>) {
  return <Primitive.SubTrigger data-slot="dropdown-menu-sub-trigger" className="reui-dropdown-menu-item" {...props}>
    {children}<ChevronRight className="reui-dropdown-menu-indicator" size={14} aria-hidden="true" />
  </Primitive.SubTrigger>
}

export function DropdownMenuSubContent(props: ComponentProps<typeof Primitive.SubContent>) {
  const container = useContext(MenuContainer)
  return <Primitive.Portal container={container}><Primitive.SubContent data-slot="dropdown-menu-sub-content" className="reui-dropdown-menu"
    sideOffset={4} collisionPadding={8} {...props} /></Primitive.Portal>
}

export function DropdownMenuLabel({ className, ...props }: ComponentProps<typeof Primitive.Label>) {
  return <Primitive.Label data-slot="dropdown-menu-label" className={['reui-dropdown-menu-label', className].filter(Boolean).join(' ')} {...props} />
}

export function DropdownMenuRadioItem({ children, indicator = 'check', ...props }: ComponentProps<typeof Primitive.RadioItem> & { indicator?: 'check' | 'dot' }) {
  return <Primitive.RadioItem data-slot="dropdown-menu-radio-item" className="reui-dropdown-menu-item" {...props}>
    {indicator === 'dot' && <span className="reui-dropdown-menu-radio-dot" aria-hidden="true" />}
    {children}
    {indicator === 'check' && <Primitive.ItemIndicator className="reui-dropdown-menu-indicator"><Check size={14} aria-hidden="true" /></Primitive.ItemIndicator>}
  </Primitive.RadioItem>
}

export function DropdownMenuSeparator() {
  return <Primitive.Separator data-slot="dropdown-menu-separator" className="reui-dropdown-menu-separator" />
}
