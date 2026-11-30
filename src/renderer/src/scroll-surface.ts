import { observeLayoutChanges } from './layout-observer'

// Real-time scroll surface controller for CrewMesh:
// 1. Sticky elevation: detects vertical scroll & stuck sticky headers, elevating top bars with crisp hairline + soft shadow.
// 2. Horizontal edge fade: detects horizontal overflow (scrollWidth > clientWidth) and applies directional fade masks without cutting text.
// 3. Mouse-wheel horizontal assist on horizontal-only strip containers (tab bars, chip bars).

const OVERFLOW_EPSILON = 2

// Containers where horizontal wheel translation improves desktop mouse ergonomics.
const HORIZONTAL_STRIP_SELECTOR = [
  '.reui-segmented-toggle[data-layout="inline"]',
  '.project-tabs',
  '.agent-detail-tabs',
  '.team-tabs:not(.organization-member-tabs)',
  '.project-bulk',
  '.slash-command-tabs',
].join(', ')

// Candidate scroll containers observed by ResizeObserver for responsive edge fade / sticky state.
const OBSERVED_SCROLL_SELECTOR = [
  HORIZONTAL_STRIP_SELECTOR,
  '[data-slot="table-wrapper"]',
  '.markdown-visual-editor .tableWrapper',
  '.task-table-wrap',
  '.task-board',
  '.task-list-groups',
  '.task-timeline-scroll',
  '.epic-table-wrap',
  '.ops-automation-table-wrap',
  '.product-table-wrap',
  '.iteration-chart-table',
  '.markdown pre',
  '.markdown table',
  '.chat-tool-input',
  '.codex-command-output',
  '.codex-diff',
  '.sidebar-scroll',
  '.transcript',
  '.empty-chat',
  '.dm-history',
  '.project-browser',
  '.project-detail-scroll',
  '.project-column',
  '.agent-library',
  '.agent-editor-scroll',
  '.agent-editor-content',
  '.team-page',
  '.ecosystem-page',
  '.bugly-page',
  '.gitlab-page',
  '.product-document-sidebar',
  '.product-document-main',
  '.destination-defaults',
  '.reui-command-list',
  '.reui-dropdown-menu',
  '.reui-select-viewport',
  '.reui-time-column [role="listbox"]',
  '.model-list-body',
  '.slash-command-list',
  '.global-search-results',
  '.task-filter-categories',
  '.task-filter-options',
  '.task-display-fields',
  '.task-detail-date-body',
  '.multiple-assignee-list',
  '.assistant-profile-tabs',
  '.task-create-body',
  '.task-triage-body',
  '.agent-create-body',
  '.agent-template-dialog-body',
  '.assistant-profile-scroll',
  '.skill-url-body',
  '.storage-dialog-body',
  '.storage-full-body',
  '.network-proxy-body',
  '.ops-form-fields',
  '.task-field-settings-scroll',
  '.project-status-form-fields',
  '.task-topic-body',
  '.document-history-list',
  '.document-history-preview',
  '.slack-agent-content',
  '.organization-field-attach-list',
  '.skill-batch-list',
  'dialog.modal',
].join(', ')

// Containers with sticky left columns where right-edge fade should not mask the frozen left column.
const STICKY_LEFT_CONTAINER_SELECTOR = '.task-table-wrap, .task-timeline-scroll'

// Scrollable containers that have no sticky top bar and benefit from subtle vertical edge fades.
const VERTICAL_FADE_LIST_SELECTOR = '.reui-dropdown-menu, .reui-select-viewport, .reui-time-column [role="listbox"]'

// Sticky children inside scrolling containers that elevate when pinned to the top edge.
const STICKY_CHILD_SELECTOR = [
  ':scope > .modal-heading',
  ':scope > .slash-command-header',
  ':scope > .team-page-heading',
  ':scope > .ecosystem-toolbar',
  ':scope > .agent-library-header',
  ':scope > .agent-member-header',
  ':scope > .product-document-head',
  ':scope > article > .team-page-heading',
  ':scope > header',
  ':scope > .task-list-group > h2',
  ':scope > table > thead',
  ':scope > .task-timeline-grid > .task-timeline-calendar',
  ':scope > .task-timeline-grid > .task-timeline-corner',
].join(', ')

