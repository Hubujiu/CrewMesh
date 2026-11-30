import { createContext, forwardRef, useCallback, useContext, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { Popover as Primitive } from 'radix-ui'

// Adapted from ReUI's Popover registry: https://v1.reui.io/r/popover.json
// Portals use the containing native dialog so focus remains inside its top layer.
const TriggerContext = createContext<(node: HTMLElement | null) => void>(() => {})
const ContainerContext = createContext<HTMLElement | undefined>(undefined)
export function Popover({ children, ...props }: ComponentProps<typeof Primitive.Root>) {
  const [trigger, setTrigger] = useState<HTMLElement | null>(null)
  return <TriggerContext.Provider value={setTrigger}><ContainerContext.Provider value={trigger?.closest('dialog') ?? undefined}>
    <Primitive.Root {...props}>{children}</Primitive.Root>
  </ContainerContext.Provider></TriggerContext.Provider>
}
export const PopoverTrigger = forwardRef<HTMLButtonElement, ComponentProps<typeof Primitive.Trigger>>(function PopoverTrigger(props, ref) {
  const setTrigger = useContext(TriggerContext)
  const assign = useCallback((node: HTMLButtonElement | null) => {
    setTrigger(node)
    if (typeof ref === 'function') ref(node)
    else if (ref) ref.current = node
  }, [ref, setTrigger])
  return <Primitive.Trigger data-slot="popover-trigger" {...props} ref={assign} />
})
export const PopoverContent = forwardRef<HTMLDivElement, ComponentProps<typeof Primitive.Content> & { children?: ReactNode; portalContainer?: HTMLElement }>(function PopoverContent({ style, align = 'center', sideOffset = 6, portalContainer, ...props }, ref) {
  const container = useContext(ContainerContext)
  return <Primitive.Portal container={portalContainer ?? container}><Primitive.Content ref={ref} data-slot="popover-content" align={align} sideOffset={sideOffset}
    style={{ zIndex: 10000, background: 'color-mix(in srgb, var(--surface) 96%, transparent)', backdropFilter: 'blur(14px)', color: 'var(--ink)', border: '1px solid color-mix(in srgb, var(--line-strong, var(--line)) 82%, transparent)', borderRadius: 'var(--radius-panel, 13px)', boxShadow: 'var(--shadow-popover, 0 16px 40px -8px rgba(15, 23, 42, 0.14))', outline: 'none', ...style }} {...props} /></Primitive.Portal>
})
export const PopoverAnchor = Primitive.Anchor
