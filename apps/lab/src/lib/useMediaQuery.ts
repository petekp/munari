// Media query — whether a CSS media query matches now, followed while the page
// is open. It imports no Three.js, so the `/gpu` pages can use it.
import { useEffect, useState } from 'react'

export function useMediaQuery(text: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia?.(text).matches ?? false)
  useEffect(() => {
    const query = window.matchMedia?.(text)
    if (!query) return
    const change = () => setMatches(query.matches)
    change()
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [text])
  return matches
}
