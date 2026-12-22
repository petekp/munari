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
// alone. A paint that cannot place the boxes says so apart from content that
// has no set, because the first leaves the boxes where they were and the
// second is a fault in the content.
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
import { affineIsMatchable, parseTransformMatrix } from './domRect'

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

/**
 * What one paint learned about the named boxes under its content root.
 *
 * - `measured`: every named box, in this paint's uv. An empty record means
 *   the content names no anchors.
 * - `unmeasured`: the boxes exist, but this paint could not place them. The
 *   root or an ancestor rotates, skews, mirrors or projects it (as the native
 *   pointer route poses a tilted Surface), its client box differs from its
 *   layout box by a transform the measurement does not read, the paint has no
 *   area, or a newer read replaced this one before it completed.
 * - `invalid`: the content yields no set under any pose. A key is named twice
 *   or left empty, or the root or an ancestor sets `zoom`, which scales the
 *   boxes by a factor the paint does not draw.
 */
export type SurfaceAnchorReading =
  | { readonly status: 'measured'; readonly boxes: Readonly<Record<string, SourceUvRect>> }
  | { readonly status: 'unmeasured' }
  | { readonly status: 'invalid' }

/** The reading of a paint that could not place its boxes. */
export const UNMEASURED_ANCHORS: SurfaceAnchorReading = Object.freeze({ status: 'unmeasured' })

const INVALID_ANCHORS: SurfaceAnchorReading = Object.freeze({ status: 'invalid' })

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
 * How far a root's client box, with its ancestors' scale undone, may differ
 * from its layout box. `offsetWidth` and `offsetHeight` are whole px (CSSOM
 * View), so an unposed box of 400.5 px reads 400 or 401 there and 400.5
 * from its rect.
 */
const LAYOUT_ROUNDING_PX = 1

/**
 * Every named box under `root`, as laid out now, in a paint of `paintedSize`
 * whose top left is `root`'s. The uv is normalized to that size, the one the
 * paint's receipt carries, so it is true of the pixels even when the root's
 * own layout box differs from the box the paint holds.
 *
 * Client rects carry every transform on `root` and above it, and the paint
 * draws none of them. Translation and positive scale are undone exactly.
 * Rotation, skew, mirroring and perspective are not: a client rect under a
 * tilt is the bound of a projected quad, which no division turns back into
 * the box the paint drew. The native pointer route poses the parked host
 * with the presented `matrix3d` (nativeRoute.ts), so a tilted Surface read
 * while it rides is the ordinary case, not the rare one.
 *
 * The keys and `zoom` are checked before the pose, so invalid content reads
 * `invalid` flat or tilted.
 */
export function measureSurfaceAnchors(
  root: HTMLElement,
  paintedSize: readonly [number, number],
): SurfaceAnchorReading {
  const nodes = root.querySelectorAll<HTMLElement>(`[${SURFACE_ANCHOR_ATTRIBUTE}]`)
  const anchors: Record<string, SourceUvRect> = Object.create(null)
  if (nodes.length === 0) return Object.freeze({ status: 'measured', boxes: Object.freeze(anchors) })
  const keys = new Set<string>()
  for (const node of nodes) {
    const key = node.dataset.munariAnchor
    if (!key || keys.has(key)) return INVALID_ANCHORS
    keys.add(key)
  }
  if (zoomed(root)) return INVALID_ANCHORS
  const [width, height] = paintedSize
  if (width <= 0 || height <= 0) return UNMEASURED_ANCHORS
  const scale = clientScale(root)
  if (!scale) return UNMEASURED_ANCHORS
  const [sx, sy] = scale
  const origin = root.getBoundingClientRect()
  // A transform this walk does not read, such as an ancestor's `perspective`
  // acting on a z offset, shows as a client box its scale does not explain.
  const unexplained = Math.abs(origin.width / sx - root.offsetWidth) >= LAYOUT_ROUNDING_PX
    || Math.abs(origin.height / sy - root.offsetHeight) >= LAYOUT_ROUNDING_PX
  if (unexplained) return UNMEASURED_ANCHORS
  for (const node of nodes) {
    const key = node.dataset.munariAnchor ?? ''
    const box = node.getBoundingClientRect()
    anchors[key] = Object.freeze({
      uMin: (box.left - origin.left) / sx / width,
      vMin: 1 - (box.bottom - origin.top) / sy / height,
      uMax: (box.right - origin.left) / sx / width,
      vMax: 1 - (box.top - origin.top) / sy / height,
      cssWidth: box.width / sx,
      cssHeight: box.height / sy,
    })
  }
  return Object.freeze({ status: 'measured', boxes: Object.freeze(anchors) })
}

