// Stress materials (three.js) constants — the tuned numbers, the four looks and
// the tile-to-look mapping.
//
// Ownership: the section and its helper modules read these; each number cites
// the decision that fixes it.

import { type FinishPreset } from '../material-finishes/recipe/finishes'

// Tiles per pressure step: 2 at pressure 1 and 16 at the cap of 8, so a
// switch changes up to 16 materials in one frame.
export const TILES_PER_PRESSURE = 2
// Calm changes: each tile gets a never-built shader (a variant of its node
// material, or the next finish) CALM_CHANGES times, CALM_PAUSE_MS apart. The
// pause outlasts CHURN_WINDOW_MS (1000), so no tile's pipeline changes three
// times inside one window and the canvas never falls back to the blocking
// build it allows a churning material for 2 s (#81).
export const CALM_CHANGES = 2
export const CALM_PAUSE_MS = 1100
// Churn switches per pressure step, one every SWITCH_EVERY_FRAMES frames: the
// interval is shorter than the 13-14 frames one cold object takes to build
// (#81), so a switch lands while the one before it still builds, and three
// changes inside one second put each tile in the canvas's churn rule.
export const SWITCHES_PER_PRESSURE = 6
export const SWITCH_EVERY_FRAMES = 3
// A variant multiplies the sample by 1 + n * VARIANT_STEP: a different shader
// text whose color differs by far less than one 8-bit level.
export const VARIANT_STEP = 1e-6
export const TILE_SIZE = 64
export const CORNER_RADIUS = 24
// A probe this far in from a tile's corner sits outside the 24 px arc: its
// distance from the arc's center is 29 * sqrt(2) - 24 = 17 px past the edge.
export const CORNER_PROBE_INSET = 3
export const READY_LIMIT_MS = 15_000
export const SETTLE_LIMIT_MS = 15_000
export const PIPELINE_LIMIT_MS = 10_000
// How long a calm change's replaced materials may take to draw. The hosted
// runner's longest frame gap in this section reached 5.2 s (CI run
// 50690414036), and one limit on top of the section's 12.5-13.5 s clean run
// there stays inside its 30 s limit, so a change that never lands fails its
// own check (2026-12-20).
export const LAND_LIMIT_MS = 10_000
// Half-transparent white over black. The page composites it as 128; the
// unconverted path landed it as 88 (#72). Six levels is below half that gap
// and above the 2 levels of rounding #5 measures on encoded color.
export const TRANSLUCENT_LAND = 128
export const LAND_TOLERANCE = 6
// A pixel whose brightest channel is below this shows the backdrop, not a look.
export const BLANK_BELOW = 20
// A finish body reads at least this far from the black backdrop.
export const FINISH_MIN_DISTANCE = 25
// One 8-bit level of white, as the capture stores 1/255 alpha (#119).
export const FAINT_ALPHA = 1 / 255
export const FAINT_LEVELS = 1
export const PRIVATE_SIZE = 32
export const COLD_MESHES = 4

// Light finishes only: a dark body reads close to the black backdrop and
// would pass for a blank tile.
export const FINISH_CYCLE: readonly FinishPreset[] = ['lacquer-crimson', 'paper-office', 'ceramic-celadon', 'aluminum-blue']

export type Look = 'encoded-masked' | 'decoded-premultiplied' | 'round-trip-masked' | 'finish'
export const LOOKS: readonly Look[] = ['encoded-masked', 'decoded-premultiplied', 'round-trip-masked', 'finish']
export const MASKED: ReadonlySet<Look> = new Set<Look>(['encoded-masked', 'round-trip-masked'])

export function lookAt(tile: number, switches: number): Look {
  const look = LOOKS[(tile + switches) % LOOKS.length]
  if (!look) throw new Error('no looks')
  return look
}

export function finishAt(tile: number, switches: number): FinishPreset {
  const name = FINISH_CYCLE[(tile + switches) % FINISH_CYCLE.length]
  if (!name) throw new Error('no finishes')
  return name
}
