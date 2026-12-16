// Marble-hand rest clock — the clock the background field, its reflection and
// the hand's idle drum run on, resting five seconds after the last input.
//
// The law: the field's colour never stops moving and the hand drums while the
// pointer is still, so with the field's own animation-frame loop running and
// the reflection re-baking its cubemap and PMREM on every new second, the page
// at rest drew 120 fps, ran 300 animation-frame callbacks and 235 ms of main
// thread a second, and cost 4213 GPU ms/s: the most expensive page in the lab
// (probe:idle-render cost mode, m2, Chrome 159, 2026-12-13). After the clock
// rests: 0 fps and 0 GPU ms/s (probe:idle-render cost mode, m2, Chrome 159,
// two rounds, 2026-12-13). 60 callbacks/s and 15-24 main ms/s remain: three's
// own loop in the background's WebGPURenderer (decisions.md #88).
//
// Ownership: marbleBackgroundClock, defined here, publishes this clock's
// time as the field's second, the field's loop stops requesting frames once
// the clock rests, the reflection bakes only when that second or anything it
// reflects changes, and the hand's drum finishes its roll when the clock
// begins to slow. MarbleHand keeps the canvas drawing with useRestClock.

import { createRestClock } from '@petepetrash/munari'
import { createMarbleBackgroundClock } from './marbleHandBackgroundClock'

export const marbleHandRestClock = createRestClock({ reducedMotion: 'play' })

// One background clock per document. The page canvas and the environment's
// reflection copy are separate React trees, so a prop or context could not
// join them. It counts the rest clock's time, so the field slows to a stop
// with the hand's other ambient motion.
export const marbleBackgroundClock = createMarbleBackgroundClock(() => marbleHandRestClock.time() * 1000)
