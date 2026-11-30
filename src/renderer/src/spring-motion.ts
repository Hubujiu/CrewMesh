import { observeLayoutChanges } from './layout-observer'

// Real-time spring physics controller for sliding selection indicators across CrewMesh.
// Damped harmonic oscillator: stiffness = 400, damping = 30, mass = 1 (zeta = 0.75, subtle ~2.8% overshoot).

export const SPRING_STIFFNESS = 400
export const SPRING_DAMPING = 30
export const SPRING_MASS = 1

const MAX_FRAME_DT = 0.05 // Cap dt on tab resume to 50ms
const MAX_SUBSTEP = 0.004 // 250Hz physics substeps for exact numerical stability
const POSITION_EPSILON = 0.08 // px
const VELOCITY_EPSILON = 0.15 // px/s

interface SpringGroupSpec {
  selector: string
  activeSelector: string
  mode: 'pill' | 'underline' | 'overlay'
}

const SPRING_GROUPS: readonly SpringGroupSpec[] = [
  { selector: '.rail', activeSelector: ':scope > .rail-button[aria-current="page"]', mode: 'pill' },
  { selector: '.home-nav', activeSelector: ':scope > .home-nav-item[aria-current="page"]', mode: 'pill' },
  { selector: '.conversation-list', activeSelector: ':scope > li > .history-button.selected', mode: 'pill' },
  { selector: '.product-space-links', activeSelector: ':scope > .home-nav-item[aria-current="page"]', mode: 'pill' },
  { selector: '.product-inbox-status', activeSelector: ':scope > [role="tab"][aria-selected="true"]', mode: 'overlay' },
  { selector: '.team-tabs', activeSelector: ':scope > [aria-current="page"]', mode: 'underline' },
  { selector: '.agent-detail-tabs', activeSelector: ':scope > [aria-pressed="true"]', mode: 'underline' },
  { selector: '.slash-command-tabs', activeSelector: ':scope > .slash-command-tab.active', mode: 'pill' },
]

interface AxisSpring {
  pos: number
  vel: number
  target: number
}

interface IndicatorState {
  container: HTMLElement
  spec: SpringGroupSpec
  x: AxisSpring
  y: AxisSpring
  w: AxisSpring
  h: AxisSpring
  lastActiveEl: Element | null
  visible: boolean
  animating: boolean
}

function stepAxis(axis: AxisSpring, dt: number): boolean {
  let remaining = dt
  while (remaining > 0) {
    const h = Math.min(remaining, MAX_SUBSTEP)
    const force = SPRING_STIFFNESS * (axis.target - axis.pos) - SPRING_DAMPING * axis.vel
    const acc = force / SPRING_MASS
    axis.vel += acc * h
    axis.pos += axis.vel * h
    remaining -= h
  }
  if (Math.abs(axis.target - axis.pos) < POSITION_EPSILON && Math.abs(axis.vel) < VELOCITY_EPSILON) {
    axis.pos = axis.target
    axis.vel = 0
    return false
  }
  return true
}

function snapAxis(axis: AxisSpring, value: number) {
  axis.pos = value
  axis.target = value
  axis.vel = 0
}

function measureTarget(container: HTMLElement, activeEl: Element) {
  const cRect = container.getBoundingClientRect()
  const aRect = activeEl.getBoundingClientRect()
  if (cRect.width === 0 || cRect.height === 0 || aRect.width === 0 || aRect.height === 0) {
    return null
  }
  const scaleX = container.offsetWidth > 0 ? cRect.width / container.offsetWidth : 1
  const scaleY = container.offsetHeight > 0 ? cRect.height / container.offsetHeight : 1
  const safeScaleX = Math.abs(scaleX) > 0.01 ? scaleX : 1
  const safeScaleY = Math.abs(scaleY) > 0.01 ? scaleY : 1
  const cs = getComputedStyle(container)
  const bLeft = Number.parseFloat(cs.borderLeftWidth) || 0
  const bTop = Number.parseFloat(cs.borderTopWidth) || 0
  const radius = getComputedStyle(activeEl).borderRadius
  return {
    x: (aRect.left - cRect.left) / safeScaleX - bLeft + container.scrollLeft,
    y: (aRect.top - cRect.top) / safeScaleY - bTop + container.scrollTop,
    w: aRect.width / safeScaleX,
    h: aRect.height / safeScaleY,
    radius,
  }
}

function applyVars(state: IndicatorState) {
  const { style } = state.container
  style.setProperty('--spring-x', `${state.x.pos.toFixed(2)}px`)
  style.setProperty('--spring-y', `${state.y.pos.toFixed(2)}px`)
  style.setProperty('--spring-w', `${Math.max(0, state.w.pos).toFixed(2)}px`)
  style.setProperty('--spring-h', `${Math.max(0, state.h.pos).toFixed(2)}px`)
}

