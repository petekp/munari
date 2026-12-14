// Wordmark rest clock — the clock the letters' float, depth and sway run on,
// resting after five seconds without input.
//
// The law: the letters morph into other fonts every second or two and drift
// continuously, and each morph rebuilds extruded, beveled geometry
// (bevelForOutline, drawLetter). With no input the page still ran 60
// animation-frame callbacks and about 305 ms of main thread a second, on every
// page that shows the wordmark: style, why, architecture and the site bar
// (probe:idle-render cost mode, m2, Chrome 159, 2026-12-13). The loop now ends
// once the clock rests and the last morph and spring have finished: 0
// callbacks/s and 1-2 main ms/s on each of those pages (probe:idle-render cost
// mode, m2, Chrome 159, two rounds, 2026-12-13) (decisions.md #88).
//
// Ownership: wordmarkScene.ts reads this clock for ambient motion, starts no
// new morph while it rests, and restarts its loop from the clock's
// subscription. One clock serves every mounted wordmark.

import { createRestClock } from "@petepetrash/munari";

export const wordmarkRestClock = createRestClock();
