// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { authorPseudoSelectors, pseudoReader, PSEUDOS } from './elementCopyStyle'

function makeSheet(ruleText?: string): CSSStyleSheet {
  const sheet = new CSSStyleSheet()
  if (ruleText) sheet.insertRule(ruleText)
  return sheet
}

function asDom<T>(partial: Partial<T>): T {
  // SAFETY: test double supplies only the DOM CSSOM members read by authorPseudoSelectors.
  return partial as T
}

function makeImportRule(styleSheet: CSSStyleSheet): CSSRule {
  return asDom<CSSImportRule>({ styleSheet })
}

function fakeDoc(sheets: readonly CSSStyleSheet[]): Document {
  return asDom<Document>({ styleSheets: asDom<StyleSheetList>(sheets), adoptedStyleSheets: [] })
}

function withRules(sheet: CSSStyleSheet, rules: readonly CSSRule[]): CSSStyleSheet {
  Object.defineProperty(sheet, 'cssRules', { configurable: true, value: rules })
  return sheet
}

describe('authorPseudoSelectors', () => {
  it('discovers pseudo-element rules inside @import stylesheets', () => {
    const imported = makeSheet('.ancestor .target::before { content: "hi"; }')
    const root = withRules(makeSheet(), [makeImportRule(imported)])

    const found = authorPseudoSelectors(fakeDoc([root]))
    expect(found.get('before')).toEqual(['.ancestor .target'])
  })

  it('survives circular @import stylesheets without infinite recursion', () => {
    const first = makeSheet('.a::after { content: "a"; }')
    const second = makeSheet('.b::before { content: "b"; }')
    const firstRules = [...first.cssRules]
    const secondRules = [...second.cssRules]
    withRules(first, [makeImportRule(second), ...firstRules])
    withRules(second, [makeImportRule(first), ...secondRules])

    const found = authorPseudoSelectors(fakeDoc([first]))
    expect(found.get('before')).toEqual(['.b'])
    expect(found.get('after')).toEqual(['.a'])
  })

  it('falls back to matching every pseudo when an imported sheet is unreadable', () => {
    const blocked = makeSheet()
    Object.defineProperty(blocked, 'cssRules', {
      configurable: true,
      get() {
        throw new DOMException('Blocked cross-origin sheet', 'SecurityError')
      },
    })
    const root = withRules(makeSheet(), [makeImportRule(blocked)])

    const found = authorPseudoSelectors(fakeDoc([root]))
    for (const pseudo of PSEUDOS) expect(found.get(pseudo)).toEqual(['*'])
  })
})

describe('pseudoReader', () => {
  const look = (style: string) => {
    const element = document.createElement('div')
    element.style.cssText = `font-size:20px;color:rgb(1, 2, 3);${style}`
    document.body.append(element)
    return getComputedStyle(element)
  }

  it('writes no rule for a first line that only inherits, whatever its block has of its own', () => {
    const read = pseudoReader()
    expect(read('first-line', look(''), look('margin:4px;background-color:rgb(9, 9, 9);opacity:0.5'))).toBeNull()
    expect(read('first-letter', look(''), look('float:left;padding:3px'))).toBeNull()
  })

  it('writes the rule once the first line or letter has a look of its own', () => {
    expect(pseudoReader()('first-line', look('color:rgb(200, 0, 0)'), look(''))).toContain('color:rgb(200, 0, 0);')
    expect(pseudoReader()('first-line', look('background-color:rgb(9, 9, 9)'), look('background-color:rgb(9, 9, 9)'))).toContain('background-color:rgb(9, 9, 9);')
    expect(pseudoReader()('first-letter', look('margin-right:6px'), look('margin-right:6px'))).toContain('margin-right:6px;')
  })

  it('always writes a marker, whose defaults the browser sets', () => {
    expect(pseudoReader()('marker', look(''), look(''))).toContain('font-size:20px;')
  })
})
