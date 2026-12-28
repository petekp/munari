// Round shapes — samples drawn onto a disc: a mouse, a dish, a bowl's lid, a
// baking cup.
//
// Ownership: materialsMeshLaw.ts has the rules every shape keeps.

import { edged, even, onDisc, parts, QUARTER_TURN, smoothStep, type SampleShape } from './materialsMeshLaw'

/** How far out and how high a round sample stands, both as shares of its radius, for `out` from 0 in the middle to 1. */
type TurnedProfile = (out: number) => readonly [radius: number, height: number]

/** A round, turned from one profile. Its content is the whole square, drawn onto the round, so its box has square corners. */
function turned(middle: number, profile: TurnedProfile): SampleShape {
  // Near its diagonals a rim crosses the inner edge cells at a slant. Loosely packed ones break its highlight into teeth.
  const cuts = edged(middle, 44, 1.3)
  return {
    segments: [cuts, cuts],
    place: (x, y, width, height) => {
      const [toX, toY, out] = onDisc((2 * x) / width - 1, (2 * y) / height - 1)
      const [radius, rise] = profile(out)
      return {
        x: (width / 2) * (1 + toX * radius),
        y: (height / 2) * (1 + toY * radius),
        z: (Math.min(width, height) / 2) * rise,
      }
    },
  }
}

// 1 on a line and 0 beyond `half` from it.
function groove(distance: number, half: number): number {
  return smoothStep(half, 0, Math.abs(distance))
}

/** A computer mouse: a low oval shell, a seam between its two buttons, one across behind them, and a wheel in its slot. */
export function mouse(rise: number): SampleShape {
  // Seams and slot are placed on the mesh, before it is drawn onto the round, so each runs along one row or column.
  const WHEEL_AT = -0.32
  const BACK_SEAM = 0.05
  const SEAM = 0.034
  return {
    // Small cells cover the seams and the wheel. The plain shell needs fewer.
    segments: [parts([0.44, 36], [0.56, 20], [1, 36]), parts([0.24, 24], [0.55, 62], [1, 38])],
    place: (x, y, width, height) => {
      const across = (2 * x) / width - 1
      const down = (2 * y) / height - 1
      const bowed = down + 0.09 * across * across * (1 - down * down)
      const [toX, toY, out] = onDisc(across, bowed)
      const radius = Math.sin(out * QUARTER_TURN)
      const px = toX * radius
      const py = toY * radius
      const shell = rise * Math.cos(out * QUARTER_TURN) ** 0.8
      const buttonSeam = down < BACK_SEAM ? groove(across, SEAM) : 0
      const backSeam = groove(down - BACK_SEAM, SEAM)
      const slot = smoothStep(0.1, 0.075, Math.abs(across)) * smoothStep(0.19, 0.16, Math.abs(down - WHEEL_AT))
      const wheel = Math.abs(across) < 0.057 ? Math.sqrt(Math.max(0, 1 - ((down - WHEEL_AT) / 0.14) ** 2)) : 0
      const seam = 0.05 * Math.max(buttonSeam, backSeam)
      const wheelCut = slot * (0.12 - 0.19 * wheel)
      const cut = slot > 0.5 ? wheelCut : Math.max(seam, wheelCut)
      return { x: (width / 2) * (1 + px), y: (height / 2) * (1 + py), z: (Math.min(width, height) / 2) * Math.max(0, shell - cut) }
    },
  }
}

/** A shallow dish: a rolled rim, then one curve down to the middle. */
export function dish(height: number): SampleShape {
  return turned(150, (out) => {
    const rim = Math.sqrt(Math.max(0, 1 - Math.max(0, (out - 0.84) / 0.16) ** 2))
    return [out, height * rim * (0.12 + 0.88 * out * out)]
  })
}

/**
 * The lid of a lacquer soup bowl: a dome that leans to about `lean` radians, the foot ring it is lifted by,
 * a shoulder that turns on to upright, and a side `side` high.
 * The curve tightens little by little. A shoulder that starts at once cuts a reflection off.
 */
