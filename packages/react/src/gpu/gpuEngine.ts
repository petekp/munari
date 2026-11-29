// Lazy WebGPU engine bundle — groups pipeline compilation, geometry buffers,
// material manifest drivers, pointer raycasting, and hover bridging behind a
// single `import('./gpuEngine')` split in `SurfaceCanvas`.
//
// The law: fallback/SSR and initial page-only renders never parse or execute
// WebGPU shader/raycast/pointer-forwarder code until `navigator.gpu` exists
// and a canvas initializes.
//
// Ownership: `@petepetrash/munari/gpu`.

import type { SurfaceFinish } from '../primitives/surface/surfaceFinish'
import { createManifestMaterial, unlitSurfaceManifest } from './manifest'
import { isFinishMaterial, isManifestMaterial, type FinishModule } from './surfaceDom'
import type { GpuMaterial, GpuMaterialFactory, GpuRenderer } from './webgpu'

export { createManifestDriver } from './manifest'
export { clearCaptureHover, enterCaptureHover, installPointerGate, leaveCaptureToPage } from './gpuPointerGate'
export {
  advanceAndTickSurface,
  populateSurfaceGpuSlots,
  resolveSurfaceFactory,
  syncSurfaceGeometrySize,
  syncSurfaceShadowHandle,
} from './surfaceTick'
export {
  createGpuRenderer,
  createGpuSurfaceTexture,
  createPlaneGeometry,
  deformGpuGeometry,
  resolveFrameContext,
  resolveKeyPos,
  resolveShadowLight,
} from './webgpu'

export interface ActiveMaterialSlot {
  readonly isFinish: boolean
  readonly factory: GpuMaterialFactory | undefined
}

export interface SyncedMaterialSlot {
  readonly mat: GpuMaterial | null
  readonly active: ActiveMaterialSlot | null
}

/** Builds a finish, custom factory, or default unlit WebGPU material for one Surface. */
export function buildSurfaceMaterial(
  renderer: GpuRenderer,
  finish: SurfaceFinish | undefined,
  finishMod: FinishModule | null,
  factory: GpuMaterialFactory | undefined,
  invalidate: () => void,
): GpuMaterial | null {
  if (finish) {
    return finishMod ? finishMod.createGpuFinishMaterial(renderer, finish, invalidate) : null
  }
  if (factory) return factory.create(renderer)
  return createManifestMaterial(renderer, unlitSurfaceManifest)
}

function createSwappingMaterial<TUniforms>(
  current: GpuMaterial,
  next: GpuMaterial,
  onReady: () => void,
): GpuMaterial & { setUniforms?: (values: TUniforms) => void } {
  let active = current
  let pending: GpuMaterial | null = next
  let disposed = false
  let hasQueued = false
  let queuedValues: TUniforms | undefined

  const ready = next.ready.then(
    () => {
      if (disposed) return
      pending = null
      if (hasQueued && queuedValues !== undefined && isManifestMaterial<TUniforms>(next)) {
        next.setUniforms(queuedValues)
        hasQueued = false
        queuedValues = undefined
      }
      const prev = active
      active = next
      prev.dispose()
      onReady()
    },
    () => {
      if (disposed) return
      pending = null
      next.dispose()
    },
  )

  return {
    ready,
    isReady: () => active.isReady(),
    isPending: () => pending !== null,
    get usesDynamicFrameOffset() {
      return active.usesDynamicFrameOffset
    },
    get needsBackdrop() {
      return active.needsBackdrop
    },
    get deformsVertices() {
      return active.deformsVertices
    },
    get extraLocations() {
      return active.extraLocations
    },
    setUniforms(values: TUniforms) {
      if (pending) {
        hasQueued = true
        queuedValues = values
      }
      if (isManifestMaterial<TUniforms>(active)) active.setUniforms(values)
    },
    writeCustomUniforms: (data) => active.writeCustomUniforms(data),
    ensureBindGroup: (view, sampler) => active.ensureBindGroup(view, sampler),
    extraBindGroups: () => active.extraBindGroups?.() ?? [],
    pipelineFor: (colorWrite) => active.pipelineFor(colorWrite),
    getShadowMaskPipeline: (onReady?: () => void) => active.getShadowMaskPipeline?.(onReady) ?? null,
    updateFrameUniforms: (mvp, modelWorld, size, radii) => active.updateFrameUniforms(mvp, modelWorld, size, radii),
    dispose() {
      disposed = true
      active.dispose()
      pending?.dispose()
      pending = null
    },
  }
}

function updateExistingMaterial<TUniforms>(
  curMat: GpuMaterial,
  finish: SurfaceFinish | undefined,
  uniforms: TUniforms | undefined,
): void {
  if (finish && isFinishMaterial(curMat)) curMat.updateFinish(finish)
  else if (!finish && uniforms !== undefined && isManifestMaterial<TUniforms>(curMat)) curMat.setUniforms(uniforms)
}

function createNewMaterialSlot<TUniforms>(
  renderer: GpuRenderer,
  curMat: GpuMaterial | null,
  finish: SurfaceFinish | undefined,
  finishMod: FinishModule | null,
  effectiveFactory: GpuMaterialFactory | undefined,
  uniforms: TUniforms | undefined,
  invalidate: () => void,
): SyncedMaterialSlot {
  const isFin = Boolean(finish)
  const keepCur = Boolean(curMat?.isReady() && !isFin && effectiveFactory)
  if (!keepCur) curMat?.dispose()
  const nextMat = buildSurfaceMaterial(renderer, finish, finishMod, effectiveFactory, invalidate)
  const nextActive: ActiveMaterialSlot | null = nextMat ? { isFinish: isFin, factory: effectiveFactory } : null
  if (!nextMat) {
    if (keepCur) curMat?.dispose()
    invalidate()
    return { mat: null, active: null }
  }
  if (uniforms !== undefined && isManifestMaterial<TUniforms>(nextMat)) nextMat.setUniforms(uniforms)
  if (keepCur && curMat && !nextMat.isReady()) {
    invalidate()
    return { mat: createSwappingMaterial<TUniforms>(curMat, nextMat, invalidate), active: nextActive }
  }
  void nextMat.ready.then(invalidate, () => {})
  invalidate()
  return { mat: nextMat, active: nextActive }
}

/** Reconciles a Surface's material slot on prop/finish/uniform changes without leaking pipelines. */
export function syncSurfaceMaterialSlot<TUniforms>(params: {
  readonly renderer: GpuRenderer
  readonly curMat: GpuMaterial | null
  readonly active: ActiveMaterialSlot | null
  readonly finish: SurfaceFinish | undefined
  readonly finishMod: FinishModule | null
  readonly effectiveFactory: GpuMaterialFactory | undefined
  readonly uniforms: TUniforms | undefined
  readonly invalidate: () => void
}): SyncedMaterialSlot {
  const { renderer, curMat, active, finish, finishMod, effectiveFactory, uniforms, invalidate } = params
  const isFin = Boolean(finish)
  const kindChanged =
    !curMat || !active || active.isFinish !== isFin || (!isFin && active.factory !== effectiveFactory)
  if (!kindChanged && curMat) {
    updateExistingMaterial(curMat, finish, uniforms)
    invalidate()
    return { mat: curMat, active }
  }
  return createNewMaterialSlot(renderer, curMat, finish, finishMod, effectiveFactory, uniforms, invalidate)
}

export type GpuEngine = typeof import('./gpuEngine')
