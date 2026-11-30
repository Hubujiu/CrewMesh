// Adapted from the ReUI v1 Textarea registry: https://v1.reui.io/r/textarea.json
import type { ComponentProps } from 'react'
import './textarea.css'

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea data-slot="textarea" className={className ? `reui-textarea ${className}` : 'reui-textarea'} {...props} />
}
