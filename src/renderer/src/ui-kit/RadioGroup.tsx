import type { ComponentProps } from 'react'
import { Circle } from './icons'
import { RadioGroup as Primitive } from 'radix-ui'
import './radio-group.css'

// Adapted from the ReUI v1 radio group registry: https://v1.reui.io/r/radio-group.json
export function RadioGroup({ className, ...props }: ComponentProps<typeof Primitive.Root>) {
  return <Primitive.Root data-slot="radio-group" className={['reui-radio-group', className].filter(Boolean).join(' ')} {...props} />
}

export function RadioGroupItem({ className, ...props }: ComponentProps<typeof Primitive.Item>) {
  return <Primitive.Item data-slot="radio-group-item" className={['reui-radio-item', className].filter(Boolean).join(' ')} {...props}>
    <Primitive.Indicator className="reui-radio-indicator"><Circle aria-hidden="true" size={8} fill="currentColor" /></Primitive.Indicator>
  </Primitive.Item>
}
