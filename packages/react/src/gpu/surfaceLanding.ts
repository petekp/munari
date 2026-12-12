// Landing admission — which crossing Surfaces' color draws a submission withholds.
//
// The law is `landingWithheld` (@munari/core, decisions.md #111): a Surface that
// still shows its page copy and could draw color waits while it would hide the page
// copy of an overlapping Surface stacked above it, or, when it reads the backdrop,
// while an overlapping Surface below it has not landed. A withheld Surface keeps its
// page hold, because the hold drops only on a color draw in `gl`.
//
// Ownership: `./surfaceTick` records one `LandingDraw` per Surface that holds the
// page; `./webgpuDraws` ranks them in draw order and withholds what the law names.

import { landingWithheld, type LandingRect } from '@munari/core'
import type { GpuDrawItem } from './gpuDrawTypes'
import type { ViewportState } from './host'
import type { RevealAdmission, RevealSection } from './surfaceRevealContext'
import type { FrameDrawItems } from './webgpuDraws'

// A withheld Surface still shows its page copy, so waiting delays only scene looks,
// while landing at the bound hides the page copy of an overlapping Surface that has
// not landed. So the bound should outlast slow lifts. At 500 ms, Backdrop Signal
// stopped waiting and hid Glass Refract for 3 to 4 submissions: on CI in 8 of 8
// switches with the glass held 20 frames, and on m2 at 16x CPU throttling in 2 of 8
// cold switches with no fault. With the glass held 750 ms, the longest wait was
// 1,352 ms on CI and 1,272 ms on m2 at 10x throttling (probe:lift-cover, 2026-12-10).
// The wait is timed on the submission clock, `performance.now()`, because it bounds how
// long the page copy stands in for the scene look, and a capture or pipeline build runs
// on that clock too. A clock summed from frame steps, capped at 100 ms, read 2 s after
// 4.1 to 4.6 s with frames 241 ms apart (m2, 2026-12-11, decisions.md #114). See decisions.md #111.
export const LANDING_WAIT_MS = 2000

export interface LandingWait {
  /** When the landing law first withheld the Surface, or null until it does. It returns to null when the Surface lands, lifts again, or leaves the canvas with its page copy. */
  since: number | null
  /** The law withheld it on its last submission. A submission on which it could not draw for another reason leaves this as it was. */
  held: boolean
}

export type LandingDraw = DrawnLanding | PageHoldLanding

/** A Surface that draws in this submission. */
export interface DrawnLanding {
  readonly kind: 'drawn'
  /** The Surface's draw items, `start` to `end` in the frame's list; its card is the last. */
  readonly start: number
  readonly end: number
  readonly cover: LandingRect | null
  readonly pageBox: LandingRect | null
  readonly wait: LandingWait
  /** The reveal section that still decides whether its draws encode. */
  readonly section: RevealSection | undefined
}

/**
 * A Surface whose page copy shows and that will lift, but draws nothing yet (`PageHold`).
 * It cannot land. Where its card will rest is unknown until it draws, so it ranks above
 * every drawn Surface: one that would rest above it waits only until it starts drawing,
 * within that Surface's own bound.
 */
export interface PageHoldLanding {
  readonly kind: 'page'
  readonly pageBox: LandingRect
}

/** Adds a page hold to the landing law for each held page box the canvas lies over. */
export function recordPageHolds(items: FrameDrawItems, rects: readonly (DOMRect | null)[], viewport: ViewportState): void {
  for (const rect of rects) {
    const pageBox = landingPageBox(rect, viewport)
    if (!pageBox) continue
    items.landings ??= []
    items.landings.push({ kind: 'page', pageBox })
  }
}

/** The canvas area, in canvas CSS pixels, that a card quad of this size covers through `mvp`, or null when it covers none of the canvas. */
export function landingCover(mvp: Float32Array, width: number, height: number, viewport: ViewportState): LandingRect | null {
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const [x, y] of [[-width / 2, -height / 2], [width / 2, -height / 2], [-width / 2, height / 2], [width / 2, height / 2]] as const) {
    const w = (mvp[3] ?? 0) * x + (mvp[7] ?? 0) * y + (mvp[15] ?? 0)
    if (w <= 0) return onCanvas({ left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity }, viewport)
    const px = (((mvp[0] ?? 0) * x + (mvp[4] ?? 0) * y + (mvp[12] ?? 0)) / w + 1) * 0.5 * viewport.width
    const py = (1 - ((mvp[1] ?? 0) * x + (mvp[5] ?? 0) * y + (mvp[13] ?? 0)) / w) * 0.5 * viewport.height
    left = Math.min(left, px)
    right = Math.max(right, px)
    top = Math.min(top, py)
    bottom = Math.max(bottom, py)
  }
  return onCanvas({ left, top, right, bottom }, viewport)
}

