// Styled sliders in a snapDOM capture — the real input, with the page's track
// and thumb rules.
//
// snapDOM 3.11.1 replaces every `<input type="range">` with its own drawing in
// Safari and Firefox: a grey bar, an accent bar and a circle. It does not ask
// whether the page styled the slider, so a brass knob on a blue track turned
// into a small blue dot on a grey line as soon as its card went to 3D (lab
// Controls, Playwright WebKit 27.2, 2026-12-28).
//
// The law: a slider with `appearance: none` is captured as an input with the
// page's value, limits, direction and disabled state, and each track or thumb
// rule that matches it on the page matches its copy with the same specificity.
// A slider with the browser's own look keeps snapDOM's drawing, because an SVG
// image does not draw that look as the page does.
//
// The rules are written again for every engine. snapDOM copies no
// `::-moz-range-*` rule, and the `::-webkit-slider-*` rules it does copy lose
// what lies outside the capture: an ancestor in the selector, or a custom
// property.
//
// The limits: a rule for a state of the part itself, such as
// `::-webkit-slider-thumb:hover`, is left out, and a `url()` that is not a data
// URL stays empty, as anywhere in an SVG image.
//
// Ownership: snapdom.ts installs the plugin first, so the others meet the real
// input. Every write lands on the detached clone.

import type { SnapdomPlugin } from '@zumer/snapdom'
import { activeStyleRules, selectorParts } from './snapdomPageRules'

const SLIDER_PART = /::-(?:webkit-slider|moz-range)-[\w-]+$/
const CUSTOM_PROPERTY = /var\(\s*(--[^\s,)]+)/g

type StyledRange = { source: HTMLInputElement, copy: HTMLElement, token: string }

function realInput(source: HTMLInputElement, drawn: HTMLElement): HTMLInputElement {
  const input = document.importNode(source, false)
  input.classList.add(...drawn.classList)
  // snapDOM's inline style holds the slider's measured size.
  input.style.cssText = drawn.style.cssText
  input.setAttribute('value', source.value)
  if (source.matches(':disabled')) input.setAttribute('disabled', '')
  drawn.replaceWith(input)
  return input
}

function styledRanges(nodeMap: Map<Node, Node>): StyledRange[] {
  const found: StyledRange[] = []
  for (const [copy, source] of [...nodeMap]) {
    const isRange = source instanceof HTMLInputElement && source.type === 'range'
    if (!isRange || !(copy instanceof HTMLElement) || getComputedStyle(source).appearance !== 'none') continue
    let input = copy
    if (!(copy instanceof HTMLInputElement)) {
      input = realInput(source, copy)
      nodeMap.delete(copy)
      nodeMap.set(input, source)
    }
    const token = `munari-range-${found.length}`
    input.classList.add(token)
    found.push({ source, copy: input, token })
  }
  return found
}

function copyCustomProperties(css: string, { source, copy }: StyledRange) {
  for (const [, name] of css.matchAll(CUSTOM_PROPERTY)) {
    const value = name && getComputedStyle(source).getPropertyValue(name)
    if (name && value) copy.style.setProperty(name, value)
  }
}

/** The page's track and thumb rules for `ranges`, which share one root, matched to their copies. */
function partRules(ranges: StyledRange[]): string {
  const [first] = ranges
  if (!first) return ''
  let rules = ''
  for (const [selector, style] of activeStyleRules(first.source)) {
    if (!selector.includes('::-webkit-slider') && !selector.includes('::-moz-range')) continue
    for (const part of selectorParts(selector)) {
      const pseudo = SLIDER_PART.exec(part)?.[0]
      if (!pseudo) continue
      const before = part.slice(0, -pseudo.length)
      const owner = /(?:^|[\s>+~])$/.test(before) ? `${before}*` : before
      const wearers = ranges.filter(({ source }) => source.matches(owner))
      if (wearers.length === 0) continue
      for (const range of wearers) copyCustomProperties(style.cssText, range)
      // `:is()` takes the specificity of the page's selector, and `:where()` adds none.
      const copies = wearers.map(({ token }) => `.${token}`).join()
      rules += `:is(${owner},:where(${copies}))${pseudo}{${style.cssText}}`
    }
  }
  return rules
}

export const rangeInputsPlugin: SnapdomPlugin = {
  name: 'munari-range-inputs',
  // The same live tree gives the same copy, which keeps snapDOM's repeat-capture memo.
  pure: true,
  afterClone(context) {
    const { nodeMap } = context
    if (!(nodeMap instanceof Map)) return
    const byRoot = new Map<Node, StyledRange[]>()
    for (const range of styledRanges(nodeMap)) {
      const root = range.source.getRootNode()
      byRoot.set(root, [...byRoot.get(root) ?? [], range])
    }
    for (const ranges of byRoot.values()) context.classCSS = `${context.classCSS ?? ''}${partRules(ranges)}`
  },
}
