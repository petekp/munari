// The source texture — the three texture a DOM source uploads into, set up
// before any material sees it, and the test for which paint may fill it.
//
// The law: every DOM-sourced texture samples encoded and blends
// premultiplied from birth (decisions.md #5), and mipmaps only where a tier
// is far or pinned. A paint is presented only when it was made into the store
// as it is cut now, at the density asked for.
//
// Ownership: `surfaceSourceRuntime.ts` creates the texture and decides when
// to upload; this module owns its format and filtering.

import * as THREE from 'three'
import { clampTiers, DEFAULT_TIERS, TEXTURE_ANISOTROPY, tiersInRange, type DomPaintReceipt } from '@munari/core'
import type { SurfaceResolution } from './surfaceSourceRuntime'

// GPU mipmaps sabotage text at reading range: trilinear blends in the
// box-filtered half-res mip whenever the footprint tips past 1:1. The tier
// ladder already IS the mip chain — CPU-side, distance-driven. Far tiers
// (≤0.5) keep mipmaps, because there a panel is small or oblique and
// anisotropy needs a chain to select from. A PINNED tier oversupplies at
// range by construction, so it always gets one.
export const keepsMipmaps = (tier: number, pinned: boolean): boolean => pinned || tier <= 0.5

export function applyFilterPolicy(tex: THREE.Texture, tier: number, pinned: boolean) {
  const mips = keepsMipmaps(tier, pinned)
  if (tex.generateMipmaps !== mips) {
    tex.generateMipmaps = mips
    tex.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter
    tex.needsUpdate = true
  }
}

/** Configure every source-format field before a DOM texture reaches a material. */
export function createDomSurfaceTexture(
  canvas: HTMLCanvasElement,
  tier: number,
  pinned: boolean,
): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas)
  // Sampled encoded (decisions.md #5, platform.md #44). An sRGB view
  // decodes before it filters, and a moving card then differed from the
  // same card under a CSS transform on up to 10,759 px above Δ8, against
  // 1,822 sampled encoded.
  texture.colorSpace = THREE.NoColorSpace
  // Premultiplied from birth (decisions.md #5). Setting this after renderer
  // exposure can let the first upload use a different alpha interpretation
  // from every later one.
  texture.premultiplyAlpha = true
  texture.anisotropy = TEXTURE_ANISOTROPY
  applyFilterPolicy(texture, tier, pinned)
  // Nothing to copy until the first paint arms an upload. Chrome cannot
  // read a capture canvas it has not painted: WebGPU logged "Browser fails
  // extracting valid resource from external image" for the constructor's
  // upload, 616 ms in, before the first paint (2026-10-10, Chrome 155).
  // Three still allocates storage here, which the ledger below assumes.
  texture.source.dataReady = false
  return texture
}

/**
 * Is this paint the one to present: made at the density asked for, into the
 * store as it is cut now? A pad or density change re-cuts the store, and
 * until the paint for it lands the texture holds a carried raster.
 */
export function paintFillsStore(
  paint: DomPaintReceipt | null,
  [dx, dy]: readonly [number, number],
  store: { readonly width: number; readonly height: number },
): boolean {
  if (!paint) return false
  const [bw, bh] = paint.boxStore, [pw, ph] = paint.paintedSize
  return paint.storeSize[0] === store.width && paint.storeSize[1] === store.height &&
    Math.abs(bw - Math.round(pw * dx)) <= 1 && Math.abs(bh - Math.round(ph * dy)) <= 1
}

/** The LOD ladder a runtime would use at this size, for a presenter's proposal. */
export function surfaceTierLadder(
  resolution: SurfaceResolution,
  width: number,
  height: number,
): readonly number[] {
  const ladder = Array.isArray(resolution)
    ? tiersInRange(DEFAULT_TIERS, resolution[0], resolution[1])
    : DEFAULT_TIERS
  return clampTiers(ladder, width, height)
}