// External fixed header selectors associated with a given scroll container.
const FIXED_HEADER_CANDIDATE_SELECTOR = [
  '.workspace-header',
  '.sidebar-header',
  '.product-chat-directory-modes',
  '.dm-header',
  '.destination-space-header',
  '.project-detail-toolbar',
  '.project-toolbar',
  '.project-navigation',
  '.project-header',
  '.agent-detail-tabs',
  '.agent-editor-header',
  '.modal-heading',
  '.global-search-controls',
  '.reui-command-input',
  '.model-list-header',
  '.task-filter-heading',
  '.task-display-panel > header',
  '.task-create-modes',
  '.document-history-heading',
].join(', ')

export interface HorizontalHoverState {
  element: HTMLElement
  canScrollLeft: boolean
  canScrollRight: boolean
  left: number
  right: number
  centerY: number
  compact: boolean
  portalContainer: HTMLElement | null
}

type HorizontalHoverListener = (state: HorizontalHoverState | null) => void

let initialized = false
let currentHorizontalHover: HorizontalHoverState | null = null
let activeHoverElement: HTMLElement | null = null
let hoveringArrow = false
const horizontalHoverListeners = new Set<HorizontalHoverListener>()
let refreshActiveHoverCallback: (() => void) | null = null

function notifyHorizontalHover(next: HorizontalHoverState | null) {
  const prev = currentHorizontalHover
  if (
    prev === next
    || (prev && next
      && prev.element === next.element
      && prev.canScrollLeft === next.canScrollLeft
      && prev.canScrollRight === next.canScrollRight
      && Math.abs(prev.left - next.left) < 0.5
      && Math.abs(prev.right - next.right) < 0.5
      && Math.abs(prev.centerY - next.centerY) < 0.5
      && prev.compact === next.compact
      && prev.portalContainer === next.portalContainer)
  ) {
    return
  }
  currentHorizontalHover = next
  for (const listener of horizontalHoverListeners) {
    listener(next)
  }
}

export function subscribeHorizontalHover(listener: HorizontalHoverListener): () => void {
  horizontalHoverListeners.add(listener)
  listener(currentHorizontalHover)
  return () => {
    horizontalHoverListeners.delete(listener)
  }
}

export function setHorizontalArrowHover(active: boolean) {
  hoveringArrow = active
  if (!active) {
    refreshActiveHoverCallback?.()
  }
}

export function scrollHorizontalContainer(el: HTMLElement, direction: -1 | 1) {
  if (!el.isConnected) return
  const step = Math.max(120, Math.round(el.clientWidth * 0.65))
  const reduced = typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  el.scrollBy({
    left: direction * step,
    behavior: reduced ? 'auto' : 'smooth',
  })
  requestAnimationFrame(() => refreshActiveHoverCallback?.())
}

function isScrollableOverflow(value: string): boolean {
  return value === 'auto' || value === 'scroll' || value === 'overlay'
}

function isClippingOverflow(value: string): boolean {
  return value === 'hidden' || value === 'clip' || value === 'auto' || value === 'scroll' || value === 'overlay'
}

