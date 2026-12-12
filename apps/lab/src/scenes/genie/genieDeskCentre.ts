// Genie desk centre — the desk's centre as a live client point, which each
// flight adds to its window's offset (GenieFlight.fromDeskX) every frame.
//
// The law: the point is re-read on each scroll and resize, never in the frame
// loop, where a rect read after another flight's style write would force a
// layout every frame. A flight that took off from a fixed client point stayed
// where the page had been when the page scrolled mid-flight (2026-12-12,
// gate:genie-pose-flash scrolled control).
//
// Ownership: Genie.tsx measures the desk at take-off; this module keeps the
// point current between take-offs.

import { useEffect, useRef, type RefObject } from 'react'

export interface DeskCentre {
  readonly x: number
  readonly y: number
}

export const centreOf = (rect: DOMRect): DeskCentre => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })

export function useDeskCentre(desk: RefObject<HTMLElement | null>): { current: DeskCentre } {
  const centre = useRef<DeskCentre>({ x: 0, y: 0 })
  useEffect(() => {
    const read = () => {
      const rect = desk.current?.getBoundingClientRect()
      if (rect) centre.current = centreOf(rect)
    }
    read()
    window.addEventListener('scroll', read, { capture: true, passive: true })
    window.addEventListener('resize', read)
    return () => {
      window.removeEventListener('scroll', read, { capture: true })
      window.removeEventListener('resize', read)
    }
  }, [desk])
  return centre
}
