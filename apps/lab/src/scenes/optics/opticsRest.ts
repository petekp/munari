// Optics rest clock — the clock the LCD specimen's clock face runs on,
// resting after five seconds without input.
//
// The law: the LCD repaints once a second for as long as the page is open, so
// its Surface captured and the canvas drew every second with nobody looking.
// Optics idle cost 60 fps, 180 animation-frame callbacks a second, 153
// main-thread ms/s and 47 GPU ms/s with frameloop "always" (probe:idle-render
// cost mode, m2, Chrome 159, 2026-12-13); with the canvas on demand and the
// face resting it costs 0 fps, 0 callbacks/s, 1-2 main ms/s and 0 GPU ms/s
// (probe:idle-render cost mode, m2, Chrome 159, two rounds, 2026-12-13)
// (decisions.md #88). The face is ambient motion: it plays while nobody uses
// the page and answers no input. While the page is in use, the face ticks and
// the paint scope still has a live block to find.
//
// Ownership: LcdPanel starts its tick on a change to active() and stops it at
// rest. The canvas needs no useRestClock, because nothing in a frame reads
// this clock; the LCD's repaint reaches the canvas through its capture.

import { createRestClock } from '@petepetrash/munari'

export const opticsRestClock = createRestClock()
