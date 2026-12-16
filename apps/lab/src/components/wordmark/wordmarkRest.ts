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
// The site bar's wordmark sits above a demo. Starting awake, it added 1.25 to
// 1.61 s of main-thread work to the demo's first 6 s, most of it morphing
// (probe:idle-render shell mode, m2, Chrome 159, 5 rounds, 2026-12-15). Its
// clock starts at rest, so it draws once and holds still until input in the
// shell.
//
// Ownership: wordmarkScene.ts reads one of these clocks for ambient motion,
// starts no morph while it rests, and restarts its loop from the clock's
// subscription. MunariLogo's `start` picks the clock; every mounted wordmark
// with the same `start` shares one.

import { createRestClock, type RestClock, type RestClockOptions } from "@petepetrash/munari";

export type WordmarkStart = NonNullable<RestClockOptions["start"]>;

export const wordmarkRestClocks = {
  play: createRestClock(),
  rest: createRestClock({ start: "rest" }),
} satisfies Record<WordmarkStart, RestClock>;
