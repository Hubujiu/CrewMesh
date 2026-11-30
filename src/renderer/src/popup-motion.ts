// Origin-scaling and shared-element transition engine for dialogs, popovers, and dynamic containers.
// Shares the same damped harmonic spring language as spring-motion.ts.

export const POPUP_SPRING_DURATION = 190
export const POPUP_SPRING_EASING =
  'linear(0, 0.035, 0.1194, 0.2313, 0.3546, 0.4778, 0.5929, 0.6956, 0.7833, 0.8556, 0.913, 0.9568, 0.9888, 1.0108, 1.0249, 1.0327, 1.0358, 1.0357, 1.0333, 1.0296, 1.0253, 1.0208, 1.0165, 1.0126, 1.0092, 1.0063, 1.004, 1.0022, 1)'

export const DIALOG_SPRING_DURATION = 235
export const DIALOG_SPRING_EASING =
  'linear(0, 0.0321, 0.1097, 0.213, 0.3273, 0.4423, 0.5512, 0.6496, 0.7353, 0.8077, 0.8669, 0.914, 0.9503, 0.9774, 0.9966, 1.0096, 1.0177, 1.022, 1.0236, 1.0233, 1.0218, 1.0195, 1.0168, 1.0141, 1.0114, 1.009, 1.0069, 1.0051, 1.0036, 1.0024, 1)'

export const SHARED_MORPH_DURATION = 260
export const SHARED_MORPH_EASING =
  'linear(0, 0.0336, 0.1135, 0.2184, 0.3329, 0.4467, 0.5531, 0.6484, 0.7308, 0.8, 0.8564, 0.9013, 0.9361, 0.9623, 0.9814, 0.9947, 1.0036, 1.0091, 1.0121, 1.0133, 1.0132, 1.0124, 1.0111, 1.0096, 1.0081, 1.0066, 1.0053, 1.0041, 1.0031, 1.0022, 1)'

export const DIALOG_EXIT_DURATION = 140
export const DIALOG_EXIT_EASING = 'cubic-bezier(0.32, 0, 0.67, 0)'

const ORIGIN_TTL_MS = 850
const HANDOFF_TTL_MS = 140

const BUILTIN_SHARED_SELECTORS: readonly { dialogClass: string; sourceSelector: string; sharedId: string }[] = [
  { dialogClass: 'global-search-dialog', sourceSelector: '[data-shared-source="global-search"], .search-button', sharedId: 'global-search' },
]

interface PartSnapshot {
  rect: DOMRect
  borderRadius: string
}

interface OriginSnapshot {
  element: WeakRef<HTMLElement> | null
  rect: DOMRect
  point: { x: number; y: number }
  borderRadius: string
  isSharedSurface: boolean
  sharedId?: string
  parts: Map<string, PartSnapshot>
  timestamp: number
}

interface StoredDialogMotion {
  origin: OriginSnapshot | null
  sharedElement: HTMLElement | null
  isDrawer: boolean
  openedAt: number
}

interface PendingHandoff {
  rect: DOMRect
  borderRadius: string
  isDrawer: boolean
  origin: OriginSnapshot | null
  sharedElement: HTMLElement | null
  cancelGhost: () => void
  timestamp: number
}

let initialized = false
let lastOrigin: OriginSnapshot | null = null
let pendingHandoff: PendingHandoff | null = null
let exitLayer: HTMLDivElement | null = null
const activeDialogMotions = new WeakMap<HTMLDialogElement, StoredDialogMotion>()
const sharedHideCounts = new Map<HTMLElement, number>()

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function captureSharedParts(root: HTMLElement): Map<string, PartSnapshot> {
  const parts = new Map<string, PartSnapshot>()
  const nodes = root.querySelectorAll<HTMLElement>('[data-shared-part]')
  for (const node of nodes) {
    const key = node.dataset.sharedPart
    if (!key || parts.has(key)) continue
    const rect = node.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) {
      parts.set(key, { rect, borderRadius: getComputedStyle(node).borderRadius })
    }
  }
  return parts
}

