// Complete draw — whether a SurfaceCanvas's last canvas draw held nothing back.
//
// A SurfaceCanvas draws an object with nothing while its pipelines build
// (decisions.md #81): after the page loads, and again when an object is added
// or its own state changes (d66d0c16). A frame count or a fixed delay does not
// say whether those builds have finished. Fault 2026-12-03 (m2, Chrome 159):
// gate:glass-effects captured three frames after setting up its fixture and
// read a fully transparent canvas in 6 of 8 runs.
//
// A probe that reads pixels or draw state calls isCompleteDraw after the draw
// and in the same task, and skips the draw when it returns false. A probe that
// draws for itself calls drawUntilComplete and reads right after it resolves. It reads the
// compiler SurfaceCanvas installs, so the module must be served from the same
// checkout as the page: import it as '/@fs' + <checkout>/instruments/completeDraw.ts.
//
// Ownership: SurfaceCanvas's compiler counts what each draw held back; the
// probe decides which draw to capture.

import { surfaceCompilerOf } from '../packages/react/src/primitives/surface/surfaceCompiled.ts'

type SurfaceRenderer = Parameters<typeof surfaceCompilerOf>[0]

/**
 * Whether the renderer's last canvas draw held no object back, replayed none
 * from a stale bundle, and no presenter waits to be shown (decisions.md #81).
 * Throws when the renderer has no SurfaceCanvas compiler, so a probe on the
 * wrong renderer, or one that loaded a second copy of the compiler module,
 * fails instead of passing.
 */
export function isCompleteDraw(renderer: SurfaceRenderer): boolean {
  const compiler = surfaceCompilerOf(renderer)
  if (!compiler) {
    throw new Error('This renderer has no SurfaceCanvas pipeline compiler, so whether its last draw held anything back cannot be read')
  }
  return compiler.holding() === 0
}

/**
 * Calls `draw` once per animation frame until a draw holds nothing back. It
 * resolves in the task of that draw, so a WebGPU canvas is still readable.
 */
export async function drawUntilComplete(renderer: SurfaceRenderer, draw: () => void, timeoutMs = 5_000): Promise<void> {
  const deadline = performance.now() + timeoutMs
  draw()
  while (!isCompleteDraw(renderer)) {
    if (performance.now() > deadline) throw new Error(`The canvas still held a draw back after ${timeoutMs} ms`)
    await new Promise(requestAnimationFrame)
    draw()
  }
}
