import { describe, expect, it } from 'vitest'
import { lintSnippetAt } from './lintSnippet'

const RULE = 'mutation-records(require-attribute-old-value)'

const source = (options: string, prelude = '', filtered = true) =>
  [
    "import { withoutRestoredWrites } from '@munari/core'",
    prelude,
    'export function watch(element: Element, changed: () => void) {',
    `  const observer = new MutationObserver((records) => { if (${filtered ? 'withoutRestoredWrites(records)' : 'records'}.length > 0) changed() })`,
    `  observer.observe(element, ${options})`,
    '  return observer',
    '}',
  ].join('\n')

const ruleCodes = (code: string) => lintSnippetAt('packages/react/src/sample.ts', code).map((d) => d.code).filter((c) => c === RULE)

describe('mutation-records require-attribute-old-value', () => {
  it.each([
    '{ subtree: true, attributes: true }',
    '{ attributes: true, attributeOldValue: false }',
    '{ attributeOldValue: false }',
    '{ attributes: true as const }',
    "{ attributeFilter: ['type', 'name'] }",
  ])('rejects an observation of attributes without old values: %s', (options) => {
    expect(ruleCodes(source(options))).toEqual([RULE])
  })

  it('rejects options it cannot read', () => {
    expect(ruleCodes(source('{ ...base, attributeOldValue: true }', 'const base = { attributes: true }'))).toEqual([RULE])
    expect(ruleCodes(source('makeOptions()', 'const makeOptions = () => ({ attributes: true })'))).toEqual([RULE])
    expect(ruleCodes(source('{ attributes: watching }', 'const watching = true'))).toEqual([RULE])
    expect(ruleCodes(source('...rest', 'const rest = [{ attributes: true }] as const'))).toEqual([RULE])
    expect(ruleCodes(source('observed', 'const { observed } = { observed: { attributes: true } }'))).toEqual([RULE])
  })

  it('checks a module that imports the filter under another name', () => {
    const renamed = source('{ attributes: true }')
      .replace("import { withoutRestoredWrites } from '@munari/core'", "import { withoutRestoredWrites as dropRestored } from '@munari/core'")
      .replace('withoutRestoredWrites(records)', 'dropRestored(records)')
    expect(ruleCodes(renamed)).toEqual([RULE])
    const fromPaint = renamed.replace("from '@munari/core'", "from '../paint/restoredWrites'")
    expect(ruleCodes(fromPaint)).toEqual([RULE])
  })

  it('reads a const that names the options', () => {
    expect(ruleCodes(source('observed', 'const observed = { attributes: true }'))).toEqual([RULE])
    expect(ruleCodes(source('observed', 'const observed = { attributes: true, attributeOldValue: true }'))).toEqual([])
  })

  it('accepts observations that keep old values or watch no attributes', () => {
    expect(ruleCodes(source('{ subtree: true, attributes: true, attributeOldValue: true }'))).toEqual([])
    expect(ruleCodes(source("{ attributeOldValue: true, attributeFilter: ['type'] }"))).toEqual([])
    expect(ruleCodes(source('{ childList: true, subtree: true }'))).toEqual([])
  })

  it('leaves modules that do not drop restored writes alone', () => {
    const unfiltered = source('{ attributes: true }', '', false).replace("import { withoutRestoredWrites } from '@munari/core'\n", '')
    expect(ruleCodes(unfiltered)).toEqual([])
  })
})