export function bowlLid(side: number, lean: number): SampleShape {
  const SHOULDER = 0.93
  const TIGHTENS = 8
  const STEPS = 600
  const RING = { inside: 0.29, outside: 0.53, wall: 0.1, height: 0.065 }
  // The profile, walked from the middle to the top of the side.
  const walked = [{ radius: 0, drop: 0 }]
  let at = { radius: 0, drop: 0 }
  for (let step = 0; step < STEPS; step += 1) {
    const share = (step + 0.5) / STEPS
    const slope = lean * share + (QUARTER_TURN - lean) * share ** TIGHTENS
    at = { radius: at.radius + Math.cos(slope), drop: at.drop + Math.sin(slope) }
    walked.push(at)
  }
  const end = at
  const profile: TurnedProfile = (out) => {
    if (out >= SHOULDER) return [1, side * (1 - (out - SHOULDER) / (1 - SHOULDER))]
    const steps = (out / SHOULDER) * STEPS
    const from = walked[Math.floor(steps)] ?? end
    const to = walked[Math.floor(steps) + 1] ?? end
    const past = steps - Math.floor(steps)
    const radius = (from.radius + (to.radius - from.radius) * past) / end.radius
    const drop = from.drop + (to.drop - from.drop) * past
    const ring = smoothStep(RING.inside, RING.inside + RING.wall, radius) * smoothStep(RING.outside, RING.outside - RING.wall, radius)
    return [radius, side + (end.drop - drop) / end.radius + RING.height * ring]
  }
  // The mesh is wound round the middle: its columns are spokes and its rows circles, so the ring and the rim run along
  // rows. Spokes are packed closer at the seam, where each edge of the mesh takes its light from one side only. The two
  // edges overlap, or the table shows through as a hairline: an edge fades over half a pixel of the screen, and a
  // narrower overlap is less than that near the middle.
  const OVERLAP = 0.08
  // The mesh also fades at the middle, so its first row lies folded under the second.
  const FOLD = 0.006
  const FOLD_PX = 1.5
  const seam = [0.0005, 0.001, 0.002, 0.004]
  const spokes = Array.from({ length: 170 }, (_, i) => 0.008 + (0.984 * i) / 169)
  return {
    segments: [[...seam, ...spokes, ...seam.map((cut) => 1 - cut).reverse()], [FOLD, ...parts([0.28, 10], [0.62, 40], [0.88, 16], [1, 24]).map((cut) => FOLD + (1 - FOLD) * cut)]],
    place: (x, y, width, height) => {
      const turn = QUARTER_TURN - 2 * Math.PI * (1 + OVERLAP) * (x / width)
      const half = Math.min(width, height) / 2
      const folded = Math.max(0, 1 - y / height / FOLD) * FOLD_PX
      const [out, rise] = profile(folded > 0 ? 0 : (y / height - FOLD) / (1 - FOLD))
      const radius = out + folded / half
      return {
        x: (width / 2) * (1 + Math.cos(turn) * radius),
        y: (height / 2) * (1 + Math.sin(turn) * radius),
        z: half * rise - folded,
      }
    },
  }
}

/** A silicone baking cup seen from above: a flat floor, and a pleated wall that leans out to a soft rim. */
export function flutedCup(height: number, pleats: number): SampleShape {
  const FLOOR = 0.52
  const RIM = 0.88
  return {
    segments: [even(150), even(150)],
    place: (x, y, width, length) => {
      const [toX, toY, out] = onDisc((2 * x) / width - 1, (2 * y) / length - 1)
      const up = smoothStep(FLOOR, RIM, out)
      const over = Math.max(0, (out - RIM) / (1 - RIM))
      const plain = out < FLOOR ? (out / FLOOR) * 0.62 : 0.62 + 0.32 * Math.min(1, (out - FLOOR) / (RIM - FLOOR)) + 0.06 * Math.sin(over * QUARTER_TURN)
      const pleat = 0.5 + 0.5 * Math.cos(pleats * Math.atan2(toY, toX))
      const radius = plain * (1 - 0.085 * smoothStep(FLOOR * 0.9, RIM, out) * pleat)
      const rise = 0.05 + (height - 0.05) * up * (over > 0 ? Math.sqrt(Math.max(0, 1 - over ** 2)) : 1)
      return { x: (width / 2) * (1 + toX * radius), y: (length / 2) * (1 + toY * radius), z: (Math.min(width, length) / 2) * rise }
    },
  }
}