/** Whether `root` or an ancestor sets a computed `zoom` other than 1. */
function zoomed(root: HTMLElement): boolean {
  const view = root.ownerDocument.defaultView
  if (!view) return false
  for (let node: Element | null = root; node; node = node.parentElement) {
    const zoom = Number.parseFloat(view.getComputedStyle(node).getPropertyValue('zoom'))
    if (Number.isFinite(zoom) && zoom !== 1) return true
  }
  return false
}

/**
 * Client px per layout px along each axis, composed over `root` and every
 * ancestor, or null when any of them rotates, skews, mirrors or projects.
 * Only the scale is needed: both ends of every measured offset carry the
 * same translation.
 */
function clientScale(root: HTMLElement): readonly [number, number] | null {
  const view = root.ownerDocument.defaultView
  if (!view) return null
  let sx = 1
  let sy = 1
  for (let node: Element | null = root; node; node = node.parentElement) {
    const style = view.getComputedStyle(node)
    const matrix = planarScale(style.getPropertyValue('transform'))
    const scale = individualScale(style.getPropertyValue('scale'))
    const rotate = style.getPropertyValue('rotate').trim()
    const rotated = rotate !== '' && rotate !== 'none'
    if (!matrix || !scale || rotated) return null
    sx *= matrix[0] * scale[0]
    sy *= matrix[1] * scale[1]
  }
  return [sx, sy]
}

/**
 * The x and y scale of a computed `transform` that only translates and
 * scales the z = 0 plane, or null. Chrome serializes a transform as
 * `matrix3d` whenever any 3D entry is set, as the native route's pose is,
 * so a `matrix3d` whose plane mapping is affine and axis-aligned counts.
 */
function planarScale(value: string): readonly [number, number] | null {
  const text = value.trim()
  const match = /^matrix3d\(([^)]*)\)$/.exec(text)
  if (!match?.[1]) {
    const matrix = parseTransformMatrix(text)
    return matrix && affineIsMatchable(matrix) ? [matrix.a, matrix.d] : null
  }
  const entries = match[1].split(',').map(Number)
  const at = (index: number) => entries[index] ?? Number.NaN
  if (entries.length !== 16 || entries.some((entry) => !Number.isFinite(entry))) return null
  // Column-major: x' = m0·x + m4·y + m12, y' = m1·x + m5·y + m13,
  // z' = m2·x + m6·y + m14, w = m3·x + m7·y + m15 for a point at z = 0.
  const axisAligned = at(1) === 0 && at(4) === 0 && at(0) > 0 && at(5) > 0
  const flat = at(2) === 0 && at(6) === 0 && at(3) === 0 && at(7) === 0 && at(15) > 0
  return axisAligned && flat ? [at(0) / at(15), at(5) / at(15)] : null
}

/** A computed `scale` as x and y factors, or null when either is not positive. */
export function individualScale(value: string): readonly [number, number] | null {
  const text = value.trim()
  if (text === '' || text === 'none') return [1, 1]
  const factors = text.split(/\s+/).map((part) => part.endsWith('%') ? Number.parseFloat(part) / 100 : Number(part))
  const x = factors[0] ?? Number.NaN
  const y = factors[1] ?? x
  return x > 0 && y > 0 ? [x, y] : null
}

/**
 * The anchors `required` names, from `paint`, or null unless the paint holds
 * every one of them.
 */
export function surfaceAnchorSet<K extends string>(
  paint: DomPaintReceipt,
  required: readonly K[],
): SurfaceAnchorSet<K> | null {
  const reading = paint.anchors
  if (reading.status !== 'measured') return null
  const measured = reading.boxes
  const anchors: Partial<Record<K, SourceUvRect>> = Object.create(null)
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
  return required.every((key) => Object.hasOwn(anchors, key))
}
