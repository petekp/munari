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

import { LANDING_WAIT_MS, landingGroupUnready, landingWithheld, projectedCover, type ClipCorner, type LandingCandidate, type LandingRect } from '@munari/core'
import type { GpuDrawItem } from './gpuDrawTypes'
import type { ViewportState } from './host'
import type { RevealAdmission, RevealSection } from './surfaceRevealContext'
import type { FrameDrawItems } from './webgpuDraws'

export interface LandingWait {
  /** When the landing law first withheld the Surface while every member of its group could land, or null until then. It returns to null while a member of its group cannot land, and when the Surface lands, lifts again, or leaves the canvas with its page copy. */
  since: number | null
  /** The law withheld it on its last submission. A submission on which it could not draw for another reason leaves this as it was. */
  held: boolean
  /** Called when the law changes `held`. A held Surface claims frames, because only a frame can see its wait reach the bound. */
  readonly changed: () => void
  /** Ends the wait of a Surface that pushes no landing this submission: one that lands, lifts again, leaves the canvas, or draws nowhere in the scene. */
  readonly clear: () => void
}

export function createLandingWait(changed: () => void): LandingWait {
  const wait: LandingWait = {
    since: null,
    held: false,
    changed,
    clear() {
      wait.since = null
      if (!wait.held) return
      wait.held = false
      changed()
    },
  }
  return wait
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
  /** The reveal section that still decides when its page copy shows. */
  readonly section: RevealSection | undefined
}

/** A held page box as the binding reads it, before it is clipped to the window. */
export interface PageHoldRect {
  readonly rect: DOMRect | null
  readonly section: RevealSection | undefined
}

/** Adds a page hold to the landing law for each held page box the window shows on the canvas. */
export function recordPageHolds(items: FrameDrawItems, holds: readonly PageHoldRect[], viewport: ViewportState): void {
  for (const { rect, section } of holds) {
    const pageBox = landingShown(landingPageBox(rect, viewport), viewport)
    if (!pageBox) continue
    items.landings ??= []
    items.landings.push({ kind: 'page', pageBox, section })
  }
}

/** The canvas area, in canvas CSS pixels, that a card quad of this size covers through `mvp`, or null when it covers none of the canvas. */
export function landingCover(mvp: Float32Array, width: number, height: number, viewport: ViewportState): LandingRect | null {
  const corners = [[-width / 2, -height / 2], [width / 2, -height / 2], [-width / 2, height / 2], [width / 2, height / 2]].map(([x = 0, y = 0]): ClipCorner => [
    (mvp[0] ?? 0) * x + (mvp[4] ?? 0) * y + (mvp[12] ?? 0),
    (mvp[1] ?? 0) * x + (mvp[5] ?? 0) * y + (mvp[13] ?? 0),
    (mvp[3] ?? 0) * x + (mvp[7] ?? 0) * y + (mvp[15] ?? 0),
  ])
  const cover = projectedCover(corners, viewport.width, viewport.height)
  return cover && onCanvas(cover, viewport)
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

/**
 * The part of a box on the canvas that the window shows, or null when it shows none.
 * The law compares only these parts: a cover in the overscan band hides a page copy no
 * one sees, and withholding it there kept a ready reveal section shut until its deadline.
 */
export function landingShown(box: LandingRect | null, viewport: ViewportState): LandingRect | null {
  if (!box) return null
  const { shown } = viewport
  const clipped = {
    left: Math.max(shown.left, box.left),
    top: Math.max(shown.top, box.top),
    right: Math.min(shown.right, box.right),
    bottom: Math.min(shown.bottom, box.bottom),
  }
  return clipped.right > clipped.left && clipped.bottom > clipped.top ? clipped : null
}

// Only the canvas can hide a page copy or show a draw, so each box is clipped to it.
function onCanvas(box: LandingRect, viewport: ViewportState): LandingRect | null {
  const clipped = {
    left: Math.max(0, box.left),
    top: Math.max(0, box.top),
    right: Math.min(viewport.width, box.right),
    bottom: Math.min(viewport.height, box.bottom),
  }
  return clipped.right > clipped.left && clipped.bottom > clipped.top ? clipped : null
}

// A member of a section that may open on this submission takes part, drawn or held on the
// page; one whose section waits or retired is left to its section, whose page copies stay
// hidden until it opens. The drawn members a ready section waited for share a group, so
// they hide no page copy below them. A member it did not wait for, such as one outside
// the window, takes part alone: grouped, one still lifting held the section shut. A released section opens whatever the law decides, so its members
// take part alone, and a member still preparing holds its page box from the submission
// that opens it.
function takesPart(landing: LandingDraw, admissions: ReadonlyMap<RevealSection, RevealAdmission | null>): boolean {
  if (!landing.section) return true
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
  const groupOf = (landing: DrawnLanding) => {
    const { section } = landing
    const card = items[landing.end - 1]
    if (!section || !card || admissions.get(section) !== 'ready' || !section.requires(items, card)) return undefined
    if (!groups.has(section)) groups.set(section, groups.size)
    return groups.get(section)
  }
  const heldSections = new Set<RevealSection>()
  const order = landings.map((_, i) => i).sort((a, b) => {
    const left = landings[a]
    const right = landings[b]
    if (left?.kind !== 'drawn' || right?.kind !== 'drawn') return Number(left?.kind === 'page') - Number(right?.kind === 'page') || a - b
    return drawsBefore(left.end - 1, right.end - 1)
  })
  const rank = new Map(order.map((landing, position) => [landing, position]))
  const above = (i: number, j: number) => (rank.get(i) ?? i) > (rank.get(j) ?? j)
  const candidates = landings.map((landing): LandingCandidate => {
    if (landing.kind === 'page') {
      return { canLand: false, readsBackdrop: false, cover: null, pageBox: landing.pageBox, waitedMs: 0 }
    }
    const card = items[landing.end - 1]
    const canLand = Boolean(card?.colorWrite && !withheld.has(card) && canDraw(card))
    const group = groupOf(landing)
    return {
      canLand,
      readsBackdrop: Boolean(card?.material.needsBackdrop),
      cover: landing.cover,
      pageBox: landing.pageBox,
      waitedMs: landing.wait.since === null ? 0 : now - landing.wait.since,
      group,
    }
  })
  landingWithheld(candidates, above, LANDING_WAIT_MS).forEach((held, i) => {
    const landing = landings[i]
    const candidate = candidates[i]
    if (landing?.kind !== 'drawn' || !candidate) return
    const blockedElsewhere = Boolean(items[landing.end - 1]?.colorWrite) && !candidate.canLand
    if (!blockedElsewhere && landing.wait.held !== held) {
      landing.wait.held = held
      landing.wait.changed()
    }
    if (landingGroupUnready(candidates, candidate)) landing.wait.since = null
    if (!held) {
      if (candidate.canLand) landing.wait.since = null
      return
    }
    if (!landingGroupUnready(candidates, candidate)) landing.wait.since ??= now
    if (candidate.group !== undefined && landing.section) heldSections.add(landing.section)
    for (let k = landing.start; k < landing.end; k++) {
      const item = items[k]
      if (item) withheld.add(item)
    }
  })
  return heldSections
}
