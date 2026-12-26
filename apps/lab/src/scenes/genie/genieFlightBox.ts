// Genie flight box — where a window and its bay are on the page, in the terms
// a flight draws from: the window's size, its centre against the desk's
// centre, and its bay's centre and mouth against the window.
//
// The law: a flight's sheet is drawn from this box every frame, so the box
// must be the window's box on the desk as it is now. It was read once, at the
// press. A restore with the page resized from 1200x820 to 600x820 mid-flight
// carried scheda to its old 465 px wide box, 195 px right of where the window
// then appeared, and a phone turned from 390x844 to 390x600 landed it 17 px
// off (measured 2026-12-17). So the desk measures it again on each resize,
// once the windows are fitted (genieDeskBounds.ts).
//
// Ownership: Genie.tsx measures at the press and owns the flights; this
// module reads the page and writes a box into a flight.

import { paintedBox } from '../../lib/paintedBox'
import { GENIE_DEFAULTS } from './genieLaw'
import type { GenieFlight } from './genieFlight'
import { centreOf, type DeskCentre } from './genieDeskCentre'
import { measureMarkHalf } from './genieMark'

export interface FlightBox {
  sheet: Pick<GenieFlight, 'w' | 'h' | 'fromDeskX' | 'fromDeskY' | 'markHalf' | 'shade'>
  /** The bay's centre from the window's centre, y up, and its mouth's half-width. */
  dock: { dockX: number; dockY: number; slotHalf: number }
  desk: DeskCentre
}

/**
 * Reads the box of the window `win` and its bay `bay` on the desk `desk`.
 * `inner` is the window inside its capture root; the difference between the
 * two boxes is the shade's band, and `shade` stands in when the window has
 * none. Null while any of them has no box.
 */
export function measureFlightBox(
  win: HTMLElement | null | undefined,
  bay: HTMLElement | null | undefined,
  desk: HTMLElement | null | undefined,
  shade: [number, number] = [1, 1],
): FlightBox | null {
  if (!win || !bay || !desk) return null
  const rect = win.getBoundingClientRect()
  const w = paintedBox(rect)
  const slot = bay.getBoundingClientRect()
  const mouth = Number.parseFloat(getComputedStyle(bay).getPropertyValue('--gen-mouth'))
  if (!Number.isFinite(mouth) || mouth <= 0) return null
  const markHalf = measureMarkHalf(bay)
  if (markHalf === null) return null
  const inner = win.querySelector('.gen-window')?.getBoundingClientRect()
  const clientX = w.left + w.width / 2
  const clientY = w.top + w.height / 2
  const centre = centreOf(desk.getBoundingClientRect())
  return {
    sheet: {
      w: w.width,
      h: w.height,
      fromDeskX: clientX - centre.x,
      fromDeskY: clientY - centre.y,
      markHalf,
      shade: inner ? [inner.width / rect.width, inner.height / rect.height] : shade,
    },
    dock: {
      // Both read off the live centre, which stays fixed while the icon
      // grows from 50% 50%. The narrow neck ends inside the solid mark,
      // not at the old button-box edge.
      dockX: slot.left + slot.width / 2 - clientX,
      dockY: clientY - (slot.top + slot.height / 2),
      slotHalf: mouth / 2,
    },
    desk: centre,
  }
}

/** The law's params for `box`, with the per-window loop radius. */
export const flightParams = (box: FlightBox, loopRadius: number): GenieFlight['params'] => ({
  w: box.sheet.w,
  h: box.sheet.h,
  ...box.dock,
  ...GENIE_DEFAULTS,
  loopRadius,
})

/** Moves the flight `f` onto `box`, keeping its drive, duration and film. */
function retargetFlight(f: GenieFlight, box: FlightBox): void {
  Object.assign(f, box.sheet)
  f.params = flightParams(box, f.params.loopRadius)
}

/** Moves each flight onto its window's box on `desk` as it is now, and
 *  stores the desk centre those boxes were measured against. */
export function retargetFlights<K extends string>(
  flights: Iterable<[K, { f: GenieFlight }]>,
  windows: Partial<Record<K, HTMLElement | null>>,
  bays: Partial<Record<K, HTMLElement | null>>,
  desk: HTMLElement | null,
  deskCentre: { current: DeskCentre },
): void {
  for (const [id, { f }] of flights) {
    const box = measureFlightBox(windows[id], bays[id], desk, f.shade)
    if (!box) continue
    deskCentre.current = box.desk
    retargetFlight(f, box)
  }
}
