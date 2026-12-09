// The fisheye law — a magnifying lens over a column of content,
// anchored at its own focus.
//
// The law: local magnification is a raised cosine, m(d) = 1 + (A−1)·
// cos²(πd/2R) for |d| < R and 1 outside, and a point's displaced
// position is the integral of m from the top — shifted so the point AT
// the focus does not move. That anchor is what makes a pointer-driven
// lens stable: the pixels under the cursor stay under the cursor, so
// moving the focus to the cursor's own position never re-displaces the
// thing being pointed at. C¹ everywhere (the cosine reaches the rim at
// zero slope), closed form (∫cos²(ax) = x/2 + sin(2ax)/4a), monotone
// for any A ≥ 0 — so screen order is content order and the inverse
// exists.
//
// The x axis spreads about the panel's centerline by the SAME local
// factor m(d) — and m(d) is exactly d(displace)/dy, so the lens scales
// both axes equally at every point. Uniform local scale is the
// legibility law: text under the lens gets BIGGER, never taller. (The
// map is not conformal — ∂x'/∂y shears off-center rows where m
// changes — but m′ is zero at the focus, so the row being read is
// clean and the shear lives at the rim, where the eye reads shape,
// not glyphs.)
//
// This scene exists to pressure-test deformed-pose hit testing
// (core-animation item 2, 2026-08-19): the WebGPU Surface raycasts CPU
// geometry, so a mesh warped by this law on the CPU routes clicks where
// the pixels are, and a flat-pose mapping misses a rim row by (A−1)·R/2 px —
// 60 px at the defaults, more than a whole row. The gate
// (instruments/fisheye-pointer) clicks real coordinates against both
// predictions.
//
// The mesh carries the law only at its vertices: the GPU draws each
// triangle by interpolating its three corners affinely, and the x spread
// is not affine across a cell. Its cross term (x−c)·m′(y) is missed by up
// to w·h·|m′|/4 in a w×h cell. On 2026-12-09 the scene's two-column mesh
// (170×2 px cells) misplaced content by up to 1.1 px, 2.2 device px at
// DPR 2, in a sawtooth that repeats every 2 px row: glyph edges on the
// lens's slopes drew as stepped ridges while the focus row (m′ = 0) and
// the flat rows stayed clean. fisheyeMeshSegments sizes a mesh from this bound instead.

export interface FisheyeParams {
  /** Lens half-extent in content px: displacement is pure translation beyond it. */
  radius: number
  /** Peak magnification at the focus. 1 is a flat list. */
  amplitude: number
}

// radius spans ~5.5 of the scene's 22px rows — wide enough that a
// neighbor row visibly swells before the cursor reaches it, narrow
// enough that the rim shift (A−1)·R/2 = 60px clears nearly three rows,
// which is what gives the gate its teeth (fisheyeLaw.test.ts pins the 60).
export const FISHEYE_DEFAULTS: FisheyeParams = { radius: 120, amplitude: 2 }

/** Local magnification at content position y for a lens at `focus`. */
export function fisheyeScale(
  y: number,
  focus: number,
  amplitude: number,
  p: FisheyeParams,
): number {
  const d = Math.abs(y - focus)
  if (d >= p.radius) return 1
  const c = Math.cos((Math.PI * d) / (2 * p.radius))
  return 1 + (amplitude - 1) * c * c
}

/**
 * Where content position y lands once the lens is applied. The lens
 * inserts (amplitude−1)·radius of extra height, split evenly above and
 * below the focus; the focus itself is the fixed point.
 */
export function fisheyeDisplace(
  y: number,
  focus: number,
  amplitude: number,
  p: FisheyeParams,
): number {
  const s = Math.min(p.radius, Math.max(-p.radius, y - focus))
  // ∫₋ᵣˢ cos²(πu/2R) du, the content the lens has grown between the
  // rim above and here. At s = 0 it is R/2, which is the anchor term.
  const grown =
    (s + p.radius) / 2 + (p.radius / (2 * Math.PI)) * Math.sin((Math.PI * s) / p.radius)
  return y + (amplitude - 1) * (grown - p.radius / 2)
}

/**
 * Where content x lands: spread about `center` by the local scale at
 * content y. The centerline is the fixed column; the local horizontal
 * scale equals the local vertical scale, which is what keeps glyphs
 * undistorted (the preamble's legibility law).
 */
export function fisheyeDisplaceX(
  x: number,
  y: number,
  center: number,
  focus: number,
  amplitude: number,
  p: FisheyeParams,
): number {
  return center + (x - center) * fisheyeScale(y, focus, amplitude, p)
}

// ── mesh density ─────

/**
 * The most a lens mesh may misplace content, in CSS px: a quarter device
 * pixel at DPR 2. Judged 2026-12-09 from headless Chrome 159 captures at
 * DPR 2 of the fisheye scene's slope rows, at meshes the test's gap measure
 * puts at 0.28, 0.14 and 0.10 px: the first still wobbled glyph stems, the
 * other two drew them straight.
 */
export const FISHEYE_MESH_TOLERANCE_PX = 1 / 8

// The widest row spacing along the lens axis, in content px. The along-axis
// terms grow with its square: at 2 px they cost under 0.04 px of the
// tolerance on a 340 px-wide panel at the defaults. A sharper lens gets
// closer rows, so these terms never take more than half the tolerance.
const ALONG_SPACING_PX = 2

/**
 * Segment counts `[across, along]` for a mesh whose lens runs along
 * `along` and spreads content `across`, so that no content point lands
 * more than FISHEYE_MESH_TOLERANCE_PX from the law at peak amplitude.
 * The budget: the along-axis curvature, h²/8·(|x−c|·max|m″| + max|m′|),
 * and the cross term, w·h·max|m′|/4 (this file's preamble).
 */
export function fisheyeMeshSegments(
  across: number,
  along: number,
  p: FisheyeParams,
): [number, number] {
  if (!(p.radius > 0)) throw new Error(`fisheyeMeshSegments: radius must be positive, got ${p.radius}`)
  const maxSlope = (Math.abs(p.amplitude - 1) * Math.PI) / (2 * p.radius)
  const maxBend = (Math.abs(p.amplitude - 1) * Math.PI * Math.PI) / (2 * p.radius * p.radius)
  const bendPerRowSquared = ((across / 2) * maxBend + maxSlope) / 8
  const spacing =
    bendPerRowSquared > 0
      ? Math.min(ALONG_SPACING_PX, Math.sqrt(FISHEYE_MESH_TOLERANCE_PX / 2 / bendPerRowSquared))
      : ALONG_SPACING_PX
  const alongSegments = Math.max(1, Math.ceil(along / spacing))
  const h = along / alongSegments
  const crossBudget = FISHEYE_MESH_TOLERANCE_PX - h * h * bendPerRowSquared
  const cellWidth = (4 * crossBudget) / (h * maxSlope)
  return [Math.max(1, Math.ceil(across / cellWidth)), alongSegments]
}

/**
 * The content position that lands at displaced position `target` —
 * the inverse of fisheyeDisplace, by bisection (monotone, no closed
 * form: the forward map mixes y with sin(y)).
 */
export function fisheyeSource(
  target: number,
  focus: number,
  amplitude: number,
  p: FisheyeParams,
): number {
  const spread = ((amplitude - 1) * p.radius) / 2 + 1
  let lo = target - spread
  let hi = target + spread
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2
    if (fisheyeDisplace(mid, focus, amplitude, p) < target) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}