function isSurfaceCard(element: HTMLElement, rect: DOMRect): boolean {
  if (element.hasAttribute('data-shared-source')) return true
  if (element.matches('.search-button, .market-listing-card, .quick-card, .ecosystem-card, .market-skill-card, .agent-card, .project-task-card')) {
    return true
  }
  return rect.width >= 140 && rect.height >= 44
}

function resolveTriggerElement(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null
  const matched = target.closest<HTMLElement>(
    '[data-shared-source], .market-listing-card, .market-skill-card, .ecosystem-card, .quick-card, .search-button, button, a, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [data-slot="button"], [data-slot="dropdown-menu-item"], [data-slot="dropdown-menu-radio-item"], [data-slot="command-item"]',
  )
  return matched ?? (target instanceof HTMLElement ? target : null)
}

function snapshotElementOrigin(element: HTMLElement, point?: { x: number; y: number }, sharedId?: string): OriginSnapshot | null {
  const rect = element.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return null
  const cs = getComputedStyle(element)
  const cx = rect.left + rect.width / 2
  const cy = rect.top + rect.height / 2
  return {
    element: typeof WeakRef !== 'undefined' ? new WeakRef(element) : null,
    rect,
    point: point ?? { x: cx, y: cy },
    borderRadius: cs.borderRadius || '10px',
    isSharedSurface: isSurfaceCard(element, rect),
    sharedId: sharedId ?? element.dataset.sharedSource,
    parts: captureSharedParts(element),
    timestamp: performance.now(),
  }
}

function recordInteraction(target: EventTarget | null, point?: { x: number; y: number }) {
  const element = resolveTriggerElement(target)
  if (!element) return
  const snapshot = snapshotElementOrigin(element, point)
  if (snapshot) lastOrigin = snapshot
}

export function initPopupMotion(): () => void {
  if (initialized || typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {}
  }
  initialized = true

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return
    recordInteraction(event.target, { x: event.clientX, y: event.clientY })
  }

  const onClick = (event: MouseEvent) => {
    const hasCoords = event.clientX !== 0 || event.clientY !== 0
    recordInteraction(event.target, hasCoords ? { x: event.clientX, y: event.clientY } : undefined)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    recordInteraction(event.target)
  }

  document.addEventListener('pointerdown', onPointerDown, true)
  document.addEventListener('click', onClick, true)
  document.addEventListener('keydown', onKeyDown, true)

  return () => {
    document.removeEventListener('pointerdown', onPointerDown, true)
    document.removeEventListener('click', onClick, true)
    document.removeEventListener('keydown', onKeyDown, true)
    initialized = false
  }
}

function holdSharedSourceHidden(element: HTMLElement | null) {
  if (!element || !element.isConnected) return
  const count = sharedHideCounts.get(element) ?? 0
  sharedHideCounts.set(element, count + 1)
  element.dataset.sharedActive = 'true'
}

function releaseSharedSourceHidden(element: HTMLElement | null) {
  if (!element) return
  const count = (sharedHideCounts.get(element) ?? 1) - 1
  if (count <= 0) {
    sharedHideCounts.delete(element)
    delete element.dataset.sharedActive
  } else {
    sharedHideCounts.set(element, count)
  }
}

function isSideDrawerDialog(rect: DOMRect): boolean {
  if (typeof window === 'undefined') return false
  const gapRight = window.innerWidth - rect.right
  const asymmetry = Math.abs(gapRight - rect.left)
  return gapRight <= 28 && asymmetry > 48 && rect.left > 40
}

function findBuiltinSharedSource(dialog: HTMLDialogElement, explicitSharedId?: string): OriginSnapshot | null {
  if (explicitSharedId) {
    const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(explicitSharedId) : explicitSharedId
    const el = document.querySelector<HTMLElement>(`[data-shared-source="${escaped}"]`)
    if (el) return snapshotElementOrigin(el, undefined, explicitSharedId)
  }
  for (const rule of BUILTIN_SHARED_SELECTORS) {
    if (dialog.classList.contains(rule.dialogClass)) {
      const el = document.querySelector<HTMLElement>(rule.sourceSelector)
      if (el) return snapshotElementOrigin(el, undefined, rule.sharedId)
    }
  }
  return null
}

