import type { ComponentProps } from 'react'
import { Switch as Primitive } from 'radix-ui'
import './switch.css'

// Adapted from the ReUI v1 pill Switch: https://v1.reui.io/r/switch.json
export function Switch({ className, size = 'md', ...props }: ComponentProps<typeof Primitive.Root> & { size?: 'sm' | 'md' }) {
  return <Primitive.Root data-slot="switch" className={['reui-switch', `reui-switch-${size}`, className].filter(Boolean).join(' ')} {...props}>
    <Primitive.Thumb data-slot="switch-thumb" className="reui-switch-thumb" />
  </Primitive.Root>
}
