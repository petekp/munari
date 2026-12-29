// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest'
import type { CaptureContext } from '@zumer/snapdom'
import { colorInputsPlugin } from './snapdomColorInputs'

const BRASS = 'input { border: 1px solid #8c6b34; background-color: rgb(208, 172, 104); }'

function only(root: ParentNode, selector: string): HTMLElement {
  const found = root.querySelector(selector)
  if (!(found instanceof HTMLElement)) throw new Error(`no ${selector}`)
  return found
}

function fillAsSafari(copy: HTMLElement, color: string) {
  copy.style.setProperty('background-color', color, 'important')
  copy.style.setProperty('color', 'transparent', 'important')
}

function capture(css: string, { safari }: { safari: boolean }) {
  document.head.innerHTML = `<style>${css}</style>`
  document.body.innerHTML = '<section class="theme"><div id="card"><input type="color" value="#2148bd"></div></section>'
  const element = only(document, '#card')
  const source = only(element, 'input')
  const clone = document.createElement('div')
  const copy = document.createElement('input')
  copy.type = 'color'
  copy.className = 'c1'
  copy.style.width = '42px'
  if (safari) fillAsSafari(copy, '#2148bd')
  clone.append(copy)
  const nodeMap = new Map<Node, Node>([[copy, source]])
  const context: CaptureContext = {
    element, clone, nodeMap, classCSS: '.c1{background-color:rgb(208, 172, 104)}', exclude: [], excludePredicates: null,
    filter: null, format: 'svg', type: 'svg', needs: 'render',
    shouldExclude: () => false,
    get options() { return context },
  }
  void colorInputsPlugin.afterClone?.(context)
  const button = only(clone, '.c1')
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(context.classCSS ?? '')
  const rules = [...sheet.cssRules].filter((rule) => rule instanceof CSSStyleRule)
  const borderOf = (part: string) => rules
    .filter(({ selectorText }) => selectorText.endsWith(part) && [...button.classList].some((name) => name !== 'c1' && selectorText.includes(`.${name}`)))
    .map(({ style }) => style.getPropertyValue('border-top-color'))
  return { button, source, nodeMap, borderOf }
}

afterEach(() => {
  document.head.replaceChildren()
  document.body.replaceChildren()
})

describe('colorInputsPlugin', () => {
  it('keeps the frame of a styled button and puts the picked color in its swatch', () => {
    const { button, source, nodeMap } = capture(BRASS, { safari: true })
    expect(button.style.backgroundColor).toBe('')
    expect(button.style.color).toBe('')
    expect(button.style.width).toBe('42px')
    expect(nodeMap.get(button)).toBe(source)
    expect(only(button, 'munari-color-swatch').style.backgroundColor).toBe('#2148bd')
  })

  it('gives the drawn swatch the page rules for it, with an ancestor outside the capture', () => {
    const { borderOf } = capture(
      `${BRASS} .theme input::-webkit-color-swatch { border-top-color: gold; } .other input::-webkit-color-swatch { border-top-color: red; }`,
      { safari: true },
    )
    expect(borderOf('munari-color-swatch')).toEqual(['gold'])
  })

  it('keeps the real input where the browser draws it, with the page rules for its swatch', () => {
    const { button, borderOf } = capture(
      `${BRASS} .theme input::-moz-color-swatch { border-top-color: gold; }`,
      { safari: false },
    )
    expect(button).toBeInstanceOf(HTMLInputElement)
    expect(borderOf('::-moz-color-swatch')).toEqual(['gold'])
  })

  it('leaves a button with the browser look to snapDOM', () => {
    const { button } = capture('input { border-top-style: inset; border-top-width: 2px; border-top-left-radius: 0px; background-color: rgb(255, 255, 255); background-image: none; }', { safari: true })
    expect(button).toBeInstanceOf(HTMLInputElement)
    expect(button.style.backgroundColor).toBe('#2148bd')
  })
})
