import type { ComponentProps } from 'react'
import { Progress as Primitive } from 'radix-ui'
import './progress.css'

// ReUI's small Radix Progress example adapted to the desktop theme.
// https://reui.io/components/progress/c-progress-2.md
export function Progress({ value = 0, max = 100, className, ...props }: Omit<ComponentProps<typeof Primitive.Root>, 'children'>) {
  const percentage = value === null ? 0 : Math.max(0, Math.min(100, value / max * 100))
  return <Primitive.Root data-slot="progress" className={['reui-progress', className].filter(Boolean).join(' ')} value={value} max={max} {...props}>
    <Primitive.Indicator data-slot="progress-indicator" className="reui-progress-fill" style={{ transform: `translateX(${percentage - 100}%)` }} />
  </Primitive.Root>
}
