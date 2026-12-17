// Builds in flight — every asynchronous pipeline build on a renderer, so a
// build that reuses another's unfinished pipeline also waits for it.
//
// The law (decisions.md #135): a build resolves only once every pipeline its
// draw uses can draw.
// three's compileAsync returns a promise only for the pipelines it creates; a
// pipeline another build already started is reused with no promise
// (Pipelines.js _getRenderPipeline), and a render skips each object whose
// pipeline is not ready (Renderer.js _renderObjectDirect, Pipelines.isReady).
// Two sibling environment bakes prebuilt together share their filter and
// background pipelines, so the second prebuild resolved at once and its bake
// drew nothing into the atlas (probe:environment-bake siblings, m2,
// 2026-12-16: atlas texel 0, 0, 0, 1 where the source was green).
//
// three creates a compile's pipelines after awaiting its node builds, so a
// build started later can create one first. A build therefore waits, once its
// own pipelines resolve, for every build still in flight on its renderer:
// any pipeline it reused unfinished was started by one of them. Builds started
// after that point create nothing it uses. A compile started outside these
// helpers is not seen.
//
// Ownership: this module tracks builds; surfaceCompileBuild.ts and
// surfaceDrawPipelines.ts start them.

import type { WebGPURenderer } from 'three/webgpu'

const inFlight = new WeakMap<WebGPURenderer, Set<Promise<void>>>()

/**
 * Start `compile` now. Resolves once it and every build still in flight on
 * `renderer` when it settles have settled. Rejects with `compile`'s own
 * failure only, after the same wait: their owners report theirs.
 */
export function buildWithBuildsInFlight(renderer: WebGPURenderer, compile: () => Promise<void>): Promise<void> {
  let builds = inFlight.get(renderer)
  if (!builds) {
    builds = new Set()
    inFlight.set(renderer, builds)
  }
  const tracked = builds
  const own = compile()
  tracked.add(own)
  const others = () => {
    tracked.delete(own)
    return Promise.allSettled([...tracked])
  }
  return own.then(
    () => others().then(() => undefined),
    (cause: unknown) => others().then(() => {
      throw cause
    }),
  )
}
