// Paint settle — a change that waits for a microtask, applied first by any
// draw before the paint that comes earlier.
//
// The law: a draw before the paint shows the state that paint will show. The
// Surface store returns a lifted Surface to the page in a microtask after its
// last presenter leaves, so a presenter that registers again in the same
// commit keeps the hold. A removal's draw queued earlier in that commit ran
// before the return, drew the Surface's surviving part in color, and used the
// one frame past the in-flight limit that a draw before the paint may queue
// (decisions.md #116). The return's own redraw then waited for the next frame,
// and with two frames already queued the part showed on the page and the
// canvas together until the GPU caught up (decisions.md #126).
//
// The store owns what a settle changes; canvasFrame.ts runs pending settles
// before it draws.

// Each settle maps to its latest request, so a microtask left from a request
// a draw already settled does not run a newer one early.
const pending = new Map<() => void, object>()

/**
 * Returns a request that runs `settle` once in a microtask, or earlier when a
 * draw before the paint comes first. Requests before it runs share that run.
 */
export function createPaintSettle(settle: () => void): () => void {
  const run = () => {
    pending.delete(run)
    settle()
  }
  return () => {
    if (pending.has(run)) return
    const request = {}
    pending.set(run, request)
    queueMicrotask(() => {
      if (pending.get(run) === request) run()
    })
  }
}

/**
 * Runs every pending settle, before a draw before the paint, including any a
 * settle requests while they run. A settle that throws is reported, and the
 * rest still run.
 */
export function runPaintSettles(): void {
  for (const run of pending.keys()) {
    try {
      run()
    } catch (error) {
      globalThis.reportError(error)
    }
  }
}
