import { describe, expect, it } from 'vitest'
import { lintSnippetAt } from './lintSnippet'

const RULE = 'tsl(named-uniform-array)'

const source = (body: string, prelude = "import { uniformArray } from 'three/tsl'") =>
  [prelude, 'const values = [1, 2]', `export const nodes = [${body}]`].join('\n')

const ruleCodes = (code: string) => lintSnippetAt('apps/lab/src/sample.ts', code).map((d) => d.code).filter((c) => c === RULE)

describe('tsl named-uniform-array', () => {
  it.each([
    "uniformArray(values, 'float')",
    "uniformArray<'float'>(values, 'float')",
    "uniformArray(values, 'float').toVar()",
    "(() => { const array = uniformArray(values, 'float'); array.setName('a'); return array })()",
    "[uniformArray(values, 'float').setName]",
    "((id: number) => uniformArray(values, 'float').setName(`ripples${id}`))(1)",
    "((name: string) => uniformArray(values, 'float').setName(name))('a')",
  ])('rejects a uniformArray not chained into setName: %s', (body) => {
    expect(ruleCodes(source(body))).toEqual([RULE])
  })

  it('rejects one through a namespace import of three/tsl and the TSL export of three/webgpu', () => {
    expect(ruleCodes(source("TSLNS.uniformArray(values, 'float')", "import * as TSLNS from 'three/tsl'"))).toEqual([RULE])
    expect(ruleCodes(source("TSL.uniformArray(values, 'float')", "import { TSL } from 'three/webgpu'"))).toEqual([RULE])
  })

  it('accepts a uniformArray chained into setName', () => {
    const accepted = [
      "uniformArray(values, 'float').setName('a')",
      "uniformArray<'float'>(values, 'float').setName('b')",
      "(uniformArray(values, 'float')).setName('c')",
      "uniformArray(values, 'float').setName(`d`)",
    ]
    expect(ruleCodes(source(accepted.join(', ')))).toEqual([])
  })

  it('leaves a uniformArray that is not from three/tsl alone', () => {
    expect(ruleCodes(source("uniformArray(values, 'float')", 'const uniformArray = (a: number[], b: string) => [a, b]'))).toEqual([])
  })
})
