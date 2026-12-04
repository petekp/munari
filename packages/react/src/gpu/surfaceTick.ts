// Per-frame WebGPU Surface tick helper — builds SurfaceFrameContext, runs
// user `onFrame`, updates pixel-snapped MVP matrices, and emits the draw item.
//
// Ownership: `@petepetrash/munari/gpu` (`Surface.tsx` delegates `tick()` here).

import {
  crossingDraws,
  crossingFrame,
  crossingProgress,
  presentationRoute,
  readinessProve,
  readinessSettled,
  surfaceEpochCurrent,
  type CrossingState,
  type DomTextureSource,
  type SurfaceChrome,
  type SurfaceIdentity,
  type SurfaceReadiness,
} from '@munari/core'
import {
  applyPixelSnap,
  buildWorldAndMvp,
  computeBasePose,
  computeBleedUvRect,
  isManifestMaterial,
  snapSurfacePose,
  syncUploadIfNeeded,
  type FinishModule,
  type ShadowModule,
  type SurfaceFrameContext,
  type SurfacePose,
  type SurfacePresentation,
} from './surfaceDom'
import type { SurfaceFinish } from '../primitives/surface/surfaceFinish'
import type { SurfaceGpuState } from './surfaceResources'
import { observeMaterialReadiness } from './surfaceSlots'
import type { Mat4 } from './math'
import type { HostInternal, RegisteredSurface, ViewportState } from './host'
import { usesUnlitSurfaceShader, type ManifestDriver, type MaterialManifest } from './manifest'
import type { GpuEngine } from './gpuEngine'
import type { SurfaceLighting } from '../primitives/surface/surfaceLight'
import type { GpuSurfaceShadowHandle, SurfaceShadowOptions } from './surfaceShadow'
import type {
  GpuDrawItem,
  GpuGeometry,
  GpuMaterial,
  GpuMaterialFactory,
  GpuPassReceipt,
  GpuRenderer,
  GpuSurfaceTexture,
} from './webgpu'

// Wait ceiling for fresh capture after a lift request (`decisions.md #65`).
export const CURRENT_CAPTURE_WAIT_MS = 500

export interface GeoMeta {
  readonly w: number
  readonly h: number
  readonly sx: number
  readonly sy: number
  readonly bx: number
  readonly by: number
}

export function syncSurfaceGeometrySize(
  engine: Pick<GpuEngine, 'createPlaneGeometry'>,
  renderer: GpuRenderer,
  geoRef: { current: GpuGeometry | null },
  geoMetaRef: { current: GeoMeta | null },
  next: GeoMeta,
): boolean {
  const curGeo = geoRef.current
  const prev = geoMetaRef.current
  if (!curGeo) return false
  if (prev && prev.w === next.w && prev.h === next.h && prev.sx === next.sx && prev.sy === next.sy && prev.bx === next.bx && prev.by === next.by) {
    return false
  }
  curGeo.dispose()
  geoRef.current = engine.createPlaneGeometry(renderer.device, next.w, next.h, next.sx, next.sy, next.bx, next.by)
  geoMetaRef.current = next
  return true
}

export interface ManifestDriverCache<TUniforms> {
  material: MaterialManifest<TUniforms>
  driver: ManifestDriver<TUniforms>
}

export function resolveSurfaceFactory<TUniforms>(
  engine: GpuEngine,
  factoryProp: GpuMaterialFactory | undefined,
  materialProp: MaterialManifest<TUniforms> | undefined,
  cacheRef: { current: ManifestDriverCache<TUniforms> | null },
): GpuMaterialFactory | undefined {
  if (factoryProp) return factoryProp
  if (!materialProp) return undefined
  if (cacheRef.current?.material !== materialProp) {
    cacheRef.current = { material: materialProp, driver: engine.createManifestDriver(materialProp) }
  }
  return cacheRef.current.driver.factory
}

/** Synchronizes a Surface's lazy grounded shadow handle against current options. */
export function syncSurfaceShadowHandle(
  current: GpuSurfaceShadowHandle | null,
  renderer: GpuRenderer,
  shadow: boolean | SurfaceShadowOptions | undefined,
  shadowMod: ShadowModule | null,
  invalidate: () => void,
): GpuSurfaceShadowHandle | null {
  if (!shadow || !shadowMod) {
    current?.dispose()
    invalidate()
    return null
  }
  if (current) {
    current.updateOptions(shadow)
    invalidate()
    return current
  }
  const nextShadow = shadowMod.createGpuSurfaceShadow(renderer, shadow, invalidate)
  void nextShadow.ready.then(invalidate, () => {})
  return nextShadow
}

