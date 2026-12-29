// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { authorPseudoSelectors, PSEUDOS } from './elementCopyStyle'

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
