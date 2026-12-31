// Key ring effect on `/gpu` — the lab's ring, whose code can be kept from
// arriving, and a ring whose own code throws.

import { defineSurfaceEffect } from '@petepetrash/munari/gpu'
import type { KeyRingUniforms } from '../../apps/lab/src/scenes/effects/effectsKeyRing.material.gen'
import { arrival } from './arrival'

const WIDTH_PX = 3
const GAP_PX = 5

const loadManifest = async () => (await import('../../apps/lab/src/scenes/effects/effectsKeyRing.material.gen')).keyRingManifest

export const keyRing = defineSurfaceEffect<Pick<KeyRingUniforms, 'color'>, KeyRingUniforms>({
  name: 'keyRing',
  stage: 'behind',
  reach: GAP_PX + WIDTH_PX + 1,
  async material() {
    await arrival
    return loadManifest()
  },
  uniforms: ({ color }) => ({ color, width: WIDTH_PX, gap: GAP_PX }),
})

export const brokenRing = defineSurfaceEffect<Record<string, never>, KeyRingUniforms>({
  name: 'broken',
  stage: 'front',
  reach: 2 * GAP_PX,
  material: loadManifest,
  uniforms: () => { throw new Error('no such uniform') },
})
