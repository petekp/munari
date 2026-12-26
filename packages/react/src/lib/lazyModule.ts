// Lazy module — a module only some Surfaces need, loaded by dynamic `import()`
// on first use.
//
// The law: the loader returns null until the module has loaded. When a load
// settles, either way, it runs each distinct wake passed since the last one
// once, so a caller waiting on the module redraws with it or without it. After
// a failure the next load waits, twice as long each time, and it starts once
// the wait is over if any caller asked meanwhile. `failed` reports the outcome
// of the latest settled load: a retry that succeeds clears it. Until 2026-12-11
// a failure woke no caller, so a paint held for the shadow capture's twins
// stayed held until something else redrew; and a wake that retried at once
// would refetch in a loop while the network stayed down. Until 2026-12-12 each
// call while loading added its own wake: 50 calls with one wake ran it 50 times.
// Until 2026-12-24 a call during the wait was dropped, so a caller that asks
// only once was never told; and three other loaders kept their own copy of
// this state, none of which waited between loads. Until 2026-12-25 a mounted
// component asked once, so after one failed download its card stayed plain
// until another card that needed the code mounted. A caller that needs the
// module for as long as it lives uses `keepLoading`.
//
// A module that failed stays 'unavailable' until a load succeeds. A retry that
// reported it as loading again would make each Surface wait for it once more.
//
// A retry imports the same URL. Chrome 159 and WebKit 27.2 fetch a module
// again after it failed. When the module arrived and a module it imports
// failed, Chrome fetches that one again and WebKit does not, so there the
// module stays unavailable until the page reloads (measured 2026-12-25).
//
// Ownership: this module owns each load's state and its retries. The caller
// decides what a failure means for its paint. A React component reads it
// through `useLazyModule.ts`.

import { isDevelopmentRuntime } from './developmentRuntime'

// The first retry waits 1 s, which is long enough that a wake cannot turn
// into a refetch loop. The wait doubles to 60 s, so a page that stays offline
// fetches each module about once a minute.
const FIRST_RETRY_MS = 1000
const LONGEST_RETRY_MS = 60_000

export type LazyModuleState<M> = M | 'unavailable' | null

export interface LazyModule<M> {
  /** The module, or null until it has loaded. Starts the load; `wake` runs once when that load settles, however often it was passed. */
  (wake: () => void): M | null
  /** Whether the latest settled load failed. */
  failed(): boolean
  /** The module, null until the first load settles, or 'unavailable' from a failure until a load succeeds. */
  state(): LazyModuleState<M>
  /** Runs `listener` each time a load settles. */
  subscribe(listener: () => void): () => void
}

/** A module loaded on first use. `failure` is the development error for a failed load: what could not load, and what the page shows without it. */
export function lazyModule<M>(load: () => Promise<M>, failure: string): LazyModule<M> {
  let loaded: M | null = null
  let pending = false
  let failures = 0
  let failed = false
  let retryAt = 0
  let retry: ReturnType<typeof setTimeout> | null = null
  const waiting = new Set<() => void>()
  const listeners = new Set<() => void>()
  const publish = () => { for (const listener of [...listeners]) listener() }
  const settle = () => {
    pending = false
    publish()
    const woken = [...waiting]
    waiting.clear()
    for (const wake of woken) wake()
  }
  const start = () => {
    if (retry !== null) clearTimeout(retry)
    retry = null
    pending = true
    void load().then(
      (mod) => {
        loaded = mod
        failed = false
      },
      (error) => {
        failed = true
        failures += 1
        retryAt = performance.now() + Math.min(FIRST_RETRY_MS * 2 ** (failures - 1), LONGEST_RETRY_MS)
        if (isDevelopmentRuntime()) console.error(`[munari] ${failure}`, error)
      },
    ).then(settle)
  }
  const get = (wake: () => void) => {
    if (loaded) return loaded
    waiting.add(wake)
    if (pending) return null
    const wait = failed ? retryAt - performance.now() : 0
    if (wait <= 0) start()
    else retry ??= setTimeout(start, wait)
    return null
  }
  return Object.assign(get, {
    failed: () => failed,
    state: (): LazyModuleState<M> => loaded ?? (failed ? 'unavailable' : null),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  })
}

/** Asks for `module` until it loads, again after each failure. Returns the function that stops asking. */
export function keepLoading(module: LazyModule<unknown>): () => void {
  let asking = true
  const ask = () => {
    if (asking) module(ask)
  }
  ask()
  return () => { asking = false }
}
