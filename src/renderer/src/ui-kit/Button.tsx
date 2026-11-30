// ReUI v1 Button, adapted to the desktop theme and stylesheet.
// Source: https://v1.reui.io/r/button.json (MIT, Keenthemes Inc).
import type { ComponentProps, SVGProps } from 'react'
import { cva } from 'class-variance-authority'
import type { VariantProps } from 'class-variance-authority'
import { ChevronDown } from './icons'
import type { SolarIcon } from './icons'
import { Slot as SlotPrimitive } from 'radix-ui'
import './button.css'

const buttonVariants = cva('reui-button', {
  variants: {
    variant: {
      primary: 'reui-button-primary', mono: 'reui-button-mono', destructive: 'reui-button-destructive',
      secondary: 'reui-button-secondary', outline: 'reui-button-outline', dashed: 'reui-button-dashed',
      ghost: 'reui-button-ghost', dim: 'reui-button-dim', foreground: '', inverse: '',
    },
    size: { xs: 'reui-button-xs', sm: 'reui-button-sm', md: 'reui-button-md', lg: 'reui-button-lg', icon: 'reui-button-icon', content: 'reui-button-content' },
    radius: { md: '', full: 'reui-button-pill' },
    mode: { default: '', icon: 'reui-button-icon', link: 'reui-button-link', input: 'reui-button-input' },
    appearance: { default: '', ghost: 'reui-button-transparent' },
    autoHeight: { true: 'reui-button-auto', false: '' },
    placeholder: { true: 'reui-button-placeholder', false: '' },
  },
  defaultVariants: { variant: 'primary', size: 'md', radius: 'md', mode: 'default', appearance: 'default' },
})

function Button({ className, selected, variant, size, radius, mode, appearance, autoHeight, placeholder, asChild = false, ...props }:
  ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { selected?: boolean; asChild?: boolean }) {
  const Comp = asChild ? SlotPrimitive.Slot : 'button'
  const previous = className?.split(/\s+/) ?? []
  // Existing page-specific classes remain valid while they move to explicit variants.
  const inheritedVariant = previous.includes('team-primary') ? 'primary' : previous.includes('secondary-button') ? 'outline' : className ? 'ghost' : 'outline'
  const inheritedMode = previous.includes('icon-button') ? 'icon' : previous.includes('project-text-button') ? 'link' : 'default'
  const inheritedSize = inheritedMode === 'icon' ? 'xs' : previous.includes('team-primary') || previous.includes('secondary-button') || !className ? 'sm' : 'content'
  return <Comp data-slot="button" data-state={selected ? 'open' : undefined}
    className={buttonVariants({ variant: variant ?? inheritedVariant, size: size ?? inheritedSize, radius, mode: mode ?? inheritedMode, appearance, placeholder, autoHeight, className })}
    {...props} />
}

function ButtonArrow({ icon: Icon = ChevronDown, size = 14, className, ...props }: SVGProps<SVGSVGElement> & { icon?: SolarIcon; size?: number }) {
  return <Icon data-slot="button-arrow" size={size} className={className} {...props} />
}

export { Button, ButtonArrow, buttonVariants }
