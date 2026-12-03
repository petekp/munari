// Knobs rest clock — the clock the art's drift and the lights that orbit
// with it run on, resting after five seconds without input.
//
// The law: at its default tuning the art never stops (speed 1.5, power on),
// so its point lights move about 4 px a frame and the canvas has new content
// on every refresh. Measured 2026-12-03 on m2 over three rounds: 936 to 1054
// GPU ms/s idle with frameloop "always", 0 once the drift rests
// (decisions.md #88).
//
// Ownership: KnobsArt integrates the drift at this clock's rate under the
// power switch and publishes it as artClock.t; the canvas follows the clock
// with useRestClock.

import { createRestClock } from '@petepetrash/munari'

export const knobsRestClock = createRestClock()
