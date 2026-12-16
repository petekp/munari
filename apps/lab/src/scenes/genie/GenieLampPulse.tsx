// Genie lamp pulse — the ring that points at the front window's minimize lamp
// until a window first lands in the dock.
//
// It is ambient motion, so it runs on Genie's rest clock (decisions.md #88):
// at rest it holds still as a plain ring, and a page left open draws no frames
// for it. It sits outside the window's capture root, so it never repaints the
// window's live capture or rides into a flight.
//
// Ownership: Genie.tsx decides which window shows it and hides it while that
// window is airborne; genieLamp.css places it on the lamp.

import { useSyncExternalStore } from 'react'
import { genieRestClock } from './genieRest'

export function GenieLampPulse() {
  const ambient = useSyncExternalStore(genieRestClock.subscribe, genieRestClock.active)
  return <span className="gen-lamp-pulse" data-resting={ambient ? undefined : 'true'} aria-hidden />
}
