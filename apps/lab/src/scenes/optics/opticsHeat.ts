// Optics heat — each specimen block's paint rate, as the scope lens reads it.

import * as THREE from 'three'
import { paintStats } from '@petepetrash/munari/advanced'
import { SCOPE_RECTS } from './opticsNodes'
import { SPECIMENS, clamp, worldCenter } from './opticsSheet'

/** One block's paint history: the last raw count, and its rate as an EMA. */
export interface HeatEntry {
  paints: number
  ema: number
}

/** Advances every block's paint-rate average and returns the total rate of
 *  the blocks currently under the glass. */
export function accumulateHeat(
  heat: Map<string, HeatEntry>,
  covered: readonly string[],
  alpha: number,
  dt: number,
): number {
  let underGlass = 0
  for (const s of paintStats()) {
    const prev = heat.get(s.label) ?? { paints: s.paints, ema: 0 }
    const rate = (s.paints - prev.paints) / dt
    const ema = prev.ema + alpha * (rate - prev.ema)
    heat.set(s.label, { paints: s.paints, ema })
    if (covered.includes(s.label)) underGlass += ema
  }
  return underGlass
}

// The lens ramp is log2(1 + count) / log2(17); at a count of 0.01 it is 0.0035,
// under one 8-bit colour step (1/255), so a smaller count draws nothing new.
export const HEAT_FLOOR = 0.01

/** Whether any block's heat still decays to a visible change. */
export function heatIsVisible(heat: ReadonlyMap<string, HeatEntry>, win: number): boolean {
  for (const entry of heat.values()) {
    if (entry.ema * win >= HEAT_FLOOR) return true
  }
  return false
}

/** Uploads each specimen's box and its heat. An empty slot is a zero rect,
 *  which the shader reads as "no block here". */
export function writeHeatRects(
  rects: THREE.Vector4[],
  heatSlots: number[],
  heat: Map<string, HeatEntry>,
  win: number,
) {
  for (let i = 0; i < SCOPE_RECTS; i++) {
    const b = SPECIMENS[i]
    const slot = rects[i]
    if (!b) {
      slot.set(0, 0, 0, 0)
      heatSlots[i] = 0
      continue
    }
    const [cx, cy] = worldCenter(b)
    slot.set(cx, cy, b.w / 2, b.h / 2)
    // Counts, not rates: one paint should be visible, sixteen should
    // saturate, and a log ramp is the only thing that does both.
    const count = (heat.get(b.id)?.ema ?? 0) * win
    heatSlots[i] = clamp(Math.log2(1 + count) / Math.log2(17), 0, 1)
  }
}
