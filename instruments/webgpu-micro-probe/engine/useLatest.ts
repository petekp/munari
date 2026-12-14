// useLatest — a ref holding the value of the last committed render, the
// micro engine's copy of packages/react's useLatest.
//
// The law: the ref takes a render's value in an insertion effect, once React
// commits that render and before any layout effect of the commit reads it.
// A render React discards never reaches it.
//
// Ownership: the probe measures an engine built on @munari/core alone, so it
// imports nothing from @petepetrash/munari; packages/react owns the hook.

import { useInsertionEffect, useRef } from 'react'

export function useLatest<T>(value: T) {
  const ref = useRef(value)
  useInsertionEffect(() => {
    ref.current = value
  })
  return ref
}
