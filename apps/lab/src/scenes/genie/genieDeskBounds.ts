// Genie desk bounds — where a window may rest on the desk, and the desk
// height the phone layout sizes the working window from.
//
// The law: a window's bottom stays above the desk's bottom, which is the
// dock's top. The minimize warp measures its funnel from the window's bottom
// to its bay's centre (genieLaw.ts), so a window whose bottom reaches that
// centre divides by zero and pours NaN. Within that, a window keeps its top
// on the desk and a titlebar's worth (KEEP) of itself over each side, so it
// can always be grasped again. A window taller than the desk cannot keep
// both edges on it; nothing here moves its top off the desk, so the working
// window shortens on a short desk instead (genie.css, geniePhone.css). A drag clamps to these bounds as the hand moves, and its drop is
// fitted again, since the desk may have changed under a held window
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
// The phone layout sizes the working window from the desk's height, which
// CSS cannot read where it is needed: the airborne copy of a window lays out
// outside the desk. Viewport units were wrong inside the public site, whose
// header takes part of the viewport, so this writes the measured height as
// --desk-h on the desk and on each sheet, which carries it into the air.
//
// Ownership: Genie.tsx owns the window offsets and says which windows are not
// in flight; this module measures and corrects. It runs when the desk resizes
// and when a flight ends, since a window in flight through a resize lands at
// its old offset.

import { useLayoutEffect, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { useLatest } from '../../lib/useLatest'
import type { WinId } from './GenieGestures'
import { KEEP } from './genieTuning'

type Offset = { x: number; y: number }
type Box = Pick<DOMRect, 'top' | 'right' | 'bottom' | 'left'>

/**
 * How far a window at `r` may be dragged, as offsets from where it is. Each
 * range holds 0, so a window already past a bound, as the cascade's back
 * windows are on a short phone, does not jump when the drag starts; it only
 * may not go further.
 */
export function dragBounds(r: Box, desk: Box) {
  return {
    minX: Math.min(0, desk.left + KEEP - r.right),
    maxX: Math.max(0, desk.right - KEEP - r.left),
    minY: Math.min(0, desk.top - r.top),
    maxY: Math.max(0, desk.bottom - r.bottom),
  }
}

function intoBounds(r: Box, desk: Box): Offset {
  const below = r.bottom - desk.bottom
  const above = desk.top - r.top
  const y = below > 0 ? Math.min(0, Math.max(-below, above)) : above > 0 ? Math.min(above, -below) : 0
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

export function useWindowsOnDesk(
  desk: RefObject<HTMLElement | null>,
  windows: RefObject<Partial<Record<WinId, HTMLElement | null>>>,
  placed: readonly WinId[],
  setOffsets: Dispatch<SetStateAction<Partial<Record<WinId, Offset>>>>,
): void {
  const placedNow = useLatest(placed)
  const placedKey = placed.join()
  useLayoutEffect(() => {
    const deskEl = desk.current
    if (!deskEl) return
    const fit = () => {
      const deskHeight = deskEl.getBoundingClientRect().height
      if (deskHeight <= 0) return
      const height = `${deskHeight}px`
      deskEl.style.setProperty('--desk-h', height)
      for (const win of placedNow.current)
        windows.current?.[win]?.querySelector<HTMLElement>('.gen-sheet')?.style.setProperty('--desk-h', height)
      // Measured after the height is written, so the rects are the layout
      // it gives.
      const d = deskEl.getBoundingClientRect()
      for (const win of placedNow.current) {
        const rect = windows.current?.[win]?.getBoundingClientRect()
        if (!rect) continue
        setOffsets((o) => {
          const at = o[win] ?? { x: 0, y: 0 }
          const move = fitToDesk(rect, d, at)
          if (Math.abs(move.x) <= 0.5 && Math.abs(move.y) <= 0.5) return o
          return { ...o, [win]: { x: at.x + move.x, y: at.y + move.y } }
        })
      }
    }
    // The observer's first call measures, so a correction is asked for once
    // per layout and never twice before React applies it.
    const observer = new ResizeObserver(fit)
    observer.observe(deskEl)
    return () => observer.disconnect()
  }, [desk, windows, placedNow, placedKey, setOffsets])
}
