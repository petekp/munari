// Lab quality — the canvas quality level a lab page reads from its `quality`
// URL parameter (high, medium or low), so a probe or a reader can load any
// level. An absent or unknown value is `high`, the library default
// (decisions.md #83). Pages that offer a control write the parameter back.
import type { SurfaceQualityLevel } from '@petepetrash/munari'

export const QUALITY_LEVELS: readonly SurfaceQualityLevel[] = ['high', 'medium', 'low']

export function isQualityLevel(value: string | null): value is SurfaceQualityLevel {
  return QUALITY_LEVELS.some((level) => level === value)
}

export function readLabQuality(): SurfaceQualityLevel {
  const value = new URLSearchParams(window.location.search).get('quality')
  return isQualityLevel(value) ? value : 'high'
}
