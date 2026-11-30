// Adapted from ReUI v1 Collapsible: https://v1.reui.io/docs/collapsible
import type { ComponentProps } from 'react'
import { Collapsible as Primitive } from 'radix-ui'
import { Button } from './Button'
import './collapsible.css'

export function Collapsible(props: ComponentProps<typeof Primitive.Root>) { return <Primitive.Root {...props} /> }
export function CollapsibleTrigger({ children, ...props }: Omit<ComponentProps<typeof Primitive.Trigger>, 'asChild'>) {
  return <Primitive.Trigger {...props} asChild><Button type="button" data-slot="collapsible-trigger" variant="ghost" className="reui-collapsible-trigger">{children}</Button></Primitive.Trigger>
}
export const CollapsibleContent = Primitive.Content
