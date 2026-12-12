// Landing wait — how long the landing law has withheld a Surface whose
// group could land, kept on the Surface's runtime so it survives renders.
//
// The runtime creates it with the Surface; the deferred landing pass
// (`surfaceLanding.ts`) reads and writes it each submission. It lives apart
// from that pass so the always-loaded runtime does not pull the landing law
// into a page's first chunk: importing it from `surfaceLanding.ts` grew
// elementSurface's loaded entry by 1,817 B gzip and shrank its deferred
// entry by 1,355 B (CI payload-budget, 2026-12-12).

export interface LandingWait {
  /** When the landing law first withheld the Surface while every member of its group could land, or null until then. It returns to null while a member of its group cannot land, and when the Surface lands, lifts again, or leaves the canvas with its page copy. */
  since: number | null
  /** The law withheld it on its last submission. A submission on which it could not draw for another reason leaves this as it was. */
  held: boolean
  /** Called when the law changes `held`. A held Surface claims frames, because only a frame can see its wait reach the bound. */
  readonly changed: () => void
  /** Ends the wait of a Surface that pushes no landing this submission: one that lands, lifts again, leaves the canvas, or draws nowhere in the scene. */
  readonly clear: () => void
}

export function createLandingWait(changed: () => void): LandingWait {
  const wait: LandingWait = {
    since: null,
    held: false,
    changed,
    clear() {
      wait.since = null
      if (!wait.held) return
      wait.held = false
      changed()
    },
  }
  return wait
}
