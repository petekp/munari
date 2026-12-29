// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest'
import type { CaptureContext } from '@zumer/snapdom'
import { rangeInputsPlugin } from './snapdomRangeInputs'

const STYLED = 'input[type="range"] { appearance: none; }'

function only(root: ParentNode, selector: string): HTMLElement {
  const found = root.querySelector(selector)
  if (!(found instanceof HTMLElement)) throw new Error(`no ${selector}`)
  return found
}

function capture(css: string, slider: string, change?: (source: HTMLInputElement) => void) {
  document.head.innerHTML = `<style>${css}</style>`
  document.body.innerHTML = `<section class="theme"><div id="card">${slider}</div></section>`
  const element = only(document, '#card')
  const nodeMap = new Map<Node, Node>()
  const clone = document.createElement('div')
  for (const source of element.querySelectorAll('input')) {
    change?.(source)
    const drawn = document.createElement('div')
    drawn.className = 'c1'
    drawn.style.width = '220px'
    drawn.innerHTML = '<svg></svg>'
    clone.append(drawn)
    nodeMap.set(drawn, source)
  }
  const context: CaptureContext = {
    element, clone, nodeMap, classCSS: '.c1{color:red}', exclude: [], excludePredicates: null,
    filter: null, format: 'svg', type: 'svg', needs: 'render',
    shouldExclude: () => false,
    get options() { return context },
  }
  void rangeInputsPlugin.afterClone?.(context)
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(context.classCSS ?? '')
  const colorsFor = (copy: Element, pseudo: string) => {
    const source = nodeMap.get(copy)
    const given = [...copy.classList].filter((name) => name !== 'c1' && !(source instanceof Element && source.classList.contains(name)))
    return [...sheet.cssRules].flatMap((rule) =>
      rule instanceof CSSStyleRule && rule.selectorText.endsWith(pseudo) && given.some((name) => rule.selectorText.includes(`.${name}`))
        ? [rule.style.getPropertyValue('background-color')]
        : [])
  }
  return { clone, nodeMap, colorsFor }
}

afterEach(() => {
  document.head.replaceChildren()
  document.body.replaceChildren()
})

describe('rangeInputsPlugin', () => {
  it('captures a styled slider as an input in the state the page shows', () => {
    const { clone, nodeMap } = capture(
      STYLED,
      '<input type="range" min="-5" max="5" step="0.5" value="0" dir="rtl">',
      (source) => { source.value = '2.5'; source.disabled = true },
    )
    const copy = only(clone, 'input')
    expect(Object.fromEntries(['type', 'min', 'max', 'step', 'value', 'dir'].map((name) => [name, copy.getAttribute(name)])))
      .toEqual({ type: 'range', min: '-5', max: '5', step: '0.5', value: '2.5', dir: 'rtl' })
    expect(copy.hasAttribute('disabled')).toBe(true)
    expect(copy.classList.contains('c1')).toBe(true)
    expect(copy.style.width).toBe('220px')
    expect(clone.querySelector('svg')).toBeNull()
    expect(nodeMap.get(copy)).toBe(only(document, 'input'))
  })

  it.each(['::-webkit-slider-thumb', '::-moz-range-thumb'])('carries the %s rules that match on the page and no others', (pseudo) => {
    const { clone, colorsFor } = capture(
      `${STYLED} .theme .gold${pseudo} { background-color: gold; } .plain${pseudo} { background-color: red; }`,
      '<input class="gold" type="range"><input type="range">',
    )
    const [gold, other] = clone.querySelectorAll('input')
    if (!gold || !other) throw new Error('both sliders are captured as inputs')
    expect(colorsFor(gold, pseudo)).toEqual(['gold'])
    expect(colorsFor(other, pseudo)).toEqual([])
  })

  it('leaves a slider with the browser look to snapDOM', () => {
    const { clone } = capture('input::-webkit-slider-thumb { background-color: red; }', '<input type="range">')
    expect(clone.querySelector('input')).toBeNull()
    expect(clone.querySelector('svg')).not.toBeNull()
  })
})
