// How fast each layer of Knobs' picture turns.
//
// Ownership: knobsLaw.ts multiplies the rate by the drift, for the layer it
// draws and for the light that layer casts.

const OUTER_TURN = 0.5
const INNER_TURN = 0.15
/** Layers from the outside in over which the turn slows from `OUTER_TURN`
 *  to `INNER_TURN`: the picture's default count. */
const TURN_SPAN = 10

/**
 * How fast the layer `fromOutside` places in from the edge turns, in
 * radians per unit of drift. Neighbours turn opposite ways.
 *
 * It must not depend on how many layers there are. The turn is multiplied
 * by all the drift so far, so a rate that moved with the count threw every
 * layer to an unrelated angle at each detent of the layers dial. The
 * outermost layer changed direction, its light crossed the screen, and the
 * whole panel flashed (iPhone Simulator, 2026-12-29).
 */
export function turnRate(fromOutside: number): number {
  const slowed = Math.min(1, fromOutside / (TURN_SPAN - 1))
  const dir = fromOutside % 2 === 0 ? -1 : 1
  return dir * (OUTER_TURN + (INNER_TURN - OUTER_TURN) * slowed)
}