export interface SurfaceTickInput<TUniforms> {
  readonly dtMs: number
  readonly elapsedMs: number
  readonly viewport: ViewportState
  readonly src: DomTextureSource
  readonly tex: GpuSurfaceTexture
  readonly geo: GpuGeometry
  readonly mat: GpuMaterial
  readonly placement: 'match-dom' | 'manual'
  readonly pageEl: HTMLElement | null
  readonly preReadRect?: DOMRect | null
  readonly size: readonly [number, number]
  readonly bleed: readonly [number, number]
  readonly pixelSnap: boolean
  readonly bleedUvRect: readonly [number, number, number, number]
  readonly shadow: GpuSurfaceShadowHandle | null
  readonly lighting: SurfaceLighting
  readonly viewFmt: 'rgba8unorm' | 'rgba8unorm-srgb'
  readonly chrome: SurfaceChrome
  readonly crossing: CrossingState
  readonly presentation: SurfacePresentation
  readonly ready: boolean
  readonly pose: SurfacePose
  readonly setPose: (pose: SurfacePose) => void
  readonly worldMat: Mat4
  readonly invWorldMat: Mat4
  readonly engine: Pick<GpuEngine, 'deformGpuGeometry' | 'resolveShadowLight'>
  readonly onFrame?: (ctx: SurfaceFrameContext<TUniforms>) => boolean | void
  readonly setFrameClaim: (active: boolean) => void
  readonly deformedRef?: { current: boolean }
  readonly onPassComplete: (receipt: GpuPassReceipt) => void
}

function isOffscreenPose(
  pose: SurfacePose,
  size: readonly [number, number],
  bleed: readonly [number, number],
  hasShadow: boolean,
  viewport: ViewportState,
): boolean {
  if ((pose.z ?? 0) !== 0) return false
  const halfExtent =
    Math.hypot(size[0] * Math.abs(pose.sx ?? 1), size[1] * Math.abs(pose.sy ?? 1)) * 0.5 +
    Math.max(bleed[0], bleed[1]) +
    (hasShadow ? 128 : 16)
  return (
    pose.x + halfExtent < -viewport.width / 2 ||
    pose.x - halfExtent > viewport.width / 2 ||
    pose.y + halfExtent < -viewport.height / 2 ||
    pose.y - halfExtent > viewport.height / 2
  )
}

