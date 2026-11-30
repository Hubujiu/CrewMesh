import { cva } from 'class-variance-authority'
import type { VariantProps } from 'class-variance-authority'
import { Check, Minus } from './icons'
import { Checkbox as Primitive } from 'radix-ui'
import type { ComponentProps } from 'react'
import './checkbox.css'

// Adapted from the ReUI v1 checkbox registry: https://v1.reui.io/r/checkbox.json
const checkboxVariants = cva('reui-checkbox', {
  variants: { size: { sm: 'reui-checkbox-sm', md: 'reui-checkbox-md', lg: 'reui-checkbox-lg' } },
  defaultVariants: { size: 'md' },
})

export function Checkbox({ className, size, ...props }: ComponentProps<typeof Primitive.Root> & VariantProps<typeof checkboxVariants>) {
  return <Primitive.Root data-slot="checkbox" className={checkboxVariants({ size, className })} {...props}>
    <Primitive.Indicator className="reui-checkbox-indicator"><Check aria-hidden="true" /><Minus aria-hidden="true" /></Primitive.Indicator>
  </Primitive.Root>
}
