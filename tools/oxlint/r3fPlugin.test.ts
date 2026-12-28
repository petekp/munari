import { describe, expect, it } from 'vitest'
import { lintSnippetAt } from './lintSnippet'

describe('r3f no-global-invalidate (confirmed contracts)', () => {
  const globalImports = [
    'import { invalidate } from "@react-three/fiber"\nexport const flush = invalidate',
    'import { invalidate as flush } from "@react-three/fiber"\nexport const call = flush',
    'export { invalidate } from "@react-three/fiber"',
    'export * from "@react-three/fiber"',
    'export * as fiber from "@react-three/fiber"',
    'import * as fiber from "@react-three/fiber"\nexport const call = () => fiber.invalidate()',
    'import * as fiber from "@react-three/fiber"\nexport const call = () => fiber["invalidate"]()',
    'import * as fiber from "@react-three/fiber"\nexport const { invalidate: flush } = fiber',
  ]

  it.each(globalImports)('rejects the global invalidate in packages/: %s', (source) => {
    const codes = lintSnippetAt('packages/react/src/sample.ts', source).map((d) => d.code)
    expect(codes).toEqual(['r3f(no-global-invalidate)'])
  })

  it('accepts the store-bound invalidate, type-only imports and re-exports, and a shadowed namespace name', () => {
    const diagnostics = lintSnippetAt(
      'packages/react/src/sample.ts',
      [
        'import * as fiber from "@react-three/fiber"',
        'import { useThree, type RootState } from "@react-three/fiber"',
        'export const select = (state: RootState) => state.invalidate',
        'export const useInvalidate = () => useThree((s) => s.invalidate)',
        'export const shadowed = (fiber: { invalidate: () => void }) => fiber.invalidate()',
        'export const root = fiber.createRoot',
        'export { type invalidate } from "@react-three/fiber"',
        'export type * from "@react-three/fiber"',
      ].join('\n'),
    )
    expect(diagnostics).toEqual([])
  })

  it('leaves apps, registry and instruments alone', () => {
    const source = 'import { invalidate } from "@react-three/fiber"\nexport const flush = invalidate'
    for (const file of ['apps/lab/src/sample.ts', 'registry/sample/sample.ts', 'instruments/sample/sample.ts']) {
      expect(lintSnippetAt(file, source)).toEqual([])
    }
  })
})

