// useRestClock — a canvas draws every frame while a rest clock is active,
// and on demand once it rests.
//
// The law: the hook holds one of the canvas's work claims while
// `clock.active()`, the same counted reason to draw every frame that a capture
// uses (decisions.md #87). Releasing the claim draws one final frame, which
// shows the rest pose. A motion that can outlast the clock's window, such as
// a ripple that lives longer than `restAfter`, still asks for its own frames.
//
// Ownership: the clock owns when it is active; the host owns the claim count
// and the canvas's frameloop.

import { useEffect } from 'react'
import type { RestClock } from '../restClock'
import { useSurfaceHostContext } from './surfaceHostContext'

/** Keeps the enclosing SurfaceCanvas drawing every frame while `clock` is active. Call it inside the canvas. */
export function useRestClock(clock: RestClock): void {
  const host = useSurfaceHostContext()
  if (!host) throw new Error('useRestClock needs the SurfaceCanvas it keeps drawing: call it inside one')
  useEffect(() => {
    let release: (() => void) | null = null
    const follow = () => {
      if (clock.active()) release ??= host.claimWork()
      else {
        release?.()
        release = null
      }
    }
    const unsubscribe = clock.subscribe(follow)
    follow()
    return () => {
      unsubscribe()
      release?.()
    }
  }, [clock, host])
}
