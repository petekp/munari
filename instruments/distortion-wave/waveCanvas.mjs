// Distortion-wave readiness — the wave canvas has drawn at least once.
// The scene runs on `@petepetrash/munari/gpu` since 3f6d0eec. That runtime counts each
// canvas's renders in `__munari.gpuStats(id)` and never sets `data-api-capture-consumer`,
// which only the three.js `useCaptureFrame` sets, so the probes that waited for it timed out
// on every run (m2, 2026-12-07).

/** Waits until the wave canvas (`WAVE_CANVAS_ID` in distortionWaveEffect.tsx) has rendered. */
export async function waitForWaveCanvas(page) {
  await page.waitForFunction(() => (window.__munari?.gpuStats?.('distortion-wave')?.renderCount ?? 0) > 0, { timeout: 20_000 })
}
