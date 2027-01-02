// Canvas pointer helpers — guarded inline style writes and topmost hit checks
// shared by `gpuPointerGate.ts`. Keeping style writes idempotent avoids
// dirtying layout or style on every pointermove when nothing changed.
//
// Ownership: `@petepetrash/munari/gpu`.

import type { RegisteredSurface } from './host'

// A touch has no hover, so nothing moves the pointer off a Surface between
// two taps. A canvas left armed after a tap on a relay Surface took every
// later tap over the whole canvas: a control beneath it never saw pointerdown
// or click (2 of 2 taps lost, Chrome 159, 2026-12-05). Only a pointer that can
// hover arms the canvas between presses; a press holds it through its claim.
export const canHover = (sample: { readonly pointerType: string }): boolean => sample.pointerType !== 'touch'

export const hostTakes = (surface: RegisteredSurface, target: EventTarget | null): boolean =>
  target instanceof Node && surface.sourceHost()?.contains(target) === true

// A `<select>` of the surface can stand in front of the canvas, over the place
// it is drawn (selectUnderMouse.ts). That point still counts as the canvas's.
export function canvasIsTopmostAt(canvas: HTMLCanvasElement, surface: RegisteredSurface, x: number, y: number): boolean {
  const prev = canvas.style.pointerEvents
  const needsWrite = prev !== 'auto'
  if (needsWrite) canvas.style.pointerEvents = 'auto'
  const top = document.elementFromPoint(x, y)
  if (needsWrite) canvas.style.pointerEvents = prev
  return top instanceof Node && (canvas.contains(top) || hostTakes(surface, top))
}

export function setCanvasCursor(canvas: HTMLCanvasElement, cursor: string): void {
  if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor
}

export function setCanvasSolid(canvas: HTMLCanvasElement, pointerMode: 'scene' | 'surfaces', solid: boolean): void {
  if (pointerMode === 'scene') return
  const next = solid ? 'auto' : 'none'
  if (canvas.style.pointerEvents !== next) canvas.style.pointerEvents = next
  if (!solid) setCanvasCursor(canvas, '')
}
