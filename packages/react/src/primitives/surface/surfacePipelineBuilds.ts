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
// So a build that never settles holds every build that finishes while it is
// in flight, and their Surfaces keep their current presentation. Development
// builds name it after decision #42's 10 s (`warnWhilePending`).
//
// Ownership: this module tracks builds; surfaceCompileBuild.ts and
// surfaceDrawPipelines.ts start them.

import { type Object3D, Material } from 'three'
import type { WebGPURenderer } from 'three/webgpu'
// Decision #42's diagnostic deadline; never a readiness budget.
const PENDING_BUILD_WARNING_MS = 10_000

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

let warnedPending: Set<string> | undefined

/**
 * `compile`, which warns once a build it starts is still pending after
 * PENDING_BUILD_WARNING_MS, naming `subject`, the object it builds for. Each
 * description warns once. Development only: a caller passes it in one arm of
 * a ternary on the literal `process.env.NODE_ENV !== 'production'`, with the
 * bare compile in the other, so a production bundler folds the call site back
 * to the bare compile and drops this function and its text.
 */
export function warnWhilePending(subject: Object3D, compile: () => Promise<void>): () => Promise<void> {
  // Described now: a bake prebuild swaps an object's material only for the
  // call that starts its build.
  const described = describeSubject(subject)
  return () => {
    const build = compile()
    const timer = setTimeout(() => {
      warnedPending ??= new Set()
      if (warnedPending.has(described)) return
      warnedPending.add(described)
      console.warn(`[munari] The pipeline build for ${described} is still pending after 10 seconds. Every pipeline build on its renderer that finishes meanwhile waits for it, so their Surfaces keep their current presentation.`)
    }, PENDING_BUILD_WARNING_MS)
    const clear = () => clearTimeout(timer)
    build.then(clear, clear)
    return build
  }
}

function describeSubject(subject: Object3D): string {
  const named = subject.name ? `${subject.type} "${subject.name}"` : subject.type
  const materials = 'material' in subject ? [subject.material].flat().filter((material) => material instanceof Material) : []
  return materials.length ? `${named} with ${materials.map((material) => material.type).join(', ')}` : named
}
