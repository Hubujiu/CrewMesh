import type { ComponentProps } from 'react'
import { ChevronDown } from './icons'
import { Accordion as Primitive } from 'radix-ui'
import './accordion.css'

// Adapted from the ReUI v1 outlined accordion: https://v1.reui.io/r/accordion.json
export function Accordion({ className, ...props }: ComponentProps<typeof Primitive.Root>) {
  return <Primitive.Root data-slot="accordion" className={['reui-accordion', className].filter(Boolean).join(' ')} {...props} />
}

export function AccordionItem({ className, ...props }: ComponentProps<typeof Primitive.Item>) {
  return <Primitive.Item data-slot="accordion-item" className={['reui-accordion-item', className].filter(Boolean).join(' ')} {...props} />
}

export function AccordionTrigger({ children, className, ...props }: ComponentProps<typeof Primitive.Trigger>) {
  return <Primitive.Header className="reui-accordion-heading"><Primitive.Trigger data-slot="accordion-trigger" className={['reui-accordion-trigger', className].filter(Boolean).join(' ')} {...props}>
    {children}<ChevronDown aria-hidden="true" size={15} className="reui-accordion-caret" />
  </Primitive.Trigger></Primitive.Header>
}

export const AccordionContent = Primitive.Content
