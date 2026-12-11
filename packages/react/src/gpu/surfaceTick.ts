// Per-frame WebGPU Surface tick helper — builds SurfaceFrameContext, runs
// user `onFrame`, updates pixel-snapped MVP matrices, and emits the draw item.
//
// Ownership: `@petepetrash/munari/gpu` (`Surface.tsx` delegates `tick()` here).

import {
  captureWaitOver,
  chromeEquals,
  crossingDraws,
  crossingFrame,
  crossingProgress,
  presentationRoute,
  readinessProve,
  readinessSettled,
  measureSurfaceChrome,
  surfaceEpochCurrent,
  type CrossingState,
  type DomTextureSource,
  type LandingRect,
} from '@munari/core'
import {
  buildWorldAndMvp,
  coincidesWith,
  computeBasePose,
  computeBleedUvRect,
  isManifestMaterial,
  storeUploadsMips,
  syncUploadIfNeeded,
  uploadNewPaint,
  type SurfacePose,
} from './surfaceDom'
import { applyPixelSnap, snapSurfacePose } from './surfacePixelSnap'
import { usesUnlitSurfaceShader } from './manifest'
import { landingCover, landingPageBox } from './surfaceLanding'
import { materialFailed } from './surfaceStatus'
import type { SurfaceRuntime } from './surfaceRuntime'
import { awaitsCapture, dropPadHold, landPadHold } from './surfacePadHold'
import { retainSurfaceView, type SurfaceMaterialPresentation, type SurfaceMaterialSlot } from './surfaceMaterialSlot'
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

interface SurfaceTick<T> {
  readonly frame: SurfaceFrame
  readonly preReadRect?: DOMRect | null
  readonly source: DomTextureSource
  readonly surface: SurfaceRuntime<T>
  readonly lighting: SurfaceLighting
  /** The identity epoch of the registration this tick serves; a receipt from an earlier one proves nothing. */
  readonly acquiredEpoch: number
  readonly engine: GpuEngine
  readonly internal: HostInternal
}

function isOffscreenPose(
  pose: SurfacePose,
  size: readonly [number, number],
  apron: number,
  hasShadow: boolean,
  viewport: ViewportState,
): boolean {
  if ((pose.z ?? 0) !== 0) return false
  const halfExtent =
    Math.hypot(size[0] * Math.abs(pose.sx ?? 1), size[1] * Math.abs(pose.sy ?? 1)) * 0.5 +
    apron +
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
) {
  const { frame, preReadRect, source, surface } = tick
  const { dtMs, elapsedMs, viewport } = frame
  const { placement, pageEl, size, pixelSnap, onFrame } = surface.props
  const pageRect = preReadRect === undefined ? pageEl?.getBoundingClientRect() ?? null : preReadRect
  const basePose = computeBasePose(placement, pageRect, viewport, size)
  const matchesDom = placement === 'match-dom'
  const initial = matchesDom ? basePose : surface.pose
  if (matchesDom) surface.pose = basePose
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
    presentation: surface.presented,
    size,
    chrome: surface.gpu.upload.chrome,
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
      surface.pose = p
    },
    snapPose: (x, y, mag) => snapSurfacePose(x, y, size, viewport, source, mag),
    deform: (place) => {
      surface.gpu.planeShape.place = place
      tick.engine.deformGpuGeometry(geo, size, place)
    },
    setExtraAttribute: (slot, data) => {
      surface.gpu.planeShape.extra.set(slot, { data, vertexCount: geo.vertexCount })
      geo.setExtraAttribute(slot, data)
    },
    setUniforms: (values) => {
      if (isManifestMaterial<TUniforms>(mat)) mat.setUniforms(values)
    },
    setCustomUniforms: (data) => mat.writeCustomUniforms(data),
  })
  surface.setFrameClaim(keepGoing === true)
  // A match-dom pose at the page placement is where the page painted the
  // element, and the page paints on the device grid, so that pose lands
  // there whether or not the author set it. An authored pose that returned
  // to the placement and went unsnapped drew gpu-studio's card half a pixel
  // off at a y = 199.5 slot: 23,592 px against the page at DPR 1
  // (gate:handoff-fidelity, 2026-12-05). pixelSnap decides for every other
  // flat pose.
  const pose = authored ?? initial
  const showsPagePlacement = matchesDom && coincidesWith(pose, basePose)
  return { pose: applyPixelSnap(pose, pixelSnap || showsPagePlacement, size, viewport, source), pageRect }
}