/** Runs one WebGPU Surface tick and returns one or more draw items (optional shadows + card). */
export function runSurfaceTick<TUniforms>(
  input: SurfaceTickInput<TUniforms>,
): GpuDrawItem | readonly GpuDrawItem[] | null {
  const {
    dtMs,
    elapsedMs,
    viewport,
    src,
    tex,
    geo,
    mat,
    placement,
    pageEl,
    preReadRect,
    size,
    bleed,
    pixelSnap,
    bleedUvRect,
    shadow,
    lighting,
    viewFmt,
    chrome,
    crossing,
    presentation,
    ready,
    pose,
    setPose,
    worldMat,
    invWorldMat,
    onFrame,
    setFrameClaim,
    onPassComplete,
  } = input

  const pageRect = preReadRect !== undefined ? preReadRect : pageEl ? pageEl.getBoundingClientRect() : null
  const basePose = computeBasePose(placement, pageRect, viewport, size)
  let nextPose = placement === 'match-dom' ? basePose : pose
  if (placement === 'match-dom') setPose(nextPose)
  let wrotePoseThisFrame = false
  let deformedThisFrame = false

  const progress = crossing.ramp
  const easedProgress = crossingProgress(progress)
  const keepGoing = onFrame?.({
    dtMs,
    elapsedMs,
    progress,
    easedProgress,
    phase: crossing.phase,
    presentation,
    size,
    chrome,
    geometry: geo,
    material: mat,
    viewport,
    pageRect,
    basePose,
    get pose() {
      return wrotePoseThisFrame ? nextPose : basePose
    },
    setPose: (p) => {
      nextPose = p
      wrotePoseThisFrame = true
      setPose(p)
    },
    snapPose: (x, y, mag) => snapSurfacePose(x, y, size, viewport, src, mag),
    deform: (place) => {
      deformedThisFrame = true
      input.engine.deformGpuGeometry(geo, size, place)
    },
    setExtraAttribute: (slot, data) => geo.setExtraAttribute(slot, data),
    setUniforms: (values) => {
      if (isManifestMaterial<TUniforms>(mat)) mat.setUniforms(values)
    },
    setCustomUniforms: (data) => mat.writeCustomUniforms(data),
  })
  if (input.deformedRef) {
    input.deformedRef.current = deformedThisFrame || Boolean(mat.deformsVertices)
  }
  setFrameClaim(keepGoing === true)

  const poseToDraw = applyPixelSnap(nextPose, pixelSnap, size, viewport, src)
  // Cull settled flat/unshifted surfaces outside the active canvas window.
  if (ready && crossing.phase === 'gl' && isOffscreenPose(poseToDraw, size, bleed, Boolean(shadow), viewport)) {
    return null
  }
  const mvp = buildWorldAndMvp(poseToDraw, viewport.viewProj, worldMat, invWorldMat)
  // Stage-1 'lifting' stays write-free (`decisions.md #29`); 'gl'/'landing' write color.
  const colorWrite = ready && crossing.phase !== 'lifting' && mat.isReady()
  const view = tex.view(viewFmt)

  const cardItem: GpuDrawItem = {
    geometry: geo,
    material: mat,
    view,
    sampler: tex.sampler,
    modelWorld: worldMat,
    mvp,
    size,
    radii: chrome.radii,
    uvRect: bleedUvRect,
    colorWrite,
    onPassComplete,
  }

  if (shadow && crossing.phase !== 'lifting' && !crossingDraws(crossing.phase).page) {
    const light = input.engine.resolveShadowLight(viewport, lighting)
    const shadowItems = shadow.updateDrawItem({
      size,
      viewportSize: [viewport.width, viewport.height],
      camera: [viewport.cameraZ, viewport.dpr, elapsedMs * 0.001, dtMs * 0.001],
      radii: chrome.radii,
      shadowLayers: chrome.shadow,
      pose: poseToDraw,
      light,
      viewProj: viewport.viewProj,
      view,
      sampler: tex.sampler,
      colorWrite,
      cardMaterial: mat,
      cardGeo: geo,
      worldMat,
    })
    if (shadowItems && shadowItems.length > 0) return [...shadowItems, cardItem]
  }
  return cardItem
}

/** Lazily allocates texture, geometry, shadow, and material slots once `GpuRenderer` is active. */
export function populateSurfaceGpuSlots<TUniforms>(params: {
  readonly state: SurfaceGpuState<TUniforms>
  readonly renderer: GpuRenderer
  readonly engine: GpuEngine
  readonly size: readonly [number, number]
  readonly segments: readonly [number, number]
  readonly bleed: readonly [number, number]
  readonly shadow: boolean | SurfaceShadowOptions | undefined
  readonly shadowMod: ShadowModule | null
  readonly finish: SurfaceFinish | undefined
  readonly finishMod: FinishModule | null
  readonly materialFactory: GpuMaterialFactory | undefined
  readonly materialProp: MaterialManifest<TUniforms> | undefined
  readonly uniforms: TUniforms | undefined
  readonly invalidate: () => void
  readonly onReadyChange: () => void
  readonly onMaterialRejected: () => void
}): void {
  const { state, renderer, engine, size, segments, bleed, invalidate, onReadyChange } = params
  if (state.tex) return
  const [w, h] = size
  const [sx, sy] = segments
  const [bx, by] = bleed
  state.tex = engine.createGpuSurfaceTexture(renderer)
  state.geo = engine.createPlaneGeometry(renderer.device, w, h, sx, sy, bx, by)
  state.geoMeta = { w, h, sx, sy, bx, by }
  if (!state.mat) {
    const cacheBox = { current: state.manifestCache }
    const factory = resolveSurfaceFactory(engine, params.materialFactory, params.materialProp, cacheBox)
    state.manifestCache = cacheBox.current
    state.mat = engine.buildSurfaceMaterial(renderer, params.finish, params.finishMod, factory, invalidate)
    state.activeMat = state.mat ? { isFinish: Boolean(params.finish), factory } : null
    if (state.mat && state.activeMat) {
      if (params.uniforms !== undefined && isManifestMaterial<TUniforms>(state.mat)) {
        state.mat.setUniforms(params.uniforms)
      }
      observeMaterialReadiness(state.mat, state.activeMat, () => {
        state.shadow?.prewarmDeformed(state.mat, state.geo)
        onReadyChange()
      }, params.onMaterialRejected)
    }
  }
  if (!state.shadow && params.shadow && params.shadowMod) {
    state.shadow = params.shadowMod.createGpuSurfaceShadow(renderer, params.shadow, onReadyChange)
    state.shadow.prewarmDeformed(state.mat, state.geo)
    void state.shadow.ready.then(onReadyChange, onReadyChange)
  } else {
    state.shadow?.prewarmDeformed(state.mat, state.geo)
  }
  state.upload.lastPaint = -1
}