let initialized = false

export function initSpringSliders(): () => void {
  if (initialized || typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {}
  }
  initialized = true

  const states = new Map<HTMLElement, IndicatorState>()
  const running = new Set<IndicatorState>()
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  let rafId = 0
  let lastFrameTime = 0

  function tick(now: number) {
    rafId = 0
    const rawDt = lastFrameTime ? (now - lastFrameTime) / 1000 : 1 / 60
    lastFrameTime = now
    const dt = Math.min(Math.max(rawDt, 0.001), MAX_FRAME_DT)

    for (const state of [...running]) {
      if (!state.container.isConnected) {
        running.delete(state)
        states.delete(state.container)
        continue
      }
      const movingX = stepAxis(state.x, dt)
      const movingY = stepAxis(state.y, dt)
      const movingW = stepAxis(state.w, dt)
      const movingH = stepAxis(state.h, dt)
      applyVars(state)
      if (!movingX && !movingY && !movingW && !movingH) {
        state.animating = false
        running.delete(state)
      }
    }

    if (running.size > 0) {
      rafId = requestAnimationFrame(tick)
    } else {
      lastFrameTime = 0
    }
  }

  function ensureRunning(state: IndicatorState) {
    state.animating = true
    running.add(state)
    if (!rafId) {
      lastFrameTime = performance.now()
      rafId = requestAnimationFrame(tick)
    }
  }

  function updateContainer(state: IndicatorState, allowAnimate: boolean) {
    const { container, spec } = state
    if (!container.isConnected) {
      running.delete(state)
      states.delete(container)
      return
    }

    let activeEl: Element | null = null
    try {
      activeEl = container.querySelector(spec.activeSelector)
    } catch {
      activeEl = null
    }

    if (!activeEl) {
      state.visible = false
      state.lastActiveEl = null
      state.animating = false
      running.delete(state)
      container.dataset.springActive = 'false'
      return
    }

    const rect = measureTarget(container, activeEl)
    if (!rect) {
      return
    }

    if (rect.radius && rect.radius !== '0px') {
      container.style.setProperty('--spring-r', rect.radius)
    }

    const changed = activeEl !== state.lastActiveEl
    const shouldAnimate =
      allowAnimate &&
      changed &&
      state.visible &&
      !reducedMotion.matches

    state.lastActiveEl = activeEl
    state.visible = true
    container.dataset.springReady = 'true'
    container.dataset.springActive = 'true'

    if (shouldAnimate) {
      state.x.target = rect.x
      state.y.target = rect.y
      state.w.target = rect.w
      state.h.target = rect.h
      ensureRunning(state)
    } else if (!state.animating || !allowAnimate) {
      snapAxis(state.x, rect.x)
      snapAxis(state.y, rect.y)
      snapAxis(state.w, rect.w)
      snapAxis(state.h, rect.h)
      state.animating = false
      running.delete(state)
      applyVars(state)
    } else {
      // Mid-animation layout update (e.g., active item resized slightly)
      state.x.target = rect.x
      state.y.target = rect.y
      state.w.target = rect.w
      state.h.target = rect.h
    }
  }

  const resizeObserver = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(entries => {
        for (const entry of entries) {
          const state = states.get(entry.target as HTMLElement)
          if (state) updateContainer(state, false)
        }
      })
    : null

  const groupSelector = SPRING_GROUPS.map(group => group.selector).join(', ')
  const mutationObserver = observeLayoutChanges(groupSelector,
    ['aria-current', 'aria-pressed', 'aria-selected', 'data-state', 'class'], (elements, removed) => {
      if (removed) for (const [el, state] of states) {
        if (el.isConnected) continue
        resizeObserver?.unobserve(el)
        running.delete(state)
        states.delete(el)
      }
      for (const el of elements) {
        const existing = states.get(el)
        if (existing) { updateContainer(existing, true); continue }
        const spec = SPRING_GROUPS.find(group => el.matches(group.selector))
        if (!spec) continue
        const state: IndicatorState = {
          container: el, spec,
          x: { pos: 0, vel: 0, target: 0 }, y: { pos: 0, vel: 0, target: 0 },
          w: { pos: 0, vel: 0, target: 0 }, h: { pos: 0, vel: 0, target: 0 },
          lastActiveEl: null, visible: false, animating: false,
        }
        el.dataset.springGroup = spec.mode
        states.set(el, state)
        resizeObserver?.observe(el)
        updateContainer(state, false)
      }
    })
  const onResize = () => { for (const state of states.values()) updateContainer(state, false) }
  window.addEventListener('resize', onResize, { passive: true })

  return () => {
    mutationObserver.disconnect()
    resizeObserver?.disconnect()
    window.removeEventListener('resize', onResize)
    if (rafId) cancelAnimationFrame(rafId)
    states.clear()
    running.clear()
    initialized = false
  }
}
