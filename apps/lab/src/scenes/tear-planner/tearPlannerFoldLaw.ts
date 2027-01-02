// Tear-off page fold — where a sheet glued along its top perforation goes
// when its corner is pulled toward the hand.
//
// The law: a sheet lifted by its corner rolls into a loop standing out from
// the wall. The loop is a cylinder of radius r on a crease line n·x = s0,
// where n points from the hand to the grabbed point G. G sits at arc length
// L = n·G - s0 from the crease, wrapped by the angle a = L / r, and it
// appears at s0 + r·sin(a) along n, so solving for the hand gives
// r = pull / (a - sin a). The wrap a grows from a quarter turn for a small
// lift to MOST_WRAP when the hand has travelled one sheet height. A looser
// wrap sends the crease further for the same pull. At a half turn the crease
// moves half as far as the hand, and no pull that fits on a 390 px phone
// reached the far end of the perforation (2026-12-29: 390 to 615 px needed,
// 309 px of room to the left).
//
// The roll lifts all the paper past its crease, so it holds only while G
// leads that paper along n. For the bottom-right corner, n lies between
// straight right and straight down: the hand is above it, left of it or
// both. The share of the hand's offset outside that quarter moves nothing.
// When n could turn away from the corner, a pull up and to the right put
// the crease through the top-left corner and folded the lower-left half of
// the sheet over in one frame, moving paper 679 px (2026-12-16).
//
// Glued points on the top edge (y = 0, left of the tear front) may not be
// lifted, so the crease stops at the perforation and G falls short of the
// hand. That shortfall, measured along n, is the tension: a crease held
// back by d from where it would go leaves G short by d·(1 − sin a / a), and
// never by more than the pull itself. Past PERFORATION_SLACK_PX the
// perforation gives from its right end: the tear front runs left exactly as
// far as keeps the tension at the slack, so a fast hand tears fast and a
// still hand stops the tear. The sheet is free when the front reaches x = 0.
// A pull shorter than the slack never tears. When the tension was taken as
// the crease's held-back distance d itself, a 1 px pull down and left from
// the corner, whose crease crosses the glued edge at once, tore 65 of the
// 70 holes (2026-12-16).
//
// Coordinates are page CSS pixels: origin at the sheet's top-left, +x
// right, +y down, z toward the viewer.

import type { SurfaceDeformPoint } from '@petepetrash/munari/gpu'
import { MESH_TOLERANCE_PX } from '../../lib/meshGap'

/** Centre-to-centre pitch of the perforation holes, in page px (1.5 mm at 4 px/mm). */
export const HOLE_PITCH_PX = 6

/** A roll: crease line n·x = s0, radius r. */
export interface Fold {
  readonly nx: number
  readonly ny: number
  readonly s0: number
  readonly r: number
}

export interface FoldSolution {
  /** null when the hand is on the grabbed point: the sheet is flat. */
  readonly fold: Fold | null
  /** The tear front after this step: x of the leftmost torn perforation point. */
  readonly tearFront: number
}

/**
 * How far past the perforation the hand can pull before it starts to give,
 * in px. A lab tuning: at 26 px the crease visibly stops at the binding
 * before the first hole goes.
 */
export const PERFORATION_SLACK_PX = 26

/**
 * The tear always runs from the right end, as if the pull leaned at least
 * this much toward it. A straight-up pull then tears across in a quarter of
 * a sheet width of further travel, instead of letting go all at once.
 */
const TEAR_LEAN = 0.25

/** The flap past a half turn lies at least this far above the page, so depth never ties. */
const FLAP_MIN_LIFT = 1.5

/**
 * The furthest the held corner wraps around the roll. At 0.7 of a half turn a
 * phone's 312 × 424 sheet comes off after 125 to 290 px of pull, whichever way
 * the thumb goes. At 0.6 a sideways phone's sheet came off after 85 px, close
 * to an accident.
 */
const MOST_WRAP = 0.7 * Math.PI

function wrapFor(pull: number, sheetHeight: number): number {
  const t = Math.min(1, pull / sheetHeight)
  return Math.PI / 2 + (MOST_WRAP - Math.PI / 2) * t * t * (3 - 2 * t)
}

/**
 * One step of the sheet: the bottom-right corner G, hand P (both page px), the tear
 * front before this step and the sheet's size. Never moves the front right,
 * and moves it left only while `pulling` a point that can roll: a sheet
 * springing back after the hand lets go does not tear itself. Only paper past
 * `s0 ≥ 0` rolls, so a grabbed point at `along ≤ 0`, such as the corner pulled
 * straight down, lifts nothing and tears nothing.
 */
