// Plume pool law — which units release this frame, which ink each copies,
// and whether the room a release needs is free.
//
// The law: a unit releases only from a capture frame whose anchor for it sits
// where the page shows the unit now, in reading order, and only as many grains
// per frame as the cap allows. Its ink is its anchor box, padded for glyph
// overhang but never past the midpoint to a neighbour on the same line, as
// tall as its own glyphs (plumeInk.ts), and clipped to the frame. A release takes the next contiguous run of grain
// slots and of atlas shelves; a run that would cross the end of its ring
// starts again at zero. A run any flight still in the air overlaps is not
// free: the unit waits, shown, until that smoke has gone, so no smoke ends
// mid-air and no unit is hidden with nothing flying.
//
// The fault this replaces, measured 2026-12-15 on the M2: grains sampled the
// live capture and took their homes from the current anchors, so typing
// after a word had left moved its smoke in flight by +42 to +44 px across on
// the same line and by -38.9 px when a new line started. Ownership: this
// module decides order and placement only. plumeCloud owns the buffers and
// the atlas, and Plume.tsx owns the page.

/** A run of slots on a ring: `start` inclusive, `end` exclusive. */
export interface RingSpan {
  readonly start: number
  readonly end: number
}

/** A box in CSS px from a frame's or a page element's top left. */
export interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/**
 * The next contiguous run of `size` slots after `head` on a ring of
 * `capacity`. A run that would cross the end starts again at zero. Null when
 * the run cannot fit at all.
 */
export function placeSpan(capacity: number, head: number, size: number): RingSpan | null {
  if (size <= 0 || size > capacity) return null
  const start = head + size <= capacity ? head : 0
  return { start, end: start + size }
}

function overlaps(left: RingSpan | null, right: RingSpan | null): boolean {
  return left !== null && right !== null && left.start < right.end && right.start < left.end
}

/** Where one flight holds grain slots and atlas shelves. */
export interface PlacedFlight {
  readonly slots: RingSpan | null
  readonly shelves: RingSpan | null
}

/** True when no flight still in the air holds any of `slots` or `shelves`. */
export function roomIsFree(flights: readonly PlacedFlight[], slots: RingSpan | null, shelves: RingSpan | null): boolean {
  return flights.every((flight) => !overlaps(flight.slots, slots) && !overlaps(flight.shelves, shelves))
}

/** The open band of atlas shelves, filled left to right from `x`. */
export interface ShelfBand {
  readonly shelves: RingSpan
  readonly x: number
}

export interface ShelfPlacement {
  /** The region's left edge in texels. */
  readonly x: number
  /** The band the region sits in, with its cursor past the region. */
  readonly band: ShelfBand
}

/**
 * Where a region `width` texels wide and `shelvesNeeded` shelves tall goes:
 * beside the last region in the open band when it fits there, otherwise at
 * the start of a new band, the next run of shelves on the ring. Null when no
 * band can hold it.
 */
export function placeOnShelves(
  band: ShelfBand | null,
  shelfCount: number,
  atlasWidth: number,
  width: number,
  shelvesNeeded: number,
): ShelfPlacement | null {
  if (width <= 0 || width > atlasWidth) return null
  if (band && band.x + width <= atlasWidth && shelvesNeeded <= band.shelves.end - band.shelves.start) {
    return { x: band.x, band: { shelves: band.shelves, x: band.x + width } }
  }
  const shelves = placeSpan(shelfCount, band?.shelves.end ?? 0, shelvesNeeded)
  return shelves ? { x: 0, band: { shelves, x: width } } : null
}

// ── which units release ─────────────────────────────────────────────────

export interface ReleaseCandidate {
  readonly id: string
  readonly releaseAt: number
}

export interface ReleasePick<T> {
  readonly unit: T
  readonly index: number
  readonly grains: number
}

export interface ReleasePlan<T> {
  readonly picks: readonly ReleasePick<T>[]
  /** A ready unit was left for a later frame by the caps. */
  readonly more: boolean
}

/**
 * The units to release this frame, in reading order: due at `nowMs`, not yet
 * released at their current `releaseAt`, and ready in the frame on offer.
 * `ready` returns the unit's grain count, or null while the frame cannot
 * release it. Picks stop at `grainCap` grains or `unitCap` units, but the
 * first ready unit always goes, so no unit waits forever behind the cap.
 */
export function pickReleases<T extends ReleaseCandidate>(
  units: readonly T[],
  nowMs: number,
  releasedAt: (id: string) => number | undefined,
  ready: (unit: T, index: number) => number | null,
  grainCap: number,
  unitCap: number,
): ReleasePlan<T> {
  const picks: ReleasePick<T>[] = []
  let grains = 0
  for (let index = 0; index < units.length; index++) {
    const unit = units[index]
    if (!unit || unit.releaseAt > nowMs || releasedAt(unit.id) === unit.releaseAt) continue
    const count = ready(unit, index)
    if (count === null) continue
    const full = picks.length >= unitCap || (picks.length > 0 && grains + count > grainCap)
    if (full) return { picks, more: true }
    picks.push({ unit, index, grains: count })
    grains += count
  }
  return { picks, more: false }
}

