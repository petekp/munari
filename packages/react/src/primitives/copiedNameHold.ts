// Copied name hold — how a Surface keeps the page's rules matching its copy.
//
// The law: the code that extends the rules (copiedNameRules.ts) loads the first
// time a Surface holds content with an `id`, or a control's `name`, so a page
// without any pays neither for the code nor for reading its stylesheets.
// `update` answers whether that code is still loading, and a binding keeps its
// content on the page until it is not: a lift that went ahead would show the
// unstyled copy. Each binding asks at mount, before a lift can be asked for.
//
// Ownership: this module owns the load. Each binding owns what waits for it.

import { captureAvailable } from '@munari/core'
import { isDevelopmentRuntime } from '../lib/developmentRuntime'
import { namesIn } from './copiedNames'

export interface CopiedNameHold {
  /** Extends the page's rules to the values the content holds now. True while the code that does it still loads. */
  update(): boolean
  release(): void
}

type NameRules = typeof import('./copiedNameRules')
let rules: NameRules | null = null
let loading: Promise<void> | null = null

function loadRules(): Promise<void> {
  loading ??= import('./copiedNameRules').then((module) => { rules = module }, (error) => {
    loading = null
    if (isDevelopmentRuntime()) console.error('[munari] the code that styles copies by id and name could not load, so rules that name one do not reach a Surface\'s copy.', error)
  })
  return loading
}

/**
 * Holds the page's rules for the values in `live`. `settled` runs once a load
 * that `update` reported ends. After a failed load this hold stops waiting, so
 * its Surface still lifts, with copies those rules miss.
 */
export function holdCopiedNames(live: Element, settled: () => void): CopiedNameHold {
  let held: ReturnType<NameRules['holdNames']> | null = null
  let wait: 'none' | 'loading' | 'failed' = 'none'
  let released = false
  const update = (): boolean => {
    if (released || !captureAvailable()) return false
    const values = namesIn(live)
    if (!held && values.length === 0) return false
    if (rules) {
      held ??= rules.holdNames(isDevelopmentRuntime())
      held.update(live.getRootNode(), values)
      return false
    }
    if (wait === 'none') {
      wait = 'loading'
      void loadRules().then(() => {
        wait = rules ? 'none' : 'failed'
        // The binding updates the hold again before it copies.
        if (!released) settled()
      })
    }
    return wait === 'loading'
  }
  return {
    update,
    release() {
      released = true
      held?.release()
    },
  }
}
