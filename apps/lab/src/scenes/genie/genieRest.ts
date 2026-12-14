// Genie rest clock — the clock the bouncing marks run on, resting after five
// seconds without input in the page that shows them.
//
// The law: the marks bounce on their own, so a loop stepping them wakes the
// page on every refresh for as long as it is open. Measured at rest, Genie
// ran 240 animation-frame callbacks, 245 ms of main thread and 36 GPU ms per
// second, and the home page showing it in an iframe inherited all of it
// (probe:idle-render cost mode, m2, Chrome 159, 2026-12-13). With the marks
// on this clock the loop ends when the rate reaches 0: AFTER_MEASUREMENT
// (decisions.md #88).
//
// Ownership: genieBounce.ts steps the bodies at this clock's rate and stops
// its loop at rest. The clock listens to input in its own document, so a page
// that frames Genie wakes it only through input over the frame, or when the
// marks scroll back into view (genieBounce.ts).

import { createRestClock } from '@petepetrash/munari'

export const genieRestClock = createRestClock()
