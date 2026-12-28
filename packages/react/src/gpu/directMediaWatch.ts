// Direct media mutation filter — filters root and ancestor attribute records
// so Munari's own hold/hit writes and non-inherited ancestor style animations
// (like per-frame `style.transform`) never trigger needless style re-checks or
// redraws.
//
// The law:
//   - All records pass through `withoutRestoredWrites` first so synchronous
//     open/restore pairs (e.g. `deepestElementAt` flipping `pointer-events`)
//     leave zero work.
//   - `data-munari-*` attribute records (including `HELD_HIT_ATTRIBUTE`) are
//     Munari bookkeeping and are ignored.
//   - Ancestor `style` mutations are skipped only when every CSS property name
//     whose inline declaration changed is non-inherited, non-custom (`--*`),
//     and cannot affect a descendant's computed style or relative media box.
//
// Ownership: `@petepetrash/munari/gpu`; consumed by `directMediaSource.ts`.

import { HELD_HIT_ATTRIBUTE, withoutRestoredWrites } from '@munari/core'

const NON_INHERITED_NO_EFFECT_PROPS = new Set([
  'transform',
  'translate',
  'rotate',
  'scale',
  'opacity',
  'filter',
  'clip-path',
  'will-change',
  'z-index',
  'box-shadow',
  'background-position',
  'background-position-x',
  'background-position-y',
])

function isMunariAttribute(name: string | null): boolean {
  return name !== null && (name.startsWith('data-munari-') || name === HELD_HIT_ATTRIBUTE)
}

function parseInlineDeclarations(cssText: string): Map<string, string> {
  const map = new Map<string, string>()
  let start = 0
  let paren = 0
  let quote = ''
  for (let i = 0; i <= cssText.length; i += 1) {
    const ch = i < cssText.length ? cssText[i] : ';'
    if (quote) {
      if (ch === '\\') i += 1
      else if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '(') paren += 1
    else if (ch === ')' && paren > 0) paren -= 1
    else if (ch === ';' && paren === 0) {
      const decl = cssText.slice(start, i).trim()
      start = i + 1
      const colon = decl.indexOf(':')
      if (colon <= 0) continue
      const prop = decl.slice(0, colon).trim().toLowerCase()
      const val = decl.slice(colon + 1).trim()
      map.set(prop, val)
    }
  }
  return map
}

function isNoEffectStyleChange(oldValue: string, newValue: string): boolean {
  if (oldValue === newValue) return true
  const before = parseInlineDeclarations(oldValue)
  const after = parseInlineDeclarations(newValue)
  for (const [prop, val] of before) {
    if (after.get(prop) === val) continue
    if (!NON_INHERITED_NO_EFFECT_PROPS.has(prop)) return false
  }
  for (const [prop, val] of after) {
    if (before.get(prop) === val) continue
    if (!NON_INHERITED_NO_EFFECT_PROPS.has(prop)) return false
  }
  return true
}

/** True when any record in a root subtree mutation batch could alter content or styles. */
export function rootMutationsAffectDirectMedia(records: readonly MutationRecord[]): boolean {
  const filtered = withoutRestoredWrites(records, () => true)
  for (const record of filtered) {
    if (record.type === 'attributes' && isMunariAttribute(record.attributeName)) continue
    return true
  }
  return false
}

export type AncestorMutationEffect = 'none' | 'style' | 'attr'

/**
 * Classifies an ancestor attribute batch so discrete attributes (e.g. `class`,
 * `data-theme`) trigger an immediate re-check while effective inline `style`
 * writes can be throttled separately.
 */
export function ancestorMutationsAffectDirectMedia(records: readonly MutationRecord[]): AncestorMutationEffect {
  const filtered = withoutRestoredWrites(records, () => true)
  let hasStyle = false
  for (const record of filtered) {
    if (record.type !== 'attributes') continue
    if (isMunariAttribute(record.attributeName)) continue
    if (record.attributeName === 'style' && record.target instanceof HTMLElement) {
      if (!isNoEffectStyleChange(record.oldValue ?? '', record.target.getAttribute('style') ?? '')) {
        hasStyle = true
      }
      continue
    }
    return 'attr'
  }
  return hasStyle ? 'style' : 'none'
}
