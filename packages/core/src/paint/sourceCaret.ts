// Source caret — what a rasterized source holds of its text caret before, and
// beside, the module that draws it.
//
// The law: a page with no focused text downloads no caret code and runs none.
// storeCaret.ts loads when text under the source first takes focus. Most
// Surfaces hold no text field, so it stays out of the code each page loads. A
// load that fails is tried again while text has focus, at once when text takes
// focus, and only the first load holds a capture back.
//
// Ownership: this module owns the load, the roots focus is followed under and
// the count of caret changes a renderer uploads. storeCaret.ts draws the caret
// and owns its timer. rasterizedSource.ts owns the raster it is drawn on.

import { lazyModule } from '../loading/lazyModule'
import type { CaptureClock } from './captureClock'
import { TEXT_MODULE_WAIT_MS } from './capturePacing'
import type { SourceRetouches } from './domTextureSourceContract'
import type { StoreCaret, StoreCaretHost } from './storeCaret'

/** Controls that take focus but no typed text, whose focus loads no caret. */
const TYPED_TEXT = 'textarea,input:not([type=checkbox],[type=radio],[type=range],[type=button],[type=submit],[type=file])'

const caretCode = lazyModule(() => import('./storeCaret'), 'the caret code could not load, so text focused in a scene shows no caret.')

export interface SourceCaret {
  /** The loaded caret, or null while no text has taken focus. */
  readonly drawn: () => StoreCaret | null
  /** Load the caret if text has focus. A move that keeps focus fires no event. */
  readonly load: () => void
  /** Settles when a started load ends, or has taken `TEXT_MODULE_WAIT_MS`. */
  readonly loaded: () => Promise<void> | null
  readonly retouches: SourceRetouches
  /** The captured element, and each live node a copy inside it stands for. */
  readonly roots: ReadonlySet<HTMLElement>
  readonly dispose: () => void
}

/** `body` is asked for once the caret loads, after the source is built. */
export function createSourceCaret(element: HTMLElement, clock: CaptureClock, body: () => StoreCaretHost['body']): SourceCaret {
  let disposed = false
  let caret: StoreCaret | null = null
  let wait: Promise<void> | null = null
  let retouched = 0
  const roots = new Set<HTMLElement>([element])
  const listeners = new Set<() => void>()

  const textHasFocus = () => {
    const active = document.activeElement
    if (!(active instanceof HTMLElement) || !(active.matches(TYPED_TEXT) || active.isContentEditable)) return false
    return [...roots].some((root) => root.contains(active))
  }
  const load = () => {
    if (disposed || caret || !textHasFocus()) return
    const code = caretCode(load)
    if (!code) {
      wait ??= Promise.race([caretCode.settled().then(() => {}), new Promise<void>((resolve) => { clock.wait(resolve, TEXT_MODULE_WAIT_MS) })])
      return
    }
    caret = code.createStoreCaret({
      body: body(), clock, roots,
      changed: (wake) => {
        retouched++
        if (wake) for (const listener of [...listeners]) listener()
      },
    })
  }
  /** Focus, or what the caret is read from, may have changed. */
  const followFocus = () => {
    caret?.refresh()
    if (!disposed && caretCode.failed() && textHasFocus()) caretCode.askNow(load)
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
    roots,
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
