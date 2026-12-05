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
  type SurfaceIdentity,
  type SurfaceReadiness,
} from '@munari/core'
import {
  applyPixelSnap,
  buildWorldAndMvp,
  coincidesWith,
  computeBasePose,
  computeBleedUvRect,
  isManifestMaterial,
  snapSurfacePose,
  syncPagePhase,
  syncUploadIfNeeded,
  type SurfaceProps,
  type SurfacePose,
  type SurfacePresentation,
} from './surfaceDom'
import type { RevealMember } from './surfaceRevealContext'
import type { SurfaceGpuState } from './surfaceResources'
import { retainSurfaceView, type SurfaceMaterialPresentation, type SurfaceMaterialSlot } from './surfaceMaterialSlot'
import type { Mat4 } from './math'
import type { HostInternal, SurfaceFrame, ViewportState } from './host'
import type { GpuEngine } from './gpuEngine'
import type { SurfaceLighting } from '../primitives/surface/surfaceLight'
import type {
  GpuDrawItem,
  GpuGeometry,
  GpuMaterial,
  GpuPassReceipt,
  GpuSurfaceTexture,
} from './webgpu'

// Wait ceiling for fresh capture after a lift request (`decisions.md #65`).
export const CURRENT_CAPTURE_WAIT_MS = 500

type DrawProps<T> = Pick<SurfaceProps<T>, 'onFrame' | 'shadow'> &
  Required<Pick<SurfaceProps<T>, 'resolution' | 'placement' | 'pixelSnap'>> & {
    readonly member?: RevealMember
    readonly liveRoot: HTMLElement | null
    readonly pageEl: HTMLElement | null
    readonly size: readonly [number, number]
    readonly bleed: readonly [number, number]
  }

