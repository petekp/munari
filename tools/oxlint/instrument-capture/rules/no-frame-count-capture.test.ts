import { describe, expect, it } from 'vitest'
import { lintSnippet } from '../../lintSnippet'

describe('instrument-capture no-frame-count-capture (confirmed contracts)', () => {
  const rule = 'instrument-capture(no-frame-count-capture)'

  it('rejects a canvas read or a wait keyed to a fixed number of frames', () => {
    const diagnostics = lintSnippet(
      'frames.mjs',
      [
        "import { isCompleteDraw } from './completeDraw.ts'",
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
        '  await page.waitForFunction((frames) => window.probe.drawFrames - frames > 2, {}, start.drawFrames)',
        '  await page.waitForFunction((frames) => window.probe.drawFrames >= frames + SETTLE_FRAMES, {}, start.drawFrames)',
        '  return page.evaluate(() => window.probe.heard)',
        '}',
        'const SETTLE_FRAMES = 2',
        'export function sample(probe, gl, renderer) {',
        '  const ready = () => isCompleteDraw(renderer)',
        '  if (probe.frames < 3) return ready',
        '  return gl.readPixels(0, 0, 1, 1)',
        '}',
        'if (probe.frames >= 3) console.log(window.readCanvasRect(document.querySelector("canvas"), 0, 0, 1, 1))',
      ].join('\n'),
    )
    expect(diagnostics.map((d) => d.code)).toEqual(Array(8).fill(rule))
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
        'export function report(rows, canvas) {',
        '  function snapshot() { return canvas.toDataURL() }',
        '  if (rows.frames < 20) return null',
        '  return snapshot',
        '}',
        'export async function grab(page, probe) {',
        '  if (probe.frames < 3) return null',
        '  return page.evaluate(async () => { await window.drawUntilComplete(window.gl, window.draw); return window.readCanvasRect(window.gl.domElement, 0, 0, 1, 1) })',
        '}',
        'export async function settled(page, probe) {',
        '  await page.waitForFunction(() => window.probe.isCompleteDraw())',
        '  if (probe.frames > 3) return page.evaluate(() => window.readCanvasRect(document.querySelector("canvas"), 0, 0, 1, 1))',
        '}',
      ].join('\n'),
    )
    expect(diagnostics).toEqual([])
  })
})
