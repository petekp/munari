// Capture clock — the wall clock and the delay a rasterized source paces by.
//
// Ownership: rasterizedSource.ts takes one as a parameter; this module holds
// the interface and the system clock it defaults to.

/**
 * The wall clock and the delay, injected.
 *
 * The module's other impurity arrives the same way (`ElementRasterizer`), and
 * for the same reason: a suite that drives pacing has to advance time rather
 * than wait for it, and a parameter keeps the pause a value the test sets
 * instead of a race it hopes to win. `wait` answers with its own cancel so
 * `dispose()` leaves no armed timer behind — the callback checks `disposed`
 * before it captures, so a stray firing does no harm, but until it fires it
 * holds this source's element and host alive.
 */
export interface CaptureClock {
  now: () => number
  wait: (run: () => void, ms: number) => () => void
  /** Runs `run` in a task of its own once the browser has drawn its next frame, or at once in a hidden page, and answers with its cancel. */
  afterFrame: (run: () => void) => () => void
}

export const systemClock: CaptureClock = {
  now: () => performance.now(),
  wait: (run, ms) => {
    const id = setTimeout(run, ms)
    return () => {
      clearTimeout(id)
    }
  },
  afterFrame: (run) => {
    // The callback runs before the frame is drawn, so the work goes in a task behind it.
    const { port1, port2 } = new MessageChannel()
    const close = () => {
      port1.onmessage = null
      port1.close()
    }
    port1.onmessage = () => {
      close()
      run()
    }
    const task = () => port2.postMessage(null)
    // A hidden page draws no frame.
    if (document.hidden) {
      task()
      return close
    }
    const id = requestAnimationFrame(task)
    return () => {
      cancelAnimationFrame(id)
      close()
    }
  },
}
