// Confirmed contracts of tools/oxlint custom plugins (anti-slop and no-tautological-absence).
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  findTautologicalAbsenceMatches,
  isInstructionalCopyNeedle,
  listTautologicalAbsencePaths,
} from './no-tautological-absence/tautological-absence.mjs'

const repoRoot = path.resolve(import.meta.dirname, '..', '..')
const oxlintBin = path.join(repoRoot, 'node_modules', '.bin', 'oxlint')
const oxlintConfig = path.join(repoRoot, '.oxlintrc.json')

interface OxlintDiagnostic {
  readonly code: string
  readonly message: string
}

function lintSnippet(filename: string, source: string): OxlintDiagnostic[] {
  const dir = mkdtempSync(path.join(tmpdir(), 'munari-oxlint-'))
  const file = path.join(dir, filename)
  writeFileSync(file, source)
  try {
    const result = spawnSync(oxlintBin, ['-c', oxlintConfig, '--format=json', file], {
      cwd: repoRoot,
      encoding: 'utf8',
    })
    if (result.error) throw result.error
    // SAFETY: oxlint --format=json emits an object with a `diagnostics` array on stdout.
    const parsed = JSON.parse(result.stdout) as { diagnostics: OxlintDiagnostic[] }
    return parsed.diagnostics
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

interface OxlintJsPlugin {
  readonly name: string
  readonly specifier: string
}

function lintSnippetAt(relativePath: string, source: string): OxlintDiagnostic[] {
  const dir = mkdtempSync(path.join(tmpdir(), 'munari-oxlint-scope-'))
  // SAFETY: .oxlintrc.json is the repo's own config; only jsPlugins is read here.
  const config = JSON.parse(readFileSync(oxlintConfig, 'utf8')) as { jsPlugins: OxlintJsPlugin[] }
  config.jsPlugins = config.jsPlugins.map((plugin) => ({ ...plugin, specifier: path.join(repoRoot, plugin.specifier) }))
  writeFileSync(path.join(dir, '.oxlintrc.json'), JSON.stringify(config))
  const file = path.join(dir, relativePath)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, source)
  try {
    const result = spawnSync(oxlintBin, ['-c', path.join(dir, '.oxlintrc.json'), '--format=json', file], {
      cwd: dir,
      encoding: 'utf8',
    })
    if (result.error) throw result.error
    // SAFETY: oxlint --format=json emits an object with a `diagnostics` array on stdout.
    const parsed = JSON.parse(result.stdout) as { diagnostics: OxlintDiagnostic[] }
    return parsed.diagnostics
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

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
    hook('useFrame(tick)', 'function tick(_: RootState, delta: number) { sample.x += delta }'),
    hook('const tick = useCallback((_: RootState, delta: number) => { sample.x += delta }, [])\nuseFrame(tick)', 'import { useCallback } from "react"'),
    hook('useFrame(tick)', 'import { tick } from "./tick"'),
    hook('useFrame((...args: number[]) => { sample.x += args.length })'),
    hook('useFrame((_, { length }: number[]) => { sample.x += length })'),
    hook('useFrame(function (_: RootState) { sample.x += Number(arguments[1]) })'),
    hook('useFrame((_, delta) => { sample.x += Math.min(delta, 1 / 30) })', 'const Math = { min: (a: number, _b: number) => a }'),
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
        ].join('\n'),
        'import { useCallback } from "react"\nconst MAX_DT = 1 / 30\nconst HALF = MAX_DT / 2\nfunction tick(_: RootState, delta: number) { sample.x += Math.min(delta, MAX_DT) }',
      ),
    )
    expect(diagnostics).toEqual([])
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

