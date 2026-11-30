import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode, Ref } from 'react'
import { Button } from './Button'
import './segmented-toggle.css'

export interface SegmentedToggleOption<T extends string = string> {
  value: T
  label?: ReactNode
  icon?: ReactNode
  badge?: ReactNode
  disabled?: boolean
  title?: string
  ariaLabel?: string
  buttonRef?: Ref<HTMLButtonElement>
}

export interface SegmentedToggleProps<T extends string = string> {
  options: readonly SegmentedToggleOption<T>[]
  value: T | null | undefined
  onValueChange: (value: T) => void
  ariaLabel?: string
  role?: 'group' | 'tablist'
  size?: 'sm' | 'md'
  layout?: 'inline' | 'equal' | 'grid'
  /** 'active' (default): reveal icon only on the active tab when a text label is present; 'always': keep icons visible. */
  iconVisibility?: 'active' | 'always'
  disabled?: boolean
  className?: string
}

// Damped harmonic spring tuned for crisp, smooth slide & width morph (~290ms settle, ~0.7% gentle finish).
const SPRING_STIFFNESS = 460
const SPRING_DAMPING = 36
const SPRING_MASS = 1
const MAX_FRAME_DT = 0.05
const MAX_SUBSTEP = 0.004
const POSITION_EPSILON = 0.08
const VELOCITY_EPSILON = 0.15
const LAYOUT_TRACK_MS = 320

interface AxisSpring {
  pos: number
  vel: number
  target: number
}

interface IndicatorMotion {
  x: AxisSpring
  y: AxisSpring
  w: AxisSpring
  h: AxisSpring
  visible: boolean
  ready: boolean
  lastValue: string | null | undefined
  trackUntil: number
  rafId: number
  lastTime: number
}