/** The part of a page box the canvas lies over, in canvas CSS pixels, or null when the canvas covers none of it. */
export function landingPageBox(rect: DOMRect | null, viewport: ViewportState): LandingRect | null {
  if (!rect) return null
  return onCanvas({
    left: rect.left - viewport.left,
    top: rect.top - viewport.top,
    right: rect.right - viewport.left,
    bottom: rect.bottom - viewport.top,
  }, viewport)
}

// Only the canvas can hide a page copy or show a draw, so each box the law compares is clipped to it.
function onCanvas(box: LandingRect, viewport: ViewportState): LandingRect | null {
  const clipped = {
    left: Math.max(0, box.left),
    top: Math.max(0, box.top),
    right: Math.min(viewport.width, box.right),
    bottom: Math.min(viewport.height, box.bottom),
  }
  return clipped.right > clipped.left && clipped.bottom > clipped.top ? clipped : null
}

// A member of a section that may open on this submission takes part; one whose section
// waits or retired is left to its section. A ready section's members share a group, and
// their page copies stay hidden until it opens, so they hide no page copy below them.
// A released section opens whatever the law decides, so its members take part alone.
function takesPart(landing: LandingDraw, admissions: ReadonlyMap<RevealSection, RevealAdmission | null>): boolean {
  if (landing.kind === 'page' || !landing.section) return true
  const admission = admissions.get(landing.section)
  return admission === 'ready' || admission === 'released'
}

/**
 * Adds to `withheld` every draw of a Surface the landing law holds back, and
 * starts or clears each Surface's wait clock. `drawsBefore` orders two cards as
 * the renderer submits them; `canDraw` says whether a card would encode now.
 * Returns the ready sections the law withheld a member of, which stay closed.
 */
export function withholdLandings(
  items: readonly GpuDrawItem[],
  allLandings: readonly LandingDraw[],
  withheld: Set<GpuDrawItem>,
  canDraw: (card: GpuDrawItem) => boolean,
  drawsBefore: (a: number, b: number) => number,
  now: number,
  admissions: ReadonlyMap<RevealSection, RevealAdmission | null> = new Map(),
): Set<RevealSection> {
  const landings = allLandings.filter(landing => takesPart(landing, admissions))
  const groups = new Map<RevealSection, number>()
  for (const landing of landings) {
    if (landing.kind === 'drawn' && landing.section && admissions.get(landing.section) === 'ready' && !groups.has(landing.section)) groups.set(landing.section, groups.size)
  }
  const heldSections = new Set<RevealSection>()
  const order = landings.map((_, i) => i).sort((a, b) => {
    const left = landings[a]
    const right = landings[b]
    if (left?.kind !== 'drawn' || right?.kind !== 'drawn') return Number(left?.kind === 'page') - Number(right?.kind === 'page') || a - b
    return drawsBefore(left.end - 1, right.end - 1)
  })
  const rank = new Map(order.map((landing, position) => [landing, position]))
  const candidates = landings.map((landing, i) => {
    if (landing.kind === 'page') {
      return { rank: rank.get(i) ?? i, canLand: false, readsBackdrop: false, cover: null, pageBox: landing.pageBox, waitedMs: 0 }
    }
    const card = items[landing.end - 1]
    const canLand = Boolean(card?.colorWrite && !withheld.has(card) && canDraw(card))
    const group = landing.section ? groups.get(landing.section) : undefined
    return {
      rank: rank.get(i) ?? i,
      canLand,
      readsBackdrop: Boolean(card?.material.needsBackdrop),
      cover: landing.cover,
      pageBox: landing.pageBox,
      waitedMs: landing.wait.since === null ? 0 : now - landing.wait.since,
      group,
    }
  })
  landingWithheld(candidates, LANDING_WAIT_MS).forEach((held, i) => {
    const landing = landings[i]
    const candidate = candidates[i]
    if (landing?.kind !== 'drawn' || !candidate) return
    const blockedElsewhere = Boolean(items[landing.end - 1]?.colorWrite) && !candidate.canLand
    if (!blockedElsewhere) landing.wait.held = held
    if (!held) {
      if (candidate.canLand) landing.wait.since = null
      return
    }
    landing.wait.since ??= now
    if (candidate.group !== undefined && landing.section) heldSections.add(landing.section)
    for (let k = landing.start; k < landing.end; k++) {
      const item = items[k]
      if (item) withheld.add(item)
    }
  })
  return heldSections
}