/**
 * True when two boxes sit at the same place relative to the centres of the
 * boxes they are measured in, within `tolerance` CSS px. A capture frame and
 * the page measure from different corners, and a new line grows the page
 * box about its centre.
 */
export function sameCentredRect(
  rect: Rect,
  within: { readonly width: number; readonly height: number },
  other: Rect,
  otherWithin: { readonly width: number; readonly height: number },
  tolerance: number,
): boolean {
  const dx = rect.x - within.width / 2 - (other.x - otherWithin.width / 2)
  const dy = rect.y - within.height / 2 - (other.y - otherWithin.height / 2)
  return Math.abs(dx) <= tolerance && Math.abs(dy) <= tolerance &&
    Math.abs(rect.width - other.width) <= tolerance && Math.abs(rect.height - other.height) <= tolerance
}

// ── which ink a release copies ──────────────────────────────────────────

function sameLine(left: Rect, right: Rect): boolean {
  const shared = Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y)
  return shared >= Math.min(left.height, right.height) / 2
}

/** A unit's ink, in CSS px down and right from its anchor's top left. */
export interface InkSpan {
  readonly top: number
  readonly bottom: number
  readonly left?: number
  readonly right?: number
}

/** A unit's anchor, with the ink its glyphs were measured to have. */
export interface InkBox extends Rect {
  readonly ink?: InkSpan
}

/**
 * How far down its box a unit's ink runs. Kerning hangs one letter's ink over
 * its neighbour's box, as an "r" over a full stop, and the neighbour copies
 * that part, so it takes the ink of both neighbours' heights.
 */
function inkSpan(anchor: InkBox, sameLineNeighbours: readonly InkBox[], pad: number): InkSpan {
  const spans = [anchor, ...sameLineNeighbours].map((box) => box.ink)
  let top = Infinity
  let bottom = -Infinity
  for (const span of spans) {
    if (!span) return { top: -pad, bottom: anchor.height + pad }
    top = Math.min(top, span.top)
    bottom = Math.max(bottom, span.bottom)
  }
  return { top, bottom }
}

/**
 * The ink a unit takes: its anchor padded by `pad` CSS px for glyph
 * overhang, but across no more than half the gap to the previous or next
 * unit on its line, so a texel of ink belongs to the nearer unit. Measured
 * ink replaces the height, because lines overlap. Clipped to the frame; null when nothing of the unit is inside it, as for a unit
 * scrolled out of the field.
 */
export function inkRect(
  anchor: InkBox,
  previous: InkBox | undefined,
  next: InkBox | undefined,
  frame: { readonly width: number; readonly height: number },
  pad: number,
): Rect | null {
  const reach = (gap: number) => Math.min(pad, Math.max(0, gap / 2))
  const neighbours = [previous, next].filter((box): box is InkBox => box !== undefined && sameLine(box, anchor))
  const ink = inkSpan(anchor, neighbours, pad)
  const left = previous && sameLine(previous, anchor) ? reach(anchor.x - (previous.x + previous.width)) : pad
  const right = next && sameLine(next, anchor) ? reach(next.x - (anchor.x + anchor.width)) : pad
  const x0 = Math.max(0, anchor.x - left)
  const x1 = Math.min(frame.width, anchor.x + anchor.width + right)
  const y0 = Math.max(0, anchor.y + ink.top)
  const y1 = Math.min(frame.height, anchor.y + ink.bottom)
  if (x1 - x0 <= 0 || y1 - y0 <= 0) return null
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

/**
 * Grain columns and rows over a box at `pitch` CSS px, at least one of each,
 * and at most `maxCells` in all: a box too large for that many grains at
 * `pitch` gets a wider spacing instead, so it can always be placed.
 */
export function cellGrid(width: number, height: number, pitch: number, maxCells: number) {
  const measurable = [width, height, pitch, maxCells].every(Number.isFinite) && pitch > 0 && maxCells >= 1
  if (!measurable) return { cols: 1, rows: 1 }
  let spacing = pitch
  for (;;) {
    const cols = Math.max(1, Math.ceil(width / spacing))
    const rows = Math.max(1, Math.ceil(height / spacing))
    const cells = cols * rows
    if (cells <= maxCells || cells === 1) return { cols, rows }
    spacing *= Math.max(1.01, Math.sqrt(cells / maxCells))
  }
}

/**
 * The span from `start` to `end` CSS px widened to whole texels of a grid
 * with `density` texels per px whose lines sit where `px * density + phase`
 * is a whole number. Copying whole source texels into whole atlas texels
 * keeps every value exact, so the atlas draws as sharp as the capture did.
 */
export function alignToTexels(start: number, end: number, density: number, phase: number) {
  const first = Math.floor(start * density + phase + 1e-6)
  const last = Math.ceil(end * density + phase - 1e-6)
  return { start: (first - phase) / density, texels: Math.max(1, last - first) }
}
