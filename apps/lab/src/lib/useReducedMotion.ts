// Motion preference — the browser's reduced-motion setting, followed while the
// page is open.
import { useMediaQuery } from './useMediaQuery'

export function useReducedMotion(): boolean {
  return useMediaQuery('(prefers-reduced-motion: reduce)')
}
