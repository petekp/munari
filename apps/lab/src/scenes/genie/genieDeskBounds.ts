// Genie desk bounds — where a window may rest on the desk, and the desk
// height the phone layout sizes the working window from.
//
// The law: a window's bottom stays above the desk's bottom, which is the
// dock's top. The minimize warp measures its funnel from the window's bottom
// to its bay's centre (genieLaw.ts), so a window whose bottom reaches that
// centre divides by zero and pours NaN. Within that, a window keeps its top
// on the desk and a titlebar's worth (KEEP) of itself over each side, so it
// can always be grasped again. A window taller than the desk cannot keep
// both edges on it, and its bottom wins: a study moved low at 844x844 kept
// its top on the desk after a resize to 844x340, and its bottom sat on its
// bay's centre (GPT review, 2026-12-16). The working window shortens on a
// short desk, so this never takes its titlebar (genie.css, geniePhone.css).
// The wide layout's own give-way does the same (genieDesk.css). A drag clamps to these bounds as the hand moves, and its drop is fitted
// again, since the desk may have changed under a held window
// (GenieGestures.tsx).
//
// A resize moves the desk under windows placed before it. A window dragged
// low at 390x844 sat on its bay's centre after a resize to 390x550, and its
// next minimize drew nothing on its bottom row; a window dragged to the top
// at 390x844 lost its titlebar above the desk when the page widened past the
// phone layout (GPT reviews, 2026-12-15). So on each desk resize this lifts a
// window whose bottom is below the desk, and walks a window the visitor moved
// back toward where the layout placed it until it is within bounds. It never
// moves a window past that place: on a short phone the cascade puts the back
// titlebars above the desk on purpose (geniePhone.css). A docked window is
// fitted too, since its restore flight measures the slot it returns to
// (Fable review, 2026-12-15).
//
// The correction is kept apart from the visitor's offset and worked out
// afresh from the desk each time. Stored in the offset, it outlived the desk
// that needed it: a 14 px lift at 844x390 stayed after a turn to 360x533 and
// covered a lamp, and a lift written while a window was held was undone by
// its drop, which put the window's bottom on its bay's centre (GPT, Gemini
// and Fable reviews, 2026-12-15). A drop is the one place a correction joins
// the offset, since the visitor let go of the window where they saw it.
//
// The phone layout sizes the working window from the desk's height, which
// CSS cannot read where it is needed: the airborne copy of a window lays out
// outside the desk. Viewport units were wrong inside the public site, whose
// header takes part of the viewport, so this writes the measured height as
// --desk-h on the desk and on each sheet, which carries it into the air.
//
// A window in flight is fitted and sized with the rest, and its flight is
// measured again from the fitted box (genieFlightBox.ts), so it lands where
// the window will show. Left out until it landed, a restore resized from
// 1200x820 to 600x820 mid-flight landed 195 px from where the window then
// appeared (measured 2026-12-17).
//
// Ownership: Genie.tsx owns the visitor's offsets (--dx/--dy) and the
// flights; this module owns the corrections (--fx/--fy), which it writes to
// the element and never to state, so each lands in the frame it was
// measured in. It runs when the desk mounts and on each resize.

import { useLayoutEffect, type RefObject } from 'react'
import { useLatest } from '../../lib/useLatest'
import type { WinId } from './GenieGestures'
import { KEEP } from './genieTuning'

type Offset = { x: number; y: number }
type Box = Pick<DOMRect, 'top' | 'right' | 'bottom' | 'left'>
type Sides = Box

const NONE_PAST: Sides = { top: 0, right: 0, bottom: 0, left: 0 }

/** How far a window at `r` sits past each of the desk's bounds, or 0. */
export function pastDesk(r: Box, desk: Box): Sides {
  return {
    top: Math.max(0, desk.top - r.top),
    right: Math.max(0, r.left - (desk.right - KEEP)),
    bottom: Math.max(0, r.bottom - desk.bottom),
    left: Math.max(0, desk.left + KEEP - r.right),
  }
}

/**
 * How far a window at `r` may be dragged, as offsets from where it is. Each
 * range holds 0, so a window already past a bound, as the cascade's back
 * windows are on a short phone, does not jump; it only may not go further.
 * `past` is how far past each bound the window was when the drag began: it
 * may come back that far, so a back window dragged down can return to its
 * place (Fable review, 2026-12-16). It is measured at the press, so a
 * window the fit lifted off a shrunk desk mid-drag gains no room below.
 */
export function dragBounds(r: Box, desk: Box, past: Sides = NONE_PAST) {
  return {
    minX: Math.min(0, desk.left + KEEP - past.left - r.right),
    maxX: Math.max(0, desk.right - KEEP + past.right - r.left),
    minY: Math.min(0, desk.top - past.top - r.top),
    maxY: Math.max(0, desk.bottom + past.bottom - r.bottom),
  }
}

function intoBounds(r: Box, desk: Box): Offset {
  const below = r.bottom - desk.bottom
  const above = desk.top - r.top
  const y = below > 0 ? -below : above > 0 ? Math.min(above, -below) : 0
  const x = Math.max(0, desk.left + KEEP - r.right) - Math.max(0, r.left - (desk.right - KEEP))
  return { x, y }
}

