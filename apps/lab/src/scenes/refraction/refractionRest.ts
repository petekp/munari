// Refraction rest clock — the clock the documents' tenth-second readout runs
// on, resting after five seconds without input.
//
// The law: the readout is the page's one motion that plays on its own. Its
// 100 ms interval re-rendered the scene at rest: 53 main ms/s with no frame
// drawn (probe:idle-render cost mode, m2, Chrome 159, 2026-12-13). After the
// clock rests the interval stops and the readout holds: 1.9 main ms/s
// (probe:idle-render cost mode, m2, Chrome 159, two rounds, 20 s settle,
// 2026-12-14) (decisions.md #88).
//
// Ownership: the documents read this clock through useTenthSecond
// (lib/restingTenthSecond.ts).

import { createRestClock } from '@petepetrash/munari'

export const refractionRestClock = createRestClock()
