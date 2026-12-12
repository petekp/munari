// Lazy module — a module only some Surfaces need, loaded by dynamic `import()`
// on first use.
//
// The law: the loader returns null until the module has loaded, then runs the
// caller's `onLoad`. A failed load is not cached, so the next call retries it,
// and `failed` reports the outcome of the latest settled attempt: a retry that
// succeeds clears it. Until 2026-12-11 the flag stayed set after a later
// success, so a caller asking `failed` read a failure that no longer held.
//
// Ownership: `surfaceSlots.ts` loads the pad draw and the shadow capture
// through it; the caller decides what a failure means for its paint.

/** A module only some Surfaces need, loaded on first use; null until it has loaded, then `onLoad` runs. `failed` says whether the latest settled load failed. */
export function lazyModule<M>(load: () => Promise<M>, what: string): ((onLoad: () => void) => M | null) & { failed: () => boolean } {
  let loaded: M | null = null
  let pending: Promise<void> | null = null
  let failed = false
  const get = (onLoad: () => void) => {
    if (loaded) return loaded
    pending ??= load().then(
      (mod) => {
        loaded = mod
        failed = false
      },
      (error) => {
        pending = null
        failed = true
        if (process.env.NODE_ENV !== 'production') console.error(`[munari/gpu] failed to load the ${what} module.`, error)
      },
    )
    void pending.then(() => { if (loaded) onLoad() })
    return null
  }
  return Object.assign(get, { failed: () => failed })
}
