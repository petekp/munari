// Source caret — what a rasterized source holds of its text caret before, and
// beside, the module that draws it.
//
// The law: a page with no focused text downloads no caret code and runs none.
// storeCaret.ts loads when text under the source first takes focus. Most
// Surfaces hold no text field, so it stays out of the code each page loads.
//
// Ownership: this module owns the load, the roots focus is followed under and
// the count of caret changes a renderer uploads. storeCaret.ts draws the caret
// and owns its timer. rasterizedSource.ts owns the raster it is drawn on.

import type { CaptureClock } from './captureClock'
import type { SourceRetouches } from './domTextureSourceContract'
import type { StoreCaret, StoreCaretHost } from './storeCaret'

/** Controls that take focus but no typed text, whose focus loads no caret. */
const TYPED_TEXT = 'textarea,input:not([type=checkbox],[type=radio],[type=range],[type=button],[type=submit],[type=file])'

/**
 * The longest captures wait for the caret module, counted from the start of its
 * load, so that a lift that is the first to need it does not show a focused
 * field without a caret. The module loads beside the raster, which takes tens
 * of milliseconds itself.
 */
const CARET_LOAD_WAIT_MS = 100

export interface SourceCaret {
  /** The loaded caret, or null while no text has taken focus. */
  readonly drawn: () => StoreCaret | null
  /** Load the caret if text has focus. A move that keeps focus fires no event. */
  readonly load: () => void
  /** Settles when a started load ends, or has taken `CARET_LOAD_WAIT_MS`. */
  readonly loaded: () => Promise<void> | null
  readonly retouches: SourceRetouches
  readonly dispose: () => void
}

/** `body` is asked for once the caret loads, after the source is built. */
export function createSourceCaret(element: HTMLElement, clock: CaptureClock, body: () => StoreCaretHost['body']): SourceCaret {
  let disposed = false
  let caret: StoreCaret | null = null
  let wait: Promise<void> | null = null
  let failed = false
  let retouched = 0
  const roots = new Set<HTMLElement>([element])
  const listeners = new Set<() => void>()

  const textHasFocus = () => {
    const active = document.activeElement
    if (!(active instanceof HTMLElement) || !(active.matches(TYPED_TEXT) || active.isContentEditable)) return false
    return [...roots].some((root) => root.contains(active))
  }
  const load = () => {
    if (disposed || wait || !textHasFocus()) return
    const loading = import('./storeCaret').then(({ createStoreCaret }) => {
      if (disposed) return
      caret = createStoreCaret({
        body: body(), clock, roots,
        changed: (wake) => {
          retouched++
          if (wake) for (const listener of [...listeners]) listener()
        },
      })
    }, (cause) => {
      // The next focus tries again. Until then the scene shows no caret.
      failed = true
      globalThis.reportError(cause)
    })
    wait = Promise.race([loading, new Promise<void>((resolve) => { clock.wait(resolve, CARET_LOAD_WAIT_MS) })])
  }
  /** Focus, or what the caret is read from, may have changed. */
  const followFocus = () => {
    caret?.refresh()
    if (failed) wait = null
    failed = false
    load()
  }
  const follow = (root: HTMLElement) => {
    roots.add(root)
    root.addEventListener('focusin', followFocus)
    followFocus()
    return () => {
      root.removeEventListener('focusin', followFocus)
      if (root !== element) roots.delete(root)
      followFocus()
    }
  }
  const stopFollowingElement = follow(element)

  return {
    drawn: () => caret,
    load,
    loaded: () => wait,
    retouches: {
      count: () => retouched,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      shown: (view) => caret?.shown(view),
      follow,
    },
    dispose: () => {
      disposed = true
      stopFollowingElement()
      caret?.dispose()
    },
  }
}
