// Genie film context-loss gate — the focused stressed fallback boundary.
//
// The fast film gate checks state and receipt recovery. This one adds the
// stricter recorded sequence at 4x CPU throttle: after the first matching
// native frame, no later recorded image may regress to stale renderer pixels.
// At 6x Chrome's screencast missed a page frame in every recording on the M2
// (2026-12-12), so the result was never verified there (README).

process.env.ROUNDS ??= '1'
process.env.SLOWCPU ??= '4'
process.env.CHECK_CONTEXT_PIXELS ??= '1'
process.env.DEADLINE_MS ??= '90000'

await import('./film-window.mjs')