describe('anti-slop plugin (confirmed contracts)', () => {
  it('enforces SAFETY comments on non-const assertions while allowing const assertions', () => {
    const diagnostics = lintSnippet(
      'sample.ts',
      [
        'export const okConst = [1, 2] as const',
        '// SAFETY: verified upstream',
        'const okCast = ("hello" as string).length',
        'const badCast = ("world" as string).length',
        'export const used = [okConst.length, okCast, badCast]',
      ].join('\n'),
    )
    expect(diagnostics.map((d) => d.code)).toEqual(['anti-slop(require-safety-comment-for-type-assertion)'])
  })

  it('rejects module mocking, unknown parameters/returns, and chained assertions', () => {
    const diagnostics = lintSnippet(
      'violations.test.ts',
      [
        'import { expect, it, vi } from "vitest"',
        'vi.mock("./dep")',
        'export function badParam(input: unknown): unknown { return input }',
        'it("checks", () => {',
        '  // SAFETY: test fixture',
        '  const x = (1 as number) as number',
        '  expect(x).toBe(1)',
        '})',
      ].join('\n'),
    )
    const codes = diagnostics.map((d) => d.code)
    expect(codes).toContain('anti-slop(no-module-mocking)')
    expect(codes).toContain('anti-slop(no-unknown-parameters)')
    expect(codes).toContain('anti-slop(no-unknown-returns)')
    expect(codes).toContain('anti-slop(no-chained-type-assertions)')
  })

  it('accepts SAFETY comments on exported declarations and blocks function-header leakage', () => {
    const exportedOk = lintSnippet(
      'exported-safety.ts',
      [
        '// SAFETY: verified upstream before export',
        'export const exportedCast = ("ok" as string).length',
      ].join('\n'),
    )
    expect(exportedOk).toEqual([])

    const leaky = lintSnippet(
      'leaky-safety.ts',
      [
        '// SAFETY: header note must not leak into body statements',
        'function check(value: string | number): number {',
        '  if ((value as string).length > 0) return 1',
        '  return 0',
        '}',
        'export const run = check("hi")',
      ].join('\n'),
    )
    expect(leaky.map((d) => d.code)).toEqual(['anti-slop(require-safety-comment-for-type-assertion)'])
  })

  it('catches union/alias unknown parameters and non-null chained assertions', () => {
    const diagnostics = lintSnippet(
      'sneaky.ts',
      [
        'type HiddenUnknown = string | unknown',
        'export function unionParam(x: string | unknown): number { return String(x).length }',
        'export function nonNullChain(x: string | null): number {',
        '  // SAFETY: test fixture',
        '  return ((x as string)! as string).length',
        '}',
        'export type KeepAlias = HiddenUnknown',
      ].join('\n'),
    )
    const codes = diagnostics.map((d) => d.code)
    expect(codes).toContain('anti-slop(no-unknown-type-aliases)')
    expect(codes).toContain('anti-slop(no-unknown-parameters)')
    expect(codes).toContain('anti-slop(no-chained-type-assertions)')
  })
})

describe('instrument-capture plugin (confirmed contracts)', () => {
  it('rejects clipped screenshots that keep captureBeyondViewport on and accepts the explicit false', () => {
    const diagnostics = lintSnippet(
      'capture.mjs',
      [
        'export async function grab(page, clip, options) {',
        '  const implicit = await page.screenshot({ clip, encoding: "base64" })',
        '  const enabled = await page.screenshot({ clip, captureBeyondViewport: true })',
        '  const spread = await page.screenshot({ ...options, clip })',
        '  const clean = await page.screenshot({ clip, captureBeyondViewport: false })',
        '  const unclipped = await page.screenshot({ encoding: "base64" })',
        '  return [implicit, enabled, spread, clean, unclipped]',
        '}',
      ].join('\n'),
    )
    const codes = diagnostics.map((d) => d.code)
    expect(codes).toEqual(Array(3).fill('instrument-capture(no-clipped-screenshot-beyond-viewport)'))
  })
})

