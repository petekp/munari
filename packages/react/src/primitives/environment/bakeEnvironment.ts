// bakeEnvironment — one baked environment for any WebGPURenderer, owned by
// the caller.
//
// The law: it settles only after its in-flight work has, so once it
// settles the caller may dispose the source and the renderer. A prebuild
// reads the source's geometry, materials and textures across awaits, and
// Knobs had to defer its dispose to the prebuild's settlement for that
// reason (knobsEnvironmentBake.ts, before this API). It never throws:
// every failure rejects, so a caller handles them in one place.
//
// Ownership: the caller owns the result and frees it with `dispose()`.
// environmentBaker.ts bakes; decisions.md #134 says when a SurfaceCanvas
// renderer frees the atlas.

import type * as THREE from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import { createEnvironmentBaker } from './environmentBaker'
import {
  checkBakeOptions,
  checkSceneClip,
  EnvironmentSourceError,
  sourceIsDrawable,
  type EnvironmentBakeOptions,
  type EnvironmentFaceSize,
  type EnvironmentSource,
} from './environmentSource'

/** A baked environment and the GPU memory behind it. */
export interface BakedEnvironment {
  readonly texture: THREE.Texture
  readonly faceSize: EnvironmentFaceSize
  /**
   * Releases the GPU memory. Stop drawing with the texture first: take it
   * off every scene and material, and mark any `BundleGroup` that drew it
   * `needsUpdate`. Call it outside `renderer.render()`, not from
   * `onBeforeRender` or `onAfterRender`. On a `SurfaceCanvas` renderer the
   * memory is freed once the canvas no longer draws the texture, which can
   * be frames later, and development builds warn if it stays assigned;
   * elsewhere it is freed at once. Calling it twice does nothing.
   */
  dispose(): void
}

/**
 * Initializes the renderer if needed, prebuilds the bake's pipelines,
 * bakes once and frees the working memory. Never throws: every failure
 * rejects the promise. Rejects with `RangeError` for an option out of
 * range, with `EnvironmentSourceError` when a texture source has no
 * drawable image, and with `signal.reason` when aborted. It settles only
 * after its in-flight work has, so once it settles the caller may dispose
 * the source and the renderer.
 */
export async function bakeEnvironment(
  renderer: WebGPURenderer,
  source: EnvironmentSource,
  options: EnvironmentBakeOptions & { readonly signal?: AbortSignal } = {},
): Promise<BakedEnvironment> {
  const { faceSize, blurRadians } = checkBakeOptions(options)
  checkSceneClip(source)
  const { signal } = options
  signal?.throwIfAborted()
  await renderer.init()
  signal?.throwIfAborted()
  if (!sourceIsDrawable(source)) throw new EnvironmentSourceError(`The ${source.kind} source has no drawable image yet.`)
  const baker = createEnvironmentBaker(renderer, faceSize, source.kind === 'scene')
  try {
    // A scene that changed while its pipelines built is keyed again, up to the baker's bypass.
    for (let key = baker.keyOf(source, blurRadians); !baker.ready(key); key = baker.keyOf(source, blurRadians)) {
      await baker.prebuild(source, blurRadians, key)
      signal?.throwIfAborted()
    }
    baker.bake(source, blurRadians)
  } catch (error) {
    baker.dispose()
    throw error
  }
  baker.freeGenerator()
  let disposed = false
  return {
    texture: baker.atlas.texture,
    faceSize,
    dispose() {
      if (disposed) return
      disposed = true
      baker.dispose()
    },
  }
}