function stepCrossingAtFrameStart(params: {
  readonly crossing: CrossingState
  readonly readiness: SurfaceReadiness
  readonly mat: GpuMaterial
  readonly tex: GpuSurfaceTexture
  readonly hasShadow: boolean
  readonly shadow: { readonly isReady: () => boolean } | null
  readonly askRead: number
  readonly dtMs: number
}): CrossingState {
  const { crossing, readiness, mat, tex, hasShadow, shadow, askRead, dtMs } = params
  if (crossing.phase === 'lifting') {
    const shadowReady = !hasShadow || Boolean(shadow?.isReady()) || crossing.heldMs >= CURRENT_CAPTURE_WAIT_MS
    const warmed = readinessSettled(readiness) && mat.isReady() && tex.uploaded() && shadowReady
    const contentCurrent = crossing.heldMs >= CURRENT_CAPTURE_WAIT_MS || tex.uploadedRead() >= askRead
    return crossingFrame(crossing, { presented: warmed ? 1 : 0, required: 1, contentCurrent }, dtMs)
  }
  if (crossing.phase === 'gl' || crossing.phase === 'landing') {
    return crossingFrame(crossing, { presented: 1, required: 1, contentCurrent: true }, dtMs)
  }
  return crossing
}

function recordPassEvidence(params: {
  readonly receipt: GpuPassReceipt
  readonly tex: GpuSurfaceTexture
  readonly identity: SurfaceIdentity
  readonly acquiredEpoch: number
  readonly presenterKey: string
  readonly crossing: CrossingState
  readonly readiness: SurfaceReadiness
}): { readonly readiness: SurfaceReadiness; readonly releasePageHold: boolean } | null {
  if (!params.tex.uploaded()) return null
  const route = presentationRoute(
    {
      defaultFramebuffer: true,
      colorWrite: params.receipt.colorWritten,
      depthWrite: false,
      stencilWrite: false,
      drawable: params.receipt.triangles > 0,
    },
    true,
  )
  if (route === 'empty') return null
  if (!surfaceEpochCurrent(params.identity, params.acquiredEpoch)) return null
  const nextReadiness = readinessProve(params.readiness, params.presenterKey, params.readiness.lifetime)
  const releasePageHold = route === 'now' && params.crossing.phase === 'gl'
  return { readiness: nextReadiness, releasePageHold }
}

