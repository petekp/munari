// Lazy page — a React.lazy page whose code can start loading before React
// renders it.
//
// The law: App starts a page's code in the same render that asks for its
// reveal's code, so the two download side by side.
//
// The fault: a Three.js page renders inside ThreePageLoading, which is lazy
// itself, so React asked for the page's code only once the reveal's code had
// arrived and run. On m2 (2026-12-13, Chrome 159, headless, 100 KB/s with
// 300 ms latency) Postcard's code was requested at 10.9 s, as the reveal's
// last file arrived, and arrived at 12.2 s; the page revealed at 13.0 s.
//
// Ownership: App decides when a page's code starts; React.lazy renders it.
import { lazy, type LazyExoticComponent } from 'react'

type LazyComponent = Parameters<typeof lazy>[0] extends () => Promise<{ default: infer C }> ? C : never

export type LazyPage<T extends LazyComponent> = LazyExoticComponent<T> & {
  /** Starts the page's code without rendering it. Repeated calls share one load. */
  readonly preload: () => void
}

/** The page `name` exports from the module `load` imports. */
export function lazyPage<M extends Record<K, LazyComponent>, K extends keyof M & string>(load: () => Promise<M>, name: K): LazyPage<M[K]> {
  let loading: Promise<{ default: M[K] }> | null = null
  const start = () => (loading ??= load().then(module => ({ default: module[name] })))
  // React reads a failed load through its own handler when it renders the page.
  return Object.assign(lazy(start), { preload: () => void start().catch(() => {}) })
}
