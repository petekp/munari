// Inset-shadow test — whether a computed `box-shadow` paints only inside its box.
// An outer shadow paints past a field's region clip, so the CPU region capture
// would cut it off; snapdomInputRegions.ts takes a full capture for it.

/** True for `none` or a list whose every top-level shadow is `inset`. */
export const hasOnlyInsetShadows = (shadow: string) => {
  if (shadow === 'none') return true
  let depth = 0
  let start = 0
  for (let index = 0; index < shadow.length; index++) {
    const character = shadow[index]
    if (character === '(') depth++
    else if (character === ')') depth--
    else if (character === ',' && depth === 0) {
      if (!/\binset\b/.test(shadow.slice(start, index))) return false
      start = index + 1
    }
  }
  return depth === 0 && /\binset\b/.test(shadow.slice(start))
}
