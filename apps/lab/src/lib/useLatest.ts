// useLatest — a ref holding the value of the last committed render, the lab's
// copy of the hook packages/react keeps internal.
//
// The law: the ref takes a render's value in an insertion effect, once React
// commits that render and before any layout effect of the commit reads it.
// A render React discards never reaches it, which a ref written during render
// cannot promise (tools/oxlint/react-render rejects that write). Read it from
// frame callbacks, effects and event handlers, never during render, where it
// still holds the previous commit's value.
//
// Ownership: the lab imports only the published entries, which do not export
// this hook, so the lab keeps its own copy. The vendorable FocusOrbitRig keeps
// one inside its file for the same reason.

import { useInsertionEffect, useRef } from 'react'

export function useLatest<T>(value: T) {
  const ref = useRef(value)
  useInsertionEffect(() => {
    ref.current = value
  })
  return ref
}
