// Key ring effect on three.js — the ring of keyRing.ts, written in TSL.

import { defineSurfaceEffect } from '@petepetrash/munari'
import { arrival } from './arrival'

export interface KeyRingOptions {
  readonly color: readonly [number, number, number]
  /** CSS px. */
  readonly width?: number
}

const GAP_PX = 5
const WIDEST_PX = 8

export const keyRing = defineSurfaceEffect<KeyRingOptions>({
  name: 'keyRing',
  stage: 'behind',
  reach: GAP_PX + WIDEST_PX + 1,
  async nodes() {
    await arrival
    return (await import('./threeKeyRingNodes')).keyRingNodes(GAP_PX)
  },
})
