// Viewport-proximity residency — wakes a Surface as it nears the viewport and
// sleeps it only past a wider band (two-band hysteresis), so an offscreen grid
// holds bounded GPU memory with no pop-in and no thrash when scrolling reverses.
//
// The law: the bands come from `overscan.ts` (decisions.md #86), and they
// widen every scroll container between a Surface and the viewport. An engine
// that makes its pictures on the main thread also keeps Surfaces past the wider
// band awake (`residentAhead.ts`). A browser that paints them itself does not,
// because it would go on painting content that moves far from the window.
//
// Ownership: `@petepetrash/munari/gpu` (`gpuEngine` constructs one tracker per
// `GpuHost`; `host.ts` and `Surface.tsx` drive residency through it).

import { captureEngine } from '@munari/core'
import { isElementNearViewport, resolveProximityMargins } from './overscan'
import { joinResidentAhead, type AheadEntry } from './residentAhead'

export interface ProximityTracker {
  /** `mayStayAhead` lets the element be awake outside the band. */
  observe(el: HTMLElement, onChange: (near: boolean) => void, mayStayAhead?: boolean): () => void
  /** Puts an element to sleep until it enters the band again, if it is past the band. */
  sleep(el: HTMLElement): void
  dispose(): void
}

/** One element's residency, shared by every Surface watching it. */
interface WatchedEntry extends AheadEntry {
  /** Each watcher, and whether it may be awake outside the band. */
  readonly listeners: Map<(near: boolean) => void, boolean>
  /** Its content changed past the band. */
  changedFarAway: boolean
}

function watchedEntry(element: HTMLElement, resident: boolean): WatchedEntry {
  const listeners: WatchedEntry['listeners'] = new Map()
  const entry: WatchedEntry = {
    element,
    listeners,
    resident,
    changedFarAway: false,
    isOutsideBand: false,
    mayStayAhead: () => !entry.changedFarAway && Array.from(listeners.values()).every(Boolean),
    setResident(next) {
      if (entry.resident === next) return
      entry.resident = next
      for (const listener of Array.from(listeners.keys())) listener(next)
    },
  }
  return entry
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

/** `onReturn` runs when an element that was still awake comes back into the band. */
export function createProximityTracker(overscan: number, onReturn: () => void = () => {}): ProximityTracker {
  const { enabled, wake, keep } = resolveProximityMargins(overscan)
  if (!enabled || !('IntersectionObserver' in globalThis)) {
    return {
      observe(_el, onChange) {
        onChange(true)
        return () => {}
      },
      sleep() {},
      dispose() {},
    }
  }

  const entries = new Map<Element, WatchedEntry>()
  const ahead = captureEngine().native ? null : joinResidentAhead(entries, keep)

  const wakeIo = new IntersectionObserver(
    (list) => {
      for (const entry of list) {
        if (!entry.isIntersecting || !isUsableEntry(entry)) continue
        const rec = entries.get(entry.target)
        if (!rec) continue
        rec.changedFarAway = false
        rec.setResident(true)
      }
      ahead?.changed()
    },
    bandOptions(wake),
  )

  const keepIo = new IntersectionObserver(
    (list) => {
      for (const entry of list) {
        const rec = entries.get(entry.target)
        if (!rec) continue
        const wasOutside = rec.isOutsideBand
        rec.isOutsideBand = !entry.isIntersecting && isUsableEntry(entry)
        if (rec.isOutsideBand && !ahead?.keeps(rec)) rec.setResident(false)
        if (wasOutside && !rec.isOutsideBand && rec.resident) onReturn()
      }
      ahead?.changed()
    },
    bandOptions(keep),
  )

  return {
    observe(el, onChange, mayStayAhead = false) {
      const known = entries.get(el)
      const entry = known ?? watchedEntry(el, isElementNearViewport(el, wake))
      entry.listeners.set(onChange, mayStayAhead)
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
        ahead?.left()
        wakeIo.unobserve(el)
        keepIo.unobserve(el)
      }
    },
    sleep(el) {
      const entry = entries.get(el)
      if (!entry || !ahead || isElementNearViewport(el, keep)) return
      entry.changedFarAway = true
      entry.setResident(false)
    },
    dispose() {
      ahead?.dispose()
      wakeIo.disconnect()
      keepIo.disconnect()
      entries.clear()
    },
  }
}
