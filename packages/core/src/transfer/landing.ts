// Landing — which crossing Surfaces may draw color on this submission.
//
// The canvas sits above the page, so a Surface's page copy shows only where the
// canvas draws nothing. Two Surfaces that overlap and cross at the same time can
// therefore hide one another. When the lower one draws color first, it covers the
// page copy of the one stacked above it, which vanishes until its own first color
// draw. On gpu-studio's materials tab, Backdrop Signal landed before Glass Refract and
// hid it for 1 to 2 submissions in 5 of 8 cold switches with the page-first entry
// (probe:lift-cover, both capture engines, DPR 1 and 2, 2026-12-10). When the upper
// one reads the backdrop and draws first, it refracts a canvas that does not yet
// hold the Surface below it.
//
// The law: a Surface that still holds the page and could draw color lands only when
//   - no overlapping Surface stacked above it still shows its page copy over the
//     area it covers, and
//   - if it reads the backdrop, no overlapping Surface stacked below it is still
//     waiting to land.
// Surfaces that satisfy each other land on the same submission. Candidates that share a
// group land on the same submission or not at all, as a reveal section's members open
// together (decisions.md #108). The rest keep their page copies, until a Surface has
// waited `maxWaitMs`, after which it lands as before.
// Candidates are the Surfaces whose page copy still shows: a Surface that already
// landed no longer holds the page, so it constrains nothing.
//
// Ownership: the binding measures each candidate (where it covers the canvas, where
// its page copy shows, its stacking rank) and withholds the draws this law names.
// See decisions.md #111.

/** A box in canvas CSS pixels. */
export interface LandingRect {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

/** A Surface whose page copy still shows: it has not drawn color since its lift began. */
export interface LandingCandidate {
  /** Stacking order on the canvas: a higher rank draws later, on top. Ranks are distinct. */
  readonly rank: number
  /** It would write color on this submission if nothing withheld it. */
  readonly canLand: boolean
  readonly readsBackdrop: boolean
  /** The canvas area its draw covers, or null when it covers none of the canvas. */
  readonly cover: LandingRect | null
  /** Where its page copy shows, or null when it has no box on the page. */
  readonly pageBox: LandingRect | null
  /** How long this law has already withheld it. */
  readonly waitedMs: number
  /** Candidates with the same group land together: when this law withholds one, it withholds them all. */
  readonly group?: number
}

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

function overlaps(a: LandingRect | null, b: LandingRect | null): boolean {
  if (!a || !b) return false
  return Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top)
}

function blocks(lander: LandingCandidate, waiting: LandingCandidate): boolean {
  if (waiting.rank > lander.rank) return overlaps(lander.cover, waiting.pageBox)
  return lander.readsBackdrop && overlaps(lander.cover, waiting.cover)
}

/**
 * For each candidate, whether this submission must withhold its draws: it could
 * land but another overlapping Surface, or a member of its group, is not landing
 * with it. Runs to the largest set of candidates that can land together.
 */
export function landingWithheld(candidates: readonly LandingCandidate[], maxWaitMs: number): boolean[] {
  const lands = candidates.map(c => c.canLand)
  if (candidates.length < 2) return candidates.map(() => false)
  let changed = true
  while (changed) {
    changed = false
    candidates.forEach((lander, i) => {
      if (!lands[i] || lander.waitedMs >= maxWaitMs) return
      const blocked = candidates.some((waiting, j) => j !== i && !lands[j] && blocks(lander, waiting))
      if (!blocked) return
      changed = true
      candidates.forEach((other, k) => {
        if (k === i || (lander.group !== undefined && other.group === lander.group)) lands[k] = false
      })
    })
  }
  return candidates.map((c, i) => c.canLand && !lands[i])
}
