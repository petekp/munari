// Resting tenth-second readout — a rest clock's time in seconds, to one
// decimal, for a "live" counter on a page.
//
// The law: the readout re-renders every 100 ms while the clock is active, and
// at rest the interval stops and the readout holds its last value, so a page
// nobody uses runs no timer. Reading the clock's time, not wall time, means
// two readouts on one clock print the same string at the same instant.

import { useEffect, useState } from 'react'
import type { RestClock } from '@petepetrash/munari'

const TICK_MS = 100

export function useTenthSecond(clock: RestClock): string {
  const [, bump] = useState(0)
  useEffect(() => {
    let id = 0
    const follow = () => {
      if (clock.active()) {
        if (!id) id = window.setInterval(() => bump((n) => n + 1), TICK_MS)
        return
      }
      if (!id) return
      window.clearInterval(id)
      id = 0
      bump((n) => n + 1)
    }
    const stopFollowing = clock.subscribe(follow)
    follow()
    return () => {
      stopFollowing()
      window.clearInterval(id)
    }
  }, [clock])
  return clock.time().toFixed(1)
}