function getLiveOriginRect(origin: OriginSnapshot): DOMRect {
  const el = origin.element?.deref()
  if (el && el.isConnected) {
    const rect = el.getBoundingClientRect()
    if (rect.width > 0 || rect.height > 0) return rect
  }
  return origin.rect
}

function getExitLayer(): HTMLDivElement {
  if (exitLayer && exitLayer.isConnected) return exitLayer
  const layer = document.createElement('div')
  layer.className = 'popup-motion-exit-layer'
  layer.setAttribute('aria-hidden', 'true')
  try {
    ;(layer as HTMLElement & { popover: string }).popover = 'manual'
  } catch {
    // Fallback to fixed z-index layer if popover attribute is unavailable.
  }
  document.body.appendChild(layer)
  exitLayer = layer
  return layer
}

function promoteExitLayer(layer: HTMLDivElement) {
  try {
    const pop = layer as HTMLElement & { showPopover?: () => void; hidePopover?: () => void; matches: (s: string) => boolean }
    if (typeof pop.showPopover === 'function') {
      if (pop.matches(':popover-open')) pop.hidePopover?.()
      pop.showPopover()
    }
  } catch {
    // Fallback to standard fixed stacking.
  }
}

function hideExitLayerIfEmpty(layer: HTMLDivElement) {
  if (layer.childElementCount > 0) return
  try {
    const pop = layer as HTMLElement & { hidePopover?: () => void; matches: (s: string) => boolean }
    if (typeof pop.hidePopover === 'function' && pop.matches(':popover-open')) {
      pop.hidePopover()
    }
  } catch {
    // Ignore cleanup errors.
  }
}

