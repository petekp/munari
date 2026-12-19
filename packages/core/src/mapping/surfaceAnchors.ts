// Surface anchors — named DOM boxes as texture coordinates, measured by the
// paint that made the pixels.
//
// The law: an anchor set is ONE TRANSACTION against ONE paint. Objects
// parked over a region of a captured source need that region's place in
// texture space, and the only paint that region is true of is the one whose
// pixels are on the geometry right now. So a paint measures every named box
// at the instant it reads the DOM, and the boxes travel on that paint's
// receipt with its painted size. A duplicate key rejects the whole set, and
// a missing required key rejects the whole set, never the offending entry
// alone.
//
// All or nothing, because a partial set is worse than no set. Half the
// hardware standing on a panel placed from this paint and half from the
// last one is a picture nobody can read as wrong: every control is
// plausibly placed, and the ones that moved are exactly the ones the user
// was interacting with.
//
// The fault, 2026-12-17: anchors were collected from live layout after a
// paint completed, and only while the live root stayed within 1 px of the
// painted box. During a drag the root moved every frame, so no paint got a
// set and consumers kept one from several paints earlier while newer pixels
// drew. probe:api-regressions' resize check failed 7 of 12 runs in a 1-CPU
// Linux container: in 341 of 658 sampled frames the anchors described a
// width 1 to 4 sweep steps behind the painted size read beside them.
//
// Core owns the measurement and the set. The capture canvas measures at
// each read (domTextureSource.ts); the binding owns which paint is drawn.

import type { DomPaintReceipt } from '../paint/domPaintReceipt'

/**
 * One anchor's box in normalized, unmirrored source-texture space, origin
 * bottom-left. `cssWidth`/`cssHeight` are the captured CSS dimensions,
 * which stay physical: a control keeps its real size when the panel it
 * stands on resizes, the same way a knob on a console does.
 */
export interface SourceUvRect {
  readonly uMin: number
  readonly vMin: number
  readonly uMax: number
  readonly vMax: number
  readonly cssWidth: number
  readonly cssHeight: number
}

/** A complete anchor set and the CSS size of the paint it describes. */
export interface SurfaceAnchorSet<K extends string = string> {
  /** Each listed anchor's box in that paint. */
  readonly anchors: Readonly<Record<K, SourceUvRect>>
  /** The CSS box that paint holds: the size the anchors' uv is normalized to. */
  readonly paintedSize: readonly [number, number]
}

/** The attribute an author writes to name a box. A string, because it is one. */
export const SURFACE_ANCHOR_ATTRIBUTE = 'data-munari-anchor'

/**
 * How far a root's client box may differ from its layout box and still be
 * read as unposed. `offsetWidth` and `offsetHeight` are whole px (CSSOM
 * View), so an unposed box of 400.5 px reads 400 or 401 there and 400.5
 * from its rect.
 */
const UNPOSED_TOLERANCE_PX = 1

/**
 * Every named box under `root`, as laid out now, in a paint of `paintedSize`
 * whose top left is `root`'s. The uv is normalized to that size, the one the
 * paint's receipt carries, so it is true of the pixels even when the root's
 * own layout box differs from the box the paint holds.
 *
 * `null` when a key is named twice, the paint has no area, or `root` stands
 * under a transform that changes its size: no set can be true of that
 * paint. The native pointer route poses the parked host with the presented
 * `matrix3d` (nativeRoute.ts), and a client rect under a tilt is the bound
 * of a projected quad, which no division turns back into the box the paint
 * drew. An empty record means the content names no anchors.
 */
export function measureSurfaceAnchors(
  root: HTMLElement,
  paintedSize: readonly [number, number],
): Readonly<Record<string, SourceUvRect>> | null {
  const nodes = root.querySelectorAll<HTMLElement>(`[${SURFACE_ANCHOR_ATTRIBUTE}]`)
  const anchors: Record<string, SourceUvRect> = Object.create(null)
  if (nodes.length === 0) return Object.freeze(anchors)
  const [width, height] = paintedSize
  if (width <= 0 || height <= 0) return null
  const origin = root.getBoundingClientRect()
  const posed = Math.abs(origin.width - root.offsetWidth) >= UNPOSED_TOLERANCE_PX
    || Math.abs(origin.height - root.offsetHeight) >= UNPOSED_TOLERANCE_PX
  if (posed) return null
  for (const node of nodes) {
    const key = node.dataset.munariAnchor
    if (!key || Object.hasOwn(anchors, key)) return null
    const box = node.getBoundingClientRect()
    anchors[key] = Object.freeze({
      uMin: (box.left - origin.left) / width,
      vMin: 1 - (box.bottom - origin.top) / height,
      uMax: (box.right - origin.left) / width,
      vMax: 1 - (box.top - origin.top) / height,
      cssWidth: box.width,
      cssHeight: box.height,
    })
  }
  return Object.freeze(anchors)
}

/**
 * The anchors `required` names, from `paint`, or null unless the paint holds
 * every one of them.
 */
export function surfaceAnchorSet<K extends string>(
  paint: DomPaintReceipt,
  required: readonly K[],
): SurfaceAnchorSet<K> | null {
  const measured = paint.anchors
  if (!measured) return null
  const anchors: Partial<Record<K, SourceUvRect>> = {}
  for (const key of required) {
    const rect = Object.hasOwn(measured, key) ? measured[key] : undefined
    if (rect) anchors[key] = rect
  }
  if (!holdsEvery(anchors, required)) return null
  return Object.freeze({ anchors: Object.freeze(anchors), paintedSize: paint.paintedSize })
}

function holdsEvery<K extends string>(
  anchors: Partial<Record<K, SourceUvRect>>,
  required: readonly K[],
): anchors is Record<K, SourceUvRect> {
  return required.every((key) => anchors[key] !== undefined)
}