/**
 * The move that brings a window at `r`, offset `at` from where the layout
 * placed it, back within the desk's bounds after the desk changed under it.
 * It lifts a window off the dock as far as it needs, and walks the rest back
 * only as far as the window's offset.
 */
export function fitToDesk(r: Box, desk: Box, at: Offset): Offset {
  const move = intoBounds(r, desk)
  const towardHome = (step: number, offset: number) =>
    step > 0 ? Math.min(step, Math.max(0, -offset)) : Math.max(step, -Math.max(0, offset))
  return {
    x: towardHome(move.x, at.x),
    y: r.bottom > desk.bottom ? move.y : towardHome(move.y, at.y),
  }
}

const offsetOf = (el: HTMLElement, x: string, y: string): Offset => ({
  x: parseFloat(el.style.getPropertyValue(x)) || 0,
  y: parseFloat(el.style.getPropertyValue(y)) || 0,
})

/**
 * Works out the desk's correction of the window `el` afresh, from where the
 * layout and the visitor put it, and writes it as --fx/--fy. The visitor's
 * offset, --dx/--dy, is read from the element, so a drag in progress is
 * fitted where the hand holds it.
 */
export function fitWindow(el: HTMLElement, desk: Box): void {
  // Measured without the old correction, not by subtracting it: the
  // stylesheet rounds the offset and the correction together, so a
  // subtracted correction leaves up to 1 px of the last fit in the next
  // (Fable review, 2026-12-16).
  el.style.setProperty('--fx', '0px')
  el.style.setProperty('--fy', '0px')
  const move = fitToDesk(el.getBoundingClientRect(), desk, offsetOf(el, '--dx', '--dy'))
  el.style.setProperty('--fx', `${move.x}px`)
  el.style.setProperty('--fy', `${move.y}px`)
}

/**
 * Starts a drag of the window `el` from the visitor's offset `offset`. The
 * hand moves the window from where the visitor sees it, so the desk's
 * correction joins the offset for the drag and is cleared. Left apart, a
 * fit while the window was held measured it without that correction and
 * the window jumped out from under the hand (Gemini review, 2026-12-16).
 * Returns the offset the hand starts from.
 */
export function holdWindow(el: HTMLElement, offset: Offset): Offset {
  const fix = offsetOf(el, '--fx', '--fy')
  const at = { x: offset.x + fix.x, y: offset.y + fix.y }
  el.style.setProperty('--dx', `${at.x}px`)
  el.style.setProperty('--dy', `${at.y}px`)
  el.style.setProperty('--fx', '0px')
  el.style.setProperty('--fy', '0px')
  return at
}

/**
 * Ends a drag that left the window `el` at the visitor's offset `hand`. The
 * visitor put the window where they see it, correction included, so that
 * place becomes their offset, fitted to the desk as it is now. Writes it
 * to the element, clears the correction, and returns it for the owner of
 * the offsets.
 */
export function dropWindow(el: HTMLElement, desk: Box, hand: Offset): Offset {
  const fix = offsetOf(el, '--fx', '--fy')
  const at = { x: hand.x + fix.x, y: hand.y + fix.y }
  const back = fitToDesk(el.getBoundingClientRect(), desk, at)
  const offset = { x: at.x + back.x, y: at.y + back.y }
  el.style.setProperty('--dx', `${offset.x}px`)
  el.style.setProperty('--dy', `${offset.y}px`)
  el.style.setProperty('--fx', '0px')
  el.style.setProperty('--fy', '0px')
  return offset
}

/**
 * Fits every window to the desk now and on each desk resize, then calls
 * `onFit`, which measures the flights again from the fitted boxes.
 */
export function useWindowsOnDesk(
  desk: RefObject<HTMLElement | null>,
  windows: RefObject<Partial<Record<WinId, HTMLElement | null>>>,
  onFit: () => void,
): void {
  const onFitNow = useLatest(onFit)
  useLayoutEffect(() => {
    const deskEl = desk.current
    if (!deskEl) return
    const fit = () => {
      // Layout size: a scaled ancestor would change the rect, not the
      // lengths the stylesheet sizes windows in.
      const deskHeight = parseFloat(getComputedStyle(deskEl).height)
      if (!(deskHeight > 0)) return
      const height = `${deskHeight}px`
      deskEl.style.setProperty('--desk-h', height)
      // Looked up by window, not inside its slot: a window in flight has its
      // sheet lifted into the canvas.
      for (const sheet of deskEl.ownerDocument.querySelectorAll<HTMLElement>('.gen-sheet[data-win]'))
        sheet.style.setProperty('--desk-h', height)
      const all = Object.values(windows.current ?? {}).filter((el) => el != null)
      // Measured after the height is written, so the rects are the layout
      // it gives.
      const d = deskEl.getBoundingClientRect()
      for (const el of all) fitWindow(el, d)
      onFitNow.current()
    }
    // Now, so the first paint has the corrections, and on every resize.
    // Both write the element and no state, so each lands in the frame it
    // was measured in.
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(deskEl)
    return () => observer.disconnect()
  }, [desk, windows, onFitNow])
}
