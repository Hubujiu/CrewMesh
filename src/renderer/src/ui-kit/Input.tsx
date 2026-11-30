import { cva } from 'class-variance-authority'
import type { ComponentProps } from 'react'
import type { VariantProps } from 'class-variance-authority'
import './input.css'

// Adapted from the ReUI v1 input registry: https://v1.reui.io/r/input.json
const inputVariants = cva('reui-input', {
  variants: { variant: { sm: 'reui-input-sm', md: 'reui-input-md', lg: 'reui-input-lg' } },
  defaultVariants: { variant: 'md' },
})

export function Input({ className, type, variant, ...props }: ComponentProps<'input'> & VariantProps<typeof inputVariants>) {
  return <input data-slot="input" type={type} className={inputVariants({ variant, className })} {...props} />
}
