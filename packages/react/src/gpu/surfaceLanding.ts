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

/** When the landing law began withholding a Surface, or null while it is not withheld. */
export interface LandingWait {
  since: number | null
}

export interface LandingDraw {
  /** The Surface's draw items, `start` to `end` in the frame's list; its card is the last. */
  readonly start: number
  readonly end: number
  readonly cover: LandingRect
  readonly pageBox: LandingRect | null
  readonly wait: LandingWait
}

/** The canvas area, in canvas CSS pixels, that a card quad of this size covers through `mvp`. */
export function landingCover(mvp: Float32Array, width: number, height: number, viewport: ViewportState): LandingRect {
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const [x, y] of [[-width / 2, -height / 2], [width / 2, -height / 2], [-width / 2, height / 2], [width / 2, height / 2]] as const) {
    const w = (mvp[3] ?? 0) * x + (mvp[7] ?? 0) * y + (mvp[15] ?? 0)
    if (w <= 0) return { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity }
    const px = (((mvp[0] ?? 0) * x + (mvp[4] ?? 0) * y + (mvp[12] ?? 0)) / w + 1) * 0.5 * viewport.width
    const py = (1 - ((mvp[1] ?? 0) * x + (mvp[5] ?? 0) * y + (mvp[13] ?? 0)) / w) * 0.5 * viewport.height
    left = Math.min(left, px)
    right = Math.max(right, px)
    top = Math.min(top, py)
    bottom = Math.max(bottom, py)
  }
  return { left, top, right, bottom }
}

/** A page box in canvas CSS pixels. */
export function landingPageBox(rect: DOMRect | null, viewport: ViewportState): LandingRect | null {
  if (!rect || rect.width <= 0 || rect.height <= 0) return null
  return { left: rect.left - viewport.left, top: rect.top - viewport.top, right: rect.right - viewport.left, bottom: rect.bottom - viewport.top }
}

/**
 * Adds to `withheld` every draw of a Surface the landing law holds back, and
 * starts or clears each Surface's wait clock. `drawsBefore` orders two cards as
 * the renderer submits them; `canDraw` says whether a card would encode now.
 */
export function withholdLandings(
  items: readonly GpuDrawItem[],
  landings: readonly LandingDraw[],
  withheld: Set<GpuDrawItem>,
  canDraw: (card: GpuDrawItem) => boolean,
  drawsBefore: (a: number, b: number) => number,
  now: number,
): void {
  const order = landings.map((_, i) => i).sort((a, b) => drawsBefore(cardIndex(landings, a), cardIndex(landings, b)))
  const rank = new Map(order.map((landing, position) => [landing, position]))
  const candidates = landings.map((landing, i) => {
    const card = items[landing.end - 1]
    const canLand = Boolean(card?.colorWrite && !withheld.has(card) && canDraw(card))
    return {
      rank: rank.get(i) ?? i,
      canLand,
      readsBackdrop: Boolean(card?.material.needsBackdrop),
      cover: landing.cover,
      pageBox: landing.pageBox,
      waitedMs: landing.wait.since === null ? 0 : now - landing.wait.since,
    }
  })
  landingWithheld(candidates, LANDING_WAIT_MS).forEach((held, i) => {
    const landing = landings[i]
    const candidate = candidates[i]
    if (!landing || !candidate) return
    if (!held) {
      if (candidate.canLand) landing.wait.since = null
      return
    }
    landing.wait.since ??= now
    for (let k = landing.start; k < landing.end; k++) {
      const item = items[k]
      if (item) withheld.add(item)
    }
  })
}

function cardIndex(landings: readonly LandingDraw[], i: number): number {
  return (landings[i]?.end ?? 0) - 1
}