// A Surface whose page copy still shows on the canvas keeps its draws in the frame, so it takes part in the landing law
// and its wait clock runs on (decisions.md #111).
function culledOffCanvas<T>(
  surface: SurfaceRuntime<T>, pose: SurfacePose, pageRect: DOMRect | null, apron: readonly [number, number], viewport: ViewportState,
): boolean {
  if (surface.crossing.phase !== 'gl') return false
  if (!isOffscreenPose(pose, surface.props.size, Math.max(...apron), Boolean(surface.gpu.shadow), viewport)) return false
  return !(surface.pageHeld && landingPageBox(pageRect, viewport))
}

// A draw that covers none of the canvas shows nothing, so it cannot be the color draw that releases the page: it stays
// write-free and the page copy stands in until the Surface draws where it shows (decisions.md #111).
function heldCover<T>(surface: SurfaceRuntime<T>, mvp: Float32Array, apron: readonly [number, number], viewport: ViewportState) {
  if (!surface.pageHeld) return { cover: null, heldOffCanvas: false }
  const [width, height] = surface.props.size
  const cover = landingCover(mvp, width + 2 * apron[0], height + 2 * apron[1], viewport)
  return { cover, heldOffCanvas: cover === null }
}

function appendSurfaceDraw<T>(
  tick: SurfaceTick<T>, tex: GpuSurfaceTexture, geo: GpuGeometry, materialSlot: SurfaceMaterialPresentation,
): void {
  const { frame, surface } = tick
  const { worldMat, invWorldMat } = surface
  const { dtMs, elapsedMs, viewport } = frame
  const { size, renderOrder } = surface.props
  const { shadow, upload: { chrome }, geometryParameters } = surface.gpu
  const apron = geometryParameters ? [geometryParameters[4], geometryParameters[5]] as const : NO_APRON
  const mat = materialSlot.material
  const crossing = surface.crossing
  const ready = readinessSettled(surface.readiness)
  const { pose: poseToDraw, pageRect } = updateSurfacePose(tick, geo, mat, crossing)
  const shown = materialSlot.shown
  const paintOrigin = tex.origin()
  if (ready && culledOffCanvas(surface, poseToDraw, pageRect, apron, viewport)) {
    surface.landingWait.since = null
    surface.landingWait.held = false
    return
  }
  const { planeDrawsPad, padDraw } = padDraws(surface, shown.kind, paintOrigin)
  surface.gpu.cssShadowFading = cssShadowFades(surface, poseToDraw.z)
  frame.usesViewport ||= shown.kind === 'custom'
  frame.usesKeyLight ||= shown.kind === 'finish' || shadow !== null
  const mvp = buildWorldAndMvp(poseToDraw, viewport.viewProj, worldMat, invWorldMat)
  const { cover, heldOffCanvas } = heldCover(surface, mvp, apron, viewport)
  // Stage-1 'lifting' stays write-free (`decisions.md #29`); 'gl'/'landing' write color.
  const colorWrite = ready && crossing.phase !== 'lifting' && mat.isReady() && !heldOffCanvas
  const view = tex.view(shown.format)
  const surfaceShare = tex.share(tick.source.size())

  const cardItem: GpuDrawItem = {
    geometry: geo,
    material: planeMaterial(surface, mat, planeDrawsPad, poseToDraw.z),
    view,
    sampler: tex.sampler,
    modelWorld: worldMat,
    mvp,
    size,
    radii: chrome.radii,
    cornersCarried: chrome.cornersCarried && !padDraw,
    uvRect: computeBleedUvRect(size, apron),
    surfaceShare,
    paintOrigin,
    colorWrite,
    renderOrder,
    onPassComplete(receipt) {
      surface.gpu.samplesPending = receipt.samplesPending === true
      recordPassEvidence(tick, tex, receipt)
      if (surface.mounted) surface.reconcileWorkClaim()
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
      shadowLayers: planeDrawsPad || padDraw ? undefined : chrome.shadow,
      pose: poseToDraw,
      light,
      viewProj: viewport.viewProj,
      view,
      sampler: tex.sampler,
      surfaceShare,
      colorWrite,
      renderOrder,
      cardMaterial: mat,
      cardGeo: geo,
      worldMat,
    })
    if (shadowItems) frame.items.push(...shadowItems)
  }
  const padItem = padDraw?.item(cardItem, tex.view('rgba8unorm'), shadowTerms(surface, poseToDraw.z))
  if (padItem) frame.items.push(padItem)
  frame.items.push(cardItem)
  const sectionDecides = surface.props.member?.collect(frame.items, firstItem, cardItem) === true
  recordLanding(tick, { start: firstItem, sectionDecides, cover, pageRect, material: mat })
}

