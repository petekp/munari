// Gallery rest clock — the clock the cards' tenth-second readout runs on,
// resting after five seconds without input.
//
// The law: each card reprints its readout every 100 ms, so both live captures
// changed ten times a second and the page kept re-capturing at rest: 43 fps,
// 164 animation-frame callbacks/s, 117 main ms/s and 9 GPU ms/s measured on
// the gallery page (probe:idle-render cost mode, m2, Chrome 159, 2026-12-13).
// After the clock rests the interval stops and the readout holds: 0 fps, 0
// callbacks/s, 1-2 main ms/s and 0 GPU ms/s (probe:idle-render cost mode, m2,
// Chrome 159, two rounds, 2026-12-13) (decisions.md #88). The readout counts
// seconds of the clock, so both cards still print the same string at the same
// instant.
//
// Ownership: both cards read this clock through useTenthSecond
// (lib/restingTenthSecond.ts), which runs the interval while it is active.

import { createRestClock } from '@petepetrash/munari'

export const galleryRestClock = createRestClock()
