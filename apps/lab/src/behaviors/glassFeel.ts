// Glass feel — the numbers that make the motion model move as iOS glass does.
//
// The law: a feel changes how the glass moves and never how it looks at rest.
//
// They follow recordings of iOS 27.2 in the Simulator, read at 60 frames a second
// on 2026-12-31. A 150 by 64 point UIGlassEffect grows 9.5 % while held, peaks at
// 165.8 points wide after 245 ms, and dips to 148.9 points 250 ms after a release.
// Two 72 point circles join at a gap of 20 points and part at 22. The light under
// the finger is a bell of 54 points, full by 160 ms and gone 350 ms after a release.
import type { GlassFeel } from './glassBody'
import type { StretchFeel } from './glassBlock'

export const glassFeel: GlassFeel = {
  hold: { rate: 110, ratio: 1 },
  edge: { give: 58 },
  stretch: { rate: 16.5, ratio: 0.28, most: 0.074, speed: 1650, steady: 0.9 },
  flow: { rate: 20, ratio: 0.8 },
  lift: { grow: 0.095, up: { rate: 21, ratio: 0.59, kick: 4 }, down: { rate: 17.5, ratio: 0.68 } },
  clear: { up: { rate: 23.35, ratio: 1 }, down: { rate: 15.67, ratio: 1 } },
  glow: { up: { rate: 60, ratio: 1 }, down: { rate: 14, ratio: 1 }, spread: { rate: 24, ratio: 1 } },
  join: { near: 20, far: 22, neck: { rate: 40, ratio: 1 } },
}

/**
 * A piece stretched by its edges. iOS has no glass that a finger resizes, so these
 * have no recording behind them. They were set by eye against the lift and the
 * drag above: a let go edge swings a little slower than the lift falls, and a
 * pushed neighbor a little faster, so the push reads before the settling does.
 */
export const stretchFeel: StretchFeel = {
  settle: { rate: 15, ratio: 0.46 },
  give: { rate: 22, ratio: 0.52 },
  gather: { rate: 20, ratio: 0.8 },
  waist: { share: 0.42, most: 0.17, rate: 7 },
  lean: 0.05,
}
