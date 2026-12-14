// Rest clock work — a canvas host draws every frame while a rest clock is
// active, and on demand once it rests.
//
// The law: the hook holds one of the host's work claims while
// `clock.active()`, the same counted reason to draw every frame that a capture
// uses (decisions.md #87). Releasing the claim draws one final frame, which
// shows the rest pose. A motion that can outlast the clock's window, such as
// a ripple that lives longer than `restAfter`, still asks for its own frames.
//
// Ownership: the clock owns when it is active; the host owns the claim count
// and the canvas's frameloop. Each entry's useRestClock finds its own host
// (surface/useRestClock.ts for the Three.js canvas, gpu/useRestClock.ts for
// the WebGPU one), so neither entry loads the other's renderer.

import { useEffect } from 'react'
import type { RestClock } from './restClock'

/** The part of a canvas host a rest clock needs: a counted reason to draw every frame. */
export interface WorkClaimHost {
  claimWork(): () => void
}

export function useRestClockWork(clock: RestClock, host: WorkClaimHost | null): void {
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
