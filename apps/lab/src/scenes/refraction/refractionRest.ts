// Refraction rest clock — the clock both documents' tenth-second readouts run
// on, resting after five seconds without input.
//
// The law: the readout is the page's one motion that plays on its own. A
// 100 ms interval with no rest cost 53 main ms/s at rest (probe:idle-render
// cost mode, m2, Chrome 159, 2026-12-14). After this clock rests the interval
// stops and both readouts hold (decisions.md #88). The clock comes from the
// /gpu entry, since the root entry loads three (gate:gpu-wave3).
//
// Ownership: the documents read this clock through useTenthSecond
// (lib/restingTenthSecond.ts), which runs the interval while it is active.
// The canvas needs no claim: a readout's change repaints its Surface, which
// asks for its own frame.

import { createRestClock } from '@petepetrash/munari/gpu'

export const refractionRestClock = createRestClock()