describe('instrument-capture no-held-browser-promise-across-await (confirmed contracts)', () => {
  const rule = 'instrument-capture(no-held-browser-promise-across-await)'

  it('rejects a browser-call promise held across an await that does not handle it', () => {
    const diagnostics = lintSnippet(
      'held.mjs',
      [
        'export async function run(page, session) {',
        '  const watch = page.evaluate(() => 1)',
        '  await page.click("a")',
        '  await watch',
        '  const request = page.waitForRequest(() => true)',
        '  await page.goto("/")',
        '  await request',
        '  const sent = session.send("Page.enable")',
        '  await page.reload()',
        '  await sent',
        '  let later',
        '  later = page.waitForFunction(() => true)',
        '  await page.reload()',
        '  await later',
        '  const unhandled = page.evaluate(() => 1).then((value) => value)',
        '  await page.reload()',
        '  await unhandled',
        '  const afterLoop = page.evaluate(() => 1)',
        '  for await (const _chunk of []) break',
        '  await afterLoop',
        '}',
      ].join('\n'),
    )
    expect(diagnostics.map((d) => d.code)).toEqual(Array(6).fill(rule))
    expect(diagnostics[0]?.message).toContain('`watch`')
  })

  it('accepts promises that are joined, handled, returned or started in the same tick', () => {
    const diagnostics = lintSnippet(
      'safe.mjs',
      [
        'export async function run(page, session, other) {',
        '  const [request] = await Promise.all([page.waitForRequest(() => true), page.goto("/")])',
        '  const first = page.evaluate(() => 1)',
        '  const second = page.evaluate(() => 2)',
        '  await Promise.all([first, second])',
        '  const raced = page.waitForFunction(() => true)',
        '  await Promise.race([raced, page.goto("/")])',
        '  const handled = page.waitForResponse(() => true).catch((error) => error)',
        '  await page.click("a")',
        '  await handled',
        '  const twoArgs = page.evaluate(() => 1).then(() => 0, () => 1)',
        '  await page.click("a")',
        '  await twoArgs',
        '  const watched = page.evaluate(() => 1)',
        '  watched.catch(() => {})',
        '  await page.click("a")',
        '  await watched',
        '  const awaited = await page.evaluate(() => 1)',
        '  await page.click("a")',
        '  const notBrowser = other.compute()',
        '  await page.click("a")',
        '  const local = page.evaluate(() => 1)',
        '  const later = async () => { await page.click("a"); return local }',
        '  return [request, awaited, notBrowser, later, local, session]',
        '}',
        'export function start(page) {',
        '  const evaluation = page.evaluate(() => 1)',
        '  return evaluation',
        '}',
        'export async function wrapper(page) {',
        '  const evaluation = page.evaluate(() => 1)',
        '  return await evaluation',
        '}',
      ].join('\n'),
    )
    expect(diagnostics).toEqual([])
  })
})

describe('instrument-capture no-floating-browser-promise (confirmed contracts)', () => {
  it('rejects browser calls used as statements and accepts awaited or handled ones', () => {
    const diagnostics = lintSnippet(
      'floating.mjs',
      [
        'export async function run(page, session) {',
        '  page.evaluate(() => 1)',
        '  void page.waitForFunction(() => true)',
        '  session.send("Page.enable")',
        '  page.click("a").then((value) => value)',
        '  await page.evaluate(() => 1)',
        '  page.evaluate(() => 1).catch(() => {})',
        '  void page.click("a").catch(() => {})',
        '  page.click("a").then(() => 0, () => 1)',
        '  page.on("close", () => {})',
        '  return page.evaluate(() => 1)',
        '}',
      ].join('\n'),
    )
    expect(diagnostics.map((d) => d.code)).toEqual(Array(4).fill('instrument-capture(no-floating-browser-promise)'))
  })
})

