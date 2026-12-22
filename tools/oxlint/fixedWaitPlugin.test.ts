import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { lintSnippetAt, repoRoot } from './lintSnippet'

// SAFETY: baseline.json is committed beside the rule and maps a path to a count.
const baseline = JSON.parse(readFileSync(join(repoRoot, 'tools/oxlint/fixed-wait/baseline.json'), 'utf8')) as Record<string, number>

function fixedWaits(source: readonly string[], file = 'instruments/sample/run.mjs'): string[] {
  return lintSnippetAt(file, source.join('\n'))
    .filter((diagnostic) => diagnostic.code === 'fixed-wait(no-new-fixed-wait)')
    .map((diagnostic) => diagnostic.message)
}

const sleepHelper = 'const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))'

describe('fixed-wait plugin', () => {
  it.each([
    ['a sleep before a read', [sleepHelper, 'await sleep(300)', 'await read()']],
    ['a timer promise before a read', ['await new Promise((resolve) => setTimeout(resolve, 300))', 'await read()']],
    ['a timer promise in the page', ['await page.evaluate(() => new Promise((r) => setTimeout(() => r(window.value), 300)))']],
    ['a sleep imported from node', ["import { setTimeout as after } from 'node:timers/promises'", 'await after(300)']],
    ['a sleep imported from a helper module', ["import { sleep } from './helpers.mjs'", 'await sleep(300)']],
    ['a frame count before a read', ['await ctx.frames(2)', 'read()']],
    ['two animation frames before a read', ['await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))']],
    ['a counted chain of animation frames', ['let left = 4', 'await new Promise((resolve) => { const step = () => (--left ? requestAnimationFrame(step) : resolve()); requestAnimationFrame(step) })']],
    ['a window of time watched frame by frame', ['await new Promise((resolve) => { const tick = () => { if (performance.now() < end) { requestAnimationFrame(tick); return } resolve() }; tick() })']],
    ['a frame helper under its own name', ['const settle = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(r)))', 'await settle(page)']],
    ['a call to a local frame helper that loops', ['const frames = async (n) => { for (let i = 0; i < n; i++) await new Promise((resolve) => requestAnimationFrame(resolve)) }', 'await frames(2)']],
    ['a window of time under its own names', ['const end = performance.now() + 500', 'await new Promise((resolve) => { const tick = (now) => { if (now < end) requestAnimationFrame(tick); else resolve() }; tick(0) })']],
    ['a frame helper imported from another file', ["import { frameWait } from './pageSteps.mjs'", 'await frameWait(page)']],
    ['a bare frame promise', ['await new Promise(requestAnimationFrame)']],
    ['a sleep with an error path', ['await new Promise((resolve, reject) => { image.onerror = reject; setTimeout(resolve, 300) })']],
    ['a pause on the context', ['await ctx.pause(300)']],
    ['a paced loop with an exit on a count', [sleepHelper, 'for (let i = 0; i < 9; i++) { await sleep(16); if (i > 5) break }']],
    ['a setup sleep in a retry loop whose exit is far away', [sleepHelper, 'for (let attempt = 0; attempt < 3; attempt++) { await sleep(300); await a(); await b(); await c(); if (ok()) break }']],
    ['the pause between the steps of a drag', [sleepHelper, 'for (let step = 0; step < 10; step++) { await move(step); await sleep(16) }']],
    ['a wait behind a branch inside a loop', [sleepHelper, 'while (!opened()) { step(); if (shown()) await sleep(300) }']],
  ])('rejects %s', (_name, source) => {
    expect(fixedWaits(source)).toHaveLength(1)
  })

  it.each([
    ['a hold with its reason', ['// fixed-wait: a long press is 500 ms', 'await ctx.sleep(500)']],
    ['a reason on the line of the wait', ['await ctx.sleep(500) // fixed-wait: a long press is 500 ms']],
    ["a condition's time limit", ['await until(() => ready(), 5000)']],
    ['a timer raced against a condition', [sleepHelper, 'await Promise.race([ready(), sleep(5000)])']],
    ['a timer that limits another way to resolve', ['await new Promise((resolve) => { setTimeout(resolve, 5000); image.onload = resolve })']],
    ["a poll's interval", [sleepHelper, 'while (!ready() && Date.now() < deadline) await sleep(50)']],
    ['a poll that leaves an endless loop', ['for (;;) { if (ready()) return true; await ctx.frames(2) }']],
    ['frames watched until a condition holds', ['await new Promise((resolve) => { const check = () => { if (ready()) resolve(); else requestAnimationFrame(check) }; check() })']],
    ['a bounded poll that leaves from its body', [sleepHelper, 'while (Date.now() < deadline) { if (await ready()) return true; await sleep(50) }']],
    ['a counted poll that leaves from its body', ['for (let i = 0; i < 120; i++) { await nextFrame(); if (drawn()) return true }']],
    ['a raced timer that fails', [sleepHelper, 'await Promise.race([ready(), sleep(5000).then(fail)])']],
    ['a stopped video', ['video.pause()']],
    ['the frames of a page', ['for (const frame of page.frames()) read(frame)']],
  ])('accepts %s', (_name, source) => {
    expect(fixedWaits(source)).toEqual([])
  })

  it('rejects a fixed-wait comment with no reason', () => {
    expect(fixedWaits(['// fixed-wait:', 'await ctx.sleep(500)'])).toEqual([expect.stringContaining('needs the reason')])
  })

  it('leaves files outside the browser checks alone', () => {
    expect(fixedWaits(['await ctx.sleep(500)'], 'apps/lab/src/scenes/other/Other.ts')).toEqual([])
    expect(fixedWaits(['await ctx.sleep(500)'], 'instruments/gpuSettle.mjs')).toEqual([])
  })

  it('holds a listed file to exactly its count', () => {
    const [file, allowed] = Object.entries(baseline).find(([path, count]) => path.endsWith('.mjs') && count > 1) ?? []
    if (file === undefined || allowed === undefined) throw new Error('the list has no .mjs file with two waits')
    const waits = (count: number) => Array.from({ length: count }, () => 'await ctx.sleep(1)')
    expect(fixedWaits(waits(allowed), file)).toEqual([])
    expect(fixedWaits(waits(allowed + 1), file)).toHaveLength(allowed + 1)
    expect(fixedWaits(waits(allowed - 1), file)).toEqual([expect.stringContaining(`Lower its number to ${allowed - 1}`)])
  })

  it('lists only files that exist', () => {
    expect(Object.keys(baseline).filter((file) => !existsSync(join(repoRoot, file)))).toEqual([])
  })
})
