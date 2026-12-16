// Bake scope — the renders and clears of a bake on a SurfaceCanvas
// renderer, sent straight to three's own methods.
//
// The law: a bake is not a canvas draw. The host bridge wraps the
// renderer's render to prepare raster, run before-draw listeners, scan for
// GLSL in development and keep compiler records, and its clear to retire a
// target's presentation evidence (surfaceHostBridge.tsx). A PMREM bake
// draws dozens of passes into its own atlas, and each one went through
// both: in the draw-slot spike (m2 Chrome, 2026-12-16), one face-size-64
// bake a frame for 89 frames ran the render wrapper 2047 times and the
// clear wrapper 89 times. Inside this scope, both ran 0 times while the
// canvas draws still ran the wrapper.
//
// Ownership: the scope is counted per renderer, as surfaceCompilerOf keys
// its compilers, so a bake finds it with no React context. The bridge
// reads it; a prebuild's dry run replaces the renderer's render itself and
// so still sees every render.

import type { WebGPURenderer } from 'three/webgpu'

const depths = new WeakMap<WebGPURenderer, number>()

/** Run `bake` with the renderer's renders and clears going straight to three. */
export function withinBakeScope<T>(renderer: WebGPURenderer, bake: () => T): T {
  depths.set(renderer, (depths.get(renderer) ?? 0) + 1)
  try {
    return bake()
  } finally {
    const left = (depths.get(renderer) ?? 1) - 1
    if (left > 0) depths.set(renderer, left)
    else depths.delete(renderer)
  }
}

/** Whether a bake on `renderer` is running now. */
export function inBakeScope(renderer: WebGPURenderer): boolean {
  return depths.has(renderer)
}
