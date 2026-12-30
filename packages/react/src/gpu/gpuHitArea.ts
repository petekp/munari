// The hit area of a `/gpu` canvas — when it takes the pointer, and where
// (core/pointer/hitArea.ts).
//
// The law: with `pointerMode="surfaces"` the canvas itself never takes the pointer.
// Its hit area does, inside the outlines of the Surfaces while a pointer hovers one,
// and everywhere while a press is open. With `pointerMode="scene"` the canvas takes
// everything, and nothing here acts.
//
// Ownership: gpuPointerGate.ts says what the pointer is on. `gpuSurfaceHit.ts` finds the outlines.

import { createHitArea, hitPath } from '@munari/core'
import { hitOutlines } from './gpuSurfaceHit'
import type { GpuHost, RegisteredSurface } from './host'

interface GpuHitAreaOptions {
  readonly relays: (surface: RegisteredSurface) => boolean
  /** Whether a press on a Surface is still open, or a tap waits for its click. */
  readonly holdsPress: () => boolean
}

// A touch has no hover, so nothing moves the pointer off a Surface between
// two taps. A canvas left armed after a tap on a relay Surface took every
// later tap over the whole canvas: a control beneath it never saw pointerdown
// or click (2 of 2 taps lost, Chrome 159, 2026-12-05). Only a pointer that can
// hover arms the canvas between presses; a press holds it through its claim.
export const canHover = (sample: { readonly pointerType: string }): boolean => sample.pointerType !== 'touch'

export function createGpuHitArea(host: GpuHost, canvas: HTMLCanvasElement, pointerMode: 'scene' | 'surfaces', { relays, holdsPress }: GpuHitAreaOptions) {
  const area = pointerMode === 'surfaces' ? createHitArea(canvas) : null
  if (area) canvas.style.pointerEvents = 'none'

  const clear = () => {
    if (!area) return
    area.release()
    canvas.style.cursor = ''
  }

  return {
    clear,
    takeWhole: () => area?.take(null),
    isInsidePath: (target: EventTarget | null) => area?.isInsidePath(target) === true,
    /** Lets the canvas hear a pointer that points at a Surface and has no press open. */
    armAt(pointer: { readonly pointerType: string }, clientX: number, clientY: number) {
      if (!area) return
      if (holdsPress()) return area.take(null)
      if (!canHover(pointer)) return clear()
      const box = { width: canvas.offsetWidth, height: canvas.offsetHeight }
      const rect = canvas.getBoundingClientRect()
      const x = ((clientX - rect.left) / rect.width) * box.width
      const y = ((clientY - rect.top) / rect.height) * box.height
      area.take(hitPath(hitOutlines(host, box, relays), x, y))
    },
    dispose: () => area?.dispose(),
  }
}
