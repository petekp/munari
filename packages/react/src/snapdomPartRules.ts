// Control part rules — the page's rules for the inner parts of a form control,
// such as a slider's thumb or a color button's swatch, matched to its copy in
// a snapDOM capture.
//
// The law: each part rule that matches a control on the page matches its copy
// with the same specificity, and brings the custom properties it reads.
//
// The rules are written again for every engine. snapDOM copies no
// `::-moz-*` part rule, and the `::-webkit-*` rules it does copy lose what
// lies outside the capture: an ancestor in the selector, or a custom property.
//
// The limits: a rule for a state of the part itself, such as
// `::-webkit-slider-thumb:hover`, is left out, and a `url()` that is not a data
// URL stays empty, as anywhere in an SVG image.
//
// Ownership: this module adds a class to each copy and rules to the capture.
// The plugins choose the controls, and where each part lies in a copy.

import type { CaptureContext } from '@zumer/snapdom'
import { activeStyleRules, selectorParts } from './snapdomPageRules'

export type StyledControl = { source: HTMLInputElement, copy: HTMLElement }
type MarkedControl = StyledControl & { token: string }

const PART = /::-[\w-]+$/
const CUSTOM_PROPERTY = /var\(\s*(--[^\s,)]+)/g

function copyCustomProperties(css: string, { source, copy }: StyledControl) {
  for (const [, name] of css.matchAll(CUSTOM_PROPERTY)) {
    const value = name && getComputedStyle(source).getPropertyValue(name)
    if (name && value) copy.style.setProperty(name, value)
  }
}

/** The page's part rules for `controls`, which share one root, matched to their copies. */
function partRules(controls: MarkedControl[], place: (part: string) => string | null): string {
  const [first] = controls
  if (!first) return ''
  let rules = ''
  for (const [selector, style] of activeStyleRules(first.source)) {
    if (!selector.includes('::-')) continue
    for (const part of selectorParts(selector)) {
      const pseudo = PART.exec(part)?.[0]
      const placed = pseudo && place(pseudo)
      if (!pseudo || !placed) continue
      const before = part.slice(0, -pseudo.length)
      const owner = /(?:^|[\s>+~])$/.test(before) ? `${before}*` : before
      const wearers = controls.filter(({ source }) => source.matches(owner))
      if (wearers.length === 0) continue
      for (const control of wearers) copyCustomProperties(style.cssText, control)
      // `:is()` takes the specificity of the page's selector, and `:where()` adds none.
      const copies = wearers.map(({ token }) => `.${token}`).join()
      rules += `:is(${owner},:where(${copies}))${placed}{${style.cssText}}`
    }
  }
  return rules
}

/**
 * Add the page's part rules for `controls` to the capture. `place` answers
 * where a part lies from the copy, as the end of a selector, or null for a
 * part this kind of control does not have.
 */
export function carryPartRules(
  context: CaptureContext,
  controls: StyledControl[],
  kind: string,
  place: (part: string) => string | null,
) {
  const byRoot = new Map<Node, MarkedControl[]>()
  for (const [index, control] of controls.entries()) {
    const marked = { ...control, token: `munari-${kind}-${index}` }
    control.copy.classList.add(marked.token)
    const root = control.source.getRootNode()
    byRoot.set(root, [...byRoot.get(root) ?? [], marked])
  }
  for (const marked of byRoot.values()) context.classCSS = `${context.classCSS ?? ''}${partRules(marked, place)}`
}
