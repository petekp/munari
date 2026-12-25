// Copied name hold — how a Surface keeps the page's rules matching its copy.
//
// The law: the code that extends the rules (copiedNameRules.ts) loads the first
// time a Surface holds content with an `id`, or a control's `name`, so a page
// without any pays neither for the code nor for reading its stylesheets.
// `update` answers whether that code is still loading, and a binding keeps its
// content on the page until it is not: a lift that went ahead would show the
// unstyled copy. Each binding asks at mount, before a lift can be asked for.
//
// Ownership: lib/lazyModule.ts owns the load. Each binding owns what waits for it.

import { captureAvailable } from '@munari/core'
import { isDevelopmentRuntime } from '../lib/developmentRuntime'
import { lazyModule } from '../lib/lazyModule'
import { namesIn } from './copiedNames'

export interface CopiedNameHold {
  /** Extends the page's rules to the values the content holds now. True while the code that does it still loads. */
  update(): boolean
  release(): void
}

type NameRules = typeof import('./copiedNameRules')
const nameRules = lazyModule<NameRules>(() => import('./copiedNameRules'), 'the code that styles copies by id and name could not load, so rules that name one do not reach a Surface\'s copy.')

/**
 * Holds the page's rules for the values in `live`. `settled` runs once a load
 * that `update` reported ends, and again if a later retry loads the code. A
 * failed load stops the wait, so the Surface still lifts, with copies those
 * rules miss.
 */
export function holdCopiedNames(live: Element, settled: () => void): CopiedNameHold {
  let held: ReturnType<NameRules['holdNames']> | null = null
  let released = false
  // The binding updates the hold again before it copies.
  const wake = () => { if (!released) settled() }
  return {
    update() {
      if (released || !captureAvailable()) return false
      const values = namesIn(live)
      if (!held && values.length === 0) return false
      const rules = nameRules(wake)
      if (!rules) return !nameRules.failed()
      held ??= rules.holdNames(isDevelopmentRuntime())
      held.update(live.getRootNode(), values)
      return false
    },
    release() {
      released = true
      held?.release()
    },
  }
}
