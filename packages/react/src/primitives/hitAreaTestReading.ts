import { HIT_AREA_ATTRIBUTE } from '@munari/core'

export function hitAreaOf(canvas: HTMLCanvasElement): HTMLElement | null {
  const next = canvas.nextElementSibling
  return next instanceof HTMLElement && next.hasAttribute(HIT_AREA_ATTRIBUTE) ? next : null
}

export const canvasTakesPointer = (canvas: HTMLCanvasElement): boolean => hitAreaOf(canvas)?.style.pointerEvents === 'auto'

/** The box around the outlines the hit area is clipped to, or 'whole' when nothing clips it. */
export function hitAreaBounds(canvas: HTMLCanvasElement): readonly number[] | 'whole' {
  const clip = hitAreaOf(canvas)?.style.clipPath ?? ''
  if (clip === 'none') return 'whole'
  const numbers = (clip.match(/-?\d+(\.\d+)?/g) ?? []).map(Number)
  const xs = numbers.filter((_, i) => i % 2 === 0)
  const ys = numbers.filter((_, i) => i % 2 === 1)
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(Math.round)
}
