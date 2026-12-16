// Review-note law — where a note's paper stands on the teapot body.
//
// The law: a note keeps its own size on the body. Its rows follow the
// body's profile by arc length and its columns follow each row's
// circumference by arc length, so a 232 px note is still 232 px of glaze
// wide at every row. Wrapping by angle alone would stretch the narrow
// shoulder rows and squeeze the belly ones.
//
// Ownership: this file owns the teapot's profile and the three poses a
// note passes through — flat in front of the camera, wrapped on the body,
// and peeling off it. The presenter blends them per vertex; the page
// owns the note's content.

import * as THREE from 'three'

// ── the teapot ────────────────────────────────────────────────────────

/** Profile of the glazed body, (radius, height) in px from the foot. */
const BODY_CONTROL: readonly (readonly [number, number])[] = [
  [128, 14], [150, 38], [178, 82], [194, 132], [190, 184], [172, 230], [142, 268], [112, 292], [100, 300],
]
/** The unglazed foot ring below the body. */
export const FOOT_PROFILE: readonly (readonly [number, number])[] = [
  [0, 0], [118, 0], [124, 3], [127, 9], [128, 14],
]
/** The lid, sitting in the neck with a 2 px gap. */
export const LID_PROFILE: readonly (readonly [number, number])[] = [
  [94, 296], [102, 302], [98, 310], [80, 326], [52, 338], [22, 343], [0, 344],
]
export const KNOB_PROFILE: readonly (readonly [number, number])[] = [
  [0, 343], [16, 344], [22, 352], [20, 362], [12, 368], [0, 370],
]

const PROFILE_SAMPLES = 96

export interface BodyProfile {
  readonly points: readonly THREE.Vector2[]
  /** Cumulative arc length at each point, from the foot up. */
  readonly s: readonly number[]
  /** Outward normal at each point: its two segments' normals averaged, as the lathe's shading has it. */
  readonly normals: readonly THREE.Vector2[]
  readonly length: number
}

function buildProfile(): BodyProfile {
  const curve = new THREE.SplineCurve(BODY_CONTROL.map(([r, y]) => new THREE.Vector2(r, y)))
  const points = curve.getPoints(PROFILE_SAMPLES)
  const s = [0]
  for (let i = 1; i < points.length; i++) s.push(s[i - 1] + points[i].distanceTo(points[i - 1]))
  // The profile runs upward, so a segment's outward normal is its tangent turned clockwise.
  const segmentNormal = (i: number) => {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i)]
    return new THREE.Vector2(b.y - a.y, a.x - b.x).normalize()
  }
  const normals = points.map((_, i) => segmentNormal(i).add(segmentNormal(i + 1)).normalize())
  return { points, s, normals, length: s[s.length - 1] }
}

export const BODY = buildProfile()

/** One row of the body: its radius, its height, and its outward normal (nr, ny). */
export interface BodyRow { r: number; y: number; nr: number; ny: number }

/**
 * The body's row at profile arc length `s`. Radius, height and normal all
 * blend linearly between profile points, so a note bent along the body's
 * normal (a peel, the paper lift) is as continuous as the body. With a
 * normal held per segment, a peeling note stepped 1.6 px at each of the 96
 * segment joins (2026-12-09), a crack no mesh density could carry.
 */
export function bodyAt(s: number, profile: BodyProfile = BODY): BodyRow {
  const { points, normals, s: arc } = profile
  const clamped = THREE.MathUtils.clamp(s, 0, profile.length)
  let i = 1
  while (i < arc.length - 1 && arc[i] < clamped) i++
  const a = points[i - 1], b = points[i]
  const t = (clamped - arc[i - 1]) / Math.max(1e-6, arc[i] - arc[i - 1])
  const na = normals[i - 1], nb = normals[i]
  const nr = na.x + (nb.x - na.x) * t, ny = na.y + (nb.y - na.y) * t, len = Math.hypot(nr, ny) || 1
  return { r: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, nr: nr / len, ny: ny / len }
}

