import { useCallback, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Dialog as Primitive } from 'radix-ui'
import { FeedbackProvider } from '../Feedback'
import { animateDialogExit, animateDialogOpen, animateDialogResize, observeDialogContentSize } from '../popup-motion'

// Adapted from ReUI Dialog's Radix Root / Portal / Content / Title / Close composition:
// https://reui.io/components/dialog
// Native showModal owns the top layer and focus containment. Radix is non-modal
// so it does not install a second inert boundary or trapped focus scope.
const closeDialog = new WeakMap<HTMLDialogElement, () => void>()
export function Dialog({ title, onClose, children, className, sharedId }: {
  title: string; onClose: () => void; children: ReactNode; className: string; sharedId?: string
}) {
  const previous = useRef<HTMLDialogElement | null>(null)
  const stopObservingSize = useRef<() => void>(undefined)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const sharedIdRef = useRef(sharedId)
  sharedIdRef.current = sharedId
  const lastClassNameRef = useRef(className)
  const pendingResizeRect = useRef<DOMRect | null>(null)

  if (previous.current?.open && className !== lastClassNameRef.current) {
    pendingResizeRect.current = previous.current.getBoundingClientRect()
    lastClassNameRef.current = className
  }

  useLayoutEffect(() => {
    const prevRect = pendingResizeRect.current
    pendingResizeRect.current = null
    if (prevRect && previous.current?.open) {
      animateDialogResize(previous.current, prevRect)
    }
  }, [className])

  const attach = useCallback((node: HTMLDialogElement | null) => {
    if (!node && previous.current) {
      const closing = previous.current
      closeDialog.delete(closing)
      if (closing.open) {
        animateDialogExit(closing)
        closing.close()
      }
      stopObservingSize.current?.()
      stopObservingSize.current = undefined
    }
    previous.current = node
    if (node && !node.open) {
      closeDialog.set(node, () => onCloseRef.current())
      node.showModal()
      const content = node.querySelector<HTMLElement>(':scope > [data-dialog-size-content]')
      if (content) stopObservingSize.current = observeDialogContentSize(node, content)
      animateDialogOpen(node, sharedIdRef.current)
      node.querySelector<HTMLElement>('[data-initial-focus]')?.focus()
    }
  }, [])
  return <Primitive.Root open modal={false} onOpenChange={open => { if (!open) onClose() }}>
    <Primitive.Portal><Primitive.Content asChild onOpenAutoFocus={event => event.preventDefault()} onCloseAutoFocus={event => event.preventDefault()}
      onPointerDownOutside={event => event.preventDefault()} onFocusOutside={event => event.preventDefault()}
      onEscapeKeyDown={event => {
        const dialogs = document.querySelectorAll('dialog:modal')
        event.preventDefault()
        if (event.isComposing) return
        const top = dialogs.item(dialogs.length - 1) as HTMLDialogElement | null
        const close = top && closeDialog.get(top)
        if (close) { event.stopPropagation(); window.setTimeout(close, 0) }
      }}>
      <dialog ref={attach} className={className} aria-label={title} onKeyDown={event => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing ||
          !event.currentTarget.contains(event.target as Node) || document.querySelectorAll('dialog:modal').length < 2 ||
          (event.target as HTMLElement).closest('[role="menu"], [role="listbox"], [data-slot="popover-content"]')) return
        event.preventDefault(); event.stopPropagation(); onClose()
      }} onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose() }}>
        <FeedbackProvider>{children}</FeedbackProvider>
      </dialog>
    </Primitive.Content></Primitive.Portal>
  </Primitive.Root>
}

export const DialogTitle = Primitive.Title
export const DialogClose = Primitive.Close
