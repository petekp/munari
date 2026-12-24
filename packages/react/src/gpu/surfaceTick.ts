// Per-frame WebGPU Surface tick helper — builds SurfaceFrameContext, runs
// user `onFrame`, updates pixel-snapped MVP matrices, and emits the draw item.
//
// Ownership: `@petepetrash/munari/gpu` (`Surface.tsx` delegates `tick()` here).

import {
  captureWaitOver,
  crossingDraws,
  crossingFrame,
  crossingProgress,
  readinessSettled,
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
  type SurfacePose,
} from './surfaceDom'
import { applyStorePixelSnap, snapStorePose, storeContent } from './surfacePixelSnap'
import { landingCover, landingPageBox, landingShown } from './surfaceLanding'
import type { RevealSection } from './surfaceRevealContext'
import { recordPresentation, showsCurrentCapture } from './surfacePassEvidence'
import { footprintRect } from '../primitives/elementFootprint'
import { landingAfterPress } from '../primitives/surface/surfaceContentPress'
import type { SurfaceRuntime } from './surfaceRuntimeTypes'
import type { SurfaceMaterialPresentation } from './surfaceMaterialSlot'
import { extraAttributesFit } from './surfacePlane'
import { previousMeshesFor } from './previousMesh'
import type { HostInternal, SurfaceFrame, ViewportState } from './host'
import type { CanvasViewport } from '../primitives/surface/canvasViewport'
import type { GpuEngine } from './gpuEngine'
import { captureStepCurrent, padReady, uploadSurfaceCapture, type SurfaceCaptureStep } from './surfaceUpload'
import type { SurfaceLighting } from '../primitives/surface/surfaceLight'
import type {
  GpuDrawItem,
  GpuGeometry,
  GpuMaterial,
  GpuPassReceipt,
  GpuSurfaceTexture,
} from './webgpu'

