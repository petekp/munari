// Rod shapes — samples turned around a long axis: a machined rod, a handlebar
// grip and two candles.
//
// Ownership: materialsMeshLaw.ts has the rules every shape keeps.

import { edged, even, parts, smoothStep, type SampleShape } from './materialsMeshLaw'

/** The radius of a rod, as a share of half its width. `along` runs from 0 at the top to 1; `toTop` and `toBottom` are in radii. */
type RodProfile = (along: number, toTop: number, toBottom: number) => number

/** An upright round shape with a flat face on each end, which shows in perspective. */
function closed({ segments: [across, down], place }: SampleShape): SampleShape {
  // The share of the mesh's rows that draws each face.
  const FACE = 0.03
  const face = Array.from({ length: 6 }, (_, i) => (FACE * (i + 1)) / 6)
  const side = down.map((cut) => FACE + cut * (1 - 2 * FACE))
  return {
    segments: [across, [...face, ...side, ...face.map((cut) => 1 - cut).reverse()]],
    place: (x, y, width, height) => {
      const v = y / height
      const at = place(x, height * Math.max(0, Math.min(1, (v - FACE) / (1 - 2 * FACE))), width, height)
      const fromCenter = Math.min(1, Math.min(v, 1 - v) / FACE)
      return { x: width / 2 + (at.x - width / 2) * fromCenter, y: at.y, z: (at.z ?? 0) * fromCenter }
    },
  }
}

/** An upright round rod, turned from one profile. The brushed detail runs around it, as a lathe leaves it. */
function rod(profile: RodProfile): SampleShape {
  return closed({
    segments: [even(128), edged(110)],
    place: (x, y, width, height) => {
      const angle = (x / width - 0.5) * Math.PI
      const half = width / 2
      const radius = half * profile(y / height, y / half, (height - y) / half)
      return { x: half + radius * Math.sin(angle), y, z: radius * Math.cos(angle) }
    },
  })
}

// A quarter round over the last `size` radii of a rod.
function roundedEnd(toEnd: number, size: number): number {
  return toEnd >= size ? 1 : 1 - size + Math.sqrt(Math.max(0, size ** 2 - (size - toEnd) ** 2))
}

/** A machined rod with a chamfer at each end and two turned grooves near the top. */
export function machinedRod(): SampleShape {
  const CHAMFER = 0.16
  return rod((_along, toTop, toBottom) => {
    const chamfer = Math.min(1, 1 - CHAMFER + Math.min(toTop, toBottom))
    const inGroove = Math.abs(toTop - 1.1) < 0.1 || Math.abs(toTop - 1.5) < 0.1
    return inGroove ? 0.9 : chamfer
  })
}

/** A handlebar grip: a flange at each end and a slight swell for the palm. */
export function grip(): SampleShape {
  return rod((along, toTop, toBottom) => {
    const toEnd = Math.min(toTop, toBottom)
    const flange = 1 / (1 + Math.exp((toEnd - 0.42) * 22))
    const palm = 0.8 + 0.05 * Math.sin(Math.PI * along)
    return (palm + (1 - palm) * flange) * roundedEnd(toEnd, 0.18)
  })
}

/** A shape laid on its side: its top end points left. */
function lying({ segments: [across, down], place }: SampleShape): SampleShape {
  return {
    segments: [down, across],
    place: (x, y, width, height) => {
      const at = place(y, x, height, width)
      return { x: at.y, y: at.x, z: at.z ?? 0 }
    },
  }
}

/** A candle rolled from one sheet of wax, lying down: its wick, and the step where the sheet's last turn ends. */
export function rolledCandle(): SampleShape {
  const WICK = 0.5
  // Thinner than its box, so the pattern pressed into the sheet is stretched less around the roll.
  const THICK = 0.86
  const LAP_AT = 0.7
  const LAP = 0.07
  const wick = Array.from({ length: 16 }, (_, i) => (0.1 * (i + 1)) / 16)
  const body = Array.from({ length: 70 }, (_, i) => 0.1 + (0.9 * (i + 1)) / 71)
  return lying(closed({
    segments: [parts([LAP_AT - 0.02, 44], [LAP_AT + 0.02, 8], [1, 20]), [...wick, ...body]],
    place: (x, y, width, height) => {
      const share = x / width
      const angle = (share - 0.5) * Math.PI
      const half = width / 2
      const down = y / half
      const sheet = THICK * (1 - LAP * smoothStep(LAP_AT - 0.01, LAP_AT + 0.01, share)) * roundedEnd(Math.max(0, down - WICK), 0.05) * roundedEnd((height - y) / half, 0.05)
      const radius = half * Math.max(0.07, down > WICK ? sheet : 0)
      return { x: half + radius * Math.sin(angle), y, z: radius * Math.cos(angle) }
    },
  }))
}

/** A twisted dipped candle: `strands` round strands that thin toward the tip, with a waxed wick. Lengths are in radii. */
export function twistedCandle(strands: number): SampleShape {
  const WICK = 1.1
  // Rounds each groove over about seven cells. A groove runs across the mesh, so a sharp one breaks into teeth.
  const GROOVE = 0.24
  const tip = Array.from({ length: 44 }, (_, i) => (0.13 * (i + 1)) / 44)
  const body = Array.from({ length: 190 }, (_, i) => 0.13 + (0.87 * (i + 1)) / 191)
  return closed({
    segments: [even(104), [...tip, ...body]],
    place: (x, y, width, height) => {
      const angle = (x / width - 0.5) * Math.PI
      const half = width / 2
      const down = y / half
      const fromTip = down - WICK
      const toFoot = (height - y) / half
      const strand = (Math.hypot(Math.cos((strands / 2) * angle + 0.8 * down), GROOVE) - GROOVE) / (Math.hypot(1, GROOVE) - GROOVE)
      const wax = (0.68 + 0.32 * (y / height) ** 0.8) * (0.72 + 0.28 * strand) * roundedEnd(Math.max(0, fromTip), 0.75) * roundedEnd(toFoot, 0.08)
      const radius = half * Math.max(0.085 * roundedEnd(down, 0.08), fromTip > 0 ? wax : 0)
      return { x: half + radius * Math.sin(angle), y, z: radius * Math.cos(angle) }
    },
  })
}