export function solveFold(
  gx: number,
  gy: number,
  px: number,
  py: number,
  tearFront: number,
  sheet: { readonly width: number; readonly height: number },
  pulling: boolean,
): FoldSolution {
  const vx = Math.max(0, gx - px)
  const vy = Math.max(0, gy - py)
  const pull = Math.hypot(vx, vy)
  if (pull < 0.5) return { fold: null, tearFront }
  const nx = vx / pull
  const ny = vy / pull
  const wrap = wrapFor(pull, sheet.height)
  const along = nx * gx + ny * gy
  const free = along - (pull / (wrap - Math.sin(wrap))) * wrap
  // The share of a held-back crease that shows as shortfall at G.
  const give = 1 - Math.sin(wrap) / wrap
  // The crease line that leaves G exactly the slack short of the hand. At or
  // past G it would leave G flat, so the pull is shorter than the slack.
  const heldAt = free + PERFORATION_SLACK_PX / give

  // The front where the tension at the right end equals the slack. For a
  // pull leaning right (nx >= TEAR_LEAN) this is exactly where the crease
  // meets the glued edge; a steeper pull spreads the same travel over
  // 1 / TEAR_LEAN of perforation. It depends on the hand alone, so a still
  // hand holds the tear where it is.
  const lean = Math.max(nx, TEAR_LEAN)
  const settledFront = sheet.width - (Math.max(0, nx) * sheet.width - heldAt) / lean
  const tears = pulling && along > 0 && heldAt < along
  const front = tears ? Math.max(0, Math.min(tearFront, settledFront)) : tearFront
  const glued = Math.max(0, nx * front)
  const s0 = Math.max(free, glued)
  // A crease held back to G or past it lifts nothing.
  if (s0 >= along) return { fold: null, tearFront: front }
  return { fold: { nx, ny, s0, r: Math.max(1, (along - s0) / wrap) }, tearFront: front }
}

// ── the sheet's mesh ──────────────────────────────────────────────────
//
// A roll of radius r is drawn within MESH_TOLERANCE_PX by cells of side
// 2·√(r·tolerance) (cylinderMeshSegments). The tightest roll, 3.5 px, comes
// from the smallest pull, 2 px, at a quarter-turn wrap. A roll is at most π·r
// wide and starts at the held corner, so a point u px in from the right or
// bottom edge rolls no tighter than u/π, and its cell can grow with √u.
// A uniform mesh fine enough for the 3.5 px roll would need about 275k
// vertices; the graded one has 14k.
//
// That bound holds for the bottom-right corner. A grab elsewhere in the grip
// rolls a crease that runs across the sheet, which no row and column layout
// follows: on 2026-12-09 grabs up to 84 px in missed by 0.54 px at a 2 px
// pull and came within the tolerance from about a 20 px pull.

/** The roll of a 2 px pull: r = pull / (wrap − sin wrap) at wrap = π/2. */
const SMALLEST_ROLL_PX = 2 / (Math.PI / 2 - 1)

/** Cells a tenth under the bound leave room for the crease's own kinks; at 1.0 the corner measured 0.138 px. */
const MESH_MARGIN = 0.9

/** Cuts along one side, as fractions from the left or top, dense toward the far (held) edge. */
function heldEdgeCuts(side: number): number[] {
  const fromHeld: number[] = []
  let u = 0
  for (;;) {
    u += MESH_MARGIN * 2 * Math.sqrt(MESH_TOLERANCE_PX * Math.max(SMALLEST_ROLL_PX, u / Math.PI))
    if (u >= side) break
    fromHeld.push(u)
  }
  return fromHeld.map((d) => (side - d) / side).reverse()
}

/** Mesh cuts `[columns, rows]` for a `width` × `height` sheet held at its bottom-right corner. */
export function tearSheetMeshSegments(width: number, height: number): [number[], number[]] {
  return [heldEdgeCuts(width), heldEdgeCuts(height)]
}

/** Where material point (x, y) of the sheet sits under `fold`. */
export function foldPoint(x: number, y: number, fold: Fold | null, out?: { x: number; y: number; z: number }): SurfaceDeformPoint {
  if (!fold) {
    if (out) { out.x = x; out.y = y; out.z = 0; return out }
    return { x, y, z: 0 }
  }
  const { nx, ny, r } = fold
  const d = x * nx + y * ny - fold.s0
  if (d <= 0) {
    if (out) { out.x = x; out.y = y; out.z = 0; return out }
    return { x, y, z: 0 }
  }
  const half = Math.PI * r
  let px: number
  let py: number
  let pz: number
  if (d <= half) {
    const a = d / r
    const shift = r * Math.sin(a) - d
    px = x + shift * nx
    py = y + shift * ny
    pz = Math.max(r * (1 - Math.cos(a)), (FLAP_MIN_LIFT * d) / half)
  } else {
    const shift = half - 2 * d
    px = x + shift * nx
    py = y + shift * ny
    pz = Math.max(2 * r, FLAP_MIN_LIFT) + (d - half) * 0.01
  }
  if (out) { out.x = px; out.y = py; out.z = pz; return out }
  return { x: px, y: py, z: pz }
}

/** Precomputes a closure-local reusable point for per-vertex folding with zero heap churn. */
export function createFoldPlace(fold: Fold | null): (x: number, y: number) => { x: number; y: number; z: number } {
  const out = { x: 0, y: 0, z: 0 }
  return (x, y) => {
    foldPoint(x, y, fold, out)
    return out
  }
}
