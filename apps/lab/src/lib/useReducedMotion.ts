// Motion preference — the browser's reduced-motion setting, followed while the
// page is open. It imports no Three.js, so the `/gpu` pages can use it.
import { useEffect, useState } from 'react'

const QUERY = '(prefers-reduced-motion: reduce)'

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => window.matchMedia?.(QUERY).matches ?? false)
  useEffect(() => {
    const query = window.matchMedia?.(QUERY)
    if (!query) return
    const change = () => setReduced(query.matches)
    change()
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])
  return reduced
}
