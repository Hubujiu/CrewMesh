import { cva } from 'class-variance-authority'
import type { VariantProps } from 'class-variance-authority'
import type { ComponentProps } from 'react'
import './badge.css'

// ReUI v1 Badge outline and light appearances, adapted to the desktop theme.
// https://v1.reui.io/r/badge.json
const badgeVariants = cva('reui-badge', {
  variants: {
    variant: { secondary: 'reui-badge-secondary', warning: 'reui-badge-warning' },
    appearance: { light: 'reui-badge-light', outline: 'reui-badge-outline' },
    shape: { default: '', circle: 'reui-badge-circle' },
  },
  defaultVariants: { variant: 'secondary', appearance: 'light', shape: 'default' },
})

export function Badge({ className, variant, appearance, shape, ...props }: ComponentProps<'span'> & VariantProps<typeof badgeVariants>) {
  return <span data-slot="badge" className={badgeVariants({ className, variant, appearance, shape })} {...props} />
}
