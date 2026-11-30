import { Command as Primitive } from 'cmdk'
import type { ComponentProps } from 'react'
import './input.css'

// ReUI Command uses cmdk composition: https://reui.io/components/command
// The repository supplies its own CSS tokens rather than the registry's Tailwind utilities.
export const Command = Primitive
export function CommandInput({ className, ...props }: ComponentProps<typeof Primitive.Input>) {
  return <Primitive.Input className={className ? `reui-input ${className}` : 'reui-input'} {...props} />
}
export const CommandList = Primitive.List
export const CommandGroup = Primitive.Group
export const CommandItem = Primitive.Item
