// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { holdNames, withCopiedNames, type NameHold } from './copiedNameRules'

describe('withCopiedNames', () => {
  it.each([
    ['#card button', '#card button,:where([data-munari-id=card]):not(#card) button'],
    ['input[name="city"]', 'input:is([name="city"],[data-munari-name="city"])'],
    ['label[for="city"]', 'label:is([for="city"],[data-munari-for="city"])'],
    ['[id^="row-"] a', ':is([id^="row-"],[data-munari-id^="row-"]) a'],
    ['.b, #a', '.b, #a, :where([data-munari-id=a]):not(#a)'],
    ['.b:not(#a)', '.b:not(:is(#a,[data-munari-id=a]))'],
    ['[title="#a, [id]"]', '[title="#a, [id]"]'],
    ['#a\\,b', '#a\\,b,:where([data-munari-id=a\\,b]):not(#a\\,b)'],
  ])('extends %s', (selector, extended) => {
    expect(withCopiedNames(selector)).toBe(extended)
  })

  it('keeps the outer names live and the inner ones copied, whichever element the content starts at', () => {
    expect(withCopiedNames('#page #card').split(',')).toEqual([
      '#page #card',
      '#page :where([data-munari-id=card]):not(#card)',
      ':where([data-munari-id=page]):not(#page) :where([data-munari-id=card]):not(#card)',
    ])
  })
})

describe('holdNames', () => {
  const ownSelector = Object.getOwnPropertyDescriptor(CSSStyleRule.prototype, 'selectorText')
  const written = new WeakMap<CSSStyleRule, string>()
  const holds: NameHold[] = []

  beforeEach(() => {
    Object.defineProperty(CSSStyleRule.prototype, 'selectorText', {
      configurable: true,
      get(this: CSSStyleRule) { return written.get(this) ?? ownSelector?.get?.call(this) },
      set(this: CSSStyleRule, selector: string) { written.set(this, selector) },
    })
    document.adoptedStyleSheets = []
  })

  afterEach(async () => {
    for (const hold of holds.splice(0)) hold.release()
    await Promise.resolve()
    if (ownSelector) Object.defineProperty(CSSStyleRule.prototype, 'selectorText', ownSelector)
    document.head.replaceChildren()
    document.body.replaceChildren()
  })

  function page(css: string, html: string) {
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
    const live = document.createElement('div')
    live.innerHTML = html
    document.body.append(live)
    const selectors = () => Array.from(style.sheet?.cssRules ?? [], (rule) => rule instanceof CSSStyleRule ? rule.selectorText : rule.cssText)
    return { style, live, selectors }
  }

  const idsIn = (live: Element) => Array.from(live.querySelectorAll('[id]'), (element) => element.id)

  function hold(live: Element) {
    const held = holdNames(false)
    holds.push(held)
    held.update(live.getRootNode(), idsIn(live))
    return held
  }

  const cardExtended = '#card,:where([data-munari-id=card]):not(#card)'

  it('extends only the rules that name a value the content holds', () => {
    const { live, selectors } = page('#card { color: red } #other { color: red } .plain { color: red }', '<p id="card"></p>')
    hold(live)
    expect(selectors()).toEqual([cardExtended, '#other', '.plain'])
  })

  it('extends a rule once for two holders, and restores it when the second lets go', async () => {
    const { live, selectors } = page('#card { color: red }', '<p id="card"></p>')
    const first = hold(live)
    const second = hold(live)
    expect(selectors()).toEqual([cardExtended])
    first.release()
    await Promise.resolve()
    expect(selectors()).toEqual([cardExtended])
    second.release()
    await Promise.resolve()
    expect(selectors()).toEqual(['#card'])
  })

  it('leaves the rules extended through a release and a hold in one commit', async () => {
    const { live, style } = page('#card { color: red }', '<p id="card"></p>')
    const rule = style.sheet?.cssRules[0]
    if (!(rule instanceof CSSStyleRule)) throw new Error('fixture has no style rule')
    const first = hold(live)
    first.release()
    hold(live)
    await Promise.resolve()
    expect(rule.selectorText).toBe(cardExtended)
  })

  it('keeps a selector the page wrote after the extension', async () => {
    const { live, style, selectors } = page('#card { color: red }', '<p id="card"></p>')
    const held = hold(live)
    const rule = style.sheet?.cssRules[0]
    if (!(rule instanceof CSSStyleRule)) throw new Error('fixture has no style rule')
    rule.selectorText = '#card.wide'
    held.release()
    await Promise.resolve()
    expect(selectors()).toEqual(['#card.wide'])
  })

  it('extends a rule for a value the content gains, and a rule the page inserts, at the next update', () => {
    const { live, style, selectors } = page('#card { color: red } #late { color: red }', '<p id="card"></p>')
    const held = hold(live)
    expect(selectors()).toEqual([cardExtended, '#late'])
    live.insertAdjacentHTML('beforeend', '<p id="late"></p>')
    style.sheet?.insertRule('#card { top: 0 }', 0)
    held.update(live.getRootNode(), idsIn(live))
    expect(selectors()).toEqual([cardExtended, cardExtended, '#late,:where([data-munari-id=late]):not(#late)'])
  })
})
