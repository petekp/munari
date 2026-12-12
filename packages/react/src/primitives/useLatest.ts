// useLatest — a ref holding the value of the last committed render.
//
// The law: the ref takes a render's value only once React commits that render,
// and before any layout effect, ref callback or later frame of that commit
// reads it. A render React discards, such as a transition that suspends,
// never reaches it.
//
// The fault, measured 2026-12-12: the write ran during render. A root Surface
// whose transition render suspended kept that render's onPresentationChange,
// and the lift that followed reported 'scene' to the discarded callback
// (probe:surface-status root-status-suspended), as /gpu's Surface runtime had.
// An insertion effect runs in the commit's mutation
// phase, before every layout effect, so a child's layout effect that calls
// back into the owner (a pad drawer announcing itself, a presentation change
// published from a declaration) already reads this commit's value. A layout
// effect would not: children's run first.
//
// Ownership: the owner passes the ref to effects, frame callbacks and handlers
// that must not re-subscribe when the value changes. Nothing reads it during
// render. A child's layout-effect cleanup runs before this write and reads the
// previous commit's value, the one that child was built with.

import { useInsertionEffect, useRef } from 'react'

/**
 * A ref that holds the value from the most recent committed render.
 *
 * Read a prop *without depending on it*. That sounds like a lint workaround
 * and here it is the opposite — it is how the expensive effects in this
 * package stay honest about what actually invalidates them:
 *
 *  - `Surface`'s source creation is a teardown. It destroys a live DOM
 *    subtree and everything living in it (focus, form values, selection, any
 *    second React root a scene mounted inside), so a prop that does not mean
 *    "this is different content now" must not appear in its deps. Each one
 *    that did was a bug: `width`/`height` killed a measured Surface on every
 *    resize, `paint` killed one for a flag the effect never even reads.
 */
export function useLatest<T>(value: T) {
  const ref = useRef(value)
  useInsertionEffect(() => {
    ref.current = value
  })
  return ref
}
