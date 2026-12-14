// Lamp motion preference — whether the reader asked the page to hold still,
// kept current while the page is open.
//
// The law: the preference is read when the scene mounts and again whenever
// it changes, so a change applies without a reload. A browser without
// matchMedia counts as no preference.
//
// Ownership: this module reads the preference. Lamp.tsx decides what holds
// still.

import { useEffect, useState } from 'react'

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
  )
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (!query) return
    const change = () => setReduced(query.matches)
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])
  return reduced
}
