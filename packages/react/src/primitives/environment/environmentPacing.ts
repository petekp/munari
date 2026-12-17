// Environment pacing — when a live environment may bake next.
//
// The law: a deadline keeps its fraction. The next bake is due one interval
// after the last deadline, not after the frame that met it, so 20 bakes a
// second on a 60 Hz canvas gives 20 and not 15. Only a deadline missed by a
// whole interval, as after rest, starts again from now. This is Chrome
// hand's reflection law (marbleHandEnvironmentLaw.ts
// nextMarbleReflectionTime), which the hook replaces.

/** The deadline after a bake at `now` that met deadline `due`. */
export function nextBakeTime(now: number, due: number, maxBakesPerSecond: number): number {
  const interval = 1000 / maxBakesPerSecond
  return Number.isFinite(due) && now - due < interval ? due + interval : now + interval
}
