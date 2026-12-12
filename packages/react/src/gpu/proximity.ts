// Viewport-proximity residency — wakes a Surface as it nears the viewport and
// sleeps it only past a wider band (two-band hysteresis), so an offscreen grid
// holds bounded GPU memory with no pop-in and no thrash when scrolling reverses.
//
// The law: the bands come from `overscan.ts` (decisions.md #86), and they
// widen every scroll container between a Surface and the viewport.
//
// Ownership: `@petepetrash/munari/gpu` (`gpuEngine` constructs one tracker per
// `GpuHost`; `host.ts` and `Surface.tsx` drive residency through it).

import { isElementNearViewport, resolveProximityMargins } from './overscan'

export interface ProximityTracker {
  observe(el: HTMLElement, onChange: (near: boolean) => void): () => void
  dispose(): void
}

/** One element's residency, shared by every Surface watching it. */
interface WatchedEntry {
  readonly listeners: Set<(near: boolean) => void>
  resident: boolean
}

// `rootMargin` widens only the root's box. A nested `overflow` scroller still
// clips its children at its own edge, so its Surfaces woke only once visible
// and slept as soon as they left it: 56 bare-DOM frames and 6 reversal
// transitions in gate:gpu-scroll-sync's nested mode (m2, Chrome, 2026-11-30).
// `scrollMargin` widens every scroll container's clip, the document's
// included, so it carries the band alone: passing both doubled it to 1280 px
// in a page-scrolled layout (Chrome 159, m2, 2026-11-30). A browser without
// `scrollMargin` keeps `rootMargin` and the late wake in nested scrollers.
function bandOptions(px: number): IntersectionObserverInit & { readonly scrollMargin?: string } {
  const band = `${px}px ${px}px ${px}px ${px}px`
  return 'scrollMargin' in IntersectionObserver.prototype ? { scrollMargin: band } : { rootMargin: band }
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
          for (const listener of rec.listeners) listener(true)
        }
      }
    },
    bandOptions(wake),
  )

  const keepIo = new IntersectionObserver(
    (list) => {
      for (const entry of list) {
        if (entry.isIntersecting || !isUsableEntry(entry)) continue
        const rec = entries.get(entry.target)
        if (rec && rec.resident) {
          rec.resident = false
          for (const listener of rec.listeners) listener(false)
        }
      }
    },
    bandOptions(keep),
  )

  return {
    observe(el, onChange) {
      const known = entries.get(el)
      const entry = known ?? { listeners: new Set<(near: boolean) => void>(), resident: isElementNearViewport(el, wake) }
      entry.listeners.add(onChange)
      onChange(entry.resident)
      if (!known) {
        entries.set(el, entry)
        wakeIo.observe(el)
        keepIo.observe(el)
      }
      return () => {
        entry.listeners.delete(onChange)
        if (entry.listeners.size || entries.get(el) !== entry) return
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