interface SurfaceTick<T> {
  readonly frame: SurfaceFrame
  readonly props: DrawProps<T>
  readonly preReadRect?: DOMRect | null
  readonly source: DomTextureSource
  readonly state: SurfaceGpuState<T>
  readonly lighting: SurfaceLighting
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
  readonly engine: GpuEngine
  readonly internal: HostInternal
  readonly syncDomHold: () => void
  readonly reconcileWorkClaim: () => void
  readonly setFrameClaim: (active: boolean) => void
  readonly teardownResources: () => void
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

function updateSurfacePose<TUniforms>(
  tick: SurfaceTick<TUniforms>, geo: GpuGeometry, mat: GpuMaterial, crossing: CrossingState,
): SurfacePose {
  const { frame, props, preReadRect, source } = tick
  const { dtMs, elapsedMs, viewport } = frame
  const { placement, pageEl, size, pixelSnap, onFrame } = props
  const pageRect = preReadRect === undefined ? pageEl?.getBoundingClientRect() ?? null : preReadRect
  const basePose = computeBasePose(placement, pageRect, viewport, size)
  const matchesDom = placement === 'match-dom'
  syncPagePhase(source, placement, pageRect, viewport.dpr || 1)
  const initial = matchesDom ? basePose : tick.poseRef.current
  if (matchesDom) tick.poseRef.current = basePose
  let authored: SurfacePose | undefined

  const progress = crossing.ramp
  const easedProgress = crossingProgress(progress)
  if (onFrame) frame.usesViewport = true
  const keepGoing = onFrame?.({
    dtMs,
    elapsedMs,
    progress,
    easedProgress,
    phase: crossing.phase,
    presentation: tick.presentedRef.current,
    size,
    chrome: tick.state.upload.chrome,
    geometry: geo,
    material: mat,
    viewport,
    pageRect,
    basePose,
    get pose() {
      return authored ?? basePose
    },
    setPose: (p) => {
      authored = p
      tick.poseRef.current = p
    },
    snapPose: (x, y, mag) => snapSurfacePose(x, y, size, viewport, source, mag),
    deform: (place) => tick.engine.deformGpuGeometry(geo, size, place),
    setExtraAttribute: (slot, data) => geo.setExtraAttribute(slot, data),
    setUniforms: (values) => {
      if (isManifestMaterial<TUniforms>(mat)) mat.setUniforms(values)
    },
    setCustomUniforms: (data) => mat.writeCustomUniforms(data),
  })
  tick.setFrameClaim(keepGoing === true)
  // A match-dom pose at the page placement is where the page painted the
  // element, and the page paints on the device grid, so that pose lands
  // there whether or not the author set it. An authored pose that returned
  // to the placement and went unsnapped drew gpu-studio's card half a pixel
  // off at a y = 199.5 slot: 23,592 px against the page at DPR 1
  // (gate:handoff-fidelity, 2026-12-05). pixelSnap decides for every other
  // flat pose.
  const pose = authored ?? initial
  const showsPagePlacement = matchesDom && coincidesWith(pose, basePose)
  return applyPixelSnap(pose, pixelSnap || showsPagePlacement, size, viewport, source)
}

function appendSurfaceDraw<T>(
  tick: SurfaceTick<T>, tex: GpuSurfaceTexture, geo: GpuGeometry, materialSlot: SurfaceMaterialPresentation,
): void {
  const { frame, state, worldMat, invWorldMat } = tick
  const { dtMs, elapsedMs, viewport } = frame
  const { size, bleed } = tick.props
  const { shadow, upload: { chrome } } = state
  const mat = materialSlot.material
  const crossing = tick.crossingRef.current
  const ready = readinessSettled(tick.readinessRef.current)
  const poseToDraw = updateSurfacePose(tick, geo, mat, crossing)
  if (ready && crossing.phase === 'gl' && isOffscreenPose(poseToDraw, size, bleed, Boolean(shadow), viewport)) {
    return
  }
  const shown = materialSlot.shown
  frame.usesViewport ||= shown.kind === 'custom'
  frame.usesKeyLight ||= shown.kind === 'finish' || shadow !== null
  const mvp = buildWorldAndMvp(poseToDraw, viewport.viewProj, worldMat, invWorldMat)
  // Stage-1 'lifting' stays write-free (`decisions.md #29`); 'gl'/'landing' write color.
  const colorWrite = ready && crossing.phase !== 'lifting' && mat.isReady()
  const view = tex.view(shown.format)

  const cardItem: GpuDrawItem = {
    geometry: geo,
    material: mat,
    view,
    sampler: tex.sampler,
    modelWorld: worldMat,
    mvp,
    size,
    radii: chrome.radii,
    uvRect: computeBleedUvRect(size, bleed),
    colorWrite,
    onPassComplete(receipt) {
      recordPassEvidence(tick, tex, receipt)
      if (tick.mountedRef.current) tick.reconcileWorkClaim()
    },
  }

  const firstItem = frame.items.length
  if (shadow && crossing.phase !== 'lifting' && !crossingDraws(crossing.phase).page) {
    const light = tick.engine.resolveShadowLight(viewport, tick.lighting)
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
    if (shadowItems) frame.items.push(...shadowItems)
  }
  frame.items.push(cardItem)
  tick.props.member?.collect(frame.items, firstItem, cardItem)
}

function stepCrossingAtFrameStart<T>(tick: SurfaceTick<T>, mat: GpuMaterial, tex: GpuSurfaceTexture): CrossingState {
  const crossing = tick.crossingRef.current
  const { dtMs } = tick.frame
  if (crossing.phase === 'lifting') {
    const shadowReady = !tick.props.shadow || Boolean(tick.state.shadow?.isReady()) || crossing.heldMs >= CURRENT_CAPTURE_WAIT_MS
    const warmed = readinessSettled(tick.readinessRef.current) && mat.isReady() && tex.uploaded() && shadowReady
    const contentCurrent = crossing.heldMs >= CURRENT_CAPTURE_WAIT_MS || tex.uploadedRead() >= tick.askRead
    return crossingFrame(crossing, { presented: warmed ? 1 : 0, required: 1, contentCurrent }, dtMs)
  }
  if (crossing.phase === 'gl' || crossing.phase === 'landing') {
    return crossingFrame(crossing, { presented: 1, required: 1, contentCurrent: true }, dtMs)
  }
  return crossing
}

function recordPassEvidence<T>(tick: SurfaceTick<T>, tex: GpuSurfaceTexture, receipt: GpuPassReceipt): void {
  if (!tex.uploaded() || !surfaceEpochCurrent(tick.identityRef.current, tick.acquiredEpoch)) return
  const drawOrder = tick.frame.surfaceDrawOrder
  if (receipt.colorWritten && receipt.triangles > 0) drawOrder.set(tick.surfaceId, receipt.depth)
  const route = presentationRoute(
    { defaultFramebuffer: true, colorWrite: receipt.colorWritten, depthWrite: receipt.depth?.depthWrite ?? false, stencilWrite: false, drawable: receipt.triangles > 0 },
    true,
  )
  if (route === 'empty') return
  const readiness = tick.readinessRef.current
  tick.readinessRef.current = readinessProve(readiness, tick.surfaceId, readiness.lifetime)
  if (route === 'now' && tick.crossingRef.current.phase === 'gl' && tick.pageHeldRef.current) {
    tick.pageHeldRef.current = false
    tick.syncDomHold()
  }
}

function materialForCapture<T>(
  tick: SurfaceTick<T>, tex: GpuSurfaceTexture, slot: SurfaceMaterialSlot,
): SurfaceMaterialPresentation {
  const { state, source, props } = tick
  const previous = state.uploadedMaterial
  const capture = state.bodyCapture
  if (previous && capture) {
    const paint = source.currentPaint()
    if (!paint || paint.read < capture.read) return previous
    // Native capture can commit its canvas pixels one frame after the paint receipt (decision #60).
    if (source.drawTrailsPaint && capture.nativeFrame !== 'ready') {
      if (!capture.nativeFrame) {
        capture.nativeFrame = 'scheduled'
        requestAnimationFrame(() => {
          if (state.bodyCapture !== capture) return
          capture.nativeFrame = 'ready'
          tick.reconcileWorkClaim()
        })
        tick.reconcileWorkClaim()
      }
      return previous
    }
  }
  syncUploadIfNeeded(source, tex, props.resolution, props.liveRoot, state.upload)
  if (previous && capture && tex.uploadedRead() < capture.read) return previous
  if (capture) {
    state.bodyCapture = null
    tick.reconcileWorkClaim()
  }
  const shown = slot.shown
  if (shown !== previous?.shown && shown.material.isReady()) {
    state.uploadedMaterial = retainSurfaceView(shown)
    previous?.release()
  }
  return slot
}

/** Runs per-Surface crossing step, readiness proof, and GPU draw-item generation inside `Surface.tick`. */
export function advanceAndTickSurface<T>(tick: SurfaceTick<T>): void {
  const { state, crossingRef } = tick
  const { tex, geo, materialSlot } = state
  if (!tex || !geo || !materialSlot) {
    tick.setFrameClaim(false)
    return
  }
  const presentation = materialForCapture(tick, tex, materialSlot)
  const nextCrossing = stepCrossingAtFrameStart(tick, presentation.material, tex)
  if (nextCrossing !== crossingRef.current) {
    const prevPhase = crossingRef.current.phase
    crossingRef.current = nextCrossing
    if (nextCrossing.phase === 'page' && prevPhase === 'landing') {
      tick.pageHeldRef.current = true
      tick.syncDomHold()
    }
    tick.reconcileWorkClaim()
  }
  if (!crossingDraws(crossingRef.current.phase).gl) {
    tick.setFrameClaim(false)
    tick.reconcileWorkClaim()
    if (!tick.inSceneRef.current && crossingRef.current.phase === 'page') {
      tick.internal.deferPostRender(() => {
        if (!tick.inSceneRef.current && crossingRef.current.phase === 'page') tick.teardownResources()
      })
    }
    return
  }
  appendSurfaceDraw(tick, tex, geo, presentation)
}
