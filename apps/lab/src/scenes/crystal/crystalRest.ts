// Crystal rest clock — the clock the pad's tenth-second readout runs on,
// resting after five seconds without input.
//
// The law: the stone only follows the hand, so the readout is the page's one
// motion that plays on its own. With frameloop "always" and a 100 ms interval
// the canvas drew every refresh at rest: 60 fps, 180 animation-frame
// callbacks/s, 61 main ms/s and 354 GPU ms/s measured on the crystal page
// (probe:idle-render cost mode, m2, Chrome 159, 2026-12-13). The canvas now
// draws on demand and follows this clock; after it rests the interval stops
// and the readout holds: 0 fps, 0 callbacks/s, 1-2 main ms/s and 0 GPU ms/s
// (probe:idle-render cost mode, m2, Chrome 159, two rounds, 2026-12-13)
// (decisions.md #88).
//
// Ownership: the pad reads this clock through useTenthSecond
// (lib/restingTenthSecond.ts), which runs the interval while it is active,
// and CrystalSheet keeps the canvas drawing with useRestClock.

import { createRestClock } from '@petepetrash/munari'

export const crystalRestClock = createRestClock()
