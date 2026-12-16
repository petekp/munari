// Inline handlers — stripped from snapDOM's clone, which would run them again.
//
// snapDOM clones the live node while the scene holds it, and a cloned
// `<img onload>` runs its handler again when the clone's image loads: three
// text edits ran a probe image's handler twice more (probe:api-regressions
// attribute case, snapDOM engine, m2, 2026-12-16). Every visual copy strips
// inline handlers (decisions.md #61); this plugin applies that rule to the
// clone snapDOM makes.
//
// Ownership: domSnapshot.ts decides what an inline handler is; snapdom.ts
// installs this plugin.

import type { SnapdomPlugin } from '@zumer/snapdom'
import { isInlineHandler } from './primitives/domSnapshot'

export const inlineHandlersPlugin: SnapdomPlugin = {
  name: 'munari-inline-handlers',
  pure: true,
  afterClone(context) {
    const clone = context.clone
    if (!(clone instanceof Element)) return
    for (const element of [clone, ...clone.querySelectorAll('*')]) {
      for (const name of element.getAttributeNames()) if (isInlineHandler(element, name)) element.removeAttribute(name)
    }
  },
}