// A Surface whose page copy still shows, and whose reveal section does not decide its draws, lands by the landing law
// (decisions.md #111). One that would draw a material that failed never lands, so no Surface waits for it.
function recordLanding<T>(
  tick: SurfaceTick<T>,
  draw: {
    start: number; sectionDecides: boolean; cover: LandingRect | null; pageRect: DOMRect | null; material: GpuMaterial
  },
): void {
  const { frame, surface } = tick
  const slot = surface.gpu.materialSlot
  const cannotLand = draw.material === slot?.material && materialFailed(slot, surface.props.finishUnavailable)
  if (draw.sectionDecides || !surface.pageHeld || cannotLand) {
    surface.landingWait.since = null
    surface.landingWait.held = false
    return
  }
  frame.items.landings ??= []
  frame.items.landings.push({
    kind: 'drawn',
    start: draw.start,
    end: frame.items.length,
    cover: draw.cover,
    pageBox: landingPageBox(draw.pageRect, frame.viewport),
    wait: surface.landingWait,
  })
}

const NO_APRON = [0, 0] as const

// The store's outer ink draws flat or bent: the default plane draws it, and the pad draw under any other material (decisions.md #97).
function padDraws<T>(surface: SurfaceRuntime<T>, kind: SurfaceMaterialPresentation['shown']['kind'], paintOrigin: readonly [number, number]) {
  const padded = paintOrigin[0] > 0 || paintOrigin[1] > 0
  const planeDrawsPad = padded && kind === 'unlit'
  return { planeDrawsPad, padDraw: padded && !planeDrawsPad ? surface.gpu.padDraw : null }
}

// A Surface whose `shadow` fades the CSS shadow weighs the one in its store by altitude (decisions.md #103).
function planeMaterial<T>(surface: SurfaceRuntime<T>, mat: GpuMaterial, planeDrawsPad: boolean, altitude: number): GpuMaterial {
  const terms = planeDrawsPad ? shadowTerms(surface, altitude) : null
  return (terms && surface.gpu.shadowApart?.material(terms)) ?? mat
}

function cssShadowFades<T>(surface: SurfaceRuntime<T>, altitude: number): boolean {
  const { shadow, shadowMod } = surface.props
  const options = shadow === true || shadow === false ? undefined : shadow
  const fades = options?.fadeCssShadow === true
  return fades && shadowMod !== null && shadowMod.cssShadowWeight(altitude, true) < 1
}

function shadowTerms<T>(surface: SurfaceRuntime<T>, altitude: number) {
  const scale = surface.source?.scale() ?? 1
  return surface.gpu.shadowApart?.terms(altitude, surface.gpu.upload.chrome, surface.props.size, scale, storeUploadsMips(surface.props.resolution, scale)) ?? null
}

/** A material that draws the box alone over a padded store shows only once the pad can draw under it (decisions.md #97). */
function padReady<T>(surface: SurfaceRuntime<T>, mat: GpuMaterial, tex: GpuSurfaceTexture): boolean {
  const [x, y] = tex.origin()
  return (x === 0 && y === 0) || usesUnlitSurfaceShader(mat) || surface.gpu.padDraw?.drawsUnder(mat) === true
}

