// Viewport-proximity residency — wakes a Surface as it nears the viewport and
// sleeps it only past a wider band (two-band hysteresis), so an offscreen grid
// holds bounded GPU memory with no pop-in and no thrash when scrolling reverses.
//
// The law: the bands come from `overscan.ts` (decisions.md #86).
//
// Ownership: `@petepetrash/munari/gpu` (`gpuEngine` constructs one tracker per
// `GpuHost`; `host.ts` and `Surface.tsx` drive residency through it).

import { isElementNearViewport, resolveProximityMargins } from './overscan'

export interface ProximityTracker {
  observe(el: HTMLElement, onChange: (near: boolean) => void): () => void
  dispose(): void
}

interface WatchedEntry {
  readonly onChange: (near: boolean) => void
  resident: boolean
}

function isUsableEntry(entry: IntersectionObserverEntry): boolean {
  if (!entry.rootBounds) return false
  const b = entry.boundingClientRect
  return b.width > 0 || b.height > 0
}

export function createProximityTracker(overscan: number): ProximityTracker {
  const { enabled, wake, keep } = resolveProximityMargins(overscan)
  if (!enabled || !('IntersectionObserver' in globalThis)) {
    return {
      observe(_el, onChange) {
        onChange(true)
        return () => {}
      },
      dispose() {},
    }
  }

  const entries = new Map<Element, WatchedEntry>()

  const wakeIo = new IntersectionObserver(
    (list) => {
      for (const entry of list) {
        if (!entry.isIntersecting || !isUsableEntry(entry)) continue
        const rec = entries.get(entry.target)
        if (rec && !rec.resident) {
          rec.resident = true
          rec.onChange(true)
        }
      }
    },
    { rootMargin: `${wake}px ${wake}px ${wake}px ${wake}px` },
  )

  const keepIo = new IntersectionObserver(
    (list) => {
      for (const entry of list) {
        if (entry.isIntersecting || !isUsableEntry(entry)) continue
        const rec = entries.get(entry.target)
        if (rec && rec.resident) {
          rec.resident = false
          rec.onChange(false)
        }
      }
    },
    { rootMargin: `${keep}px ${keep}px ${keep}px ${keep}px` },
  )

  return {
    observe(el, onChange) {
      const resident = isElementNearViewport(el, wake)
      entries.set(el, { onChange, resident })
      onChange(resident)
      wakeIo.observe(el)
      keepIo.observe(el)
      return () => {
        entries.delete(el)
        wakeIo.unobserve(el)
        keepIo.unobserve(el)
      }
    },
    dispose() {
      wakeIo.disconnect()
      keepIo.disconnect()
      entries.clear()
    },
  }
}
