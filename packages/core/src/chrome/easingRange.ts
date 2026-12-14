// Easing range — how far a CSS easing function's output reaches over its
// input, and where it turns.
//
// The law: an easing maps input progress 0..1 to an output that may leave
// 0..1. `cubic-bezier()` with a control point's y outside 0..1 and `linear()`
// with a point outside it overshoot, so the animated value passes the last
// keyframe. Chrome 159 keeps a CSS transition's easing on its effect and a
// CSS animation's on each keyframe, both serialized as `getTiming().easing`
// and keyframe `easing` give them (m2, 2026-12-13). A pad cut for the
// keyframes alone clipped a shadow eased with cubic-bezier(0.3, 1.8, 0.6, 1)
// at 120 px while it reached 139.8 px (decisions.md #97).
//
// animationReach.ts owns what an animation's reach is; this module owns only
// the easing string.

/** An easing's lowest and highest output over input 0..1, and the inputs where its output turns. */
export interface EasingRange {
  low: number
  high: number
  /** Inputs inside 0..1 where the output has a local extreme. */
  turns: number[]
}

/** A cubic-bezier()'s control points: x1, y1, x2, y2. */
type CubicBezier = readonly [number, number, number, number]

const NO_OVERSHOOT: EasingRange = { low: 0, high: 1, turns: [] }

/** The cubic-bezier() each easing keyword names, from CSS Easing Functions 1. */
const KEYWORDS = new Map<string, CubicBezier>([
  ['ease', [0.25, 0.1, 0.25, 1]],
  ['ease-in', [0.42, 0, 1, 1]],
  ['ease-out', [0, 0, 0.58, 1]],
  ['ease-in-out', [0.42, 0, 0.58, 1]],
])

/** One coordinate of a cubic Bézier from 0 to 1 with control values a and b, at parameter s. */
const bezier = (a: number, b: number, s: number) => 3 * (1 - s) ** 2 * s * a + 3 * (1 - s) * s ** 2 * b + s ** 3

/** The parameters inside 0..1 where the y coordinate's derivative is zero. */
function bezierTurns(y1: number, y2: number): number[] {
  const d0 = y1
  const d1 = y2 - y1
  const d2 = 1 - y2
  const a = d0 - 2 * d1 + d2
  const b = 2 * (d1 - d0)
  const c = d0
  const roots = Math.abs(a) < 1e-12
    ? Math.abs(b) < 1e-12 ? [] : [-c / b]
    : (() => {
        const disc = b * b - 4 * a * c
        if (disc < 0) return []
        const r = Math.sqrt(disc)
        return [(-b - r) / (2 * a), (-b + r) / (2 * a)]
      })()
  return roots.filter((s) => s > 1e-9 && s < 1 - 1e-9)
}

function cubicRange([x1, y1, x2, y2]: CubicBezier): EasingRange {
  const params = bezierTurns(y1, y2)
  const outputs = [0, 1, ...params.map((s) => bezier(y1, y2, s))]
  return { low: Math.min(...outputs), high: Math.max(...outputs), turns: params.map((s) => bezier(x1, x2, s)) }
}

/** `linear(0 0%, 1.2 50%, 1 100%)`: each point is an output followed by its input percentages. */
function linearRange(args: string): EasingRange | null {
  const points: [number, number][] = []
  for (const stop of args.split(',')) {
    const [output, ...inputs] = stop.trim().split(/\s+/)
    const y = Number(output)
    if (!Number.isFinite(y)) return null
    for (const input of inputs) points.push([Number.parseFloat(input) / 100, y])
    if (!inputs.length) points.push([Number.NaN, y])
  }
  if (!points.length) return null
  const outputs = points.map(([, y]) => y)
  const turns = points.filter(([x, y], i) => {
    const before = points[i - 1]?.[1]
    const after = points[i + 1]?.[1]
    return Number.isFinite(x) && x > 0 && x < 1 && before !== undefined && after !== undefined && (y - before) * (after - y) < 0
  }).map(([x]) => x)
  return { low: Math.min(...outputs), high: Math.max(...outputs), turns }
}

/** The range of a serialized CSS easing; one this module cannot read counts as reaching no further than 0..1. */
export function easingRange(easing: string | undefined): EasingRange {
  const text = (easing ?? 'linear').trim()
  const keyword = KEYWORDS.get(text)
  if (keyword) return cubicRange(keyword)
  const fn = /^(cubic-bezier|linear)\((.*)\)$/.exec(text)
  if (!fn) return NO_OVERSHOOT
  if (fn[1] === 'linear') return linearRange(fn[2] ?? '') ?? NO_OVERSHOOT
  const values = (fn[2] ?? '').split(',').map(Number)
  if (values.length !== 4 || values.some((v) => !Number.isFinite(v))) return NO_OVERSHOOT
  return cubicRange([Number(values[0]), Number(values[1]), Number(values[2]), Number(values[3])])
}