// A Surface drawn nowhere in the scene has no material or shadow to wait on.
function stepCrossingAtFrameStart<T>(tick: SurfaceTick<T>, mat: GpuMaterial | null, tex: GpuSurfaceTexture): CrossingState {
  const { surface } = tick
  const crossing = surface.crossing
  const { nowMs } = tick.frame
  if (crossing.phase === 'lifting') {
    const waitOver = captureWaitOver(crossing, nowMs)
    const shadowReady = !mat || !surface.props.shadow || Boolean(surface.gpu.shadow?.isReady()) || waitOver
    // A draw that binds a placeholder for a texture it samples shows less than the page does (decisions.md #95).
    const samplesShown = !mat || surface.gpu.samplesPending === false || waitOver
    const warmed = readinessSettled(surface.readiness) && (mat ? mat.isReady() && padReady(surface, mat, tex) : true) && tex.uploaded() && shadowReady && samplesShown
    const contentCurrent = waitOver || tex.uploadedRead() >= surface.askRead
    return crossingFrame(crossing, { presented: warmed ? 1 : 0, required: 1, contentCurrent }, nowMs)
  }
  // A Surface the landing law holds back still shows its page copy, so its ramp
  // starts on its first color draw, lined up with that copy (decisions.md #111).
  if (crossing.phase === 'gl' && surface.landingWait.held) return crossing
  if (crossing.phase === 'gl' || crossing.phase === 'landing') {
    return crossingFrame(crossing, { presented: 1, required: 1, contentCurrent: true }, nowMs)
  }
  return crossing
}

function showsCurrentCapture<T>(surface: SurfaceRuntime<T>, acquiredEpoch: number, tex: GpuSurfaceTexture): boolean {
  return tex.uploaded() && surfaceEpochCurrent(surface.identity, acquiredEpoch)
}

function recordPassEvidence<T>(tick: SurfaceTick<T>, tex: GpuSurfaceTexture, receipt: GpuPassReceipt): void {
  const { surface } = tick
  if (!showsCurrentCapture(surface, tick.acquiredEpoch, tex)) return
  const drawOrder = tick.frame.surfaceDrawOrder
  if (receipt.colorWritten && receipt.triangles > 0) drawOrder.set(surface.id, receipt.depth)
  recordPresentation(surface, receipt)
}

/**
 * Records a draw that sampled the capture of a Surface drawn nowhere in the
 * scene. That draw is the Surface's presenter, so it proves the lift and
 * releases the page exactly as the Surface's own draw would.
 */
export function recordSampledDraw<T>(surface: SurfaceRuntime<T>, acquiredEpoch: number, tex: GpuSurfaceTexture, receipt: GpuPassReceipt): void {
  if (!showsCurrentCapture(surface, acquiredEpoch, tex)) return
  if (receipt.colorWritten && receipt.triangles > 0 && crossingDraws(surface.crossing.phase).gl) {
    surface.gpu.shownReadAt = tex.uploadedReadAt()
  }
  recordPresentation(surface, receipt)
}

function recordPresentation<T>(surface: SurfaceRuntime<T>, receipt: GpuPassReceipt): void {
  const route = presentationRoute(
    { defaultFramebuffer: true, colorWrite: receipt.colorWritten, depthWrite: receipt.depth?.depthWrite ?? false, stencilWrite: false, drawable: receipt.triangles > 0 },
    true,
  )
  if (route === 'empty') return
  const readiness = surface.readiness
  surface.readiness = readinessProve(readiness, surface.id, readiness.lifetime)
  if (route === 'now' && surface.crossing.phase === 'gl' && surface.pageHeld) {
    surface.pageHeld = false
    surface.syncDomHold()
  }
}

