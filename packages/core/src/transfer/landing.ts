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
// together (decisions.md #108). So a group waits while any member cannot land, however
// long: a part of one three.js Surface that drew while another part still waited drew
// over its own page copy, which the Surface keeps until every part presents. A pixel of
// alpha a then showed a(1-a) of the difference between content and page background a
// second time (decisions.md #122). The rest keep their page copies, until a group has
// waited `maxWaitMs`, after which it lands as before. The bound belongs to the group, as
// the landing does, so no member lands alone at its own bound.
// Candidates are the Surfaces whose page copy still shows: a Surface that already
// landed no longer holds the page, so it constrains nothing.
//
// Ownership: the binding measures each candidate (where it covers the canvas, where
// its page copy shows, which candidates it ends above) and withholds the draws this law
// names.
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
  /** It would write color on this submission if nothing withheld it. */
  readonly canLand: boolean
  readonly readsBackdrop: boolean
  /** The canvas area its draw covers, or null when it covers none of the canvas. */
  readonly cover: LandingRect | null
  /** Where its page copy shows, or null when it has no box on the page. */
  readonly pageBox: LandingRect | null
  /** How long this law has withheld it, counted only while every member of its group could land. */
  readonly waitedMs: number
  /** Candidates with the same group land together: one that cannot land, or that this law withholds, holds the rest. */
  readonly group?: number
}

/**
 * Whether candidate `i` ends stacked above candidate `j` where the two overlap on the
 * canvas. A candidate that cannot land yet may rank above every other, since where it
 * will draw is unknown.
 */
export type LandingAbove = (i: number, j: number) => boolean

/** A corner in clip space: x, y and w, before the divide by w. */
export type ClipCorner = readonly [x: number, y: number, w: number]

// A point on the camera plane (w = 0) projects to infinity. Cutting edges a little in
// front of it keeps every bound finite and still contains each point the camera draws.
const CAMERA_PLANE_W = 1e-6

/**
 * The canvas area, in canvas CSS pixels, that a box's corners bound once projected, or
 * null when no part of it lies in front of the camera. Corners are indexed by bit: two
 * corners whose indices differ in one bit share an edge, as the 4 corners of a quad or
 * the 8 of a box do. An edge that crosses behind the camera is cut where it does, so a
 * box reaching past the camera covers the canvas on the side it reaches toward and keeps
 * its bounds on the others. The result is not clipped to the canvas.
 */
export function projectedCover(corners: readonly ClipCorner[], width: number, height: number): LandingRect | null {
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  const add = (x: number, y: number, w: number) => {
    const px = (x / w + 1) * 0.5 * width
    const py = (1 - y / w) * 0.5 * height
    left = Math.min(left, px)
    right = Math.max(right, px)
    top = Math.min(top, py)
    bottom = Math.max(bottom, py)
  }
  corners.forEach(([x, y, w], i) => {
    if (w >= CAMERA_PLANE_W) add(x, y, w)
    for (let bit = 1; bit < corners.length; bit <<= 1) {
      const other = corners[i ^ bit]
      if (!other || (i & bit) !== 0) continue
      const [ox, oy, ow] = other
      if ((w >= CAMERA_PLANE_W) === (ow >= CAMERA_PLANE_W)) continue
      const t = (CAMERA_PLANE_W - w) / (ow - w)
      add(x + (ox - x) * t, y + (oy - y) * t, CAMERA_PLANE_W)
    }
  })
  return left <= right ? { left, top, right, bottom } : null
}

/** The members of the candidate's group, or only the candidate when it has none. */
function membersOf(candidates: readonly LandingCandidate[], candidate: LandingCandidate): readonly LandingCandidate[] {
  return candidate.group === undefined ? [candidate] : candidates.filter(other => other.group === candidate.group)
}

/**
 * Whether the candidate shares its group with another candidate and some member cannot
 * land on this submission. The group then waits on its own readiness rather than on this
 * law, so a binding restarts the wait clock of every member.
 */
export function landingGroupUnready(candidates: readonly LandingCandidate[], candidate: LandingCandidate): boolean {
  const members = membersOf(candidates, candidate)
  return members.length > 1 && members.some(member => !member.canLand)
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

function blocks(lander: LandingCandidate, waiting: LandingCandidate, landerAbove: boolean, waitingAbove: boolean): boolean {
  return (waitingAbove && overlaps(lander.cover, waiting.pageBox)) ||
    (landerAbove && lander.readsBackdrop && overlaps(lander.cover, waiting.cover))
}

/**
 * For each candidate, whether this submission must withhold its draws: it could
 * land but another overlapping Surface, or a member of its group, is not landing
 * with it. Runs to the largest set of candidates that can land together.
 */
function groupOf(c: LandingCandidate): LandingCandidate['group'] {
  return c.group !== undefined && !Number.isNaN(c.group) ? c.group : undefined
}

export function landingWithheld(candidates: readonly LandingCandidate[], above: LandingAbove, maxWaitMs: number): boolean[] {
  const n = candidates.length
  if (n < 2) return candidates.map(() => false)
  const groups = new Map<LandingCandidate['group'], number[]>()
  const lands = candidates.map(c => c.canLand)
  const underBound = candidates.map(c => c.waitedMs < maxWaitMs)
  for (let i = 0; i < n; i++) {
    const g = groupOf(candidates[i]!)
    if (g === undefined) continue
    let list = groups.get(g)
    if (!list) groups.set(g, list = [])
    list.push(i)
  }
  for (const list of groups.values()) {
    const ready = list.every(i => lands[i])
    const waiting = list.every(i => underBound[i])
    for (const i of list) {
      lands[i] = ready
      underBound[i] = waiting
    }
  }
  const eligible = new Set<number>()
  const queue: number[] = []
  for (let i = 0; i < n; i++) {
    if (!lands[i]) queue.push(i)
    else if (underBound[i]) eligible.add(i)
  }
  const withhold = (i: number) => {
    if (!lands[i]) return
    lands[i] = false
    eligible.delete(i)
    queue.push(i)
  }
  while (queue.length > 0 && eligible.size > 0) {
    const j = queue.pop()!
    const waiting = candidates[j]!
    for (const i of eligible) {
      if (i === j || !blocks(candidates[i]!, waiting, above(i, j), above(j, i))) continue
      const members = groups.get(groupOf(candidates[i]!))
      if (members) members.forEach(withhold)
      else withhold(i)
    }
  }
  return candidates.map((c, i) => c.canLand && !lands[i])
}