describe('instrument-capture no-frame-count-capture (confirmed contracts)', () => {
  const rule = 'instrument-capture(no-frame-count-capture)'

  it('rejects a canvas read or a wait keyed to a fixed number of frames', () => {
    const diagnostics = lintSnippet(
      'frames.mjs',
      [
        'export const probe = { frames: 0, captureAt: 0, result: null }',
        'export function afterFrame(gl, compiler) {',
        '  probe.frames++',
        '  if (probe.frames < probe.captureAt || probe.result) return',
        '  if (compiler.holding() > 0) return',
        '  probe.result = window.__canvasPixels.readCanvasRect(gl.domElement, 0, 0, 1, 1)',
        '}',
        'let captureFrames = 0',
        'export function end(gl, context) {',
        '  if (++captureFrames >= 3) context.drawImage(gl.domElement, 0, 0)',
        '  return captureFrames >= 3 ? context.getImageData(0, 0, 1, 1) : null',
        '}',
        'export async function run(page, start) {',
        '  await page.waitForFunction((frames) => window.probe.drawFrames > frames + 2, {}, start.drawFrames)',
        '  return page.evaluate(() => window.probe.heard)',
        '}',
      ].join('\n'),
    )
    expect(diagnostics.map((d) => d.code)).toEqual(Array(4).fill(rule))
  })

  it('accepts reads that ask isCompleteDraw, complete-draw counts, frame indexes and measurement windows', () => {
    const diagnostics = lintSnippet(
      'complete.mjs',
      [
        'export const probe = { frames: 0, captureAt: 0, result: null }',
        'export function afterFrame(gl, isCompleteDraw) {',
        '  probe.frames++',
        '  if (probe.frames < probe.captureAt || probe.result) return',
        '  if (!isCompleteDraw()) return',
        '  probe.result = window.__canvasPixels.readCanvasRect(gl.domElement, 0, 0, 1, 1)',
        '}',
        'export function decode(value, firstFrame, context) {',
        '  return value >= firstFrame ? context.getImageData(0, 0, 1, 1) : null',
        '}',
        'export function count(probe) {',
        '  if (probe.frames > 3) probe.done = true',
        '}',
        'export async function run(page, start, idle) {',
        '  await page.waitForFunction((draws) => window.probe.completeDraws > draws + 2, {}, start.completeDraws)',
        '  await page.waitForFunction(() => window.companion.frames >= 120)',
        '  await page.waitForFunction((count) => window.canvas.read().frames > count, {}, idle.frames)',
        '  return page.evaluate(() => window.probe.heard)',
        '}',
      ].join('\n'),
    )
    expect(diagnostics).toEqual([])
  })
})

describe('no-tautological-absence (confirmed contracts)', () => {
  it('flags lone absence assertions for vanished instructional copy and allows live or state-flipping copy', () => {
    expect(isInstructionalCopyNeedle('Return to page now', 'Return to page now')).toBe(true)
    expect(isInstructionalCopyNeedle('data-munari-part', 'data-munari-part')).toBe(false)

    const vanished = findTautologicalAbsenceMatches({
      relativePath: 'packages/react/src/example.test.ts',
      content: `expect(output).not.toContain('Legacy banner message removed')`,
      otherContents: [`const current = 'Active banner message'`],
    })
    expect(vanished.map((m) => m.needle)).toEqual(['Legacy banner message removed'])

    const liveElsewhere = findTautologicalAbsenceMatches({
      relativePath: 'packages/react/src/example.test.ts',
      content: `expect(output).not.toContain('Active banner message')`,
      otherContents: [`const current = 'Active banner message'`],
    })
    expect(liveElsewhere).toEqual([])
  })

  it('ignores commented-out strings in corpus files and skips tools/oxlint and scratch directories', () => {
    const commentedOnly = findTautologicalAbsenceMatches({
      relativePath: 'packages/react/src/example.test.ts',
      content: [
        `// Retired copy: 'Commented legacy warning text.'`,
        `expect(output).not.toContain('Commented legacy warning text.')`,
      ].join('\n'),
      otherContents: [
        `const view = <p>doesn't</p>\n// Old UI string: 'Commented legacy warning text.'`,
        `const quoteRx = /'/g\n/* Multi-line retired: 'Commented legacy warning text.' */`,
      ],
    })
    expect(commentedOnly.map((m) => m.needle)).toEqual(['Commented legacy warning text.'])

    const scanned = listTautologicalAbsencePaths(repoRoot)
    expect(scanned.some((p) => p.startsWith('tools/oxlint/'))).toBe(false)
    expect(scanned.some((p) => p.startsWith('.agents/') || p.startsWith('.scratch/'))).toBe(false)
  })
})