describe('r3f require-frame-step (confirmed contracts)', () => {
  const hook = (body: string, prelude = '') =>
    [
      'import { useFrame, type RootState } from "@react-three/fiber"',
      'export type SampleState = RootState',
      prelude,
      'export const sample = { x: 0 }',
      'export function useSample() {',
      body,
      '}',
    ].join('\n')
  const sampleIn = (dir: string) => `${dir}/sample.ts`

  const rejected = [
    hook('useFrame((_, delta) => { sample.x += delta })'),
    hook('useFrame((_, delta) => { sample.x += Math.min(delta, 1 / 30) })'),
    hook('useFrame((_, delta) => { sample.x += frameStepMs(delta * 1000, false) })', 'import { frameStepMs } from "@munari/core"'),
    hook('useFrame((_, delta) => { sample.x += step(delta) })', 'const step = (dt: number) => Math.min(dt, 1 / 30)'),
    hook('useFrame((_, delta = 0) => { sample.x += delta })'),
    hook('useFrame(function (_, delta) { sample.x += delta })'),
    hook('useFrame(function (this: Window, _: RootState, delta: number) { sample.x += delta })'),
    hook('useFrame(function delta(_: RootState, delta: number) { sample.x += delta })'),
    hook('useFrame(useCallback((_: RootState, delta: number) => { sample.x += delta }, []))', 'import { useCallback } from "react"'),
    hook('useFrame(libraryFrame((_: RootState, delta: number) => { sample.x += delta }))', 'import { libraryFrame } from "./libraryFrame"'),
    hook('useFrame(tick)', 'function tick(_: RootState, delta: number) { sample.x += delta }'),
    hook('const tick = useCallback((_: RootState, delta: number) => { sample.x += delta }, [])\nuseFrame(tick)', 'import { useCallback } from "react"'),
    hook('useFrame(tick)', 'import { tick } from "./tick"'),
    hook('useFrame((...args: number[]) => { sample.x += args.length })'),
    hook('useFrame((_, { length }: number[]) => { sample.x += length })'),
    hook('useFrame(function (_: RootState) { sample.x += Number(arguments[1]) })'),
    [
      'import { useFrame as onFrame } from "@react-three/fiber"',
      'export const sample = { x: 0 }',
      'export function useSample() { onFrame((_, delta) => { sample.x += delta }) }',
    ].join('\n'),
    [
      'import * as fiber from "@react-three/fiber"',
      'export const sample = { x: 0 }',
      'export function useSample() { fiber.useFrame((_, delta) => { sample.x += delta }) }',
    ].join('\n'),
    [
      'import * as fiber from "@react-three/fiber"',
      'const { useFrame: onFrame } = fiber',
      'export const sample = { x: 0 }',
      'export function useSample() { onFrame((_, delta) => { sample.x += delta }) }',
    ].join('\n'),
    hook('const onFrame = useFrame\nonFrame((_, delta) => { sample.x += delta })'),
    hook('onFrame((_, delta) => { sample.x += delta })', 'const alias = useFrame\nconst onFrame = alias'),
    [
      'import * as fiber from "@react-three/fiber"',
      'const onFrame = fiber.useFrame',
      'export const sample = { x: 0 }',
      'export function useSample() { onFrame((_, delta) => { sample.x += delta }) }',
    ].join('\n'),
  ]

  it.each(rejected)("rejects any read of useFrame's delta, capped or not: %s", (source) => {
    const codes = lintSnippetAt(sampleIn('apps/lab/src'), source).map((d) => d.code)
    expect(codes).toEqual(['r3f(require-frame-step)'])
  })

  it('accepts a useFrame callback that never reads its delta', () => {
    const diagnostics = lintSnippetAt(
      sampleIn('apps/lab/src'),
      hook(
        [
          'useFrame((state) => { sample.x += state.clock.elapsedTime })',
          'useFrame(() => { sample.x += 1 })',
          'useFrame(tick)',
          'useFrame(useCallback(tick, []))',
          'useFrame(libraryFrame(tick))',
          'useFrame(function (this: Window, state: RootState) { sample.x += state.clock.elapsedTime })',
        ].join('\n'),
        'import { useCallback } from "react"\nimport { libraryFrame } from "./libraryFrame"\nfunction tick(state: RootState) { sample.x += state.clock.elapsedTime }',
      ),
    )
    expect(diagnostics).toEqual([])
  })

  it("accepts useCanvasFrame's delta, which is the canvas frame step", () => {
    const source = [
      'import { useCanvasFrame } from "@petepetrash/munari"',
      'export const sample = { x: 0 }',
      'export function useSample() { useCanvasFrame((_, delta) => { sample.x += delta }) }',
    ].join('\n')
    expect(lintSnippetAt(sampleIn('apps/lab/src'), source)).toEqual([])
  })

  it('leaves a useFrame from another module alone', () => {
    const source = [
      'import { useFrame } from "./frames"',
      'export const sample = { x: 0 }',
      'export function useSample() { useFrame((_: number, delta: number) => { sample.x += delta }) }',
    ].join('\n')
    expect(lintSnippetAt(sampleIn('apps/lab/src'), source)).toEqual([])
  })

  it('checks packages, apps/lab and registry, and leaves instruments alone', () => {
    const source = hook('useFrame((_, delta) => { sample.x += delta })')
    for (const dir of ['packages/react/src', 'apps/lab/src', 'registry/sample']) {
      expect(lintSnippetAt(sampleIn(dir), source).map((d) => d.code)).toEqual(['r3f(require-frame-step)'])
    }
    expect(lintSnippetAt(sampleIn('instruments/sample'), source)).toEqual([])
  })
})
