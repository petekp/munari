// The part ledger — which parts a Surface declares, and which of them a
// presenter covers.
//
// The law: the gates read `partSetMissing`. A declared part with no presenter
// is a requirement nothing can prove, which is what keeps a five-part word
// from crossing four-fifths whole. Counts on both sides, not booleans: Strict
// Mode runs a remount's new registration before the old cleanup.
//
// The kernel owns the part-set law. The Surface store owns what a change to
// the ledger publishes.

import { partSetEmpty, partSetExpect, partSetMissing, partSetRegister, type SurfacePartId } from '@munari/core'
import { retain } from './retain'

export function createSurfacePartLedger(onChange: () => void) {
  const expectCounts = new Map<SurfacePartId, number>()
  const presenterCounts = new Map<SurfacePartId, number>()
  let parts = partSetEmpty()
  // `partSetMissing` allocates; `parts` is replaced, never mutated, so its identity keys the cache.
  let missingOf = parts
  let missingCache = partSetMissing(parts)

  // Rebuilt from the counts through the law's own transitions, expecting
  // before registering, so a presenter that named its part before the
  // declaration arrived still lands once it does — the two declarations
  // live in different trees and commit in either order.
  const rebuild = () => {
    let next = partSetEmpty()
    for (const id of expectCounts.keys()) next = partSetExpect(next, id)
    for (const id of presenterCounts.keys()) next = partSetRegister(next, id)
    parts = next
    onChange()
  }

  const counted = (counts: Map<SurfacePartId, number>) => (id: SurfacePartId) => {
    const release = retain(counts, id, rebuild)
    rebuild()
    return release
  }

  return {
    /** Declared parts no presenter covers. */
    missing: () => {
      if (missingOf !== parts) {
        missingOf = parts
        missingCache = partSetMissing(parts)
      }
      return missingCache
    },
    /** Declare a part; the returned release drops the declaration once. */
    expect: counted(expectCounts),
    /** Cover a part with a presenter; the returned release drops it once. */
    registerPresenter: counted(presenterCounts),
  }
}
