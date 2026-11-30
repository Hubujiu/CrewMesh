import { useEffect, useState, type ReactNode } from 'react'
import { Button } from './Button'
import { ChevronDown } from './icons'
import './ai-primitives.css'

const DRIVE_DELAYS_MS = [
  90, 180, 270,
  0, 90, 180,
  90, 180, 270,
]

const ORBIT_ORDER = [0, 1, 2, 5, 8, 7, 6, 3]
const ORBIT_DELAYS_MS = Array.from({ length: 9 }, (_, index) => {
  const pos = ORBIT_ORDER.indexOf(index)
  return pos === -1 ? 0 : pos * 110
})

export function formatElapsedSeconds(ms: number): string {
  const safe = Math.max(0, ms)
  const totalSeconds = safe / 1000
  if (totalSeconds < 60) return `${totalSeconds.toFixed(1)}s`
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = (totalSeconds % 60).toFixed(1)
  return `${minutes}m ${seconds}s`
}

export function useElapsedMs(startedAt: number | undefined, active: boolean): number | undefined {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active || startedAt === undefined || !Number.isFinite(startedAt)) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 100)
    return () => window.clearInterval(timer)
  }, [active, startedAt])
  if (startedAt === undefined || !Number.isFinite(startedAt)) return undefined
  return Math.max(0, now - startedAt)
}

export function PixelLoader({
  variant = 'drive',
  size = 'md',
}: {
  variant?: 'drive' | 'dots' | 'orbit'
  size?: 'sm' | 'md'
}) {
  const delays = variant === 'orbit' ? ORBIT_DELAYS_MS : DRIVE_DELAYS_MS
  return (
    <span className="bui-pixel-grid" data-variant={variant} data-size={size} aria-hidden="true">
      {delays.map((delay, index) => (
        <i
          key={index}
          className="bui-pixel-cell"
          data-center={variant === 'orbit' && index === 4 ? 'true' : undefined}
          style={{ animationDelay: `${delay}ms` }}
        />
      ))}
    </span>
  )
}

export function LoadingStatus({
  label,
  variant = 'drive',
  startedAt,
  active = true,
  className,
}: {
  label: string
  variant?: 'drive' | 'dots' | 'orbit'
  startedAt?: number
  active?: boolean
  className?: string
}) {
  const elapsedMs = useElapsedMs(startedAt, active)
  return (
    <div className={['bui-loading-state', className].filter(Boolean).join(' ')} role="status" aria-live="polite">
      <PixelLoader variant={variant} />
      <span className="bui-shimmer-text">{label}</span>
      {elapsedMs !== undefined && <span className="bui-elapsed-time">{formatElapsedSeconds(elapsedMs)}</span>}
    </div>
  )
}

export function SparkleMark({ size = 15 }: { size?: number }) {
  return (
    <svg className="bui-sparkle" width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M8 1.5L9.45 6.05L14 7.5L9.45 8.95L8 13.5L6.55 8.95L2 7.5L6.55 6.05L8 1.5Z" />
    </svg>
  )
}

export function MiniSpinner() {
  return <span className="bui-mini-spinner" aria-hidden="true" />
}

export function ThinkingTrace({
  label,
  state,
  startedAt,
  defaultOpen = false,
  children,
}: {
  label: string
  state: 'thinking' | 'completed' | 'interrupted'
  startedAt?: number
  defaultOpen?: boolean
  children?: ReactNode
}) {
  const hasContent = children !== undefined && children !== null && children !== false
  const [open, setOpen] = useState(defaultOpen)
  const [userToggled, setUserToggled] = useState(false)
  const thinking = state === 'thinking'
  const elapsedMs = useElapsedMs(startedAt, thinking)

  useEffect(() => {
    if (!userToggled) setOpen(defaultOpen)
  }, [defaultOpen, userToggled])

  return (
    <div className="bui-thinking" data-state={state} aria-label={label}>
      {hasContent ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="bui-thinking-trigger"
          aria-expanded={open}
          onClick={() => {
            setUserToggled(true)
            setOpen(value => !value)
          }}
        >
          <SparkleMark />
          <span key={state} className={thinking ? 'bui-thinking-label bui-shimmer-text' : 'bui-thinking-label'}>
            {label}
          </span>
          {thinking && elapsedMs !== undefined && (
            <span className="bui-elapsed-time">{formatElapsedSeconds(elapsedMs)}</span>
          )}
          <ChevronDown size={14} className="bui-thinking-chevron" aria-hidden="true" />
        </Button>
      ) : (
        <div className="bui-thinking-trigger" data-static="true" role="status">
          <SparkleMark />
          <span className={thinking ? 'bui-thinking-label bui-shimmer-text' : 'bui-thinking-label'}>{label}</span>
          {thinking && elapsedMs !== undefined && (
            <span className="bui-elapsed-time">{formatElapsedSeconds(elapsedMs)}</span>
          )}
        </div>
      )}
      {hasContent && (
        <div className="bui-thinking-collapse" data-open={open ? 'true' : 'false'}>
          <div className="bui-thinking-collapse-inner">
            <div className="bui-thinking-body">
              <span className="bui-thinking-guide" aria-hidden="true" />
              <div className="bui-thinking-prose">{children}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
