// Refused content — kept out of snapDOM's clone, where it would act on the page.
//
// The law: snapDOM never clones an element a visual copy refuses
// (`copyKindOf`, copyContentKind.ts). Each binding refuses such content and
// returns the live node to the page, but only after a render. A capture that
// starts in between, or one whose clone walk pauses for its time slice and
// resumes after the change, still reaches the element. This hook runs on each
// element just before snapDOM clones it, so it sees the content as it is then.
//
// The fault (2026-12-21, probe:api-regressions on CI's runner, runs
// 50727631372, 50730590023 and 50751913811): a clone walk reached a
// clonable closed shadow host 10 ms after the host was added, and the shadow
// tree's `<img onload>` ran twice more. The probe's first attempt failed in
// 4 of 17 runs.
//
// The element's place in the clone keeps its box styles and holds none of
// its content. snapDOM shallow-clones two kinds of element before this hook
// runs: one that is itself `display: none`, and one wholly outside a clip.
// Its `exclude` predicates run before both, but they switch off the cache
// that answers an unchanged capture: 0.3 ms became 15 ms for 1,200 elements
// (headless Chrome 159, 2026-12-21). Both gaps are reported upstream as
// https://github.com/zumerlab/snapdom/issues/629.
//
// Ownership: copyContentKind.ts decides what a copy refuses; snapdom.ts
// installs this plugin.

import type { SnapdomPlugin } from '@zumer/snapdom'
import { copyKindOf } from './primitives/copyContentKind'

export const refusedContentPlugin: SnapdomPlugin = {
  name: 'munari-refused-content',
  pure: true,
  resolveNode(element) {
    return copyKindOf(element) === 'opaque' ? document.createElement('div') : undefined
  },
}
