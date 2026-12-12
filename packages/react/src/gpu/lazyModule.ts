// Lazy module — a module only some Surfaces need, loaded by dynamic `import()`
// on first use.
//
// The law: the loader returns null until the module has loaded. When a load
// settles, either way, it runs each distinct wake passed during it once, so a
// caller waiting on the module redraws with it or without it. A failed load is
// retried by the first call after a delay that doubles with each failure, and
// `failed` reports the outcome of the latest settled attempt: a retry that
// succeeds clears it. Until 2026-12-11 a failure woke no caller, so a paint
// held for the shadow capture's twins stayed held until something else
// redrew; and a wake that retried at once would refetch in a loop while the
// network stayed down. Until 2026-12-12 each call while loading added its own
// wake, so a caller asking every frame woke as often as it had asked: 50 calls
// with one wake ran it 50 times (re-review of the 12-11 fixes).
//
// Ownership: `surfaceSlots.ts` loads the pad draw and the shadow capture
// through it, and `surfaceShadow.ts` the silhouette shadow; the caller decides
// what a failure means for its paint.

// The first retry waits 1 s, which is long enough that a wake cannot turn
// into a refetch loop. The wait doubles to 60 s, so a page that stays offline
// fetches each module about once a minute.
const FIRST_RETRY_MS = 1000
const LONGEST_RETRY_MS = 60_000

/** A module only some Surfaces need, loaded on first use; null until it has loaded. `wake` runs once the load a call joined settles, loaded or failed, and once per load however often it was passed. `failed` says whether the latest settled load failed. */
export function lazyModule<M>(load: () => Promise<M>, what: string): ((wake: () => void) => M | null) & { failed: () => boolean } {
  let loaded: M | null = null
  let pending: Promise<void> | null = null
  let failed = false
  let failures = 0
  let retryAt = 0
  const waiting = new Set<() => void>()
  const wakeWaiting = () => {
    const woken = [...waiting]
    waiting.clear()
    for (const wake of woken) wake()
  }
  const get = (wake: () => void) => {
    if (loaded) return loaded
    if (!pending && failed && performance.now() < retryAt) return null
    pending ??= load().then(
      (mod) => {
        loaded = mod
        failed = false
      },
      (error) => {
        pending = null
        failed = true
        failures += 1
        retryAt = performance.now() + Math.min(FIRST_RETRY_MS * 2 ** (failures - 1), LONGEST_RETRY_MS)
        if (process.env.NODE_ENV !== 'production') console.error(`[munari/gpu] failed to load the ${what} module.`, error)
      },
    ).then(wakeWaiting)
    waiting.add(wake)
    return null
  }
  return Object.assign(get, { failed: () => failed })
}
