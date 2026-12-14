// Lamp rest clock — the clock the bulb's drift and the headline's iridescent
// shimmer run on, resting after five seconds without input.
//
// The law: the bulb drifts on a 24 s ellipse and the headline shader's film
// colours move with wall time, so the lamp's animation-frame loop redrew the
// shadow, bulb and headline canvases on every refresh at rest. Measured on the
// light page: 180 fps, 241 animation-frame callbacks/s, 171 main ms/s and 517
// GPU ms/s; on the postcard page, which uses the same lamp: 180, 300, 181 and
// 592 (probe:idle-render cost mode, m2, Chrome 159, 2026-12-13). After the
// clock rests the loop stops: 0 fps and 0 GPU ms/s on both pages
// (probe:idle-render cost mode, m2, Chrome 159, two rounds, 2026-12-13).
// Three's own loop in each WebGPURenderer the page creates still runs: 180
// callbacks/s and 15-29 main ms/s on light, 120 and 16-29 on postcard
// (decisions.md #88). The bulb's cord and the headline's tilt and ripple
// answer input, keep wall time, and settle inside the five seconds the clock
// stays active.
//
// Ownership: lightLampPosition reads this clock for the drift,
// lightHeadlineTreatments for the shimmer, and LightLamp starts and stops its
// loop as the clock turns active or rests.

import { createRestClock } from '@petepetrash/munari'

export const lightLampRestClock = createRestClock()
