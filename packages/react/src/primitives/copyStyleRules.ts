// Copied stylesheet rules — what a copied `<style>` or `<link>` keeps.
//
// The law: a copy keeps only the implicitly scoped `@scope` rules of a
// sheet, because those style only the sheet's own parent and the live sheet
// cannot reach the copy's. Every other rule stays with the live sheet,
// which still styles the copy while it is connected in the same tree.
//
// The fault, 2026-12-16: a copied `<style>` applied its rules again later in
// the document, where they won over the page's own later rules. Reviews then
// found the kept rules redefined `@keyframes` for the whole page, reordered
// cascade layers, and broke on a `{` inside a quoted prelude.
//
// Ownership: `domSnapshot` decides which elements are copied and calls this
// module for each `style` and `link`.

/**
 * A copied stylesheet applies again later in the document, where it can win
 * over the page's own later rules, and the live sheet already styles the copy
 * while it stays connected. An implicitly scoped `@scope` rule styles only its
 * own sheet's parent, so the copy keeps those rules, inside the conditional
 * and layer rules that hold them, after the sheet's `@namespace` rules and
 * its layer order. A sheet with no such rule copies as empty. A rule that defines a name, such as
 * `@keyframes`, defines it for the whole document even inside `@scope`
 * (CSS Cascade 6), so the copy drops it.
 */
export function implicitScopeRules(owner: Element): string {
  // SAFETY: a `style` or `link` element, HTML or SVG, has LinkStyle's `sheet`.
  let sheet = (owner as HTMLStyleElement).sheet
  if (sheet?.disabled) return ''
  if (!sheet) {
    // A disconnected style has no sheet. A connected one without a sheet is
    // not CSS, and a link without one has not loaded.
    const type = owner.getAttribute('type')
    if (owner.localName !== 'style' || owner.isConnected || (type && type.toLowerCase() !== 'text/css')) return ''
    sheet = new CSSStyleSheet()
    sheet.replaceSync(owner.textContent ?? '')
  }
  try {
    const kept = keptRules(sheet.cssRules)
    return kept && `${namespaceRules(sheet.cssRules)}${layerOrder(sheet.cssRules)}${kept}`
  } catch {
    // A stylesheet from another origin hides its rules.
    return ''
  }
}

function keptRules(rules: CSSRuleList): string {
  let text = ''
  for (const rule of rules) {
    const css = rule.cssText
    if ('start' in rule && rule.start === null && hasRules(rule)) text += `${ruleHead(css)}{${withoutNameDefinitions(rule.cssRules)}}`
    else if (css.startsWith('@') && hasRules(rule)) {
      const inner = keptRules(rule.cssRules)
      if (inner) text += `${ruleHead(css)}{${inner}}`
    }
  }
  return text
}

function withoutNameDefinitions(rules: CSSRuleList): string {
  let text = ''
  for (const rule of rules) {
    const css = rule.cssText
    if (NAME_DEFINITION.test(css)) continue
    if (!css.startsWith('@') || !hasRules(rule)) text += css
    else {
      const inner = withoutNameDefinitions(rule.cssRules)
      if (inner) text += `${ruleHead(css)}{${inner}}`
    }
  }
  return text
}

const namespaceRules = (rules: CSSRuleList) => Array.from(rules, rule => rule.cssText).filter(css => css.startsWith('@namespace')).join('')

/**
 * The sheet's named layers in the order it declares them, so a copy earlier
 * in the document registers them in the same order as the live sheet.
 */
function layerOrder(rules: CSSRuleList): string {
  const names: string[] = []
  for (const rule of rules) {
    const css = rule.cssText
    if (!css.startsWith('@layer')) continue
    for (const name of ruleHead(css).slice('@layer'.length).split(',')) {
      const trimmed = name.trim().replace(/;$/, '')
      if (trimmed && !names.includes(trimmed)) names.push(trimmed)
    }
  }
  return names.length ? `@layer ${names.join(', ')};` : ''
}

/** A grouping rule's prelude: everything before its first `{` outside strings, escapes and brackets. */
function ruleHead(css: string): string {
  let depth = 0
  let quote = ''
  for (let index = 0; index < css.length; index++) {
    const char = css[index]
    if (char === '\\') index++
    else if (quote) quote = char === quote ? '' : quote
    else if (char === '"' || char === "'") quote = char
    else if (char === '(' || char === '[') depth++
    else if (char === ')' || char === ']') depth--
    else if (char === '{' && depth === 0) return css.slice(0, index)
  }
  return css
}

const hasRules = (rule: CSSRule): rule is CSSRule & { readonly cssRules: CSSRuleList } => 'cssRules' in rule

const NAME_DEFINITION = /^@(-webkit-)?(keyframes|font-face|property|counter-style|font-feature-values|font-palette-values|position-try|view-transition|page)\b/
