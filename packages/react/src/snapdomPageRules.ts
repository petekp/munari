// Active page rules — the style rules that apply now, for a plugin that has to
// carry a pseudo-element's rules into a snapDOM capture.
//
// getComputedStyle cannot read a form control's inner parts: Chrome answers
// for `::-webkit-slider-thumb` with the input's own style. The rules
// themselves are the only source.
//
// The law: a rule is listed when its sheet, media and supports conditions hold
// on the page, with a nested selector written out in full. The conditions are
// judged here because the SVG image would judge a media query by its own size.
//
// The limits: a rule in `@layer` counts as if it were in none, and a
// `@container` rule counts as if its container matched. A cross-origin sheet
// that denies access to its rules is skipped.
//
// Ownership: this module only reads. The plugins choose which rules to copy.

/** The comma-separated parts of a selector list. A comma inside parentheses does not split. */
export const selectorParts = (selector: string): string[] =>
  selector.match(/(?:[^,()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))+/g)?.map((part) => part.trim()) ?? []

const PARENT = /(?<!\\)&/g

function fullSelector(selector: string, parent: string | null): string {
  if (parent === null) return selector
  return selectorParts(selector)
    .map((part) => part.search(PARENT) === -1 ? `:is(${parent}) ${part}` : part.replace(PARENT, () => `:is(${parent})`))
    .join(', ')
}

type ActiveRule = readonly [selector: string, style: CSSStyleDeclaration]

function* activeInSheet(sheet: CSSStyleSheet): Generator<ActiveRule> {
  const inactive = sheet.media.length > 0 && !matchMedia(sheet.media.mediaText).matches
  if (sheet.disabled || inactive) return
  let rules: CSSRuleList
  try {
    rules = sheet.cssRules
  } catch {
    // Cross-origin sheets can deny access to their rules.
    return
  }
  yield* activeIn(rules, null)
}

function* activeIn(rules: CSSRuleList, parent: string | null): Generator<ActiveRule> {
  for (const rule of rules) {
    if (rule instanceof CSSMediaRule && !matchMedia(rule.conditionText).matches) continue
    if (rule instanceof CSSSupportsRule && !CSS.supports(rule.conditionText)) continue
    if ('styleSheet' in rule && rule.styleSheet instanceof CSSStyleSheet) yield* activeInSheet(rule.styleSheet)
    if (rule instanceof CSSGroupingRule) yield* activeIn(rule.cssRules, parent)
    if (rule instanceof CSSStyleRule) {
      const selector = fullSelector(rule.selectorText, parent)
      yield [selector, rule.style]
      yield* activeIn(rule.cssRules, selector)
    }
  }
}

/** Each active style rule of the document or shadow root that holds `element`, in sheet order. */
export function* activeStyleRules(element: Element): Generator<ActiveRule> {
  const node = element.getRootNode()
  const root = node instanceof ShadowRoot ? node : element.ownerDocument
  for (const sheet of [...root.styleSheets, ...root.adoptedStyleSheets]) yield* activeInSheet(sheet)
}