function animateSharedPartsIn(dialog: HTMLDialogElement, sourceParts: Map<string, PartSnapshot>) {
  if (!sourceParts.size || typeof dialog.animate !== 'function') return
  const targets = dialog.querySelectorAll<HTMLElement>('[data-shared-part]')
  for (const target of targets) {
    const key = target.dataset.sharedPart
    if (!key) continue
    const from = sourceParts.get(key)
    if (!from) continue
    const to = target.getBoundingClientRect()
    if (to.width === 0 || to.height === 0) continue
    const dx = (from.rect.left + from.rect.width / 2) - (to.left + to.width / 2)
    const dy = (from.rect.top + from.rect.height / 2) - (to.top + to.height / 2)
    const scale = clamp(Math.sqrt((from.rect.width * from.rect.height) / (to.width * to.height)), 0.5, 1.8)
    target.animate(
      [
        { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`, opacity: 0.65 },
        { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 },
      ],
      { duration: SHARED_MORPH_DURATION, easing: SHARED_MORPH_EASING },
    )
  }
}

function computeOriginTransform(originRect: DOMRect, originPoint: { x: number; y: number }, targetRect: DOMRect, sharedSurface: boolean) {
  const scx = originRect.width > 0 ? originRect.left + originRect.width / 2 : originPoint.x
  const scy = originRect.height > 0 ? originRect.top + originRect.height / 2 : originPoint.y
  const tcx = targetRect.left + targetRect.width / 2
  const tcy = targetRect.top + targetRect.height / 2
  const rawDx = scx - tcx
  const rawDy = scy - tcy

  if (sharedSurface && originRect.width > 0 && originRect.height > 0) {
    const ratioX = originRect.width / Math.max(targetRect.width, 1)
    const ratioY = originRect.height / Math.max(targetRect.height, 1)
    const sx = clamp(ratioX, 0.44, 0.95)
    // Keep vertical scale gentle so text doesn't flatten unnaturally during morph from slim bars like search pills.
    const sy = clamp(Math.max(ratioY, sx * 0.52), 0.34, 0.95)
    const tx = clamp(rawDx * 0.72, -360, 360)
    const ty = clamp(rawDy * 0.72, -320, 320)
    return {
      origin: '50% 50%',
      transform: `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`,
      startRadius: true,
    }
  }

  const ox = clamp(scx - targetRect.left, 0, targetRect.width)
  const oy = clamp(scy - targetRect.top, 0, targetRect.height)
  const tx = clamp(rawDx * 0.24, -120, 120)
  const ty = clamp(rawDy * 0.24, -96, 96)
  return {
    origin: `${ox.toFixed(1)}px ${oy.toFixed(1)}px`,
    transform: `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(0.86)`,
    startRadius: false,
  }
}

export function animateDialogOpen(dialog: HTMLDialogElement, explicitSharedId?: string) {
  if (typeof window === 'undefined' || !dialog.open) return
  const targetRect = dialog.getBoundingClientRect()
  if (targetRect.width === 0 || targetRect.height === 0) return

  const now = performance.now()
  const isDrawer = isSideDrawerDialog(targetRect)

  // Check if another dialog just closed in the same frame/tick (shared dialog-to-dialog morph).
  const handoff = pendingHandoff && (now - pendingHandoff.timestamp) <= HANDOFF_TTL_MS ? pendingHandoff : null
  if (handoff) {
    pendingHandoff = null
    handoff.cancelGhost()
  }

  // Resolve origin: explicit/built-in shared source > inherited handoff origin > recent interaction.
  const builtinOrigin = findBuiltinSharedSource(dialog, explicitSharedId)
  const recentOrigin = lastOrigin && (now - lastOrigin.timestamp) <= ORIGIN_TTL_MS ? lastOrigin : null
  const origin = builtinOrigin ?? handoff?.origin ?? recentOrigin

  let sharedElement: HTMLElement | null = null
  if (origin?.isSharedSurface && !isDrawer) {
    const candidate = origin.element?.deref() ?? null
    if (candidate && candidate.isConnected && !dialog.contains(candidate)) {
      sharedElement = candidate
    }
  }
  if (handoff?.sharedElement && !sharedElement) {
    sharedElement = handoff.sharedElement
  }

  activeDialogMotions.set(dialog, {
    origin,
    sharedElement,
    isDrawer,
    openedAt: now,
  })

  if (sharedElement && !handoff?.sharedElement) {
    holdSharedSourceHidden(sharedElement)
  }

  if (prefersReducedMotion() || typeof dialog.animate !== 'function') return

  const targetRadius = getComputedStyle(dialog).borderRadius || '18px'

  // Case 1: Dialog-to-Dialog shared container morph transition
  if (handoff && handoff.isDrawer === isDrawer && handoff.rect.width > 0 && handoff.rect.height > 0) {
    dialog.dataset.dialogSeamlessBackdrop = 'true'
    const from = handoff.rect
    const dx = (from.left + from.width / 2) - (targetRect.left + targetRect.width / 2)
    const dy = (from.top + from.height / 2) - (targetRect.top + targetRect.height / 2)
    const sx = clamp(from.width / targetRect.width, 0.56, 1.45)
    const sy = clamp(from.height / targetRect.height, 0.56, 1.45)
    dialog.style.transformOrigin = '50% 50%'
    dialog.animate(
      [
        {
          transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`,
          borderRadius: handoff.borderRadius || targetRadius,
          opacity: 0.82,
        },
        {
          transform: 'translate3d(0, 0, 0) scale(1, 1)',
          borderRadius: targetRadius,
          opacity: 1,
        },
      ],
      { duration: SHARED_MORPH_DURATION, easing: SHARED_MORPH_EASING },
    )
    return
  }

  // Case 2: Right-edge side drawer dialog
  if (isDrawer) {
    dialog.style.transformOrigin = '100% 50%'
    dialog.animate(
      [
        { transform: 'translate3d(100%, 0, 0)', opacity: 0.92 },
        { transform: 'translate3d(0, 0, 0)', opacity: 1 },
      ],
      { duration: 300, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    )
    return
  }

  // Case 3: Centered modal dialog with origin scaling or shared element container morph
  if (origin) {
    const liveRect = getLiveOriginRect(origin)
    const motion = computeOriginTransform(liveRect, origin.point, targetRect, origin.isSharedSurface)
    dialog.style.transformOrigin = motion.origin
    const keyframes: Keyframe[] = motion.startRadius
      ? [
          { transform: motion.transform, borderRadius: origin.borderRadius, opacity: 0 },
          { opacity: 1, offset: 0.28 },
          { transform: 'translate3d(0, 0, 0) scale(1, 1)', borderRadius: targetRadius, opacity: 1 },
        ]
      : [
          { transform: motion.transform, opacity: 0 },
          { opacity: 1, offset: 0.35 },
          { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 },
        ]
    dialog.animate(keyframes, {
      duration: origin.isSharedSurface ? SHARED_MORPH_DURATION : DIALOG_SPRING_DURATION,
      easing: origin.isSharedSurface ? SHARED_MORPH_EASING : DIALOG_SPRING_EASING,
    })

    if (origin.isSharedSurface && origin.parts.size > 0) {
      animateSharedPartsIn(dialog, origin.parts)
    }
    return
  }

  // Case 4: Programmatic dialog with no recent trigger — subtle center origin zoom
  dialog.style.transformOrigin = '50% 50%'
  dialog.animate(
    [
      { transform: 'scale(0.92)', opacity: 0 },
      { transform: 'scale(1)', opacity: 1 },
    ],
    { duration: DIALOG_SPRING_DURATION, easing: DIALOG_SPRING_EASING },
  )
}

function sanitizeGhostSubtree(root: HTMLElement) {
  const elements = [root, ...root.querySelectorAll<HTMLElement>('*')]
  for (const el of elements) {
    el.removeAttribute('id')
    el.removeAttribute('name')
    el.removeAttribute('autofocus')
    el.removeAttribute('data-initial-focus')
    el.removeAttribute('role')
    el.removeAttribute('data-slot')
    el.removeAttribute('aria-modal')
    el.setAttribute('tabindex', '-1')
  }
}

export function animateDialogExit(dialog: HTMLDialogElement) {
  const stored = activeDialogMotions.get(dialog)
  activeDialogMotions.delete(dialog)

  const sharedElement = stored?.sharedElement ?? null
  if (typeof window === 'undefined' || prefersReducedMotion() || typeof Element.prototype.animate !== 'function') {
    releaseSharedSourceHidden(sharedElement)
    return
  }

  const rect = dialog.getBoundingClientRect()
  if (rect.width === 0 || rect.height === 0) {
    releaseSharedSourceHidden(sharedElement)
    return
  }

  const cs = getComputedStyle(dialog)
  const isDrawer = stored?.isDrawer ?? isSideDrawerDialog(rect)
  const origin = stored?.origin ?? null
  const isLastModal = document.querySelectorAll('dialog:modal').length <= 1

  const layer = getExitLayer()
  const wrapper = document.createElement('div')
  wrapper.className = 'popup-exit-stage'

  let backdropEl: HTMLDivElement | null = null
  if (isLastModal && !dialog.classList.contains('assistant-profile-panel')) {
    backdropEl = document.createElement('div')
    backdropEl.className = 'popup-exit-backdrop'
    wrapper.appendChild(backdropEl)
  }

  // Create a non-dialog visual clone so queries like dialog[open] are never polluted.
  const ghost = document.createElement('div')
  ghost.className = `${dialog.className} popup-exit-ghost`.trim()
  ghost.setAttribute('aria-hidden', 'true')
  ghost.setAttribute('inert', '')
  ghost.style.position = 'fixed'
  ghost.style.left = `${rect.left}px`
  ghost.style.top = `${rect.top}px`
  ghost.style.width = `${rect.width}px`
  ghost.style.height = `${rect.height}px`
  ghost.style.maxWidth = 'none'
  ghost.style.maxHeight = 'none'
  ghost.style.margin = '0'
  ghost.style.display = cs.display === 'none' ? 'block' : cs.display
  ghost.style.flexDirection = cs.flexDirection
  ghost.style.gap = cs.gap
  ghost.style.padding = cs.padding
  ghost.style.border = cs.border
  ghost.style.borderRadius = cs.borderRadius
  ghost.style.background = cs.background
  ghost.style.color = cs.color
  ghost.style.boxShadow = cs.boxShadow
  ghost.style.overflow = 'hidden'
  ghost.style.boxSizing = 'border-box'

  for (const child of Array.from(dialog.childNodes)) {
    ghost.appendChild(child.cloneNode(true))
  }
  sanitizeGhostSubtree(ghost)
  wrapper.appendChild(ghost)

  let cleaned = false
  let sharedReleased = false
  let fallbackTimer = 0
  let ghostAnim: Animation | null = null
  let backdropAnim: Animation | null = null

  const releaseSharedOnce = () => {
    if (sharedReleased) return
    sharedReleased = true
    releaseSharedSourceHidden(sharedElement)
  }

  const cleanup = (releaseShared: boolean) => {
    if (cleaned) return
    cleaned = true
    if (fallbackTimer) window.clearTimeout(fallbackTimer)
    ghostAnim?.cancel()
    backdropAnim?.cancel()
    wrapper.remove()
    hideExitLayerIfEmpty(layer)
    if (releaseShared) releaseSharedOnce()
  }

  const handoff: PendingHandoff = {
    rect,
    borderRadius: cs.borderRadius || '18px',
    isDrawer,
    origin,
    sharedElement,
    cancelGhost: () => cleanup(false),
    timestamp: performance.now(),
  }
  pendingHandoff = handoff

  // Wait one microtask so React commits any synchronous dialog replacement (dialog-to-dialog handoff).
  queueMicrotask(() => {
    if (cleaned) return
    if (pendingHandoff === handoff) {
      // Handoff window remains open briefly for async transitions, but start exit visually right away.
      window.setTimeout(() => {
        if (pendingHandoff === handoff) pendingHandoff = null
      }, HANDOFF_TTL_MS)
    }

    layer.appendChild(wrapper)
    promoteExitLayer(layer)

    if (backdropEl) {
      backdropAnim = backdropEl.animate(
        [{ opacity: 1 }, { opacity: 0 }],
        { duration: DIALOG_EXIT_DURATION, easing: 'ease-out', fill: 'forwards' },
      )
    }

    if (isDrawer) {
      ghost.style.transformOrigin = '100% 50%'
      ghostAnim = ghost.animate(
        [
          { transform: 'translate3d(0, 0, 0)', opacity: 1 },
          { transform: 'translate3d(100%, 0, 0)', opacity: 0.92 },
        ],
        { duration: 210, easing: DIALOG_EXIT_EASING, fill: 'forwards' },
      )
    } else if (origin) {
      const liveRect = getLiveOriginRect(origin)
      const motion = computeOriginTransform(liveRect, origin.point, rect, origin.isSharedSurface)
      ghost.style.transformOrigin = motion.origin
      const targetKeyframe: Keyframe = motion.startRadius
        ? { transform: motion.transform, borderRadius: origin.borderRadius, opacity: 0 }
        : { transform: motion.transform, opacity: 0 }
      ghostAnim = ghost.animate(
        [
          { transform: 'translate3d(0, 0, 0) scale(1, 1)', borderRadius: cs.borderRadius || '18px', opacity: 1 },
          targetKeyframe,
        ],
        { duration: DIALOG_EXIT_DURATION, easing: DIALOG_EXIT_EASING, fill: 'forwards' },
      )
    } else {
      ghost.style.transformOrigin = '50% 50%'
      ghostAnim = ghost.animate(
        [
          { transform: 'scale(1)', opacity: 1 },
          { transform: 'scale(0.93)', opacity: 0 },
        ],
        { duration: DIALOG_EXIT_DURATION, easing: DIALOG_EXIT_EASING, fill: 'forwards' },
      )
    }

    if (sharedElement) {
      // Reveal the original shared element just before the morph completes for a seamless handback.
      window.setTimeout(() => {
        if (!cleaned) releaseSharedOnce()
      }, Math.round(DIALOG_EXIT_DURATION * 0.65))
    }

    const done = () => cleanup(true)
    ghostAnim.addEventListener('finish', done, { once: true })
    ghostAnim.addEventListener('cancel', done, { once: true })
    fallbackTimer = window.setTimeout(done, DIALOG_EXIT_DURATION + 120)
  })
}

export function animateDialogResize(dialog: HTMLDialogElement, previousRect: DOMRect) {
  if (prefersReducedMotion() || typeof dialog.animate !== 'function' || !dialog.open) return
  const nextRect = dialog.getBoundingClientRect()
  if (previousRect.width === 0 || nextRect.width === 0) return
  const dw = Math.abs(nextRect.width - previousRect.width)
  const dh = Math.abs(nextRect.height - previousRect.height)
  if (dw < 6 && dh < 6) return

  const prevOverflow = dialog.style.overflow
  dialog.style.overflow = 'hidden'
  const anim = dialog.animate(
    [
      { width: `${previousRect.width}px`, height: `${previousRect.height}px` },
      { width: `${nextRect.width}px`, height: `${nextRect.height}px` },
    ],
    { duration: SHARED_MORPH_DURATION, easing: SHARED_MORPH_EASING },
  )
  const restore = () => { dialog.style.overflow = prevOverflow }
  anim.addEventListener('finish', restore, { once: true })
  anim.addEventListener('cancel', restore, { once: true })
}

export function observeDialogContentSize(dialog: HTMLDialogElement, content: HTMLElement) {
  const borderWidth = dialog.offsetWidth - dialog.clientWidth
  const borderHeight = dialog.offsetHeight - dialog.clientHeight
  const measure = () => ({ width: content.offsetWidth + borderWidth, height: content.offsetHeight + borderHeight })
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const previousWidth = dialog.style.width
  const previousHeight = dialog.style.height
  let target = measure()
  let animation: Animation | undefined
  const cancelAnimation = () => { animation?.cancel(); animation = undefined }
  const dimensions = ({ width, height }: typeof target) => ({ width: `${width}px`, height: `${height}px` })
  const setTargetSize = () => Object.assign(dialog.style, dimensions(target))

  // Keep the previous size in place until the observer has measured the next layout.
  setTargetSize()
  const observer = new ResizeObserver(() => {
    const next = measure()
    if (next.width === target.width && next.height === target.height) return

    // The content is laid out at its destination size. Follow it without measuring our own tween.
    const from = { width: dialog.offsetWidth, height: dialog.offsetHeight }
    target = next
    cancelAnimation()
    setTargetSize()
    if (reducedMotion.matches || (from.width === next.width && from.height === next.height)) return
    animation = dialog.animate(
      [dimensions(from), dimensions(next)],
      { duration: SHARED_MORPH_DURATION, easing: SHARED_MORPH_EASING },
    )
  })

  observer.observe(content, { box: 'border-box' })
  reducedMotion.addEventListener('change', cancelAnimation)
  return () => {
    observer.disconnect()
    reducedMotion.removeEventListener('change', cancelAnimation)
    cancelAnimation()
    dialog.style.width = previousWidth
    dialog.style.height = previousHeight
  }
}

export function animateSharedContainerResize(container: HTMLElement, previousRect: { width: number; height: number }) {
  if (prefersReducedMotion() || typeof container.animate !== 'function') return
  const nextRect = container.getBoundingClientRect()
  if (previousRect.width === 0 || previousRect.height === 0 || nextRect.width === 0 || nextRect.height === 0) return
  const dw = Math.abs(nextRect.width - previousRect.width)
  const dh = Math.abs(nextRect.height - previousRect.height)
  if (dw < 4 && dh < 4) return

  const anim = container.animate(
    [
      { width: `${previousRect.width}px`, height: `${previousRect.height}px` },
      { width: `${nextRect.width}px`, height: `${nextRect.height}px` },
    ],
    { duration: POPUP_SPRING_DURATION, easing: SHARED_MORPH_EASING },
  )
  anim.addEventListener('finish', () => {
    container.style.removeProperty('width')
    container.style.removeProperty('height')
  }, { once: true })
}
