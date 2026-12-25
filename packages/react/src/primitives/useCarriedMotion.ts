// Carried motion, bound to React.
//
// The kernel owns the law (packages/core motionCarrier): one clock, one
// evaluation per frame, readers never advance time. This hook owns the
// clock's driver and the page-side output, which is the half the kernel
// is not allowed to know: a rAF loop that ticks the carrier and hands
// the fresh sample to `apply` — the consumer's style writer. The mesh
// side reads `sample()` inside useFrame and gets the same number,
// because sampling never re-evaluates.
//
// The loop runs from mount to unmount, across every crossing phase —
// that is the point. A carried motion is not frozen by a crossing: both
// presenters output one source of truth, so the swap lands mid-flight
// with position and velocity intact.
//
// With a `clock` (a RestClock, decisions.md #88) the program runs on the
// clock's ambient time instead of wall time, so the motion slows to a stop
// with the scene's other ambient motion. The loop then runs while the clock
// is active, ticks once more at rest, and restarts when the clock wakes. A
// different clock restarts the motion from its first frame.
// Without one the loop never stops: an idle Logo page ran it at 60
// callbacks a second (probe:idle-render cost mode, m2, Chrome 159,
// 2026-12-13).
//
// Two honest notes. First, ordering: this loop and r3f's are separate
// rAF callbacks in the same frame; if the renderer's runs first, the
// mesh reads the previous frame's sample — one frame of staleness,
// sub-pixel at idle-motion speeds, and never a double image because
// the presentation law shows only one side at a time. Second, cost:
// carrying moves the motion from the compositor's free thread onto the
// main thread. A page under heavy script load will stutter a carried
// motion where a CSS animation would have glided — which is why
// carrying is a per-motion declaration and not what Surfaces do to
// your animations by default (docs/authoring.md).
//
// A SurfaceCanvas draws on demand (decisions.md #87), so the canvas that
// reads the sample keeps drawing only if it asks: call useRestClock with the
// same clock inside it, or call state.invalidate() from the useFrame that
// reads it. This hook cannot ask for it. It runs outside every canvas, and
// R3F's global invalidate() throws on a root that has no renderer yet.

import { useEffect, useMemo } from 'react'
import { createMotionCarrier } from '@munari/core'
import { useLatest } from './useLatest'
import type { RestClock } from './restClock'

export interface CarriedMotion<T> {
  /**
   * This frame's value, the same for every reader in the frame. Reading it in
   * `useFrame` does not make the canvas draw: call `invalidate()` while it
   * moves, or `useRestClock` with the clock it runs on.
   */
  sample: () => T
}

export interface CarriedMotionOptions {
  /** Runs the program on this clock's ambient time, so the motion rests with
   *  the clock and its loop stops while the clock is at rest. Without it the
   *  program runs on wall time and its loop never stops. */
  clock?: RestClock
}

export function useCarriedMotion<T>(
  program: (tMs: number) => T,
  apply: (value: T) => void,
  { clock }: CarriedMotionOptions = {},
): CarriedMotion<T> {
  // The program and applier are read through refs so a re-created
  // closure (a knob changed, a take re-rolled) swaps the math without
  // resetting the carrier's epoch — the motion keeps its place in time.
  const programRef = useLatest(program)
  const applyRef = useLatest(apply)

  // A carrier's epoch is a time on its clock, so a new clock gets a new
  // carrier and the motion starts over on it.
  const motion = useMemo(
    () => ({ clock, carrier: createMotionCarrier((tMs: number) => programRef.current(tMs)) }),
    [programRef, clock],
  )

  useEffect(() => {
    const { clock: ambient, carrier } = motion
    let id: number | null = null
    let stopped = false
    const start = () => {
      if (!stopped && id === null) id = requestAnimationFrame(loop)
    }
    // active() reads the current time, and a frame's timestamp can be earlier.
    // A clock that has rested is read at the current time too, so the last
    // tick lands on the rest pose instead of just short of it.
    const loop = (frameMs: number) => {
      id = null
      if (!ambient) {
        start()
        applyRef.current(carrier.tick(frameMs))
        return
      }
      const resting = !ambient.active()
      if (!resting) start()
      applyRef.current(carrier.tick(ambient.time(resting ? performance.now() : frameMs) * 1000))
    }
    start()
    const unsubscribe = ambient?.subscribe(() => {
      if (ambient.active()) start()
    })
    return () => {
      stopped = true
      unsubscribe?.()
      if (id !== null) cancelAnimationFrame(id)
    }
  }, [motion, applyRef])

  return useMemo(() => ({ sample: motion.carrier.sample }), [motion])
}
