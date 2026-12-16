// Knobs rest clock — the clock the art's drift and the lights that orbit
// with it run on, resting after five seconds without input.
//
// The law: at its default tuning the art never stops (speed 1.5, power on),
// so its point lights move about 4 px a frame and the canvas has new content
// on every refresh. Measured 2026-12-03 on m2 over three rounds: 936 to 1054
// GPU ms/s idle with frameloop "always", 0 once the drift rests
// (decisions.md #88).
//
// The art's own loop re-armed itself at rate 0 and ran 180 animation-frame
// callbacks and 31 ms of main thread a second at rest (probe:idle-render cost
// mode, m2, Chrome 159, 2026-12-13). It now ends when the clock rests and the
// power fade has settled, and restarts from the clock's subscription: 0
// callbacks/s and 1-2 main ms/s (probe:idle-render cost mode, m2, Chrome 159,
// two rounds, 2026-12-13) (decisions.md #88).
//
// Ownership: KnobsArt integrates the drift at this clock's rate under the
// power switch and publishes it as artClock.drift; the canvas follows the clock
// with useRestClock.

import { createRestClock } from '@petepetrash/munari'

// Lab demos play under prefers-reduced-motion (the owner's call,
// 2026-12-15). At rate 0 the speed dial would do nothing at all.
export const knobsRestClock = createRestClock({ reducedMotion: 'play' })
