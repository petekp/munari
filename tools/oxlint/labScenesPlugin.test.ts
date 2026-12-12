import { describe, expect, it } from 'vitest'
import { lintSnippetAt } from './lintSnippet'

const RULE = 'lab-scenes(no-window-size)'
const SCENE = 'apps/lab/src/scenes/sample/Sample.ts'

const codes = (source: string, file = SCENE) =>
  lintSnippetAt(file, source)
    .map((d) => d.code)
    .filter((c) => c === RULE)

const wrap = (body: string) => `export function sample(r: { left: number }) {\n  ${body}\n}`

describe('lab-scenes no-window-size', () => {
  const rejected = [
    'return r.left - window.innerWidth / 2',
    'return window.innerHeight',
    'return globalThis.innerWidth',
    'return self.innerHeight',
    "return window['innerWidth']",
    'return window?.innerWidth',
    'return innerWidth',
    'return innerHeight * 2',
    'const { innerWidth } = window\n  return innerWidth',
    'const { innerHeight: h } = globalThis\n  return h',
    'let w = 0\n  ;({ innerWidth: w } = self)\n  return w',
    'return document.documentElement.clientWidth',
    'return document.documentElement.clientHeight',
    'return window.document.documentElement.clientWidth',
    'const { clientWidth } = document.documentElement\n  return clientWidth',
  ]

  it.each(rejected)('reports %s', (body) => {
    expect(codes(wrap(body))).toEqual([RULE])
  })

  it('reports the deliberate fault r.left - window.innerWidth / 2 in a scene', () => {
    expect(codes('export const x = (r: { left: number }) => r.left - window.innerWidth / 2')).toEqual([RULE])
  })

  const accepted = [
    'const innerWidth = 4\n  return innerWidth',
    'return ((innerWidth: number) => innerWidth)(3)',
    'const box = { innerWidth: 3 }\n  return box.innerWidth',
    'const box = { innerWidth: 3, innerHeight: 4 }\n  return Object.keys(box)',
    'return r.left + (r as { innerWidth?: number }).innerWidth',
    'const el = document.body\n  return el.clientWidth',
    'return document.documentElement.scrollTop',
    'const { innerWidth } = { innerWidth: 3 }\n  return innerWidth',
  ]

  it.each(accepted)('accepts %s', (body) => {
    expect(codes(wrap(body))).toEqual([])
  })

  it('accepts a window read that carries a disable comment', () => {
    const source = wrap('// oxlint-disable-next-line lab-scenes/no-window-size\n  return window.innerWidth')
    expect(codes(source)).toEqual([])
  })

  it('checks scenes and registry, and leaves other folders alone', () => {
    const source = wrap('return window.innerWidth')
    expect(codes(source, 'apps/lab/src/scenes/a/A.ts')).toEqual([RULE])
    expect(codes(source, 'registry/sample/sample.ts')).toEqual([RULE])
    expect(codes(source, 'apps/lab/src/App.ts')).toEqual([])
    expect(codes(source, 'packages/react/src/sample.ts')).toEqual([])
  })
})
