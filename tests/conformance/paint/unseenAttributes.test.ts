// @vitest-environment happy-dom

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it } from 'vitest'
import { withoutUnseenAttributes } from '@munari/core'

const sheetOf = (css: string) => {
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(css)
  return sheet
}

function keptAfter(write: () => void, { controlsUnchanged = true, selector = '', content = document.body.firstElementChild } = {}): string[] {
  if (!content) throw new Error('no content')
  const observer = new MutationObserver(() => {})
  observer.observe(content.getRootNode(), { subtree: true, attributes: true, attributeOldValue: true, childList: true })
  write()
  const records = observer.takeRecords()
  observer.disconnect()
  expect(records.length).toBeGreaterThan(0)
  return withoutUnseenAttributes(records, content, () => controlsUnchanged, selector).map((record) => record.attributeName ?? record.type)
}

const add = (markup: string): Element => {
  document.body.innerHTML = markup
  const target = document.querySelector('#target')
  if (!target) throw new Error('no target in ' + markup)
  return target
}

describe('withoutUnseenAttributes', () => {
  afterEach(() => {
    document.head.replaceChildren()
    document.body.replaceChildren()
    document.adoptedStyleSheets = []
  })

  it('drops aria and data writes that no rule reads, and keeps every other record', () => {
    document.adoptedStyleSheets = [sheetOf('.card { color: red } [data-stated] { color: blue }')]
    const target = add('<div id="target"></div>')
    expect(keptAfter(() => {
      target.setAttribute('aria-valuenow', '4')
      target.setAttribute('data-state', 'open')
    })).toEqual([])
    expect(keptAfter(() => {
      target.setAttribute('data-state', 'closed')
      target.setAttribute('title', 'a')
      target.append(document.createElement('p'))
    })).toEqual(['title', 'childList'])
  })

  it.each([
    ['a selector', '[data-state="open"] .label { color: red }'],
    ['attr()', '#target::after { content: attr(data-state) }'],
    ['a rule in a group', '@media (min-width: 1px) { .card:not([data-state]) { color: red } }'],
  ])('keeps a write that %s reads', (_, css) => {
    document.adoptedStyleSheets = [sheetOf(css)]
    const target = add('<div id="target"></div>')
    expect(keptAfter(() => target.setAttribute('data-state', 'open'))).toEqual(['data-state'])
  })

  it('notices a sheet added later, and a rule added later to a sheet or to a group in it', () => {
    const sheet = sheetOf('@media (min-width: 1px) { .card { color: red } }')
    document.adoptedStyleSheets = [sheet]
    const target = add('<div id="target"></div>')
    const write = (name: string) => keptAfter(() => target.setAttribute(name, ''))
    expect(write('data-a')).toEqual([])

    const style = document.createElement('style')
    style.textContent = '[data-a] { color: red }'
    document.head.append(style)
    expect(write('data-a')).toEqual(['data-a'])

    expect(write('data-b')).toEqual([])
    sheet.insertRule('[data-b] { color: red }', 1)
    expect(write('data-b')).toEqual(['data-b'])

    expect(write('data-c')).toEqual([])
    const group = sheet.cssRules[0]
    if (!(group instanceof CSSMediaRule)) throw new Error('the first rule is not a group')
    group.insertRule('[data-c] { color: red }', 1)
    expect(write('data-c')).toEqual(['data-c'])

    expect(write('data-d')).toEqual([])
    sheet.deleteRule(0)
    sheet.insertRule('[data-d] { color: red }', 0)
    expect(write('data-d')).toEqual(['data-d'])
    sheet.deleteRule(0)
    sheet.insertRule('[data-e] { color: red }', 0)
    expect(write('data-e')).toEqual(['data-e'])
  })

  it('reads the rules of an imported sheet, and keeps every write until that sheet has loaded', () => {
    const inner = sheetOf('[data-state] { color: red }')
    const sheet = sheetOf('.card { color: red }')
    const [first] = sheet.cssRules
    if (!first) throw new Error('no rule')
    let loaded: CSSStyleSheet | null = null
    Object.defineProperty(first, 'styleSheet', { get: () => loaded })
    document.adoptedStyleSheets = [sheet]
    const target = add('<div id="target"></div>')
    const write = (name: string) => keptAfter(() => target.setAttribute(name, ''))
    expect(write('data-other')).toEqual(['data-other'])
    loaded = inner
    expect(write('data-other')).toEqual([])
    expect(write('data-state')).toEqual(['data-state'])
  })

  it('keeps the writes of content that is not on the page', () => {
    const content = document.createElement('div')
    expect(keptAfter(() => content.setAttribute('data-state', 'open'), { content })).toEqual(['data-state'])
  })

  it('keeps every write in a browser without adopted stylesheets', () => {
    const target = add('<div id="target"></div>')
    let owner: object = document
    while (!Object.hasOwn(owner, 'adoptedStyleSheets')) owner = Object.getPrototypeOf(owner)
    const sheets = Object.getOwnPropertyDescriptor(owner, 'adoptedStyleSheets')
    if (!sheets) throw new Error('no adoptedStyleSheets')
    Reflect.deleteProperty(owner, 'adoptedStyleSheets')
    expect('adoptedStyleSheets' in document).toBe(false)
    try {
      expect(keptAfter(() => target.setAttribute('data-other', ''))).toEqual(['data-other'])
    } finally {
      Object.defineProperty(owner, 'adoptedStyleSheets', sheets)
    }
  })

  it('reads a page once for a batch of many writes', () => {
    const sheet = sheetOf('.card { color: red }')
    const rules = sheet.cssRules
    let reads = 0
    Object.defineProperty(sheet, 'cssRules', { get: () => { reads++; return rules } })
    document.adoptedStyleSheets = [sheet]
    const target = add('<div id="target">' + '<p></p>'.repeat(200) + '</div>')
    expect(keptAfter(() => { for (const part of target.children) part.setAttribute('data-state', 'open') })).toEqual([])
    expect(reads).toBe(1)
  })

  it('keeps every write while the page has a sheet it cannot read', () => {
    const sheet = sheetOf('.card { color: red }')
    Object.defineProperty(sheet, 'cssRules', { get: () => { throw new DOMException('no', 'SecurityError') } })
    document.adoptedStyleSheets = [sheet]
    const target = add('<div id="target"></div>')
    expect(keptAfter(() => target.setAttribute('data-state', 'open'))).toEqual(['data-state'])
  })

  it.each(['attr', 'ATTR'])('keeps a write that the element\'s own style reads through %s()', (read) => {
    const target = add(`<div id="target" style="width: ${read}(data-size px)"></div>`)
    expect(keptAfter(() => target.setAttribute('data-size', '4'))).toEqual(['data-size'])
  })

  it.each([
    ['its own shadow tree', '<div id="target" class="host"></div>', ':host([data-state])'],
    ['the shadow tree that it is slotted into', '<div class="host"><p id="target"></p></div>', ':host(:has([data-state]))'],
    ['a shadow tree below it', '<div id="target"><p class="host"></p></div>', ':host-context([data-state])'],
  ])('keeps a write that a rule in %s reads', (_, markup, selector) => {
    const target = add(markup)
    const shadow = document.querySelector('.host')?.attachShadow({ mode: 'open' })
    if (!shadow) throw new Error('no host')
    Object.defineProperty(shadow, 'styleSheets', { value: [] })
    shadow.adoptedStyleSheets = [sheetOf(`${selector} { color: red }`)]
    expect(keptAfter(() => target.setAttribute('data-state', 'open'))).toEqual(['data-state'])
    expect(keptAfter(() => target.setAttribute('data-other', 'open'))).toEqual([])
  })

  it('reads a shadow tree that stands in another one', () => {
    const outer = add('<div id="target"></div>').attachShadow({ mode: 'open' })
    const host = document.createElement('p')
    outer.append(host)
    const inner = host.attachShadow({ mode: 'open' })
    for (const shadow of [outer, inner]) Object.defineProperty(shadow, 'styleSheets', { value: [] })
    inner.adoptedStyleSheets = [sheetOf(':host-context([data-state]) { color: red }')]
    const target = outer.host
    expect(keptAfter(() => target.setAttribute('data-state', 'open'))).toEqual(['data-state'])
    expect(keptAfter(() => target.setAttribute('data-other', 'open'))).toEqual([])
  })

  it('takes a control named shadowRoot for no shadow tree', () => {
    const target = add('<form id="target"><input></form>')
    Object.defineProperty(target, 'shadowRoot', { value: target.firstElementChild })
    expect(keptAfter(() => target.setAttribute('data-state', 'open'))).toEqual([])
  })

  it('matches names without regard to case', () => {
    document.adoptedStyleSheets = [sheetOf('[DATA-STATE] { color: red }')]
    add('<div></div><div id="target"></div>')
    const shape = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    document.body.append(shape)
    expect(keptAfter(() => shape.setAttributeNS(null, 'data-State', 'open'), { content: shape })).toEqual(['data-State'])
  })

  it('reads the page around a shadow tree that holds the content', () => {
    document.adoptedStyleSheets = [sheetOf('#target::after { content: attr(data-label) }')]
    const shadow = add('<div id="target" class="host"></div>').attachShadow({ mode: 'open' })
    Object.defineProperty(shadow, 'styleSheets', { value: [] })
    const content = document.createElement('p')
    shadow.append(content)
    expect(keptAfter(() => content.setAttribute('data-label', 'a'), { content })).toEqual(['data-label'])
    expect(keptAfter(() => content.setAttribute('data-other', 'a'), { content })).toEqual([])
  })

  it.each([
    ['is one', '<some-dial id="target"></some-dial>', false],
    ['is one with an open shadow tree', '<some-dial id="target"></some-dial>', true],
    ['holds one', '<div id="target"><some-dial></some-dial></div>', false],
    ['stands in one', '<some-dial><p id="target"></p></some-dial>', false],
    ['is a built-in with a custom class', '<p id="target" is="some-text"></p>', false],
  ])('keeps every write on content that %s, because a custom element\'s code can answer it', (_, markup, isOpen) => {
    const target = add(markup)
    if (isOpen) target.attachShadow({ mode: 'open' })
    expect(keptAfter(() => target.setAttribute('aria-valuenow', '4'), { content: target })).toEqual(['aria-valuenow'])
  })

  it('keeps every write on a built-in with a custom class that carries no `is` attribute', () => {
    const target = add('<p id="target"></p>')
    class SomeText extends HTMLElement {}
    Object.setPrototypeOf(target, SomeText.prototype)
    const original = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(customElements), 'getName')
    Object.defineProperty(customElements, 'getName', { configurable: true, value: (made: CustomElementConstructor) => made === SomeText ? 'some-text' : null })
    try {
      expect(keptAfter(() => target.setAttribute('aria-valuenow', '4'))).toEqual(['aria-valuenow'])
    } finally {
      Reflect.deleteProperty(customElements, 'getName')
      if (original) Object.defineProperty(Object.getPrototypeOf(customElements), 'getName', original)
    }
  })

  it('keeps an attribute that the capture\'s own selector names', () => {
    const target = add('<div id="target"></div>')
    expect(keptAfter(() => {
      target.setAttribute('data-private', '')
      target.setAttribute('data-other', '')
    }, { selector: '.note, [data-private]' })).toEqual(['data-private'])
  })

  it('keeps the batch when a form control changed with it', () => {
    const target = add('<input id="target" type="range">')
    expect(keptAfter(() => target.setAttribute('aria-valuetext', 'four'), { controlsUnchanged: false })).toEqual(['aria-valuetext'])
  })

  it('keeps the attributes a capture reads, with every one that snapDOM names and does not write itself', () => {
    const target = add('<div id="target"></div>')
    const snapDOM = readFileSync(createRequire(import.meta.url).resolve('@zumer/snapdom'), 'utf8')
    const named = new Set(snapDOM.match(/(?:aria|data)-[a-z][-a-z]*/g))
    const writesItself = /^(?:data-(?:sd|snap)|aria-(?:hidden|invalid)$)/
    const read = [...named].filter((name) => !writesItself.test(name))
    expect(read).toContain('data-src')
    for (const name of ['data-hover', 'data-active', 'data-focus-visible', 'data-munari-anchor', ...read]) {
      expect(keptAfter(() => target.setAttribute(name, 'a'))).toEqual([name])
    }
  })
})
