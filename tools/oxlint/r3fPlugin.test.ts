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

describe('r3f require-delta-cap (confirmed contracts)', () => {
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
    hook('useFrame((_, delta) => { sample.x += Math.min(delta, 1 / 20) })'),
    hook('useFrame((_, delta) => { sample.x += Math.min(delta, CAP) })', 'const CAP = 0.05'),
    hook('useFrame((_, delta) => { sample.x += Math.min(delta, CAP) })', 'let CAP = 1 / 30'),
    hook('useFrame((_, delta) => { sample.x += Math.min(delta, CAP) })', 'import { CAP } from "./cap"'),
    hook('useFrame((_, delta) => { sample.x += Math.max(delta, 1 / 30) })'),
    hook('useFrame((_, delta) => { sample.x = Math.min(sample.x + delta, 1 / 30) })'),
    hook('useFrame((_, delta) => { sample.x += step(delta) })', 'const step = (dt: number) => Math.min(dt, 1 / 30)'),
    hook('useFrame((_, delta = 0) => { sample.x += delta })'),
    hook('useFrame(function (_, delta) { sample.x += delta })'),
    hook('useFrame(function (this: Window, _: RootState, delta: number) { sample.x += delta })'),
    hook('useFrame(function delta(_: RootState, delta: number) { sample.x += delta })'),
    hook('useFrame(useCallback((_: RootState, delta: number) => { sample.x += delta }, []))', 'import { useCallback } from "react"'),
    hook('useFrame(tick)', 'function tick(_: RootState, delta: number) { sample.x += delta }'),
    hook('const tick = useCallback((_: RootState, delta: number) => { sample.x += delta }, [])\nuseFrame(tick)', 'import { useCallback } from "react"'),
    hook('useFrame(tick)', 'import { tick } from "./tick"'),
    hook('useFrame((...args: number[]) => { sample.x += args.length })'),
    hook('useFrame((_, { length }: number[]) => { sample.x += length })'),
    hook('useFrame(function (_: RootState) { sample.x += Number(arguments[1]) })'),
    hook('useFrame((_, delta) => { sample.x += Math.min(delta, 1 / 30) })', 'const Math = { min: (a: number, _b: number) => a }'),
    hook('useFrame((_, delta) => { sample.x += frameStepMs(delta * 1000, false) })', 'const frameStepMs = (ms: number, _idle: boolean) => ms'),
    hook('useFrame((_, delta) => { sample.x += frameStepMs(delta * 100, false) })', 'import { frameStepMs } from "@munari/core"'),
    hook('useFrame((_, delta) => { sample.x += frameStepMs(16, delta > 0) })', 'import { frameStepMs } from "@munari/core"'),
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
  ]

  it.each(rejected)('rejects a delta read outside a cap of at most 1/30 s: %s', (source) => {
    const codes = lintSnippetAt(sampleIn('apps/lab/src'), source).map((d) => d.code)
    expect(codes).toEqual(['r3f(require-delta-cap)'])
  })

  it('accepts a cap of at most 1/30 s as a literal or a file-local const, in either argument order', () => {
    const diagnostics = lintSnippetAt(
      sampleIn('apps/lab/src'),
      hook(
        [
          'useFrame((_, delta) => { sample.x += Math.min(delta, 1 / 30) })',
          'useFrame((_, delta) => { sample.x += Math.min(1 / 30, (delta)) })',
          'useFrame((_, delta) => { sample.x += Math.min(delta, 0.02) })',
          'useFrame((_, delta) => { sample.x += Math.min(delta, MAX_DT) + Math.min(delta, HALF) })',
          'useFrame((_, delta) => { sample.x += Math.max(0.016, Math.min(delta, 1 / 30)) })',
          'useFrame((_, delta) => { const dt = Math.min(delta, 1 / 30); sample.x += dt })',
          'useFrame((state) => { sample.x += state.clock.elapsedTime })',
          'useFrame(() => { sample.x += 1 })',
          'useFrame(tick)',
          'const capped = useCallback((_: RootState, delta: number) => { sample.x += Math.min(delta, 1 / 30) }, [])',
          'useFrame(capped)',
          'useFrame(useCallback((_: RootState, delta: number) => { sample.x += Math.min(delta, 1 / 30) }, []))',
          'useFrame(useCallback(tick, []))',
          'useFrame(function (this: Window, state: RootState, delta: number) { sample.x += state.clock.elapsedTime + Math.min(delta, 1 / 30) })',
        ].join('\n'),
        'import { useCallback } from "react"\nconst MAX_DT = 1 / 30\nconst HALF = MAX_DT / 2\nfunction tick(_: RootState, delta: number) { sample.x += Math.min(delta, MAX_DT) }',
      ),
    )
    expect(diagnostics).toEqual([])
  })

  it("accepts a delta passed in ms as the first argument of core's frameStepMs", () => {
    const source = hook(
      [
        'useFrame((_, delta) => { sample.x += frameStepMs(delta * 1000, false) })',
        'useFrame((_, delta) => { sample.x += frameStepMs(1000 * (delta), true) })',
      ].join('\n'),
      'import { frameStepMs } from "@munari/core"',
    )
    expect(lintSnippetAt(sampleIn('packages/react/src'), source)).toEqual([])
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
      expect(lintSnippetAt(sampleIn(dir), source).map((d) => d.code)).toEqual(['r3f(require-delta-cap)'])
    }
    expect(lintSnippetAt(sampleIn('instruments/sample'), source)).toEqual([])
  })
})
