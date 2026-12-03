// Glass rest clock — the clock the orbs and the edge warp run on, resting
// after five seconds without input.
//
// The law: the orbs cross the form forever, so with frameloop "always" the
// scene drew every refresh at rest: 705 to 748 GPU ms/s on m2 over three
// rounds, and 0 once the orbs rest (2026-12-03, decisions.md #88). Ripples
// and glows answer input or an orb's crossing and age in wall time; only the
// motion that plays on its own reads this clock.
//
// Ownership: OrbDrift reads it for orb positions, the compositor for the
// edge warp, and Glass keeps the canvas drawing with useRestClock.

import { createRestClock } from '@petepetrash/munari'

export const glassRestClock = createRestClock()