/** Runs per-Surface crossing step, readiness proof, and GPU draw-item generation inside `Surface.tick`. */
export function advanceAndTickSurface<TUniforms>(params: {
  readonly dtMs: number
  readonly elapsedMs: number
  readonly viewport: ViewportState
  readonly preReadRect?: DOMRect | null
  readonly src: DomTextureSource
  readonly g: SurfaceGpuState<TUniforms>
  readonly resolution: 'auto' | 'max' | number
  readonly liveRoot: HTMLDivElement | null
  readonly pageEl: HTMLDivElement | null
  readonly size: readonly [number, number]
  readonly bleed: readonly [number, number]
  readonly placement: 'match-dom' | 'manual'
  readonly pixelSnap: boolean
  readonly lighting: SurfaceLighting
  readonly viewFmt: 'rgba8unorm' | 'rgba8unorm-srgb'
  readonly hasShadow: boolean
  readonly askRead: number
  readonly acquiredEpoch: number
  readonly surfaceId: string
  readonly inSceneRef: { readonly current: boolean }
  readonly mountedRef: { readonly current: boolean }
  readonly crossingRef: { current: CrossingState }
  readonly pageHeldRef: { current: boolean }
  readonly identityRef: { readonly current: SurfaceIdentity }
  readonly readinessRef: { current: SurfaceReadiness }
  readonly presentedRef: { readonly current: SurfacePresentation }
  readonly poseRef: { current: SurfacePose }
  readonly worldMat: Mat4
  readonly invWorldMat: Mat4
  readonly deformedRef?: { current: boolean }
  readonly engine: GpuEngine
  readonly internal: HostInternal
  readonly onFrame?: (ctx: SurfaceFrameContext<TUniforms>) => boolean | void
  readonly syncDomHold: () => void
  readonly reconcileWorkClaim: () => void
  readonly setFrameClaim: (active: boolean) => void
  readonly teardownResources: () => void
}): ReturnType<RegisteredSurface['tick']> {
  const { g, src, crossingRef, readinessRef } = params
  const { tex, geo, mat } = g
  if (!tex || !geo || !mat) {
    params.setFrameClaim(false)
    return null
  }
  syncUploadIfNeeded(src, tex, params.resolution, params.liveRoot, g.upload)
  const nextCrossing = stepCrossingAtFrameStart({
    crossing: crossingRef.current,
    readiness: readinessRef.current,
    mat,
    tex,
    hasShadow: params.hasShadow,
    shadow: g.shadow,
    askRead: params.askRead,
    dtMs: params.dtMs,
  })
  if (nextCrossing !== crossingRef.current) {
    const prevPhase = crossingRef.current.phase
    crossingRef.current = nextCrossing
    if (nextCrossing.phase === 'page' && prevPhase === 'landing') {
      params.pageHeldRef.current = true
      params.syncDomHold()
    }
    params.reconcileWorkClaim()
  }
  if (!crossingDraws(crossingRef.current.phase).gl) {
    params.setFrameClaim(false)
    params.reconcileWorkClaim()
    if (!params.inSceneRef.current && crossingRef.current.phase === 'page') {
      params.internal.deferPostRender(() => {
        if (!params.inSceneRef.current && crossingRef.current.phase === 'page') params.teardownResources()
      })
    }
    return null
  }
  const items = runSurfaceTick({
    dtMs: params.dtMs,
    elapsedMs: params.elapsedMs,
    viewport: params.viewport,
    src,
    tex,
    geo,
    mat,
    placement: params.placement,
    pageEl: params.pageEl,
    preReadRect: params.preReadRect,
    size: params.size,
    bleed: params.bleed,
    pixelSnap: params.pixelSnap,
    bleedUvRect: computeBleedUvRect(params.size, params.bleed),
    shadow: g.shadow,
    lighting: params.lighting,
    viewFmt: params.viewFmt,
    chrome: g.upload.chrome,
    crossing: crossingRef.current,
    presentation: params.presentedRef.current,
    ready: readinessSettled(readinessRef.current),
    pose: params.poseRef.current,
    setPose: (p) => { params.poseRef.current = p },
    worldMat: params.worldMat,
    invWorldMat: params.invWorldMat,
    engine: params.engine,
    onFrame: params.onFrame,
    setFrameClaim: params.setFrameClaim,
    deformedRef: params.deformedRef,
    onPassComplete(receipt) {
      const ev = recordPassEvidence({
        receipt,
        tex,
        identity: params.identityRef.current,
        acquiredEpoch: params.acquiredEpoch,
        presenterKey: params.surfaceId,
        crossing: crossingRef.current,
        readiness: readinessRef.current,
      })
      if (ev) {
        readinessRef.current = ev.readiness
        if (ev.releasePageHold && params.pageHeldRef.current) {
          params.pageHeldRef.current = false
          params.syncDomHold()
        }
      }
      if (params.mountedRef.current) params.reconcileWorkClaim()
    },
  })
  if (params.onFrame) params.internal.scrollDependency = 'viewport'
  else if (items && params.internal.scrollDependency !== 'viewport') {
    const stockFinish = g.activeMat?.isFinish
    const customShader = !stockFinish && !usesUnlitSurfaceShader(mat)
    if (customShader) params.internal.scrollDependency = 'viewport'
    else if (stockFinish || g.shadow) params.internal.scrollDependency = 'key'
  }
  return items
}
