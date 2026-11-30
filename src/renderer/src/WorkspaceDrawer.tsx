import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Maximize2, Minimize2, X } from './ui-kit/icons'
import { Button } from './ui-kit/Button'
import { useUiLanguage } from './ui-language'
import './built-in-assistant.css'

export interface WorkspaceDrawerControls {
  close: () => void
  expanded: boolean
  toggleExpanded: () => void
}

export function WorkspaceDrawer({
  title,
  onClose,
  disabled = false,
  expandable = true,
  frameless = false,
  panelClassName,
  children,
}: {
  title: string
  onClose: () => void
  disabled?: boolean
  expandable?: boolean
  frameless?: boolean
  panelClassName?: string
  children: ReactNode | ((controls: WorkspaceDrawerControls) => ReactNode)
}) {
  const { t } = useUiLanguage()
  const [expanded, setExpanded] = useState(false)
  const [closing, setClosing] = useState(false)
  const panelRef = useRef<HTMLElement>(null)
  const closeTimerRef = useRef<number | null>(null)
  const expandLabel = expanded ? t('恢复默认宽度', 'Restore default width') : t('扩大面板', 'Expand panel')

  const requestClose = useCallback(() => {
    if (disabled || closing) return
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      onClose()
      return
    }
    setClosing(true)
    closeTimerRef.current = window.setTimeout(() => onClose(), 230)
  }, [disabled, closing, onClose])

  const toggleExpanded = useCallback(() => setExpanded(value => !value), [])

  useLayoutEffect(() => {
    const launcher = document.activeElement
    const panel = panelRef.current
    panel?.focus({ preventScroll: true })
    return () => {
      if (launcher instanceof HTMLElement && launcher.isConnected &&
          (panel?.contains(document.activeElement) || document.activeElement === document.body)) {
        launcher.focus({ preventScroll: true })
      }
    }
  }, [])

  useEffect(() => () => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current)
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      if (document.querySelector('dialog:modal')) return
      if ((event.target as HTMLElement | null)?.closest('[role="menu"], [role="listbox"], [data-slot="popover-content"]')) return
      event.preventDefault()
      requestClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [requestClose])

  const content = typeof children === 'function'
    ? children({ close: requestClose, expanded, toggleExpanded })
    : children

  return (
    <div className="assistant-drawer-layer" data-closing={closing ? 'true' : undefined}>
      <div className="assistant-drawer-scrim" aria-hidden="true" onClick={requestClose} />
      <aside
        ref={panelRef}
        tabIndex={-1}
        aria-label={title}
        className={`assistant-profile-panel${panelClassName ? ` ${panelClassName}` : ''}${expanded ? ' assistant-profile-expanded' : ''}`}
        data-frameless={frameless ? 'true' : undefined}
        data-closing={closing ? 'true' : undefined}
        onAnimationEnd={event => {
          if (closing && event.target === event.currentTarget) {
            if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current)
            onClose()
          }
        }}
      >
        {frameless ? content : <>
          <div className="modal-heading">
            <h2>{title}</h2>
            <div className="modal-heading-actions">
              {expandable && (
                <Button type="button" className="icon-button" aria-label={expandLabel} title={expandLabel} onClick={toggleExpanded}>
                  {expanded ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
                </Button>
              )}
              <Button type="button" className="icon-button" aria-label={t('关闭', 'Close')} onClick={requestClose}><X size={18} /></Button>
            </div>
          </div>
          <div className="assistant-profile-scroll">
            {content}
          </div>
        </>}
      </aside>
    </div>
  )
}
