import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from './ui-kit/Button'
import { ChevronLeft, ChevronRight } from './ui-kit/icons'
import {
  scrollHorizontalContainer,
  setHorizontalArrowHover,
  subscribeHorizontalHover,
  type HorizontalHoverState,
} from './scroll-surface'

export function HorizontalScrollControls() {
  const [state, setState] = useState<HorizontalHoverState | null>(null)

  useEffect(() => subscribeHorizontalHover(setState), [])

  if (!state || (!state.canScrollLeft && !state.canScrollRight)) return null
  if (typeof document === 'undefined') return null

  const size = state.compact ? 24 : 30
  const inset = state.compact ? 4 : 8
  const leftPos = Math.round(state.left + inset)
  const rightPos = Math.round(state.right - size - inset)
  const topPos = Math.round(state.centerY)
  const target = state.portalContainer ?? document.body

  return createPortal(
    <>
      {state.canScrollLeft && (
        <Button
          type="button"
          variant="outline"
          mode="icon"
          data-scroll-x-arrow="true"
          data-compact={state.compact ? 'true' : undefined}
          className="scroll-x-arrow scroll-x-arrow-left"
          aria-label="向左滚动"
          title="向左滚动"
          style={{ left: `${leftPos}px`, top: `${topPos}px` }}
          onMouseDown={event => event.preventDefault()}
          onPointerEnter={() => setHorizontalArrowHover(true)}
          onPointerLeave={() => setHorizontalArrowHover(false)}
          onClick={() => scrollHorizontalContainer(state.element, -1)}
        >
          <ChevronLeft size={state.compact ? 14 : 16} aria-hidden="true" />
        </Button>
      )}
      {state.canScrollRight && (
        <Button
          type="button"
          variant="outline"
          mode="icon"
          data-scroll-x-arrow="true"
          data-compact={state.compact ? 'true' : undefined}
          className="scroll-x-arrow scroll-x-arrow-right"
          aria-label="向右滚动"
          title="向右滚动"
          style={{ left: `${rightPos}px`, top: `${topPos}px` }}
          onMouseDown={event => event.preventDefault()}
          onPointerEnter={() => setHorizontalArrowHover(true)}
          onPointerLeave={() => setHorizontalArrowHover(false)}
          onClick={() => scrollHorizontalContainer(state.element, 1)}
        >
          <ChevronRight size={state.compact ? 14 : 16} aria-hidden="true" />
        </Button>
      )}
    </>,
    target,
  )
}
