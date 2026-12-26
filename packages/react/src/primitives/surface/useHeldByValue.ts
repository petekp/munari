// Held by value — an object prop's previous identity while its values are the
// same. An inline `finish={{ … }}` is a new object each render, and publishing
// each one would notify every presenter of the Surface on every render.

import { useState } from 'react'

/** `next`, or the object held before it when both hold the same JSON values. */
export function useHeldByValue<T>(next: T): T {
  const [held, setHeld] = useState(next)
  const valuesChanged = held !== next && JSON.stringify(held) !== JSON.stringify(next)
  if (valuesChanged) setHeld(next)
  return valuesChanged ? next : held
}