/** Profile arc length at body height `y` (the body rises monotonically). */
export function bodyArcAtHeight(y: number, profile: BodyProfile = BODY): number {
  const { points, s } = profile
  if (y <= points[0].y) return 0
  for (let i = 1; i < points.length; i++) {
    if (points[i].y >= y) {
      const t = (y - points[i - 1].y) / Math.max(1e-6, points[i].y - points[i - 1].y)
      return s[i - 1] + (s[i] - s[i - 1]) * t
    }
  }
  return profile.length
}

// ── where a note may stick ────────────────────────────────────────────

/** A note's centre on the body: azimuth (0 faces the camera at rest) and profile arc length. */
export interface BodyAnchor { theta: number; s: number }

/** Each later note lies this much higher than the one under it, px, so two
 *  notes that overlap stack like paper instead of fighting for depth. */
export const PAPER_STACK = 0.9

/** Paper stands this far off the glaze, px. Enough to clear depth precision
 *  at a 1.7 k px camera distance without reading as a gap. */
export const PAPER_LIFT = 1.6

/** Keep a note's top and bottom rows on the glazed belly, off the foot and the neck. */
export function clampAnchor(anchor: BodyAnchor, noteHeight: number): BodyAnchor {
  const margin = noteHeight / 2 + 14
  return { theta: anchor.theta, s: THREE.MathUtils.clamp(anchor.s, margin + 10, BODY.length - margin - 12) }
}

/**
 * The teapot stands this many times its modelled size, so a note keeps its
 * page size in px while covering less of the belly: 232 px of paper on a
 * 388 px body left no room for a third note beside two others.
 */
export const TEAPOT_SCALE = 1.25

/** A review note's content size, px. */
export const NOTE_W = 232
export const NOTE_H = 136
/**
 * The note mesh's columns and rows. Wrapped on the body and peeling off it,
 * a note stays within the mesh tolerance (lib/meshGap.ts) over the
 * deformMeshes.test.ts poses, where 42 × 24 missed by 0.27 px with the paper fully peeled.
 */
export const NOTE_MESH_SEGMENTS: readonly [number, number] = [60, 36]

/** A note's footprint on the body, in the teapot's own units. */
export const onBody = (px: number) => px / TEAPOT_SCALE

/** Paper between two notes that sit side by side, px of glaze. */
const NOTE_GAP = 10

/** A patch of glaze, centred on `anchor`, `w` px of glaze across and `h` along the profile. */
export interface Footprint { anchor: BodyAnchor; w: number; h: number }

/**
 * The nearest anchor to `wanted` where a W×H note covers none of `others`
 * (notes already there, and the glaze under the spout and handle), searched
 * around and up and down the belly by distance in px of glaze. Paper goes
 * where the hand puts it unless that hides a colleague's note or runs into
 * the teapot. Returns `wanted` when the belly is full.
 */
export function freeAnchor(wanted: BodyAnchor, others: readonly Footprint[], w: number, h: number): BodyAnchor {
  const covers = (a: BodyAnchor) => others.some(({ anchor: o, w: ow, h: oh }) => {
    if (Math.abs(o.s - a.s) >= (h + oh) / 2 + NOTE_GAP) return false
    // Only rows both patches cover can collide; the narrowest of them, where
    // a width takes the most angle, is at one end of that band.
    const low = Math.max(o.s - oh / 2, a.s - h / 2)
    const high = Math.min(o.s + oh / 2, a.s + h / 2)
    const r = Math.min(bodyAt(low).r, bodyAt(high).r)
    return Math.abs(Math.atan2(Math.sin(a.theta - o.theta), Math.cos(a.theta - o.theta))) * r < (w + ow) / 2 + NOTE_GAP
  })
  if (!covers(wanted)) return wanted
  const r = bodyAt(wanted.s).r
  let best: BodyAnchor | null = null
  let bestDistance = Infinity
  for (let ds = -h; ds <= h; ds += 8) {
    const s = clampAnchor({ theta: 0, s: wanted.s + ds }, h).s
    for (let step = 0; step * 6 < Math.PI * r; step++) {
      for (const sign of [1, -1]) {
        const candidate = { theta: wanted.theta + (sign * step * 6) / r, s }
        const distance = Math.hypot(step * 6, s - wanted.s)
        if (distance >= bestDistance) break
        if (!covers(candidate)) { best = candidate; bestDistance = distance }
      }
    }
  }
  return best ?? wanted
}

