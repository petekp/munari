// Genie rest clock — the clock Genie's ambient motion runs on, resting after five
// seconds without input in the page that shows it.
//
// The law: the marks bounce, the film loops and the studies' dashes flow on
// their own, so each would wake the page for as long as it is open. Measured at rest, Genie
// ran 240 animation-frame callbacks, 245 ms of main thread and 36 GPU ms per
// second, and the home page showing it in an iframe inherited all of it
// (probe:idle-render cost mode, m2, Chrome 159, 2026-12-13). With all three on
// this clock, Genie and the home page at rest run 0 frames, 0 callbacks and
// 1-3 main ms/s (probe:idle-render cost mode, m2, Chrome 159, two rounds,
// 20 s settle, 2026-12-14) (decisions.md #88).
//
// Ownership: genieBounce.ts steps the bodies at this clock's rate and stops
// its loop at rest, genieFilm.ts pauses the film's decoder, and the studies
// pause their dash flow (GenieWindowContent.tsx). The clock listens to input in its own document, so a page
// that frames Genie wakes it only through input over the frame, or when the
// marks scroll back into view (genieBounce.ts).

import { createRestClock } from '@petepetrash/munari'

export const genieRestClock = createRestClock()