function computeHorizontalHoverState(el: HTMLElement): HorizontalHoverState | null {
  if (!el.isConnected || isExcludedFromHorizontalMask(el)) return null
  const cs = getComputedStyle(el)
  if (!isScrollableOverflow(cs.overflowX)) return null
  const overflowX = el.scrollWidth - el.clientWidth
  if (overflowX <= OVERFLOW_EPSILON) return null

  const canScrollLeft = el.scrollLeft > OVERFLOW_EPSILON
  const canScrollRight = overflowX - el.scrollLeft > OVERFLOW_EPSILON
  if (!canScrollLeft && !canScrollRight) return null

  const rect = el.getBoundingClientRect()
  let visLeft = Math.max(0, rect.left)
  let visRight = Math.min(window.innerWidth, rect.right)
  let visTop = Math.max(0, rect.top)
  let visBottom = Math.min(window.innerHeight, rect.bottom)

  let parent = el.parentElement
  while (parent && parent !== document.body && parent !== document.documentElement) {
    const pcs = getComputedStyle(parent)
    if (isClippingOverflow(pcs.overflowX) || isClippingOverflow(pcs.overflowY)) {
      const pr = parent.getBoundingClientRect()
      if (isClippingOverflow(pcs.overflowX)) {
        visLeft = Math.max(visLeft, pr.left)
        visRight = Math.min(visRight, pr.right)
      }
      if (isClippingOverflow(pcs.overflowY)) {
        visTop = Math.max(visTop, pr.top)
        visBottom = Math.min(visBottom, pr.bottom)
      }
    }
    parent = parent.parentElement
  }

  const visWidth = visRight - visLeft
  const visHeight = visBottom - visTop
  if (visWidth < 48 || visHeight < 18) return null

  const portalContainer = el.closest<HTMLElement>('dialog:modal')
  return {
    element: el,
    canScrollLeft,
    canScrollRight,
    left: visLeft,
    right: visRight,
    centerY: visTop + visHeight / 2,
    compact: visHeight <= 42,
    portalContainer,
  }
}

function findHorizontalScrollTarget(start: EventTarget | null): HTMLElement | null {
  let node: HTMLElement | null = start instanceof HTMLElement
    ? start
    : start instanceof Node ? start.parentElement : null
  while (node && node !== document.body && node !== document.documentElement) {
    if (!isExcludedFromHorizontalMask(node)) {
      const overflowX = node.scrollWidth - node.clientWidth
      if (overflowX > OVERFLOW_EPSILON && isScrollableOverflow(getComputedStyle(node).overflowX)) {
        return node
      }
    }
    node = node.parentElement
  }
  return null
}

function isExcludedFromHorizontalMask(el: HTMLElement): boolean {
  const tag = el.tagName
  if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'DIALOG') return true
  return false
}

function hasVisibleHorizontalBorder(cs: CSSStyleDeclaration): boolean {
  const bl = Number.parseFloat(cs.borderLeftWidth) || 0
  const br = Number.parseFloat(cs.borderRightWidth) || 0
  return (bl > 0 && cs.borderLeftStyle !== 'none') || (br > 0 && cs.borderRightStyle !== 'none')
}

function setAttr(el: HTMLElement, attr: string, value: string | null) {
  if (value === null) {
    if (el.hasAttribute(attr)) el.removeAttribute(attr)
  } else if (el.getAttribute(attr) !== value) {
    el.setAttribute(attr, value)
  }
}

function findDirectPrecedingHeader(scrollEl: HTMLElement): HTMLElement | null {
  let prev = scrollEl.previousElementSibling as HTMLElement | null
  while (prev) {
    if (prev.matches(FIXED_HEADER_CANDIDATE_SELECTOR)) return prev
    if (prev.offsetHeight > 0 && prev.tagName !== 'STYLE' && prev.tagName !== 'SCRIPT') {
      // Allow input search header inside multiple-assignee popover
      if (scrollEl.classList.contains('multiple-assignee-list') && prev.matches('input, [data-slot="input"]')) {
        return prev
      }
      break
    }
    prev = prev.previousElementSibling as HTMLElement | null
  }
  return null
}

