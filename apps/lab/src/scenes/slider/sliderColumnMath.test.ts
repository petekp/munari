// Verifies exact numerical parity between Slider's exported column-hoisted
// production vertex helper and the per-vertex fisheye helpers (including
// endsAtThumb clamping).

import { describe, expect, it } from 'vitest'
import { FISHEYE_DEFAULTS, fisheyeDisplace, fisheyeDisplaceX, fisheyeScale, fisheyeSlope } from '../fisheye/fisheyeLaw'
import { computeSliderPieceVertex } from './Slider'

describe('slider column-hoisted lens math', () => {
  it('matches per-vertex fisheye helpers within 1e-6 for both full and thumb-clamped pieces', () => {
    const mid = 42
    const top = 12
    const x0 = 30
    const P = FISHEYE_DEFAULTS
    for (const endsAtThumb of [false, true]) {
      for (const focus of [40, 280, 510]) {
        for (const amp of [1, 1.4, 2]) {
          const cache = { cols: new Map<number, { slope: number; lens: number; wx: number; scale: number }>() }
          for (const domX of [0, 17, 65, 180, 250, 390, 500]) {
            for (const domY of [0, 10, 30, 42, 72]) {
              const v = computeSliderPieceVertex(cache, domX, domY, x0, top, focus, amp, endsAtThumb)
              const x = endsAtThumb ? Math.min(domX + x0, focus) : domX + x0
              expect(Math.abs(v.slope - -fisheyeSlope(x, focus, amp, P))).toBeLessThanOrEqual(1e-6)
              expect(Math.abs(v.lens - (fisheyeScale(x, focus, amp, P) - 1) / (P.amplitude - 1))).toBeLessThanOrEqual(1e-6)
              expect(Math.abs(v.x - (fisheyeDisplace(x, focus, amp, P) - x0))).toBeLessThanOrEqual(1e-6)
              expect(Math.abs(v.y - (fisheyeDisplaceX(domY + top, x, mid, focus, amp, P) - top))).toBeLessThanOrEqual(1e-6)
            }
          }
        }
      }
    }
  })
})
