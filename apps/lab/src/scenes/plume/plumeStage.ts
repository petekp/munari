// Plume stage — the page's unit timeline and the measured box the particles
// are placed in.
//
// The timeline re-renders only at the next unit boundary, so a page at rest
// sets no timer. The stage box keeps its identity until a dimension changes,
// so the particle stage does not re-place on every resize event.
//
// The law: a letter and its grains have the same edges when they swap. The
// capture draws the text from its own top left, so the box sits on whole
// device pixels. snapDOM lays text out at one pixel per CSS pixel
// (platform.md #28), so each baseline sits a whole number of CSS pixels down
// the box. WebKit keeps a font's fractional ascent, and there a letter hopped
// one device pixel at 3x as it left (2026-12-29).
import { useEffect, useLayoutEffect, useState } from 'react'
import { nextTimelineBoundary, type TimedUnit } from './plumeLaw'
import type { StageBox } from './plumeParticles'
import type { PlumeTuning } from './plumeTuning'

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

/** Layout units in a CSS px. Rounding to one keeps float noise from making a new box. */
const LAYOUT_UNITS = 64

/** Measures the box again when `type`, the page's type settings, changes. */
export function useStageBox(
  ref: React.RefObject<HTMLElement | null>, baseline: React.RefObject<HTMLElement | null>, type: PlumeTuning,
): StageBox | null {
  const [box, setBox] = useState<StageBox | null>(null)
  useLayoutEffect(() => {
    const element = ref.current
    const marker = baseline.current
    if (!element || !marker) return
    let alive = true
    const measure = () => {
      if (!alive) return
      element.style.translate = 'none'
      const centred = element.getBoundingClientRect()
      const density = window.devicePixelRatio || 1
      const toWholePixel = (edge: number) => Math.round(edge * density) / density - edge
      element.style.translate = `${toWholePixel(centred.left)}px ${toWholePixel(centred.top)}px`
      const rect = element.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const baselineOffset = marker.getBoundingClientRect().bottom - rect.top
      const next = {
        width: rect.width,
        height: rect.height,
        left: rect.left,
        top: rect.top,
        fontSize: Number.parseFloat(getComputedStyle(marker).fontSize),
        baselineShift: Math.round((Math.round(baselineOffset) - baselineOffset) * LAYOUT_UNITS) / LAYOUT_UNITS,
      }
      setBox((current) => current && current.width === next.width && current.height === next.height &&
        current.left === next.left && current.top === next.top &&
        current.fontSize === next.fontSize && current.baselineShift === next.baselineShift ? current : next)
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
  }, [ref, baseline, type])
  return box
}
