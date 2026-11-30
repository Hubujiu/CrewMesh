// ReUI-compatible Slider wrapper over Radix UI Slider.
import type { ComponentProps } from 'react'
import { Slider as SliderPrimitive } from 'radix-ui'

export function Slider({ className, ...props }: ComponentProps<typeof SliderPrimitive.Root>) {
  return <SliderPrimitive.Root data-slot="slider" className={['reui-slider', className].filter(Boolean).join(' ')} {...props} />
}

export function SliderTrack({ className, ...props }: ComponentProps<typeof SliderPrimitive.Track>) {
  return <SliderPrimitive.Track data-slot="slider-track" className={['reui-slider-track', className].filter(Boolean).join(' ')} {...props} />
}

export function SliderRange({ className, ...props }: ComponentProps<typeof SliderPrimitive.Range>) {
  return <SliderPrimitive.Range data-slot="slider-range" className={['reui-slider-range', className].filter(Boolean).join(' ')} {...props} />
}

export function SliderThumb({ className, ...props }: ComponentProps<typeof SliderPrimitive.Thumb>) {
  return <SliderPrimitive.Thumb data-slot="slider-thumb" className={['reui-slider-thumb', className].filter(Boolean).join(' ')} {...props} />
}
