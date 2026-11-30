import { useUiLanguage } from './ui-language'
import { Button } from './ui-kit/Button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import './desktop-menu.css'
import { CrewMeshLogo } from './BrandLogo'
import { OrganizationMark } from './OrganizationMark'
import type { OrganizationMarkBrand } from './OrganizationMark'
import { useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from 'react'
import { ChevronDown, ChevronsLeft, ChevronsRight } from './ui-kit/icons'

const sidebarId = 'conversation-sidebar'
const sidebarStorageKey = 'crewmesh.sidebar'
const minimumSidebar = 164
const maximumSidebar = 420
const minimumWorkspace = 438
const collapseThreshold = 140
const keyboardStep = 16

interface DesktopLayoutProps {
  accountName: string
  accountAvatar?: ReactNode
  organizationName: string
  organizationBrand?: OrganizationMarkBrand
  accountOptions: ReactNode
  organizationOptions: ReactNode
  search: ReactNode
  rail: ReactNode
  railFooter?: ReactNode
  sidebarTitle: string
  sidebarAction?: ReactNode
  sidebar: ReactNode
  children: ReactNode
}

interface DragStart {
  pointerId: number
  x: number
  width: number
}

interface SidebarPreferences {
  collapsed: boolean
  preferredWidth: number | null
}

function readSidebarPreferences(): SidebarPreferences {
  const defaults: SidebarPreferences = { collapsed: false, preferredWidth: null }
  try {
    const stored = localStorage.getItem(sidebarStorageKey)
    if (!stored) return defaults
    const saved: Partial<SidebarPreferences> | null = JSON.parse(stored)
    const width = saved?.preferredWidth
    return {
      collapsed: saved?.collapsed === true,
      preferredWidth: typeof width === 'number' && Number.isFinite(width)
        ? Math.min(maximumSidebar, Math.max(minimumSidebar, width))
        : null,
    }
  } catch {
    return defaults
  }
}

export function DesktopLayout({
  accountName, accountAvatar, organizationName, organizationBrand, accountOptions, organizationOptions, search, rail, railFooter, sidebarTitle, sidebarAction, sidebar, children,
}: DesktopLayoutProps) {
  const { t } = useUiLanguage()
  const card = useRef<HTMLDivElement>(null)
  const [accountOpen, setAccountOpen] = useState(false)
  const [organizationOpen, setOrganizationOpen] = useState(false)
  const accountTrigger = useRef<HTMLButtonElement>(null)
  const organizationTrigger = useRef<HTMLButtonElement>(null)
  function restoreMenuFocus(event: Event, trigger: HTMLButtonElement | null) {
    event.preventDefault()
    requestAnimationFrame(() => {
      if (!document.querySelector('dialog:modal') && (!document.activeElement || document.activeElement === document.body)) trigger?.focus()
    })
  }
  const sidebarToggle = useRef<HTMLButtonElement>(null)
  const moveSidebarFocus = useRef(false)
  const drag = useRef<DragStart | null>(null)
  const [limits, setLimits] = useState({ defaultWidth: 234, maxWidth: maximumSidebar })
  const [sidebarPreferences, setSidebarPreferences] = useState(readSidebarPreferences)
  const { collapsed, preferredWidth } = sidebarPreferences
  const [dragWidth, setDragWidth] = useState<number | null>(null)

  useLayoutEffect(() => {
    const surface = card.current
    if (!surface) return
    function measure() {
      if (!surface) return
      const defaultWidth = Number.parseInt(getComputedStyle(surface).getPropertyValue('--sidebar-default-width'), 10)
      const maxWidth = Math.max(minimumSidebar, Math.min(maximumSidebar, surface.clientWidth - minimumWorkspace))
      setLimits(current => current.defaultWidth === defaultWidth && current.maxWidth === maxWidth
        ? current : { defaultWidth, maxWidth })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(surface)
    return () => observer.disconnect()
  }, [])

  function constrain(width: number) {
    return Math.min(limits.maxWidth, Math.max(minimumSidebar, width))
  }

  const width = dragWidth ?? (collapsed ? 0 : constrain(preferredWidth ?? limits.defaultWidth))
  const visibleWidth = Math.min(width, limits.maxWidth)
  const expanded = visibleWidth > 0
  const initials = Array.from(accountName).slice(0, 2).join('').toLocaleUpperCase()

  useLayoutEffect(() => {
    if (!moveSidebarFocus.current) return
    moveSidebarFocus.current = false
    sidebarToggle.current?.focus({ preventScroll: true })
  }, [expanded])

  function saveSidebarPreferences(next: SidebarPreferences) {
    setSidebarPreferences(next)
    try {
      localStorage.setItem(sidebarStorageKey, JSON.stringify(next))
    } catch {
      // The sidebar remains adjustable when renderer storage is unavailable.
    }
  }

  function setSidebarCollapsed(next: boolean) {
    moveSidebarFocus.current = true
    saveSidebarPreferences({ ...sidebarPreferences, collapsed: next })
  }

  function commitWidth(next: number) {
    if (next > 0) {
      saveSidebarPreferences({ ...sidebarPreferences, preferredWidth: next })
    } else {
      setSidebarCollapsed(true)
    }
  }

  function dragPosition(start: DragStart, x: number) {
    const requested = start.width + x - start.x
    return requested <= collapseThreshold ? 0 : constrain(requested)
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current || !card.current) return
    event.preventDefault()
    const renderedWidth = Number.parseFloat(getComputedStyle(card.current).gridTemplateColumns)
    event.currentTarget.focus({ preventScroll: true })
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { pointerId: event.pointerId, x: event.clientX, width: renderedWidth }
    setDragWidth(renderedWidth)
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current
    if (start?.pointerId !== event.pointerId) return
    if (event.buttons === 0) { cancelDrag(event.pointerId); return }
    const next = dragPosition(start, event.clientX)
    if (next === 0) {
      cancelDrag(event.pointerId)
      commitWidth(0)
    } else {
      setDragWidth(next)
    }
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current
    if (start?.pointerId !== event.pointerId) return
    cancelDrag(event.pointerId)
    if (Math.abs(event.clientX - start.x) > 2) commitWidth(dragPosition(start, event.clientX))
  }

  function cancelDrag(pointerId: number) {
    if (drag.current?.pointerId !== pointerId) return
    drag.current = null
    setDragWidth(null)
  }

  function resizeWithKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (drag.current) {
      if (event.key === 'Escape') {
        const { pointerId } = drag.current
        cancelDrag(pointerId)
        if (event.currentTarget.hasPointerCapture(pointerId)) event.currentTarget.releasePointerCapture(pointerId)
        event.preventDefault()
      }
      return
    }
    switch (event.key) {
      case 'ArrowLeft': commitWidth(visibleWidth <= minimumSidebar ? 0 : constrain(visibleWidth - keyboardStep)); break
      case 'ArrowRight': commitWidth(constrain(visibleWidth + keyboardStep)); break
      case 'Home': commitWidth(0); break
      case 'End': commitWidth(limits.maxWidth); break
      case 'Enter': commitWidth(0); break
      default: return
    }
    event.preventDefault()
  }

  return (
    <div className="app" onPointerMove={moveDrag} onPointerUp={finishDrag} onPointerCancel={event => cancelDrag(event.pointerId)}>
      <header className="titlebar">
        <div className="titlebar-organization">
          <DropdownMenu open={organizationOpen} onOpenChange={setOrganizationOpen} modal={false}>
            <DropdownMenuTrigger asChild><Button ref={organizationTrigger} type="button" className="account-button organization-button" aria-label={t(`切换组织，当前 ${organizationName}`, `Switch organization, current ${organizationName}`)}>
              <OrganizationMark brand={organizationBrand} />
              <span className="account-name" title={organizationName}>{organizationName}</span><ChevronDown size={13} />
            </Button></DropdownMenuTrigger>
            <DropdownMenuContent className="desktop-account-menu desktop-organization-options" aria-label={t('组织菜单', 'Organization menu')} align="start" collisionPadding={8} onCloseAutoFocus={event => restoreMenuFocus(event, organizationTrigger.current)}>
              {organizationOptions}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {search}
        <div className="titlebar-account">
          <DropdownMenu open={accountOpen} onOpenChange={setAccountOpen} modal={false}>
            <DropdownMenuTrigger asChild><Button ref={accountTrigger} type="button" className="account-button account-avatar-button" title={accountName} aria-label={t(`账号菜单，当前 ${accountName}`, `Account menu, current ${accountName}`)}>
              {accountAvatar ?? <span className="account-avatar" aria-hidden="true">{initials}</span>}
            </Button></DropdownMenuTrigger>
            <DropdownMenuContent className="desktop-account-menu desktop-account-options" aria-label={t('账号菜单选项', 'Account menu options')} align="end" collisionPadding={8} onCloseAutoFocus={event => restoreMenuFocus(event, accountTrigger.current)}>
              {accountOptions}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <nav className="rail" aria-label={t('主导航', 'Main navigation')}>
        <CrewMeshLogo size={28} className="rail-brand" label="CrewMesh" />
        {!expanded && <Button ref={sidebarToggle} type="button" className="icon-button sidebar-expand" aria-label={t('展开侧栏', 'Expand sidebar')} title={t('展开侧栏', 'Expand sidebar')}
          aria-controls={sidebarId} aria-expanded={false} onClick={() => setSidebarCollapsed(false)}><ChevronsRight size={16} aria-hidden="true" /></Button>}
        {rail}
        {railFooter && <div className="product-rail-footer">{railFooter}</div>}
      </nav>

      <div ref={card} className={`workspace-card${expanded ? '' : ' collapsed'}${dragWidth === null ? '' : ' resizing'}`}
        style={{ '--sidebar-width': `${visibleWidth}px` } as CSSProperties}>
        <aside id={sidebarId} className="sidebar" aria-label={t('工作台侧栏', 'Workspace sidebar')} inert={!expanded}>
          <header className="sidebar-header">
            <h2>{sidebarTitle}</h2>
            <Button ref={expanded ? sidebarToggle : null} type="button" className="sidebar-collapse" aria-label={t('收起工作台侧栏', 'Collapse workspace sidebar')} title={t('收起侧栏', 'Collapse sidebar')}
              aria-controls={sidebarId} aria-expanded={expanded} onClick={() => commitWidth(0)}><ChevronsLeft size={16} aria-hidden="true" /></Button>
            {sidebarAction}
          </header>
          {sidebar}
        </aside>
        {expanded && <div className="workspace-divider" role="separator" aria-label={t('侧栏宽度', 'Sidebar width')} aria-orientation="vertical"
          aria-controls={sidebarId} aria-valuemin={0} aria-valuemax={limits.maxWidth} aria-valuenow={Math.round(visibleWidth)}
          aria-valuetext={t(`${Math.round(visibleWidth)} 像素`, `${Math.round(visibleWidth)} pixels`)} tabIndex={0}
          onPointerDown={startDrag} onLostPointerCapture={event => cancelDrag(event.pointerId)}
          onBlur={() => { if (drag.current) cancelDrag(drag.current.pointerId) }}
          onKeyDown={resizeWithKeyboard} />}
        {children}
      </div>
    </div>
  )
}