function materialForCapture<T>(
  tick: SurfaceTick<T>, tex: GpuSurfaceTexture, slot: SurfaceMaterialSlot,
): SurfaceMaterialPresentation {
  const { source, surface } = tick
  const { gpu: state, props } = surface
  const previous = state.uploadedMaterial
  const capture = state.bodyCapture
  if (previous && capture && awaitsCapture(surface, source, capture)) return previous
  const held = previous ?? slot
  const mips = storeUploadsMips(props.resolution, source.scale())
  const padCapture = state.padCapture
  if (padCapture) {
    if (!landPadHold(surface, source, tick.engine, tex, padCapture, mips)) return held
  } else {
    const newPaint = source.painted() && source.paintCount() !== state.upload.lastPaint
    // A chrome change after the hold began lands in its paint, so the frame
    // after a hold reads the chrome again rather than trust the awaited one.
    const chrome = newPaint || state.upload.chromeDue ? measureSurfaceChrome(props.liveRoot ?? source.element) : state.upload.chrome
    const chromeMoved = !chromeEquals(chrome, state.upload.chrome)
    if (chromeMoved && tick.engine.holdsPaintForChrome(surface, chrome)) return held
    state.upload.chromeDue = false
    if (uploadNewPaint(source, tex, state.upload, mips) || chromeMoved) state.upload.chrome = chrome
  }
  tick.engine.updateSurfaceGeometry(surface)
  if (previous && capture && tex.uploadedRead() < capture.read) return previous
  if (capture) {
    state.bodyCapture = null
    surface.reconcileWorkClaim()
  }
  return presentMaterial(surface, tex, slot)
}

// A material switch shows the new material once the store's pad can draw under it.
function presentMaterial<T>(surface: SurfaceRuntime<T>, tex: GpuSurfaceTexture, slot: SurfaceMaterialSlot): SurfaceMaterialPresentation {
  const { gpu: state } = surface
  const previous = state.uploadedMaterial
  const shown = slot.shown
  if (shown === previous?.shown) return slot
  const padShows = padReady(surface, shown.material, tex)
  if (previous && !padShows) return previous
  if (shown.material.isReady() && padShows) {
    state.uploadedMaterial = retainSurfaceView(shown)
    previous?.release()
  }
  return slot
}

/** Runs per-Surface crossing step, readiness proof, and GPU draw-item generation inside `Surface.tick`. */
export function advanceAndTickSurface<T>(tick: SurfaceTick<T>): void {
  const { surface } = tick
  const { tex, materialSlot } = surface.gpu
  const { drawInScene, resolution, liveRoot } = surface.props
  if (!tex || !surface.gpu.geo || (drawInScene && !materialSlot)) {
    surface.setFrameClaim(false)
    return
  }
  const presentation = drawInScene && materialSlot ? materialForCapture(tick, tex, materialSlot) : null
  if (!presentation) {
    dropPadHold(surface, tick.engine)
    syncUploadIfNeeded(tick.source, tex, resolution, liveRoot, surface.gpu.upload)
  }
  const nextCrossing = stepCrossingAtFrameStart(tick, presentation?.material ?? null, tex)
  const crossed = nextCrossing !== surface.crossing
  if (crossed) {
    const prevPhase = surface.crossing.phase
    surface.crossing = nextCrossing
    if (nextCrossing.phase === 'page' && prevPhase === 'landing') {
      surface.pageHeld = true
      surface.syncDomHold()
    }
  }
  // A lift's claim can end with its capture wait, which no state change marks.
  if (crossed || nextCrossing.phase === 'lifting') surface.reconcileWorkClaim()
  if (!crossingDraws(surface.crossing.phase).gl) {
    surface.gpu.shownReadAt = null
    surface.setFrameClaim(false)
    surface.reconcileWorkClaim()
    const idle = () => !surface.inScene && surface.crossing.phase === 'page'
    if (idle()) tick.internal.deferPostRender(() => { if (idle()) surface.teardown() })
    return
  }
  // Re-read: a chrome change in `materialForCapture` re-pads the store and replaces the plane.
  const geo = surface.gpu.geo
  if (presentation && geo) {
    appendSurfaceDraw(tick, tex, geo, presentation)
    surface.gpu.shownReadAt = tex.uploadedReadAt()
  }
  else surface.setFrameClaim(false)
}
