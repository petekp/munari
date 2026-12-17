// Plume stage — the page's unit timeline and the measured box the particles
// are placed in.
//
// The timeline re-renders only at the next unit boundary, so a page at rest
// sets no timer. The stage box keeps its identity until a dimension changes,
// so the particle stage does not re-place on every resize event.
import { useEffect, useLayoutEffect, useState } from 'react'
import { nextTimelineBoundary, type TimedUnit } from './plumeLaw'
import type { StageBox } from './plumeParticles'

export function useTimeline(units: readonly TimedUnit[], durationMs: number): number {
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    const boundary = nextTimelineBoundary(units, now, durationMs)
    if (boundary === null) return
    const wait = Math.max(0, boundary - performance.now() + 8)
    const timer = window.setTimeout(() => setNow(performance.now()), wait)
    return () => window.clearTimeout(timer)
  }, [units, now, durationMs])
  return now
}

export function useStageBox(ref: React.RefObject<HTMLElement | null>): StageBox | null {
  const [box, setBox] = useState<StageBox | null>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    let alive = true
    const measure = () => {
      if (!alive) return
      const rect = element.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const next = {
        width: rect.width,
        height: rect.height,
        left: rect.left,
        top: rect.top,
      }
      setBox((current) => current && current.width === next.width && current.height === next.height &&
        current.left === next.left && current.top === next.top ? current : next)
    }
    measure()
    void document.fonts.ready.then(measure)
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    window.addEventListener('resize', measure)
    return () => {
      alive = false
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [ref])
  return box
}
