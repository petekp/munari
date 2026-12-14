// Lamp rest clock — the clock the lantern's drift and its flame's flicker run
// on, resting after five seconds without input.
//
// The law: the lantern drifts on a 22 s ellipse and its flame flickers
// forever, so the shared animation-frame loop redrew both canvases on every
// refresh at rest: 120 fps, 180 animation-frame callbacks/s, 30 main ms/s and
// 0 GPU ms/s measured on the lamp page (probe:idle-render cost mode, m2,
// Chrome 159, 2026-12-13). After the clock rests the loop stops: 0 fps and 0
// GPU ms/s (probe:idle-render cost mode, m2, Chrome 159, two rounds,
// 2026-12-13). 120 callbacks/s and 14-26 main ms/s remain: three's own loop in
// the two WebGPURenderers the page creates (decisions.md #88). The flame holds
// the pose it had when the clock came to rest.
//
// Ownership: Lamp reads this clock for the drift and the flicker, and starts
// and stops its loop as the clock turns active or rests.

import { createRestClock } from '@petepetrash/munari'

export const lampRestClock = createRestClock()
