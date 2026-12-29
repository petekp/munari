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

/**
 * Displays whose box has no ::first-line or ::first-letter. Chrome 159 drew
 * neither in any of these (m5, 2026-12-29). A display missing here is read,
 * so an unknown one costs time and never a style. `-webkit-box` is missing
 * because it draws both under -webkit-line-clamp.
 */
const NO_FIRST_LINE = new Set([
  'none', 'contents', 'inline', 'inline list-item', 'ruby', 'ruby-text', 'block ruby',
  'flex', 'inline-flex', 'grid', 'inline-grid', 'table', 'inline-table',
  'table-row', 'table-row-group', 'table-header-group', 'table-footer-group', 'table-column', 'table-column-group',
])

export const hasFirstLine = (css: CSSStyleDeclaration) => !NO_FIRST_LINE.has(css.display)

/**
 * The properties a browser applies to each pseudo-element, by prefix, so a
 * new `font-*` or `text-*` property is read without a change here
 * (css-pseudo-4, "Styling the ::first-line Pseudo-element" and "Styling the
 * ::first-letter Pseudo-element"). A name that matches but does not apply is
 * harmless, because the browser drops it from the copy's rule too.
 */
const FIRST_LINE = '(-webkit-)?(color$|font-|background-|text-|letter-|word-|line-height|vertical-align|baseline-|[a-z]+-baseline|visibility|opacity|box-shadow|ruby-position)'
const APPLIED = new Map<Pseudo, RegExp>([
  ['first-line', new RegExp(`^${FIRST_LINE}`)],
  ['first-letter', new RegExp(`^(${FIRST_LINE}|(-webkit-)?(border-|corner-|margin-|padding-|float|initial-letter))`)],
])

/** The applied properties a pseudo-element inherits. */
const INHERITED = /^(-webkit-)?(color$|font-|letter-|word-|line-height|visibility|ruby-position|text-(?!decoration|overflow|box-trim|fit))/

/**
 * The applied properties it does not inherit and that show on their own, with
 * their initial values as every engine computes them. The others, such as a
 * border's color or a background's size, show only with one of these.
 */
const INITIAL = new Map([
  ['background-color', 'rgba(0, 0, 0, 0)'], ['background-image', 'none'], ['box-shadow', 'none'], ['opacity', '1'],
  ['text-decoration-line', 'none'], ['vertical-align', 'baseline'], ['float', 'none'], ['initial-letter', 'normal'], ['-webkit-initial-letter', 'normal'],
  ...['top', 'right', 'bottom', 'left'].flatMap((side): Array<[string, string]> => [[`margin-${side}`, '0px'], [`padding-${side}`, '0px'], [`border-${side}-style`, 'none']]),
])

/**
 * Whether a ::first-line or ::first-letter looks as it would without any rule.
 * Beside a sheet script cannot read, every block is read. A generated rule
 * there replaces lengths the pseudo-element inherits exactly with ones rounded
 * to 6 significant digits. In WebKit a ::first-letter rule also drops the
 * kerning after that letter: "To" at 40 px grew from 42.25 to 46.69 px (m5,
 * 2026-12-29).
 */
function looksUnstyled(names: readonly string[], applied: RegExp, computed: CSSStyleDeclaration, own: CSSStyleDeclaration): boolean {
  for (const [name, initial] of INITIAL) {
    // An engine without the property reads it as ''.
    if (applied.test(name) && ![initial, ''].includes(computed.getPropertyValue(name))) return false
  }
  return names.every(name => !INHERITED.test(name) || computed.getPropertyValue(name) === own.getPropertyValue(name))
}

/**
 * Reads a pseudo-element's declarations beside its element's own style; null
 * when no rule styles its first line or letter. A computed style lists 491
 * properties and ::first-line takes about 60 of them. Beside a sheet script
 * cannot read, every element is read, and all 491 took a 1,665-element copy
 * from 586 to 1,740 ms (cms-128, m5, 2026-12-29).
 */
export function pseudoReader(): (pseudo: Pseudo, computed: CSSStyleDeclaration, own: CSSStyleDeclaration) => string | null {
  const names = new Map<Pseudo, readonly string[]>()
  return (pseudo, computed, own) => {
    const applied = APPLIED.get(pseudo)
    let read = names.get(pseudo)
    if (!read) names.set(pseudo, read = Array.from(computed).filter(name => applied?.test(name) ?? true))
    if (applied && looksUnstyled(read, applied, computed, own)) return null
    return read.map(name => `${name}:${computed.getPropertyValue(name)};`).join('')
  }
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

