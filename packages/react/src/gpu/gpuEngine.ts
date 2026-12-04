// Lazy WebGPU engine bundle — groups pipeline compilation, geometry buffers,
// material manifest drivers, pointer raycasting, and hover bridging behind a
// single `import('./gpuEngine')` split in `SurfaceCanvas`.
//
// The law: fallback/SSR and initial page-only renders never parse or execute
// WebGPU shader/raycast/pointer-forwarder code until `navigator.gpu` exists
// and a canvas initializes.
//
// Ownership: `@petepetrash/munari/gpu`.

import { cameraDistance } from '@munari/core'
import type { SurfaceFinish } from '../primitives/surface/surfaceFinish'
import { createManifestMaterial, unlitSurfaceManifest } from './manifest'
import { mat4FromPositionEulerScale, mat4Invert, mat4Multiply, mat4PerspectiveZeroToOne } from './math'
import { computeScrollWindow, type ScrollWindowBox } from './scrollWindow'
import { observeMaterialReadiness } from './surfaceSlots'
import { isFinishMaterial, isManifestMaterial, type FinishModule } from './surfaceDom'
import { hostInternals, type GpuHost } from './host'
import { FRAME_KEY_BRIGHTNESS, resolveFrameContext } from './gpuGeometry'
import type { GpuDrawItem, GpuMaterial, GpuMaterialFactory, GpuRenderer } from './webgpu'

export { createManifestDriver } from './manifest'
export { createProximityTracker } from './proximity'
export { exclusiveContentRefusal, observeExclusiveContent, requestGpuCrossing } from './surfaceContent'
export { clearCapturePointerMirror, registerPointerLifecycleBridge, syncLiftingSnapshot, syncSurfaceDomHold } from './surfaceDomHold'
export { clearSurfaceGpuSlots, needsSurfaceWorkClaim, startSurfaceSlots, updateSurfaceGeometry, updateSurfaceMaterial, updateSurfaceShadow } from './surfaceSlots'

export function syncScrollViewport(params: {
  readonly hostEl: HTMLElement
  readonly canvasEl: HTMLCanvasElement
  readonly host: GpuHost
  readonly renderer: GpuRenderer | null
  readonly overscan: number
  readonly fov: number
  readonly stateBox: ScrollWindowBox
  readonly applyStyle: boolean
}): boolean {
  const { hostEl, canvasEl, host, renderer, overscan, fov, stateBox, applyStyle } = params
  const { viewport } = host
  const wrapperRect = hostEl.getBoundingClientRect()
  const previousBounds = stateBox.lastObservedBounds ?? wrapperRect
  // A draw can see a scroll offset before the browser delivers its scroll event.
  if (!applyStyle || !stateBox.lastObservedBounds) stateBox.lastObservedBounds = wrapperRect
  const next = computeScrollWindow(wrapperRect, window.innerWidth, window.innerHeight, overscan, stateBox.current)
  const win = applyStyle || !stateBox.current ? next.state : stateBox.current
  if (applyStyle && next.changed) {
    stateBox.current = next.state
    if (next.state.active) {
      canvasEl.style.width = `${next.state.width}px`
      canvasEl.style.height = `${next.state.height}px`
      canvasEl.style.transform = `translate3d(${next.state.x}px, ${next.state.y}px, 0)`
      canvasEl.style.willChange = 'transform'
    } else {
      canvasEl.style.width = '100%'
      canvasEl.style.height = '100%'
      canvasEl.style.transform = ''
      canvasEl.style.willChange = ''
    }
  }
  const width = Math.max(1, win.width)
  const height = Math.max(1, win.height)
  const dpr = window.devicePixelRatio || 1
  const camZ = cameraDistance(height, fov)
  viewport.left = wrapperRect.left + hostEl.clientLeft + win.x
  viewport.top = wrapperRect.top + hostEl.clientTop + win.y
  viewport.width = width
  viewport.height = height
  viewport.dpr = dpr
  viewport.fov = fov
  viewport.cameraZ = camZ
  const proj = mat4PerspectiveZeroToOne(fov, width / height, 1, camZ * 3, viewport.proj)
  const view = mat4FromPositionEulerScale(0, 0, -camZ, 0, 0, 0, 1, 1, 1, viewport.view)
  mat4Multiply(proj, view, viewport.viewProj)
  mat4Invert(viewport.viewProj, viewport.invViewProj)
  renderer?.resize(width * dpr, height * dpr)
  if (applyStyle || next.changed) return next.changed
  const internal = hostInternals.get(host)
  if (!internal?.surfaces.size) return false
  if (!win.active) return true
  const moved = wrapperRect.left !== previousBounds.left || wrapperRect.top !== previousBounds.top
  return moved && internal.scrollDependency !== 'none'
}

export function drawSurfaceFrame(
  host: GpuHost, renderer: GpuRenderer, dtMs: number, frameTail: Float32Array<ArrayBuffer>,
): void {
  const internal = hostInternals.get(host)
  const elapsedMs = host.elapsedMs
  const items: GpuDrawItem[] = []
  if (internal) {
    const surfaces = [...internal.surfaces.values()]
    const rects = surfaces.map(surface => surface.pageEl()?.getBoundingClientRect() ?? null)
    surfaces.forEach((surface, index) => {
      const item = surface.tick(dtMs, elapsedMs, host.viewport, rects[index])
      if (!item) return
      if ('length' in item) items.push(...item)
      else items.push(item)
    })
  }
  const frame = resolveFrameContext(host.viewport, host.lighting, elapsedMs, dtMs, frameTail)
  renderer.render(items, frame)
  if (internal?.scrollDependency === 'key' && frame.tail[FRAME_KEY_BRIGHTNESS] === 0) internal.scrollDependency = 'none'
}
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
  rejectedMaterial?: GpuMaterial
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
  onMaterialRejected?: () => void,
): SyncedMaterialSlot {
  const isFin = Boolean(finish)
  const keepCur = Boolean(curMat?.isReady() && !isFin && effectiveFactory)
  if (!keepCur) curMat?.dispose()
  const nextMat = buildSurfaceMaterial(renderer, finish, finishMod, effectiveFactory, invalidate)
  if (!nextMat) {
    if (keepCur) curMat?.dispose()
    invalidate()
    return { mat: null, active: null }
  }
  const nextActive: ActiveMaterialSlot = { isFinish: isFin, factory: effectiveFactory }
  if (uniforms !== undefined && isManifestMaterial<TUniforms>(nextMat)) nextMat.setUniforms(uniforms)
  if (keepCur && curMat && !nextMat.isReady()) {
    invalidate()
    return { mat: createSwappingMaterial<TUniforms>(curMat, nextMat, invalidate), active: nextActive }
  }
  observeMaterialReadiness(nextMat, nextActive, invalidate, onMaterialRejected)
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
  readonly onMaterialRejected?: () => void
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
  return createNewMaterialSlot(renderer, curMat, finish, finishMod, effectiveFactory, uniforms, invalidate, params.onMaterialRejected)
}

export type GpuEngine = typeof import('./gpuEngine')
