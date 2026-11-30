import type { ComponentProps } from 'react'
import { Button } from './Button'

// Adapted from the Radix Attachment registry used by ReUI:
// https://reui.io/components/attachment
// https://ui.shadcn.com/r/styles/new-york-v4/attachment.json
export function Attachment(props: ComponentProps<'div'>) { return <div data-slot="attachment" data-state="done" {...props} /> }
export function AttachmentMedia(props: ComponentProps<'div'>) { return <div data-slot="attachment-media" {...props} /> }
export function AttachmentContent(props: ComponentProps<'div'>) { return <div data-slot="attachment-content" {...props} /> }
export function AttachmentTitle(props: ComponentProps<'span'>) { return <span data-slot="attachment-title" {...props} /> }
export function AttachmentDescription(props: ComponentProps<'span'>) { return <span data-slot="attachment-description" {...props} /> }
export function AttachmentActions(props: ComponentProps<'div'>) { return <div data-slot="attachment-actions" {...props} /> }
export function AttachmentAction(props: ComponentProps<typeof Button>) { return <Button data-slot="attachment-action" type="button" variant="ghost" {...props} /> }
