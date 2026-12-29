// Element copy styles — the declarations and pseudo-element rules a copied
// element carries, read so the copy lays out as the page does.
//
// Lengths are read through Typed OM, because getComputedStyle rounds them to
// 6 significant digits, which moved text by a device pixel on 10,236 px of a
// 53-element article at DPR 2 (probe:element-capture, m2, 2026-12-12).
//
// Ownership: elementCopy.ts builds the copy and reads each element here.

export const PSEUDOS = ['before', 'after', 'first-line', 'first-letter', 'placeholder', 'marker'] as const
/** Marks the `<style>` holding a copy's pseudo-element rules (snapdomCopyRules.ts). */
export const COPY_PSEUDO_RULES = 'data-munari-copy-pseudo-rules'
export type Pseudo = (typeof PSEUDOS)[number]

// ── exact computed styles ────────────────────────────────────────────────

/** A Typed OM value as CSS text, a plain number at full precision. */
function typedText(value: CSSStyleValue): string {
  if (value instanceof CSSUnitValue) {
    if (value.unit === 'number') return String(value.value)
    return `${value.value}${value.unit === 'percent' ? '%' : value.unit}`
  }
  return String(value)
}

/**
 * Every computed property of `source` as declarations, through Typed OM
 * where the browser has it. getComputedStyle rounds lengths to 6
 * significant digits, which moved text by a device pixel on 10,236 px of
 * cms-visible at DPR 2. Typed OM keeps full precision and gives computed
 * values, so `auto` and percentages stay unresolved and lay out again
 * inside the same structure. Reading getComputedStyle and only the rounded
 * lengths through Typed OM cost 30% less but mixed the two: a flex item
 * whose used width survived rounding kept it as its flex basis and grew a
 * second time, laying out 114.890625 px wide where the page's is 114.875
 * (flex-mix, probe:element-capture, 2026-12-12).
 *
 * Both serialize a color that follows `color` (`currentcolor`, the
 * initial value of -webkit-text-fill-color, the border and decoration
 * colors) as the color it resolves to. Inlined that way it no longer
 * follows: a ::first-line or ::marker that recolors the text, and cannot
 * set -webkit-text-fill-color itself, painted in the element's color
 * (5,604 px on first-line-letter). A color equal to `color` is inlined
 * as `currentcolor`.
 */
export function declarationsOf(source: Element, css: CSSStyleDeclaration): string {
  const color = css.color
  const declare = (name: string, value: string) => `${name}:${name !== 'color' && name.endsWith('-color') && value === color ? 'currentcolor' : value};`
  if (!('computedStyleMap' in source)) return Array.from(css, name => declare(name, css.getPropertyValue(name))).join('')
  let text = ''
  for (const [name, values] of source.computedStyleMap()) {
    if (name.startsWith('--')) continue
    const parts = Array.from(values, typedText)
    text += declare(name, parts.length > 1 ? parts.join(listSeparator(name, parts)) : parts.join(''))
  }
  return text
}

/**
 * How a list-valued property separates its values. Typed OM returns each
 * value apart and most lists are comma-separated, but some are not:
 * `grid-auto-rows: 14px 22px` joined with commas is invalid and was dropped.
 */
function listSeparator(name: string, parts: readonly string[]): string {
  if (CSS.supports(name, parts.join(', '))) return ', '
  return CSS.supports(name, parts.join(' ')) ? ' ' : ', '
}

// ── author pseudo-elements ───────────────────────────────────────────────

const isImportRule = (rule: CSSRule): rule is CSSImportRule => 'styleSheet' in rule
const holdsRules = (rule: CSSRule): rule is CSSGroupingRule => 'cssRules' in rule

/**
 * For each pseudo-element some author rule styles, the selectors (pseudo
 * parts removed) of those rules. A copy needs a generated rule only where
 * one matches: the user agent's own pseudo rules reach the copy as they
 * reach the page. A sheet that cannot be read counts as styling every one.
 */
export function authorPseudoSelectors(doc: Document = document): ReadonlyMap<Pseudo, readonly string[]> {
  const found = new Map<Pseudo, string[]>()
  const seen = new Set<CSSStyleSheet>()
  const everything = () => new Map(PSEUDOS.map(pseudo => [pseudo, ['*']]))
  const visitSheet = (sheet: CSSStyleSheet): void => {
    if (seen.has(sheet)) return
    seen.add(sheet)
    visit(sheet.cssRules)
  }
  const visit = (rules: CSSRuleList): void => {
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule) {
        const selector = rule.selectorText
        for (const pseudo of PSEUDOS) {
          if (!selector.includes(`:${pseudo}`)) continue
          // A nested rule's selector is relative to its parent's, so it can match anything.
          const base = selector.includes('&') ? '*' : selector.replaceAll(/::?(before|after|first-line|first-letter|placeholder|marker)\b/g, '').trim()
          const list = found.get(pseudo) ?? []
          list.push(base === '' || base.endsWith(',') || base.startsWith(',') ? '*' : base)
          found.set(pseudo, list)
        }
      }
      if (isImportRule(rule) && rule.styleSheet) visitSheet(rule.styleSheet)
      else if (holdsRules(rule) && rule.cssRules.length) visit(rule.cssRules)
    }
  }
  for (const sheet of [...doc.styleSheets, ...doc.adoptedStyleSheets]) {
    try {
      visitSheet(sheet)
    } catch {
      return everything()
    }
  }
  return found
}

export function matchesAny(element: Element, selectors: readonly string[]): boolean {
  return selectors.some(selector => {
    try {
      return element.matches(selector)
    } catch {
      return true
    }
  })
}

