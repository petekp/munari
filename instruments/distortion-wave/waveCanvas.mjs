// Distortion-wave page — the scene opened at the probes' viewport, and the wave canvas drawn at least once.
// The scene runs on `@petepetrash/munari/gpu` since 3f6d0eec. That runtime counts each
// canvas's renders in `__munari.gpuStats(id)` and never sets `data-api-capture-consumer`,
// which only the three.js `useCaptureFrame` sets, so the probes that waited for it timed out
// on every run (m2, 2026-12-07).

import assert from 'node:assert/strict'
import { HTML_IN_CANVAS_ENGINE, SNAPDOM_ENGINE } from '../captureEngineNames.ts'

export const WAVE_URL = process.env.WAVE_URL ?? 'http://127.0.0.1:5188/'

/** Opens the scene for `mode`: `native`, `snapdom` or `disabled`. */
export async function gotoWave(page, mode) {
  await page.setViewport({ width: 895, height: 774, deviceScaleFactor: 2 })
  const url = new URL(WAVE_URL)
  url.search = new URLSearchParams({ scene: 'distortion-wave', framed: '' })
  if (mode === 'snapdom') url.searchParams.set('capture', 'snapdom')
  else if (mode === 'disabled') url.searchParams.set('capture', 'none')
  await page.goto(url.href, { waitUntil: 'networkidle0' })
}

/** Waits until the wave canvas (`WAVE_CANVAS_ID` in distortionWaveEffect.tsx) has rendered, on `mode`'s capture engine. */
export async function waitForWaveEngine(page, mode) {
  await page.waitForFunction(() => (window.__munari?.gpuStats?.('distortion-wave')?.renderCount ?? 0) > 0, { timeout: 20_000 })
  assert.equal(await page.evaluate(() => window.__munari.engine()), mode === 'native' ? HTML_IN_CANVAS_ENGINE : SNAPDOM_ENGINE)
}