const _p = new THREE.Vector3()

/** The peel's curl radius, in px of paper. */
const PEEL_CURL = 150
/**
 * Released paper also lifts by a quarter of its length, and that quarter
 * eases in over the first PEEL_FILLET px behind the front as a parabola
 * meeting it at the same slope. Starting at full slope, it put a crease at
 * the moving front that the mesh drew as a wavy ridge (9 Dec 2026). 12 px
 * was picked by eye over a 40 px fillet and a roll with no linear quarter.
 */
const PEEL_FILLET = 12

/** How far paper `released` px behind the peel front stands off the glaze. */
function peelLift(released: number): number {
  const rolled = PEEL_CURL * (1 - Math.cos(Math.min(released / PEEL_CURL, 1.25)))
  const pulled = released < PEEL_FILLET ? (released * released) / (2 * PEEL_FILLET) : released - PEEL_FILLET / 2
  return rolled + pulled * 0.25
}

/** Where content point (x, y) of a W×H note stands when wrapped at `anchor`, in teapot space. */
export function wrappedPoint(x: number, y: number, w: number, h: number, anchor: BodyAnchor, out: THREE.Vector3, lift = PAPER_LIFT): THREE.Vector3 {
  const row = bodyAt(anchor.s - (y - h / 2))
  const radius = row.r + row.nr * lift
  const theta = anchor.theta + (x - w / 2) / row.r
  return out.set(Math.sin(theta) * radius, row.y + row.ny * lift, Math.cos(theta) * radius)
}

/** Outward normal of the body under content point (x, y), in teapot space. */
export function wrappedNormal(x: number, y: number, w: number, h: number, anchor: BodyAnchor, out: THREE.Vector3): THREE.Vector3 {
  const row = bodyAt(anchor.s - (y - h / 2))
  const theta = anchor.theta + (x - w / 2) / row.r
  return out.set(Math.sin(theta) * row.nr, row.ny, Math.cos(theta) * row.nr).normalize()
}

// ── peeling ───────────────────────────────────────────────────────────

/** Peel coordinate: 0 at the lifted corner (top right), 1 at the far corner. */
function peelOrder(x: number, y: number, w: number, h: number): number {
  return (1 - x / w) * 0.62 + (y / h) * 0.38
}

/**
 * A wrapped point partway through a peel. `progress` 0 is stuck flat on the
 * glaze; at 1 the whole sheet hangs off the body. The released part rolls
 * away from the glaze about the peel front, the way tape lifts.
 */
export function peeledPoint(x: number, y: number, w: number, h: number, anchor: BodyAnchor, progress: number, out: THREE.Vector3): THREE.Vector3 {
  wrappedPoint(x, y, w, h, anchor, out)
  const front = progress * 1.25
  const behind = front - peelOrder(x, y, w, h)
  if (behind <= 0) return out
  const n = wrappedNormal(x, y, w, h, anchor, _p)
  // Arc length already released behind the front, in px of paper.
  const released = behind * Math.hypot(w, h) * 0.55
  return out.addScaledVector(n, peelLift(released))
}

// ── the flat pose ─────────────────────────────────────────────────────

/** A rectangle in canvas px, origin top left. */
export interface CanvasRect { left: number; top: number; width: number; height: number }

/**
 * Content point (x, y) of a note drawn over `rect`, at world depth `depth`,
 * scaled so it projects to exactly the same canvas pixels as the page note.
 * A note held in front of the teapot must not be buried in it, and must not
 * change size at the handoff.
 */
export function flatPoint(x: number, y: number, w: number, h: number, rect: CanvasRect, canvas: { width: number; height: number }, cameraDistance: number, depth: number, out: THREE.Vector3): THREE.Vector3 {
  const sx = rect.left + (x / w) * rect.width
  const sy = rect.top + (y / h) * rect.height
  const f = (cameraDistance - depth) / cameraDistance
  return out.set((sx - canvas.width / 2) * f, (canvas.height / 2 - sy) * f, depth)
}

export const easeInOut = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2)
export const easeOut = (u: number) => 1 - Math.pow(1 - u, 3)
