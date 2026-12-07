// Paint stats — one registry of every live source's paint ledger.
//
// Every live source registers here; dispose removes it. The registry holds
// the source's OWN ledger objects (paintCount() reads the same `paints`
// field), so there is exactly one counter per source and the two views can
// never disagree.
//
// Per-source paint counters are the only way to see multi-Surface paint
// behavior at all — parked hosts all stack at the same fixed position,
// occluding each other, and a source whose `paints` stalls while siblings
// advance is starved. `stats()` is a kernel seam: `[]` after a lifecycle is
// the canonical nothing-left-painting proof, and `paints` deltas are the
// idle-zero gate's raw feed. No `window.__threeUI`-style global exists —
// the kernel stamps nothing on `window`; consumers import `paintStats` and
// hang it wherever their console story wants it.
//
// Ownership: createCaptureCanvas tracks each source's ledger from birth to
// dispose; this module holds and reports them.

/** One live source's paint ledger, as `paintStats()` reports it. */
export interface PaintStats {
  label: string
  paints: number
  errors: number
  /** Current LOD texture scale (backing-store px per CSS px). */
  scale: number
  /** The engine that produced these paints. */
  engine: string
  lastError?: string
}

const registry = new Set<PaintStats>()

/** Report a source's own ledger until the returned call. */
export function trackPaintStats(stats: PaintStats): () => void {
  registry.add(stats)
  return () => {
    registry.delete(stats)
  }
}

/**
 * Snapshot of every live source's paint ledger, as copies — mutating a
 * returned entry changes nothing. `[]` means nothing is left painting:
 * after a full lifecycle it is the proof of cleanup, and during idle it is
 * the proof of quiescence (paints deltas at zero are the idle-zero gate's
 * raw feed).
 */
export function paintStats(): PaintStats[] {
  return Array.from(registry, (s) => ({ ...s }))
}

/** How many sources are alive — the dev warning for a late engine swap. */
export function liveSourceCount(): number {
  return registry.size
}
