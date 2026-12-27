// Field pseudo-elements — placeholder type and the native search button
// in a snapDOM capture.
//
// snapDOM copies a placeholder's color and opacity and nothing that shapes its
// glyphs. A rule inside the captured root is cloned with it, so only a rule
// from outside, such as a page stylesheet, shows the loss: a bold, uppercase,
// spaced placeholder drew in the field's own type, 1,332 px off the page by
// more than 48 levels against 22 with this rule (snapDOM 3.11.1, headless
// Chrome 159, dpr 1, 2026-12-23). 3.11.1 does draw a field's `::before` and
// `::after`, so those are left to it.
//
// The law: each copied field gets a scoped `::placeholder` rule holding what
// the live placeholder changes from the field's own style. A rule rather than
// inline properties, because a `font-size` on the field would move its
// baseline.
//
// The pairing: snapDOM's `nodeMap`, clone to source. Position in the tree
// will not do, since a clip removes fields and a scrolled textarea is copied
// as a `<div>`.
//
// Ownership: snapdom.ts installs the plugin. Every write lands on the
// detached clone.

import type { SnapdomPlugin } from '@zumer/snapdom'

const PLACEHOLDER_PROPERTIES = [
  'color',
  'opacity',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'font-variant',
  'letter-spacing',
  'word-spacing',
  'text-transform',
  'text-decoration',
  'line-height',
] as const

/** The declarations the placeholder changes, or '' when it changes none. */
function placeholderDeclarations(field: Element): string {
  const placeholder = getComputedStyle(field, '::placeholder')
  const own = getComputedStyle(field)
  return PLACEHOLDER_PROPERTIES.flatMap((property) => {
    const value = placeholder.getPropertyValue(property)
    return value && value !== own.getPropertyValue(property) ? [`${property}:${value}`] : []
  }).join(';')
}

const CANCEL_BUTTON = '::-webkit-search-cancel-button'

// Chrome reports the input's own computed style for this pseudo-element.
// A rule that hides or restyles the button must travel with the field.
function searchButtonStyle(field: HTMLInputElement) {
  const active = field.matches(':enabled:read-write:is(:focus,:hover,[data-focus-visible],[data-hover])')
  let declarations = active && field.value !== '' ? 'opacity:1;' : ''
  const root = field.getRootNode()
  if (!(root instanceof Document || root instanceof ShadowRoot)) return declarations
  const visit = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule && !matchMedia(rule.conditionText).matches) continue
      if (rule instanceof CSSSupportsRule && !CSS.supports(rule.conditionText)) continue
      if (rule instanceof CSSStyleRule && rule.selectorText.includes(CANCEL_BUTTON)) {
        const selector = rule.selectorText.replaceAll(CANCEL_BUTTON, '').trim()
        if (field.matches(selector || '*')) declarations += rule.style.cssText
      }
      if ('cssRules' in rule && rule.cssRules instanceof CSSRuleList) visit(rule.cssRules)
    }
  }
  for (const sheet of [...root.styleSheets, ...root.adoptedStyleSheets]) {
    const inactive = sheet.media.length > 0 && !matchMedia(sheet.media.mediaText).matches
    if (sheet.disabled || inactive) continue
    try {
      visit(sheet.cssRules)
    } catch {
      // Cross-origin sheets can deny access to their rules.
    }
  }
  return declarations
}

export const fieldRulesPlugin: SnapdomPlugin = {
  name: 'munari-field-rules',
  // The same live tree gives the same rules, which keeps snapDOM's repeat-capture memo.
  pure: true,
  afterClone(context) {
    const clone = context.clone
    if (!(clone instanceof HTMLElement)) return
    // SAFETY: snapDOM 3.11.1 sets `nodeMap` on the context before `afterClone`; its types omit it.
    const { nodeMap } = context as typeof context & { nodeMap: Map<Node, Node> }
    const rules: string[] = []
    for (const [copy, source] of nodeMap) {
      const isField = source instanceof HTMLInputElement || source instanceof HTMLTextAreaElement
      if (!isField || !(copy instanceof HTMLElement)) continue
      if (source instanceof HTMLInputElement && source.type === 'search') {
        const style = searchButtonStyle(source)
        if (style) {
          const token = `munari-search-${rules.length}`
          copy.classList.add(token)
          rules.push(`.${token}${CANCEL_BUTTON}{${style}}`)
        }
      }
      if (source.placeholder === '') continue
      const declarations = placeholderDeclarations(source)
      if (declarations === '') continue
      const token = `munari-ph-${rules.length}`
      copy.classList.add(token)
      rules.push(`.${token}::placeholder{${declarations}}`)
    }
    if (rules.length === 0) return
    const sheet = document.createElement('style')
    sheet.textContent = rules.join('')
    clone.appendChild(sheet)
  },
}