function resolveAssociatedFixedHeaders(scrollEl: HTMLElement): HTMLElement[] {
  const headers: HTMLElement[] = []
  const add = (node: HTMLElement | null | undefined) => {
    if (node && !headers.includes(node)) headers.push(node)
  }

  // 1. Direct preceding header sibling (sidebar-header, dm-header, project-detail-toolbar, reui-command-input, model-list-header, etc.)
  add(findDirectPrecedingHeader(scrollEl))

  // 2. Chat transcript / empty-chat -> workspace-header
  if (scrollEl.matches('.transcript, .empty-chat')) {
    const ws = scrollEl.closest('.workspace')
    add(ws?.querySelector<HTMLElement>(':scope > .workspace-header'))
  }

  // 3. Task filter categories / options -> task-filter-heading
  if (scrollEl.matches('.task-filter-categories, .task-filter-options')) {
    const pop = scrollEl.closest('.task-filter-popover')
    add(pop?.querySelector<HTMLElement>(':scope > .task-filter-heading'))
  }

  // 4. Task display options / task detail date body -> popover header or preceding sibling
  if (scrollEl.matches('.task-display-fields, .task-detail-date-body')) {
    const pop = scrollEl.closest('[data-slot="popover-content"]')
    const first = pop?.firstElementChild as HTMLElement | null
    if (first && first !== scrollEl && first.matches('header, .task-display-heading, .project-inline-date-tabs')) {
      add(first)
    }
  }

  // 5. Task list / board / table inside project-browser-frame -> last .project-toolbar or .project-navigation
  if (scrollEl.matches('.task-list-groups, .task-board, .task-table-wrap, .project-browser')) {
    const frame = scrollEl.closest('.project-browser-frame') ?? scrollEl.closest('.project-page')
    if (frame) {
      const toolbars = frame.querySelectorAll<HTMLElement>(':scope > .project-toolbar')
      if (toolbars.length > 0) {
        add(toolbars.item(toolbars.length - 1))
      } else {
        const page = scrollEl.closest('.project-page')
        add(page?.querySelector<HTMLElement>(':scope > .project-navigation, :scope > .project-header'))
      }
    }
  }

  // 6. Scroll body inside flex modal dialogs -> dialog's .modal-heading (unless a closer sub-header like .global-search-controls was found)
  const dialog = scrollEl.closest<HTMLDialogElement>('dialog.modal')
  if (dialog && dialog !== scrollEl && headers.length === 0) {
    const heading = dialog.querySelector<HTMLElement>(':scope > .modal-heading')
    if (heading && getComputedStyle(heading).display !== 'none') {
      add(heading)
    }
  }

  // 7. Document history split panes -> dialog heading
  if (scrollEl.matches('.document-history-list, .document-history-preview')) {
    const dlg = scrollEl.closest<HTMLElement>('.document-history-dialog')
    add(dlg?.querySelector<HTMLElement>(':scope > .modal-heading'))
  }

  return headers
}

