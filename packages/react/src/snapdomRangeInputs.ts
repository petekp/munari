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
// Ownership: snapdom.ts installs the plugin first, so the others meet the real
// input. Every write lands on the detached clone.

import type { SnapdomPlugin } from '@zumer/snapdom'
import { carryPartRules, type StyledControl } from './snapdomPartRules'

const SLIDER_PART = /^::-(?:webkit-slider|moz-range)-/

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

function styledRanges(nodeMap: Map<Node, Node>): StyledControl[] {
  const found: StyledControl[] = []
  for (const [copy, source] of [...nodeMap]) {
    const isRange = source instanceof HTMLInputElement && source.type === 'range'
    if (!isRange || !(copy instanceof HTMLElement) || getComputedStyle(source).appearance !== 'none') continue
    let input = copy
    if (!(copy instanceof HTMLInputElement)) {
      input = realInput(source, copy)
      nodeMap.delete(copy)
      nodeMap.set(input, source)
    }
    found.push({ source, copy: input })
  }
  return found
}

export const rangeInputsPlugin: SnapdomPlugin = {
  name: 'munari-range-inputs',
  // The same live tree gives the same copy, which keeps snapDOM's repeat-capture memo.
  pure: true,
  afterClone(context) {
    const { nodeMap } = context
    if (!(nodeMap instanceof Map)) return
    carryPartRules(context, styledRanges(nodeMap), 'range', (part) => SLIDER_PART.test(part) ? part : null)
  },
}
