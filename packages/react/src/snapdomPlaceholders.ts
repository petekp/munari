// Field placeholders — a `::placeholder`'s type, put back into a snapDOM
// capture.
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

export const placeholderPlugin: SnapdomPlugin = {
  name: 'munari-placeholders',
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
      if (!isField || source.placeholder === '' || !(copy instanceof HTMLElement)) continue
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
