// Viewport-proximity residency — wakes Surfaces 640px ahead of scroll and
// only evicts them past 960px (two-band hysteresis) so offscreen grids hold
// bounded VRAM with zero pop-in and zero reversal thrash.
//
// The law: wake < keep and both exceed `overscan`; unlaid-out `0x0` boxes
// stay resident rather than spuriously hibernating in unit/hidden containers.
//
// Ownership: `@petepetrash/munari/gpu` (`gpuEngine` constructs one tracker per
// `GpuHost`; `host.ts` and `Surface.tsx` drive residency through it).

export const DEFAULT_WAKE_MARGIN_PX = 640
export const DEFAULT_KEEP_DEADBAND_PX = 320

export interface ProximityMargins {
  readonly enabled: boolean
  readonly wake: number
  readonly keep: number
}

export interface ProximityTracker {
  observe(el: HTMLElement, onChange: (near: boolean) => void): () => void
  dispose(): void
}

interface WatchedEntry {
  readonly onChange: (near: boolean) => void
  resident: boolean
}

export function resolveProximityMargins(overscan: number): ProximityMargins {
  if (overscan < 0) return { enabled: false, wake: 0, keep: 0 }
  const wake = Math.max(Math.round(overscan) * 2, DEFAULT_WAKE_MARGIN_PX)
  const keep = wake + Math.max(Math.round(overscan), DEFAULT_KEEP_DEADBAND_PX)
  return { enabled: true, wake, keep }
}

export function isElementNearViewport(el: HTMLElement, margin: number): boolean {
  if (margin < 0 || !('window' in globalThis)) return true
  const r = el.getBoundingClientRect()
  if (r.width === 0 && r.height === 0) return true
  return (
    r.bottom >= -margin &&
    r.top <= window.innerHeight + margin &&
    r.right >= -margin &&
    r.left <= window.innerWidth + margin
  )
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
