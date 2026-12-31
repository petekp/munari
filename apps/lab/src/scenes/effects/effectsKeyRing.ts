// Key ring effect — an effect of a page's own, made with `defineSurfaceEffect`.

import { defineSurfaceEffect } from '@petepetrash/munari/gpu'
import type { KeyRingUniforms } from './effectsKeyRing.material.gen'

interface KeyRingOptions {
  readonly color: readonly [number, number, number]
  /** CSS px. */
  readonly width?: number
}

const GAP_PX = 5
const WIDEST_PX = 8

export const keyRing = defineSurfaceEffect<KeyRingOptions, KeyRingUniforms>({
  name: 'keyRing',
  stage: 'behind',
  reach: GAP_PX + WIDEST_PX + 1,
  material: async () => (await import('./effectsKeyRing.material.gen')).keyRingManifest,
  uniforms: ({ color, width = 3 }) => ({ color, width: Math.min(width, WIDEST_PX), gap: GAP_PX }),
})
