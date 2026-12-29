// Glass uploads — what one panel's shapes, ripples and glows put in the
// glass shader's uniform slots.
//
// Ownership: these fill slots and return how many they used. The material
// owns the slots; the compositor in `glassSdf.tsx` decides when to fill them.

import type * as THREE from 'three'
import type { createGlassSdfValues } from './glassSdfNodes'
import { MAX_BLOBS, MAX_GLOWS, MAX_RECTS, MAX_RIPPLES, rippleRetirement, type GlassBlob, type GlassGlow, type GlassParams, type GlassRect, type GlassRipple } from './glassSdfTuning'

/** Fills the ripple uniform slots newest-first and returns how many it used.
 *
 *  NEWEST first because the array is chronological: walking it forwards
 *  spends the budget on the oldest — the faintest, nearly-retired ripples —
 *  and silently drops the fresh ones a viewer is actually watching. That was
 *  harmless while every emitter capped its own array at MAX_RIPPLES; a
 *  satellite laying down a wake as it crosses does not, so the policy has to
 *  live here, where the budget is. */
export function uploadRipples(
  slots: THREE.Vector4[],
  vels: THREE.Vector2[],
  srcs: number[],
  ripples: readonly GlassRipple[],
  q: GlassParams,
  now: number,
): number {
  if (q.rippleAmp <= 0) return 0
  let nr = 0
  for (let k = ripples.length - 1; k >= 0 && nr < MAX_RIPPLES; k--) {
    const rp = ripples[k]
    if (!rp) continue
    const age = now - rp.t0
    if (age < 0 || age > q.rippleLife) continue
    // The retirement window folds into the amplitude here — one multiply per
    // ripple per frame instead of per pixel, and it keeps the shader's loop
    // describing physics only.
    const fade = rippleRetirement(age, q.rippleLife)
    if (fade <= 0) continue
    vels[nr]?.set(rp.vx ?? 0, rp.vy ?? 0)
    srcs[nr] = Math.max(rp.src ?? q.rippleSource, 1e-4)
    slots[nr++]?.set(rp.x, rp.y, age, rp.amp * q.rippleAmp * fade)
  }
  return nr
}

/** Stamps any glow with `t0 < 0` against `now`, then fills the glow uniform
 *  slots. Stamping here covers spillover arrays as well as direct targets so
 *  unstamped entries never age past `glowLife` in silence. */
export function uploadGlows(
  slots: THREE.Vector4[],
  glows: GlassGlow[],
  q: GlassParams,
  now: number,
): number {
  for (const gw of glows) if (gw.t0 < 0) gw.t0 = now
  if (q.glowAmp <= 0) return 0
  let ng = 0
  for (const gw of glows) {
    if (ng >= MAX_GLOWS) break
    const age = now - gw.t0
    if (age < 0 || age > q.glowLife) continue
    slots[ng++]?.set(gw.x, gw.y, age, gw.amp * q.glowAmp)
  }
  return ng
}

export function uploadPanelShapes(
  u: ReturnType<typeof createGlassSdfValues>,
  blobs: readonly GlassBlob[],
  rects: readonly GlassRect[],
): void {
  const nb = Math.min(blobs.length, MAX_BLOBS)
  for (let i = 0; i < nb; i++) {
    const b = blobs[i]
    if (b) u.blobSlots[i]?.set(b.x, b.y, b.r)
  }
  u.blobCount.value = nb
  const nq = Math.min(rects.length, MAX_RECTS)
  for (let i = 0; i < nq; i++) {
    const r = rects[i]
    if (!r) continue
    u.rectSlots[i]?.set(r.x, r.y, r.hw, r.hh)
    // Clamp radius to smaller half-extent so sdRoundRect never inverts when animated.
    u.rectRadii[i] = Math.min(r.r, Math.min(r.hw, r.hh))
  }
  u.rectCount.value = nq
}
