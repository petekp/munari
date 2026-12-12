// Genie film soak — the slow, repeated stress form of film-window.mjs.
//
// The ordinary gate proves the handoff contract quickly. This keeps the
// original 24 cycles and 240-second watchdog at 4x CPU stress, for
// deliberate overnight or pre-release use. At 6x Chrome's screencast missed a
// page frame in every recording; at 4x some recordings miss one and are
// recorded again (README).

process.env.ROUNDS ??= '24'
process.env.SLOWCPU ??= '4'
process.env.CHECK_CONTEXT_PIXELS ??= '1'
process.env.DEADLINE_MS ??= '240000'

await import('./film-window.mjs')