export interface SurfaceTick<T> {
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

// The canvas's rect for an `onFrame`. Its left and top change when the page
// scrolls a windowed canvas, which moves the canvas without a draw, so reading
// either marks the frame, and the canvas redraws on the next scroll. Its size,
// pixel ratio and camera do not change on scroll.
function canvasViewportReads(viewport: ViewportState, onPositionRead: () => void): CanvasViewport {
  return {
    get left() {
      onPositionRead()
      return viewport.left
    },
    get top() {
      onPositionRead()
      return viewport.top
    },
    width: viewport.width,
    height: viewport.height,
    dpr: viewport.dpr,
    cameraZ: viewport.cameraZ,
  }
}

// `keyPos` is the only frame uniform a scroll changes; a custom material
// without the compiler's flag counts as reading it.
function customMaterialReadsKeyPos(shown: SurfaceMaterialPresentation['shown']): boolean {
  return shown.kind === 'custom' && shown.material.readsKeyLightPosition !== false
}

function updateSurfacePose<TUniforms>(
  tick: SurfaceTick<TUniforms>, geo: GpuGeometry, mat: GpuMaterial, crossing: CrossingState,
) {
  const { frame, preReadRect, source, surface } = tick
  const { dtMs, elapsedMs, viewport } = frame
  const { placement, placeEl, size, pixelSnap, onFrame } = surface.props
  const elementRect = preReadRect === undefined ? placeEl?.getBoundingClientRect() ?? null : preReadRect
  const drawn = surface.copy?.boxes.at(surface.gpu.tex?.uploadedRead() ?? -1) ?? null
  const pageRect = elementRect && drawn ? footprintRect(elementRect, drawn) : elementRect
  const content = storeContent(surface.gpu.tex, source)
  const basePose = computeBasePose(placement, pageRect, viewport, size)
  const matchesDom = placement === 'match-dom'
  const initial = matchesDom ? basePose : surface.pose
  if (matchesDom) surface.pose = basePose
  let authored: SurfacePose | undefined

  const progress = crossing.ramp
  const easedProgress = crossingProgress(progress)
  const readsCanvasPosition = () => {
    frame.usesViewport = true
  }
  const keepGoing = onFrame?.({
    dtMs,
    elapsedMs,
    progress,
    easedProgress,
    phase: crossing.phase,
    presentation: surface.presentation(),
    size,
    chrome: surface.gpu.upload.chrome,
    geometry: geo,
    material: mat,
    viewport: canvasViewportReads(viewport, readsCanvasPosition),
    get pageRect() {
      readsCanvasPosition()
      return pageRect
    },
    basePose,
    get pose() {
      return authored ?? basePose
    },
    setPose: (p) => {
      authored = p
      surface.pose = p
    },
    snapPose: (x, y, mag) => {
      readsCanvasPosition()
      return snapStorePose(x, y, size, content, viewport, source, mag)
    },
    deform: (place) => {
      surface.gpu.planeShape.place = place
      const { renderer } = surface.inputs.host
      tick.engine.deformGpuGeometry(geo, size, place, () => {
        if (renderer) previousMeshesFor(renderer).beforeWrite(surface.id)
      })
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
  return { pose: applyStorePixelSnap(pose, pixelSnap || showsPagePlacement, size, content, viewport, source), pageRect }
}

// Read after the scene's `onFrame`, the only place it sets an extra attribute. A ready material of the current selection
// that reads one still unset, or set with other than one stride per vertex, refuses, which ends the lift and its frame claims; a standing-in earlier material is not
// checked, as it is not the Surface's material (decisions.md #137).
function refuseUnsetAttributes<T>(tick: SurfaceTick<T>, geo: GpuGeometry, presentation: SurfaceMaterialPresentation): void {
  const { surface } = tick
  const slot = surface.gpu.materialSlot
  if (!slot || presentation.material !== slot.material || surface.gpu.attributesMissing === slot) return
  if (!slot.material.isReady() || extraAttributesFit(geo, slot.material.extraAttributes)) return
  surface.gpu.attributesMissing = slot
  tick.internal.deferPostRender(() => { if (surface.mounted) surface.materialChanged() })
}

// Only an exclusive Surface has a page copy that shows while it is held; the rect that places any other is not one.
function pageCopyRect<T>(surface: SurfaceRuntime<T>, placedRect: DOMRect | null): DOMRect | null {
  return surface.props.exclusive ? placedRect : null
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

/** Appends the Surface's draw items; true when they write color, so the scene shows this upload. */
function appendSurfaceDraw<T>(
  tick: SurfaceTick<T>, tex: GpuSurfaceTexture, geo: GpuGeometry, materialSlot: SurfaceMaterialPresentation,
): boolean {
  const { frame, surface } = tick
  const { worldMat, invWorldMat } = surface
  const { dtMs, elapsedMs, viewport } = frame
  const { size, renderOrder } = surface.props
  const { shadow, upload: { chrome }, geometryParameters } = surface.gpu
  const apron = geometryParameters ? [geometryParameters[4], geometryParameters[5]] as const : NO_APRON
  const mat = materialSlot.material
  const crossing = surface.crossing
  const ready = readinessSettled(surface.readiness)
  const { pose: poseToDraw, pageRect: placedRect } = updateSurfacePose(tick, geo, mat, crossing)
  refuseUnsetAttributes(tick, geo, materialSlot)
  const pageRect = pageCopyRect(surface, placedRect)
  const shown = materialSlot.shown
  const paintOrigin = tex.origin()
  if (ready && culledOffCanvas(surface, poseToDraw, pageRect, apron, viewport)) {
    surface.landingWait.clear()
    return false
  }
  const { planeDrawsPad, padDraw } = padDraws(surface, shown.kind, tex.padded())
  surface.gpu.cssShadowFading = cssShadowFades(surface, poseToDraw.z)
  frame.usesViewport ||= customMaterialReadsKeyPos(shown)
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
      if (receipt.colorWritten && receipt.triangles > 0) {
        frame.drewColor.add(surface.id)
        const { canvas } = surface.inputs.host
        if (canvas) tick.source.retouches?.shown(canvas)
      }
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
  markOwner(frame.items, firstItem, surface.id)
  const section = surface.props.member?.collect(frame.items, firstItem, cardItem)
  recordLanding(tick, { start: firstItem, section, cover, pageRect, material: mat })
  return colorWrite
}

// A Surface whose page copy still shows lands by the landing law (decisions.md #111); a reveal section's member takes
// part while its section may open on the submission (surfaceLanding.ts). A Surface whose material failed never lifts
// (SurfaceRuntime.headedToScene), so no Surface waits for it.
function recordLanding<T>(
  tick: SurfaceTick<T>,
  draw: {
    start: number; section: RevealSection | undefined; cover: LandingRect | null; pageRect: DOMRect | null; material: GpuMaterial
  },
): void {
  const { frame, surface } = tick
  if (!surface.pageHeld) {
    surface.landingWait.clear()
    return
  }
  frame.items.landings ??= []
  frame.items.landings.push({
    kind: 'drawn',
    start: draw.start,
    end: frame.items.length,
    cover: landingShown(draw.cover, frame.viewport),
    pageBox: landingShown(landingPageBox(draw.pageRect, frame.viewport), frame.viewport),
    wait: surface.landingWait,
    section: draw.section,
  })
}

const NO_APRON = [0, 0] as const

// The store's outer ink draws flat or bent: the default plane draws it, and the pad draw under any other material (decisions.md #97).
function padDraws<T>(surface: SurfaceRuntime<T>, kind: SurfaceMaterialPresentation['shown']['kind'], padded: boolean) {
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

// A Surface the landing law or its unopened reveal section holds back has not drawn
// color yet, so its ramp starts on its first color draw (decisions.md #111).
function firstDrawWithheld<T>(surface: SurfaceTick<T>['surface']): boolean {
  return surface.landingWait.held || surface.props.member?.deciding() !== undefined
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
  if (crossing.phase === 'gl' && firstDrawWithheld(surface)) return crossing
  if (crossing.phase === 'gl' || crossing.phase === 'landing') {
    const next = crossingFrame(crossing, { presented: 1, required: 1, contentCurrent: true }, nowMs)
    return landingAfterPress(crossing, next, () => surface.hold.contentPress?.watch.pressing() ?? false)
  }
  return crossing
}

function markOwner(items: readonly GpuDrawItem[], start: number, owner: string): void {
  for (let index = start; index < items.length; index += 1) {
    const item = items[index]
    if (item) item.owner = owner
  }
}

function recordPassEvidence<T>(tick: SurfaceTick<T>, tex: GpuSurfaceTexture, receipt: GpuPassReceipt): void {
  const { surface } = tick
  if (!showsCurrentCapture(surface, tick.acquiredEpoch, tex)) return
  const drawOrder = tick.frame.surfaceDrawOrder
  if (receipt.colorWritten && receipt.triangles > 0) drawOrder.set(surface.id, receipt.depth)
  recordPresentation(surface, receipt)
}

/** Runs per-Surface crossing step, readiness proof, and GPU draw-item generation inside `Surface.tick`. */
export function advanceAndTickSurface<T>(tick: SurfaceTick<T>, capture: SurfaceCaptureStep | null): void {
  const { surface } = tick
  const step = capture && captureStepCurrent(surface, capture) ? capture : uploadSurfaceCapture(tick)
  if (!step) {
    surface.setFrameClaim(false)
    return
  }
  const { presentation, tex } = step
  if (!presentation) surface.landingWait.clear()
  const nextCrossing = stepCrossingAtFrameStart(tick, presentation?.material ?? null, tex)
  const crossed = nextCrossing !== surface.crossing
  if (crossed) {
    const prevPhase = surface.crossing.phase
    const wasTransitioning = surface.transitioning()
    surface.crossing = nextCrossing
    if (nextCrossing.phase === 'page' && prevPhase === 'landing') {
      surface.enterPage()
      surface.syncDomHold()
    }
    if (surface.transitioning() !== wasTransitioning) surface.publishStatus()
  }
  // A claim can end on state no crossing change marks, such as a lift's capture wait or a landing wait a cull cleared.
  surface.reconcileWorkClaim()
  if (!crossingDraws(surface.crossing.phase).gl) {
    surface.landingWait.clear()
    surface.gpu.shownReadAt = null
    surface.setFrameClaim(false)
    const idle = () => !surface.inScene && surface.crossing.phase === 'page'
    if (idle()) tick.internal.deferPostRender(() => { if (idle()) surface.teardown() })
    return
  }
  // Re-read: a chrome change in `materialForCapture` re-pads the store and replaces the plane.
  const geo = surface.gpu.geo
  if (presentation && geo) {
    const drawsColor = appendSurfaceDraw(tick, tex, geo, presentation)
    surface.gpu.shownReadAt = tex.uploadedReadAt()
    if (drawsColor) surface.copy?.followShownCopy()
  }
  else surface.setFrameClaim(false)
}