function stepAxis(axis: AxisSpring, dt: number): boolean {
  let remaining = dt
  while (remaining > 0) {
    const h = Math.min(remaining, MAX_SUBSTEP)
    const force = SPRING_STIFFNESS * (axis.target - axis.pos) - SPRING_DAMPING * axis.vel
    axis.vel += (force / SPRING_MASS) * h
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

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (!ref) return
  if (typeof ref === 'function') ref(value)
  else (ref as { current: T | null }).current = value
}

export function SegmentedToggle<T extends string = string>({
  options,
  value,
  onValueChange,
  ariaLabel,
  role = 'group',
  size = 'md',
  layout = 'inline',
  iconVisibility = 'active',
  disabled = false,
  className,
}: SegmentedToggleProps<T>) {
  const trackRef = useRef<HTMLDivElement>(null)
  const indicatorRef = useRef<HTMLSpanElement>(null)
  const buttonMapRef = useRef(new Map<string, HTMLButtonElement>())
  const activeValueRef = useRef<T | null | undefined>(value)
  activeValueRef.current = value

  const [pressedActive, setPressedActive] = useState(false)
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  )

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReducedMotion(media.matches)
    onChange()
    media.addEventListener?.('change', onChange)
    return () => media.removeEventListener?.('change', onChange)
  }, [])

  const motionRef = useRef<IndicatorMotion>({
    x: { pos: 0, vel: 0, target: 0 },
    y: { pos: 0, vel: 0, target: 0 },
    w: { pos: 0, vel: 0, target: 0 },
    h: { pos: 0, vel: 0, target: 0 },
    visible: false,
    ready: false,
    lastValue: undefined,
    trackUntil: 0,
    rafId: 0,
    lastTime: 0,
  })

  const measureActive = useCallback(() => {
    const track = trackRef.current
    const current = activeValueRef.current
    if (!track || current == null) return null
    const button = buttonMapRef.current.get(current)
    if (!button || !button.isConnected) return null
    const cRect = track.getBoundingClientRect()
    const aRect = button.getBoundingClientRect()
    if (cRect.width === 0 || cRect.height === 0 || aRect.width === 0 || aRect.height === 0) return null
    const scaleX = track.offsetWidth > 0 ? cRect.width / track.offsetWidth : 1
    const scaleY = track.offsetHeight > 0 ? cRect.height / track.offsetHeight : 1
    const cs = getComputedStyle(track)
    const bLeft = Number.parseFloat(cs.borderLeftWidth) || 0
    const bTop = Number.parseFloat(cs.borderTopWidth) || 0
    return {
      x: (aRect.left - cRect.left) / scaleX - bLeft + track.scrollLeft,
      y: (aRect.top - cRect.top) / scaleY - bTop + track.scrollTop,
      w: aRect.width / scaleX,
      h: aRect.height / scaleY,
    }
  }, [])

  const paintIndicator = useCallback(() => {
    const indicator = indicatorRef.current
    const track = trackRef.current
    if (!indicator || !track) return
    const m = motionRef.current
    if (m.ready) track.dataset.ready = 'true'
    track.dataset.hasActive = m.visible ? 'true' : 'false'
    indicator.style.transform = `translate3d(${m.x.pos.toFixed(2)}px, ${m.y.pos.toFixed(2)}px, 0)`
    indicator.style.width = `${Math.max(0, m.w.pos).toFixed(2)}px`
    indicator.style.height = `${Math.max(0, m.h.pos).toFixed(2)}px`
    indicator.style.opacity = m.visible ? '1' : '0'
  }, [])

  const stopLoop = useCallback(() => {
    const m = motionRef.current
    if (m.rafId) {
      cancelAnimationFrame(m.rafId)
      m.rafId = 0
      m.lastTime = 0
    }
  }, [])

  const startLoop = useCallback(() => {
    const m = motionRef.current
    if (m.rafId) return
    const tick = (now: number) => {
      m.rafId = 0
      const rawDt = m.lastTime ? (now - m.lastTime) / 1000 : 1 / 60
      m.lastTime = now
      const dt = Math.min(Math.max(rawDt, 0.001), MAX_FRAME_DT)

      const rect = measureActive()
      if (rect) {
        m.x.target = rect.x
        m.y.target = rect.y
        m.w.target = rect.w
        m.h.target = rect.h
      } else {
        m.visible = false
        paintIndicator()
        m.lastTime = 0
        return
      }

      const movingX = stepAxis(m.x, dt)
      const movingY = stepAxis(m.y, dt)
      const movingW = stepAxis(m.w, dt)
      const movingH = stepAxis(m.h, dt)
      paintIndicator()

      if (movingX || movingY || movingW || movingH || now < m.trackUntil) {
        m.rafId = requestAnimationFrame(tick)
      } else {
        m.lastTime = 0
      }
    }
    m.lastTime = performance.now()
    m.rafId = requestAnimationFrame(tick)
  }, [measureActive, paintIndicator])

  const syncIndicator = useCallback((allowAnimate: boolean) => {
    const m = motionRef.current
    const current = activeValueRef.current
    const rect = measureActive()
    if (!rect) {
      stopLoop()
      m.visible = false
      m.lastValue = current
      paintIndicator()
      return
    }

    const changed = current !== m.lastValue
    const shouldAnimate = allowAnimate && changed && m.ready && m.visible && !reducedMotion
    m.lastValue = current
    m.visible = true
    m.ready = true

    if (shouldAnimate) {
      m.x.target = rect.x
      m.y.target = rect.y
      m.w.target = rect.w
      m.h.target = rect.h
      m.trackUntil = performance.now() + LAYOUT_TRACK_MS
      paintIndicator()
      startLoop()
    } else if (!m.rafId || !allowAnimate) {
      stopLoop()
      snapAxis(m.x, rect.x)
      snapAxis(m.y, rect.y)
      snapAxis(m.w, rect.w)
      snapAxis(m.h, rect.h)
      paintIndicator()
    } else {
      m.x.target = rect.x
      m.y.target = rect.y
      m.w.target = rect.w
      m.h.target = rect.h
    }
  }, [measureActive, paintIndicator, reducedMotion, startLoop, stopLoop])

  const optionKey = options.map(item => item.value).join('\u0000')

  useLayoutEffect(() => {
    syncIndicator(true)
  }, [value, optionKey, size, layout, syncIndicator])

  useEffect(() => {
    setPressedActive(false)
  }, [value])

  useEffect(() => {
    const track = trackRef.current
    if (!track || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      const m = motionRef.current
      if (m.rafId) {
        const rect = measureActive()
        if (rect) {
          m.x.target = rect.x
          m.y.target = rect.y
          m.w.target = rect.w
          m.h.target = rect.h
        }
      } else {
        syncIndicator(false)
      }
    })
    observer.observe(track)
    for (const btn of buttonMapRef.current.values()) observer.observe(btn)
    const onResize = () => syncIndicator(false)
    window.addEventListener('resize', onResize, { passive: true })
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', onResize)
    }
  }, [optionKey, measureActive, syncIndicator])

  useEffect(() => stopLoop, [stopLoop])

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (role !== 'tablist') return
    const enabled = options
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => !disabled && !item.disabled)
    if (!enabled.length) return
    const pos = enabled.findIndex(({ idx }) => idx === index)
    if (pos < 0) return
    let nextPos = -1
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextPos = (pos + 1) % enabled.length
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextPos = (pos + enabled.length - 1) % enabled.length
    else if (event.key === 'Home') nextPos = 0
    else if (event.key === 'End') nextPos = enabled.length - 1
    if (nextPos < 0) return
    event.preventDefault()
    const target = enabled[nextPos].item
    onValueChange(target.value)
    buttonMapRef.current.get(target.value)?.focus()
  }

  const rootClassName = className ? `reui-segmented-toggle ${className}` : 'reui-segmented-toggle'

  return (
    <div
      ref={trackRef}
      role={role}
      aria-label={ariaLabel}
      data-slot="segmented-toggle"
      data-size={size}
      data-layout={layout}
      data-pressed-active={pressedActive ? 'true' : undefined}
      className={rootClassName}
    >
      <span ref={indicatorRef} className="reui-segmented-indicator" aria-hidden="true" />
      {options.map((option, index) => {
        const active = value === option.value
        const itemDisabled = disabled || !!option.disabled
        const hasLabel = option.label !== undefined && option.label !== null && option.label !== ''
        const hasIcon = option.icon !== undefined && option.icon !== null
        const revealMode = hasIcon && hasLabel && iconVisibility === 'active' ? 'active' : 'always'

        return (
          <Button
            key={option.value}
            ref={node => {
              if (node) buttonMapRef.current.set(option.value, node)
              else buttonMapRef.current.delete(option.value)
              assignRef(option.buttonRef, node)
            }}
            type="button"
            variant="ghost"
            size="content"
            role={role === 'tablist' ? 'tab' : undefined}
            aria-selected={role === 'tablist' ? active : undefined}
            aria-pressed={role === 'group' ? active : undefined}
            tabIndex={role === 'tablist' ? (active ? 0 : -1) : undefined}
            aria-label={option.ariaLabel}
            title={option.title}
            disabled={itemDisabled}
            data-slot="segmented-toggle-item"
            data-active={active ? 'true' : 'false'}
            data-icon-only={hasIcon && !hasLabel ? 'true' : undefined}
            data-icon-reveal={hasIcon ? revealMode : undefined}
            className="reui-segmented-item"
            onClick={() => {
              if (!itemDisabled) onValueChange(option.value)
            }}
            onKeyDown={event => handleKeyDown(event, index)}
            onPointerLeave={() => {
              if (pressedActive) setPressedActive(false)
            }}
            onPointerDown={() => {
              if (active && !itemDisabled) setPressedActive(true)
            }}
            onPointerUp={() => {
              if (pressedActive) setPressedActive(false)
            }}
            onPointerCancel={() => {
              if (pressedActive) setPressedActive(false)
            }}
          >
            {hasIcon && (
              <span className="reui-segmented-icon-slot" aria-hidden="true">
                <span className="reui-segmented-icon-inner">{option.icon}</span>
              </span>
            )}
            {hasLabel && <span className="reui-segmented-label">{option.label}</span>}
            {option.badge !== undefined && option.badge !== null && option.badge !== false && (
              <span className="reui-segmented-badge">{option.badge}</span>
            )}
          </Button>
        )
      })}
    </div>
  )
}
