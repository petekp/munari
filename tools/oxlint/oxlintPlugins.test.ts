// Confirmed contracts of tools/oxlint custom plugins (anti-slop and no-tautological-absence).
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { RAW_SCREENCAST_ALLOWED } from './instrument-capture/rules/no-raw-screencast'
import { lintSnippet, lintSnippetAt, repoRoot } from './lintSnippet'
import {
  findTautologicalAbsenceMatches,
  isInstructionalCopyNeedle,
  listTautologicalAbsencePaths,
} from './no-tautological-absence/tautological-absence.mjs'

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

describe('instrument-capture no-raw-screencast (confirmed contracts)', () => {
  const rule = 'instrument-capture(no-raw-screencast)'
  const codesFor = (file: string, source: string) =>
    lintSnippetAt(file, source).map((d) => d.code).filter((code) => code === rule)

  it('rejects a raw Page.startScreencast call with either quote in a file off the allowlist', () => {
    const source = [
      'export async function record(client, cdp) {',
      "  await client.send('Page.startScreencast', { format: 'png' })",
      '  await cdp.send("Page.startScreencast")',
      "  await cdp.send(`Page.startScreencast`)",
      '}',
    ].join('\n')
    expect(codesFor('instruments/new-probe/run.mjs', source)).toEqual([rule, rule, rule])
  })

  it('accepts the call in an allowlisted file, other methods, and a non-literal first argument', () => {
    const allowed = "export const start = (client) => client.send('Page.startScreencast', {})"
    expect(codesFor('instruments/light-opening/run.mjs', allowed)).toEqual([])
    const other = [
      'export async function run(client, method) {',
      "  await client.send('Page.stopScreencast')",
      "  await client.send('Page.screencastFrameAck', { sessionId: 1 })",
      '  await client.send(method)',
      '}',
    ].join('\n')
    expect(codesFor('instruments/new-probe/run.mjs', other)).toEqual([])
  })

  it('lists only files that the rule would reject off the allowlist', () => {
    const stale = [...RAW_SCREENCAST_ALLOWED.keys()].filter((file) => {
      const full = join(repoRoot, file)
      return !existsSync(full) || codesFor(`instruments/new-probe/run${extname(file)}`, readFileSync(full, 'utf8')).length === 0
    })
    expect(stale).toEqual([])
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