export function initScrollSurfaces(): () => void {
  if (initialized || typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {}
  }
  initialized = true

  const observed = new Set<HTMLElement>()
  // Track which scroll containers are currently elevating each external fixed header.
  const headerDrivers = new Map<HTMLElement, Set<HTMLElement>>()
  const scrollToHeaders = new Map<HTMLElement, HTMLElement[]>()
  const dirtyElements = new Set<HTMLElement>()
  let rafId = 0
  let hoverFrame = 0

  function updateHeaderElevation(header: HTMLElement, driver: HTMLElement, active: boolean) {
    let set = headerDrivers.get(header)
    if (active) {
      if (!set) {
        set = new Set()
        headerDrivers.set(header, set)
      }
      set.add(driver)
      setAttr(header, 'data-sticky-elevated', 'true')
    } else if (set) {
      set.delete(driver)
      // Prune disconnected drivers
      for (const item of [...set]) {
        if (!item.isConnected) set.delete(item)
      }
      if (set.size === 0) {
        headerDrivers.delete(header)
        setAttr(header, 'data-sticky-elevated', null)
      }
    }
  }

  function detachDriver(scrollEl: HTMLElement) {
    const prevHeaders = scrollToHeaders.get(scrollEl)
    if (prevHeaders) {
      for (const h of prevHeaders) updateHeaderElevation(h, scrollEl, false)
      scrollToHeaders.delete(scrollEl)
    }
  }

  function syncElement(el: HTMLElement) {
    if (!el.isConnected) {
      observed.delete(el)
      detachDriver(el)
      return
    }

    const cs = getComputedStyle(el)
    const canScrollX = isScrollableOverflow(cs.overflowX)
    const canScrollY = isScrollableOverflow(cs.overflowY)

    // --- 1. Horizontal overflow -> Edge fade mask ---
    if (canScrollX && !isExcludedFromHorizontalMask(el)) {
      const overflowX = el.scrollWidth - el.clientWidth
      if (overflowX > OVERFLOW_EPSILON) {
        const left = el.scrollLeft
        const right = overflowX - left
        const hasLeft = left > OVERFLOW_EPSILON
        const hasRight = right > OVERFLOW_EPSILON
        const hasStickyLeft = el.matches(STICKY_LEFT_CONTAINER_SELECTOR)
        const bordered = hasVisibleHorizontalBorder(cs)

        if (hasStickyLeft) {
          setAttr(el, 'data-sticky-scrolled-x', hasLeft ? 'true' : null)
          setAttr(el, 'data-scroll-edge-right', hasRight ? 'true' : null)
          setAttr(el, 'data-scroll-fade-x', null)
          setAttr(el, 'data-scroll-fade-x-bordered', null)
        } else if (bordered) {
          const state = hasLeft && hasRight ? 'both' : hasLeft ? 'left' : hasRight ? 'right' : null
          setAttr(el, 'data-scroll-fade-x-bordered', state)
          setAttr(el, 'data-scroll-fade-x', null)
        } else {
          const state = hasLeft && hasRight ? 'both' : hasLeft ? 'left' : hasRight ? 'right' : null
          setAttr(el, 'data-scroll-fade-x', state)
          setAttr(el, 'data-scroll-fade-x-bordered', null)
        }
      } else {
        setAttr(el, 'data-scroll-fade-x', null)
        setAttr(el, 'data-scroll-fade-x-bordered', null)
        setAttr(el, 'data-sticky-scrolled-x', null)
        setAttr(el, 'data-scroll-edge-right', null)
      }
    } else {
      setAttr(el, 'data-scroll-fade-x', null)
      setAttr(el, 'data-scroll-fade-x-bordered', null)
      setAttr(el, 'data-sticky-scrolled-x', null)
      setAttr(el, 'data-scroll-edge-right', null)
    }

    // --- 2. Vertical overflow -> Sticky header elevation & vertical menu fades ---
    if (canScrollY) {
      const overflowY = el.scrollHeight - el.clientHeight
      const scrolledTop = overflowY > OVERFLOW_EPSILON && el.scrollTop > OVERFLOW_EPSILON
      const scrolledBottom = overflowY > OVERFLOW_EPSILON && (overflowY - el.scrollTop) > OVERFLOW_EPSILON

      setAttr(el, 'data-scrolled-top', scrolledTop ? 'true' : null)

      if (el.matches(VERTICAL_FADE_LIST_SELECTOR)) {
        const vState = scrolledTop && scrolledBottom ? 'both' : scrolledTop ? 'top' : scrolledBottom ? 'bottom' : null
        setAttr(el, 'data-scroll-fade-y', vState)
        setAttr(el, 'data-scroll-fade-bottom', null)
      } else if (el.matches('.reui-command-list, .model-list-body, .multiple-assignee-list, .slash-command-list')) {
        setAttr(el, 'data-scroll-fade-y', null)
        setAttr(el, 'data-scroll-fade-bottom', scrolledBottom ? 'true' : null)
      } else {
        setAttr(el, 'data-scroll-fade-y', null)
        setAttr(el, 'data-scroll-fade-bottom', null)
      }

      // Sync external fixed headers (flex top bars directly above this scroll container)
      const headers = resolveAssociatedFixedHeaders(el)
      const prevHeaders = scrollToHeaders.get(el)
      if (prevHeaders) {
        for (const oldHeader of prevHeaders) {
          if (!headers.includes(oldHeader)) updateHeaderElevation(oldHeader, el, false)
        }
      }
      if (headers.length > 0) {
        scrollToHeaders.set(el, headers)
        for (const header of headers) {
          updateHeaderElevation(header, el, scrolledTop)
        }
      } else {
        scrollToHeaders.delete(el)
      }

      // Sync internal sticky children (only elevate once genuinely pinned against top edge)
      if (overflowY > OVERFLOW_EPSILON) {
        let stickyNodes: NodeListOf<HTMLElement> | null = null
        try {
          stickyNodes = el.querySelectorAll<HTMLElement>(STICKY_CHILD_SELECTOR)
        } catch {
          stickyNodes = null
        }
        if (stickyNodes && stickyNodes.length > 0) {
          const containerTop = el.getBoundingClientRect().top + (Number.parseFloat(cs.borderTopWidth) || 0)
          for (const node of stickyNodes) {
            if (!scrolledTop) {
              setAttr(node, 'data-sticky-stuck', null)
              continue
            }
            const nodeCs = getComputedStyle(node)
            if (nodeCs.position !== 'sticky') {
              // For table thead, check its first th
              const firstTh = node.tagName === 'THEAD' ? node.querySelector<HTMLElement>('th') : null
              if (!firstTh || getComputedStyle(firstTh).position !== 'sticky') {
                setAttr(node, 'data-sticky-stuck', null)
                continue
              }
              const thRect = firstTh.getBoundingClientRect()
              const stuck = thRect.top <= containerTop + 3
              setAttr(node, 'data-sticky-stuck', stuck ? 'true' : null)
              continue
            }
            const stickyTop = Number.parseFloat(nodeCs.top) || 0
            const nodeRect = node.getBoundingClientRect()
            const stuck = nodeRect.top <= containerTop + stickyTop + 3
            setAttr(node, 'data-sticky-stuck', stuck ? 'true' : null)
          }
        }
      } else {
        // Clear any previous stuck state if content shrunk
        let stickyNodes: NodeListOf<HTMLElement> | null = null
        try {
          stickyNodes = el.querySelectorAll<HTMLElement>('[data-sticky-stuck]')
        } catch {
          stickyNodes = null
        }
        if (stickyNodes) {
          for (const node of stickyNodes) setAttr(node, 'data-sticky-stuck', null)
        }
      }
    } else {
      setAttr(el, 'data-scrolled-top', null)
      setAttr(el, 'data-scroll-fade-y', null)
      setAttr(el, 'data-scroll-fade-bottom', null)
      detachDriver(el)
    }
  }

  function syncActiveHover() {
    if (!activeHoverElement) {
      notifyHorizontalHover(null)
      return
    }
    if (!activeHoverElement.isConnected) {
      activeHoverElement = null
      hoveringArrow = false
      notifyHorizontalHover(null)
      return
    }
    notifyHorizontalHover(computeHorizontalHoverState(activeHoverElement))
  }

  refreshActiveHoverCallback = syncActiveHover

  function flushDirty() {
    rafId = 0
    for (const el of [...dirtyElements]) {
      dirtyElements.delete(el)
      syncElement(el)
    }
    syncActiveHover()
  }

  function scheduleSync(el: HTMLElement) {
    dirtyElements.add(el)
    if (!rafId) {
      rafId = requestAnimationFrame(flushDirty)
    }
  }

  const resizeObserver = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(entries => {
        for (const entry of entries) {
          const target = entry.target
          if (target instanceof HTMLElement) {
            scheduleSync(target)
          }
        }
      })
    : null

  function observe(el: HTMLElement) {
    if (!observed.has(el)) {
      observed.add(el)
      resizeObserver?.observe(el)
    }
    scheduleSync(el)
  }

  const mutationObserver = observeLayoutChanges(OBSERVED_SCROLL_SELECTOR, ['open', 'data-state', 'class'], (elements, removed) => {
    if (removed) {
      for (const el of observed) {
        if (el.isConnected) continue
        resizeObserver?.unobserve(el)
        observed.delete(el)
        dirtyElements.delete(el)
        detachDriver(el)
      }
      for (const [header, drivers] of headerDrivers) {
        if (!header.isConnected) {
          headerDrivers.delete(header)
          for (const driver of drivers) scheduleSync(driver)
        }
      }
      if (activeHoverElement && !activeHoverElement.isConnected) syncActiveHover()
    }
    for (const el of elements) observe(el)
  })

  const onScroll = (event: Event) => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    observe(target)
  }

  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.shiftKey || event.defaultPrevented) return
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>(HORIZONTAL_STRIP_SELECTOR) : null
    if (!target) return
    const maxScrollX = target.scrollWidth - target.clientWidth
    if (maxScrollX <= OVERFLOW_EPSILON) return
    // Only translate vertical wheel when the strip itself cannot scroll vertically.
    if (target.scrollHeight - target.clientHeight > OVERFLOW_EPSILON) return
    const next = Math.min(maxScrollX, Math.max(0, target.scrollLeft + event.deltaY))
    if (next !== target.scrollLeft) {
      event.preventDefault()
      target.scrollLeft = next
      scheduleSync(target)
    }
  }

  const onStripReveal = (event: Event) => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('button, a, [role="tab"]') : null
    if (!target) return
    const strip = target.closest<HTMLElement>(HORIZONTAL_STRIP_SELECTOR)
    if (!strip || strip.scrollWidth - strip.clientWidth <= OVERFLOW_EPSILON) return
    const stripRect = strip.getBoundingClientRect()
    const itemRect = target.getBoundingClientRect()
    const safeEdge = 36
    if (itemRect.left < stripRect.left + safeEdge) {
      strip.scrollBy({ left: itemRect.left - (stripRect.left + safeEdge), behavior: 'smooth' })
    } else if (itemRect.right > stripRect.right - safeEdge) {
      strip.scrollBy({ left: itemRect.right - (stripRect.right - safeEdge), behavior: 'smooth' })
    }
  }

  let hoverTarget: EventTarget | null = null
  const onPointerMove = (event: PointerEvent) => {
    hoverTarget = event.target
    if (hoverFrame) return
    hoverFrame = requestAnimationFrame(() => {
      hoverFrame = 0
      if (hoverTarget instanceof Element && hoverTarget.closest('[data-scroll-x-arrow="true"]')) return
      const found = findHorizontalScrollTarget(hoverTarget)
      if (found && found !== activeHoverElement) {
        activeHoverElement = found
        observe(found)
      } else if (!found && !hoveringArrow) {
        activeHoverElement = null
        notifyHorizontalHover(null)
      }
    })
  }

  const clearHover = () => {
    cancelAnimationFrame(hoverFrame)
    hoverFrame = 0
    hoverTarget = null
    activeHoverElement = null
    hoveringArrow = false
    notifyHorizontalHover(null)
  }

  const onWindowResize = () => {
    for (const el of observed) scheduleSync(el)
    syncActiveHover()
  }

  document.addEventListener('scroll', onScroll, { capture: true, passive: true })
  document.addEventListener('wheel', onWheel, { capture: false, passive: false })
  document.addEventListener('click', onStripReveal, true)
  document.addEventListener('focusin', onStripReveal, true)
  document.addEventListener('pointermove', onPointerMove, { passive: true })
  document.documentElement.addEventListener('mouseleave', clearHover)
  window.addEventListener('blur', clearHover)
  window.addEventListener('resize', onWindowResize, { passive: true })

  return () => {
    document.removeEventListener('scroll', onScroll, true)
    document.removeEventListener('wheel', onWheel, false)
    document.removeEventListener('click', onStripReveal, true)
    document.removeEventListener('focusin', onStripReveal, true)
    document.removeEventListener('pointermove', onPointerMove)
    document.documentElement.removeEventListener('mouseleave', clearHover)
    window.removeEventListener('blur', clearHover)
    window.removeEventListener('resize', onWindowResize)
    mutationObserver.disconnect()
    resizeObserver?.disconnect()
    if (rafId) cancelAnimationFrame(rafId)
    observed.clear()
    headerDrivers.clear()
    scrollToHeaders.clear()
    dirtyElements.clear()
    refreshActiveHoverCallback = null
    clearHover()
    initialized = false
  }
}
